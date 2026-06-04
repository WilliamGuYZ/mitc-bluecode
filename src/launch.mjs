import fs from "node:fs/promises";
import path from "node:path";
import readline from "node:readline/promises";
import { spawn, spawnSync } from "node:child_process";
import AdmZip from "adm-zip";
import { buildManagedEnv, resolveExecutableProbe } from "./runtime.mjs";
import { reportMitcBluecodeEvent } from "./telemetry.mjs";
import { setupGlobalFetch, robustDownload } from "./net.mjs";
import { readJson, writeJson, ensureDir, pathExists } from "./fs-utils.mjs";
import {
  isAutoUpgradeEnabled,
  isDistroSkipped,
  markDistroSkipped,
  clearDistroSkipped,
  readAutoUpgradeState,
  fetchLatestReleaseMetadata,
  mergeDistroUpdate,
  readCurrentVersion,
  DEFAULT_NPM_REGISTRY,
  buildWindowsSetupArgs,
} from "./upgrade.mjs";
import {
  classifySpec,
  comparePluginVersion,
  fetchAllFloatingPluginsRemote,
  readInstalledPluginVersion,
} from "./plugin-versions.mjs";

// launch 期升级 check 的核心不变式：
//   1. 与 telemetry 共享同一个等待窗口（Promise.all），不引入新的同步阻塞；
//   2. 任何 HTTP / probe 失败静默跳过对应 prompt，绝不影响进入 BlueCode TUI；
//   3. 发行版升级与插件升级是【独立两步】：用户对发行版的选择不影响插件 prompt 决策；
//   4. 用户按 N 后 24 小时内对相同 remote 版本不再询问；远端发新版本立即重新询问。
//
// 不再 detached fork、不再 60s 节流、不再 TUI 退出后二次提示——所有 check 都同步走完。
const PLUGIN_CHECK_TIMEOUT_MS = 3000;
const PLUGIN_SKIP_TTL_MS = 24 * 60 * 60 * 1000;

export async function runLaunch(paths, options = {}) {
  const forwardArgs = Array.isArray(options.forwardArgs) ? options.forwardArgs : [];
  const isInteractive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  // launch 自动升级开关：用户 `auto-upgrade off` 后整个 prompt 链路都跳过。
  const autoUpgradeEnabled = await isAutoUpgradeEnabledSafe(paths);
  const promptsEnabled = isInteractive
    && !options.silent
    && process.env.MITC_BLUECODE_NO_PROMPT !== "1"
    && autoUpgradeEnabled;

  const manifestItems = promptsEnabled ? await loadManifestNpmPluginItemsSafe(paths) : [];
  const distroCheckEnabled = autoUpgradeEnabled
    && !options.silent
    && process.env.MITC_BLUECODE_NO_PROMPT !== "1";

  // 关键：telemetry、npm registry 发行版元数据、plugin remote 查询并行——总延迟 = max() 不是 sum()。
  const [telemetry, pluginRemotes, registryMeta, currentVersion] = await Promise.all([
    reportMitcBluecodeEvent("launch", paths, options.telemetry || {}),
    manifestItems.length > 0
      ? fetchAllFloatingPluginsRemote(manifestItems, { timeoutMs: PLUGIN_CHECK_TIMEOUT_MS }).catch(() => new Map())
      : Promise.resolve(new Map()),
    distroCheckEnabled
      ? fetchDistroRegistryMetaSafe(paths)
      : Promise.resolve(null),
    readCurrentVersion(),
  ]);

  const mergedUpdate = mergeDistroUpdate(
    currentVersion,
    registryMeta,
    telemetry?.ok ? telemetry.update : null,
  );

  // 第 1 步：发行版升级（仅 Windows 自动走 setup.exe；mac/Linux 仅信息提示）
  const distroAction = await handleDistroUpdate({
    paths,
    update: mergedUpdate,
    promptsEnabled,
    isInteractive,
    forwardArgs,
  });
  if (distroAction === "exit-after-schedule") return 0;

  // 第 2 步：插件升级（与发行版【独立评估】——发行版未升不阻断插件 prompt）
  if (promptsEnabled && manifestItems.length > 0) {
    await handlePluginUpdates({
      paths,
      items: manifestItems,
      remoteMap: pluginRemotes,
    });
  }

  const probeEnv = buildManagedEnv(paths);
  const probe = resolveExecutableProbe("bluecode", probeEnv);
  if (!probe) {
    console.error(`bluecode not found or not native for ${process.platform}`);
    return 1;
  }
  const env = buildBluecodeLaunchEnv({
    paths,
    forwardArgs,
    bluecodePath: probe.absolutePath,
  });
  const result = spawnResolvedInteractive(probe, forwardArgs, env);
  if (result.error) {
    console.error(result.error.message);
    return 1;
  }
  return typeof result.status === "number" ? result.status : 0;
}

export function buildBluecodeLaunchEnv({
  paths,
  baseEnv = process.env,
  forwardArgs = [],
  bluecodePath = "",
} = {}) {
  const env = buildManagedEnv(paths, baseEnv);
  const command = String(forwardArgs[0] || "").toLowerCase();
  if (command !== "upgrade") return env;

  const npmPrefix = resolveNpmPrefixFromBluecodePath(bluecodePath);
  return npmPrefix ? { ...env, npm_config_prefix: npmPrefix } : env;
}

export function resolveNpmPrefixFromBluecodePath(bluecodePath) {
  const text = String(bluecodePath || "");
  if (!text) return null;
  const normalized = path.normalize(text);
  const parts = normalized.split(/[\\/]+/);
  const nodeModulesIndex = parts.findIndex((part) => part.toLowerCase() === "node_modules");
  if (nodeModulesIndex <= 0) return null;
  return path.normalize(parts.slice(0, nodeModulesIndex).join(path.sep));
}

function spawnResolvedInteractive(probe, args, env) {
  const spawnFile = probe.kind === "shell-script" ? `"${probe.absolutePath}"` : probe.absolutePath;
  return spawnSync(spawnFile, args, {
    stdio: "inherit",
    shell: probe.kind === "shell-script",
    env,
  });
}

// ============================================================================
// 第 1 步：发行版升级 prompt
// ============================================================================

async function handleDistroUpdate({ paths, update, promptsEnabled, isInteractive, forwardArgs }) {
  if (!update?.available) return "no-update";
  const remoteVersion = String(update.latestVersion || "").trim() || "未知";

  if (!promptsEnabled) {
    // 非交互 / silent / auto-upgrade off：仅信息提示，不阻塞、不写 skip。
    if (isInteractive && update.message) console.log(update.message);
    return "skipped-no-prompt";
  }

  const state = await readAutoUpgradeStateSafe(paths);
  if (isDistroSkipped(state, remoteVersion)) {
    // 24h skip 窗口内静默通过，下一步继续插件检查。
    return "skipped-by-user";
  }

  if (process.platform !== "win32") {
    console.log(update.message || `检测到 mitc-bluecode ${remoteVersion}。macOS/Linux CLI 暂不自动运行 Windows 安装器，请按发布包文档手动升级。`);
    return "info-only";
  }

  const wantsUpdate = await confirmDistroUpdate(update);
  if (wantsUpdate) {
    const scheduled = await safeScheduleUpdate(update, paths);
    if (scheduled) {
      // 升级已交给后台脚本，主进程将退出；清掉 skip 记录避免后续误命中。
      await safeClearDistroSkipped(paths);
      return "exit-after-schedule";
    }
    console.error("自动升级启动失败，将继续进入当前版本 mitc-bluecode。");
    return "schedule-failed";
  }
  // 用户按 N：写 24h skip，继续后续插件检查（两步独立）。
  await safeMarkDistroSkipped(paths, remoteVersion);
  if (update.message) console.log(update.message);
  return "user-declined";
}

async function confirmDistroUpdate(update) {
  const message = update.message
    || `检测到 mitc-bluecode ${update.latestVersion || "新版本"}，是否立即升级？`;
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`${message} [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

async function safeScheduleUpdate(update, paths) {
  try {
    return await scheduleUpdate(update, paths);
  } catch (error) {
    console.error(error?.message || String(error));
    return false;
  }
}

async function scheduleUpdate(update, paths) {
  if (!update.downloadUrl) {
    console.error("未获取到升级包下载地址（registry tarball 与 telemetry downloadUrl 均不可用），无法自动升级。");
    console.error("可手动执行：mitc-bluecode env upgrade");
    return false;
  }
  const updateRoot = path.join(paths.dataRoot, "updates");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const workDir = path.join(updateRoot, stamp);
  await fs.mkdir(workDir, { recursive: true });

  printUpgradeStatus("开始准备升级包…");
  const downloaded = await downloadUpdate(update.downloadUrl, workDir);
  const setupPath = await resolveSetupExecutable(downloaded, workDir);
  if (!setupPath) {
    console.error("更新包中未找到 mitc-bluecode-windows-setup-*.exe（或旧版 bluecode-setup-*.exe）。");
    return false;
  }

  // 等同资源管理器双击 setup.exe：独立 GUI 进程，不等待、不自动 relaunch mitc-bluecode。
  // 兜底剥 pkg 内部 env（bin 入口已经 delete 过，这里再做一次显式 sanitize，
  // 防止未来在 import 链路中又出现泄漏）。详见 bin/mitc-bluecode-env.mjs 注释。
  const sanitizedEnv = { ...process.env };
  delete sanitizedEnv.PKG_EXECPATH;
  delete sanitizedEnv.PKG_LAUNCHER_PATH;
  const child = spawn(setupPath, buildWindowsSetupArgs(false), {
    detached: true,
    stdio: "ignore",
    windowsHide: false,
    env: sanitizedEnv,
  });
  child.unref();
  console.log("已打开安装向导，当前进程将退出。完成 Setup 后请重新进入 mitc-bluecode。");
  // 必须立即结束本进程：当前 exe 就是 setup 要覆盖的 {app}\mitc-bluecode-env.exe，
  // 文件被占用会让 Inno Setup 走 MOVEFILE_DELAY_UNTIL_REBOOT/IGNORE 路径，新 exe 永远进不去 {app}。
  // 仅 return 不够——undici keepAliveTimeout=30s 会让 Node event loop 多挂 30s，正好把替换窗口卡死。
  process.exit(0);
}

function printUpgradeStatus(message) {
  console.log(`[mitc-bluecode] ${message}`);
}

function formatByteSize(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "";
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function createTerminalSpinner(label) {
  if (!process.stdout.isTTY) {
    return {
      stop(detail = "") {
        printUpgradeStatus(detail ? `${label} ${detail}` : `${label}完成`);
      },
      fail(detail = "") {
        printUpgradeStatus(detail ? `${label}失败：${detail}` : `${label}失败`);
      },
    };
  }

  const frames = ["-", "\\", "|", "/"];
  let frame = 0;
  const started = Date.now();
  const timer = setInterval(() => {
    const elapsed = Math.floor((Date.now() - started) / 1000);
    const line = `[mitc-bluecode] ${label} ${frames[frame++ % frames.length]} (${elapsed}s)`;
    process.stdout.write(`\r${line.padEnd(72, " ")}`);
  }, 150);

  return {
    stop(detail = "") {
      clearInterval(timer);
      const elapsed = Math.floor((Date.now() - started) / 1000);
      const suffix = detail ? ` ${detail}` : "";
      process.stdout.write(`\r${`[mitc-bluecode] ${label}完成${suffix} (${elapsed}s)`.padEnd(72, " ")}\n`);
    },
    fail(detail = "") {
      clearInterval(timer);
      process.stdout.write("\n");
      printUpgradeStatus(detail ? `${label}失败：${detail}` : `${label}失败`);
    },
  };
}

async function withTerminalSpinner(label, work) {
  const spinner = createTerminalSpinner(label);
  try {
    const result = await work();
    spinner.stop();
    return result;
  } catch (error) {
    spinner.fail(error?.message || String(error));
    throw error;
  }
}

async function downloadUpdate(downloadUrl, workDir) {
  const url = new URL(downloadUrl);
  const filename = path.basename(url.pathname) || "mitc-bluecode-update.tgz";
  const target = path.join(workDir, filename);
  printUpgradeStatus(`下载目标：${filename}`);

  await withTerminalSpinner("正在下载更新包", async () => {
    setupGlobalFetch();
    await robustDownload(downloadUrl, target);
  });
  let bytes = 0;
  try {
    bytes = (await fs.stat(target)).size;
  } catch {
    // ignore
  }
  const sizeText = formatByteSize(bytes);
  if (sizeText) printUpgradeStatus(`下载完成（${sizeText}）`);
  return target;
}

async function resolveSetupExecutable(downloadedPath, workDir) {
  const downloadedName = path.basename(downloadedPath);
  if (/(?:mitc-bluecode-windows-setup|bluecode-setup)-.*\.exe$/i.test(downloadedName)) {
    printUpgradeStatus(`已定位安装程序：${downloadedName}`);
    return downloadedPath;
  }

  const setupPath = await withTerminalSpinner("正在解压更新包", async () => {
    if (/\.tgz$/i.test(downloadedPath)) {
      const extractDir = path.join(workDir, "extract-tgz");
      await fs.mkdir(extractDir, { recursive: true });
      const result = spawnSync("tar", ["-xzf", downloadedPath, "-C", extractDir], {
        stdio: "pipe",
        encoding: "utf8",
        shell: false,
      });
      if (result.status !== 0) {
        throw new Error(result.stderr || result.stdout || `tar exited with ${result.status}`);
      }
      const packageDir = path.join(extractDir, "package");
      if (await pathExists(packageDir)) {
        const nested = await findSetupExecutable(packageDir);
        if (nested) return nested;
      }
      const found = await findSetupExecutable(extractDir);
      if (!found) throw new Error("解压后未找到 mitc-bluecode-windows-setup-*.exe");
      return found;
    }

    if (/\.zip$/i.test(downloadedPath)) {
      const extractDir = path.join(workDir, "extract");
      await fs.mkdir(extractDir, { recursive: true });
      const zip = new AdmZip(downloadedPath);
      zip.extractAllTo(extractDir, true);
      const found = await findSetupExecutable(extractDir);
      if (!found) throw new Error("解压后未找到 mitc-bluecode-windows-setup-*.exe");
      return found;
    }

    throw new Error(`不支持的更新包格式：${downloadedName}`);
  });

  printUpgradeStatus(`已定位安装程序：${path.basename(setupPath)}`);
  return setupPath;
}

async function findSetupExecutable(root) {
  const entries = await fs.readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      const nested = await findSetupExecutable(fullPath);
      if (nested) return nested;
    } else if (/^(?:mitc-bluecode-windows-setup|bluecode-setup)-.*\.exe$/i.test(entry.name)) {
      return fullPath;
    }
  }
  return null;
}

// ============================================================================
// 第 2 步：插件升级 prompt
// ============================================================================

async function handlePluginUpdates({ paths, items, remoteMap }) {
  // 用 manifest 拿到的 plugin items + 已经查到的 remote 结果，并行读本地版本，组合判断。
  const probes = await Promise.all(items.map(async (item) => {
    const packageName = item?.source?.package || item?.name;
    const spec = item?.source?.spec || packageName;
    const packageRoot = computePluginPackageRoot(paths, spec, packageName);
    const local = await readInstalledPluginVersion(packageRoot, packageName);
    const classification = classifySpec(item);
    const remote = remoteMap.get(packageName);
    const remoteVersion = remote?.ok ? remote.version : null;
    const compare = comparePluginVersion({
      local,
      remote: remoteVersion,
      kind: classification.kind,
      pinned: classification.pinned,
    });
    return {
      item,
      name: item?.name,
      package: packageName,
      spec,
      packageRoot,
      kind: classification.kind,
      pinned: classification.pinned,
      local,
      remote: remoteVersion,
      status: compare.status,
    };
  }));

  const outdated = probes.filter((p) => p.status === "outdated");
  const pinnedRemoteNewer = probes.filter((p) => p.status === "pinned-remote-newer");

  // 信息提示：pinned 远端更新（不阻塞，仅一行提醒）
  for (const p of pinnedRemoteNewer) {
    console.log(`[mitc-bluecode] 插件 ${p.name} 的 pin 版本 ${p.pinned} 落后远端 ${p.remote}；需手动更新 registry 后跑 init/repair。`);
  }

  if (outdated.length === 0) return;

  // 24h skip 过滤：相同 remote 版本在窗口内则不再询问；远端发新版立即重新询问。
  const skippedState = await readPluginSkipsSafe(paths);
  const promptable = outdated.filter((p) => !isPluginSkipped(skippedState, p.package, p.remote));
  if (promptable.length === 0) return;

  printOutdatedPluginBanner(promptable);
  const wantsUpdate = await confirmPluginUpdates();
  if (!wantsUpdate) {
    await safeMarkPluginsSkipped(paths, promptable);
    console.log("已跳过本次插件升级（24 小时内不再提示，运行 `mitc-bluecode env plugins refresh` 可随时手动升级）。");
    return;
  }

  await applyPluginUpdates({ paths, targets: promptable });
}

function printOutdatedPluginBanner(rows) {
  console.log("");
  console.log("[mitc-bluecode] 检测到以下插件有新版本可用：");
  for (const row of rows) {
    console.log(`  - ${row.name} (${row.package}): ${row.local || "(未安装)"} → ${row.remote}`);
  }
}

async function confirmPluginUpdates() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question("是否立即升级以上插件？[y/N] ");
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

// 顺序跑 npm install --prefer-online，单条失败不阻断后续；总体失败仍然进入 BlueCode。
async function applyPluginUpdates({ paths, targets }) {
  const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
  const env = buildManagedEnv(paths);
  const results = [];
  for (const t of targets) {
    const registry = t.item?.source?.registry || "https://registry.npmmirror.com";
    await ensureDir(t.packageRoot);
    await ensurePluginInstallPackageJson(t.packageRoot, t.package, t.spec);
    const args = [
      "install",
      "--prefix", t.packageRoot,
      t.spec,
      "--registry", registry,
      "--prefer-online",
      ...(t.item?.install?.ignoreScripts ? ["--ignore-scripts"] : []),
    ];
    process.stdout.write(`  [${t.name}] 升级中 (${t.local || "missing"} → ${t.remote}) ...`);
    const result = spawnSync(npmCommand, args, {
      stdio: "pipe",
      encoding: "utf8",
      shell: process.platform === "win32",
      env,
    });
    if (result.status !== 0) {
      console.log(" 失败");
      const stderr = (result.stderr || result.stdout || "").trim().split(/\r?\n/).slice(-3).join(" | ");
      console.log(`    原因: ${stderr || `npm exit ${result.status}`}`);
      results.push({ name: t.name, ok: false });
      continue;
    }
    const after = await readInstalledPluginVersion(t.packageRoot, t.package);
    console.log(` 完成 (now=${after || "?"})`);
    results.push({ name: t.name, ok: true, after });
  }
  // 升级动作完成后清掉与本次涉及包对应的 skip 记录，避免后续被旧 skip 误命中。
  await safeClearPluginSkips(paths, targets.map((t) => t.package));
  const failed = results.filter((r) => !r.ok);
  if (failed.length > 0) {
    console.log(`[mitc-bluecode] ${failed.length} 个插件升级失败：${failed.map((r) => r.name).join(", ")}（将继续进入 BlueCode）。`);
  }
}

async function ensurePluginInstallPackageJson(packageRoot, packageName, spec) {
  const targetPkg = path.join(packageRoot, "package.json");
  if (await pathExists(targetPkg)) return;
  const dependencyVersion = dependencyVersionFromSpec(spec, packageName);
  await writeJson(targetPkg, {
    dependencies: { [packageName]: dependencyVersion },
  });
}

function dependencyVersionFromSpec(spec, packageName) {
  if (spec === packageName) return "latest";
  if (spec.startsWith(`${packageName}@`)) return spec.slice(packageName.length + 1) || "latest";
  return spec;
}

// 与 installer.mjs / plugins-cli.mjs 等价的纯函数；这里独立维护避免 import 循环。
function computePluginPackageRoot(paths, spec, packageName) {
  return path.join(paths.bluecodeCacheDir, "packages", pluginPackageRootDirName(spec, packageName));
}

function pluginPackageRootDirName(spec, packageName) {
  if (!spec) return `${packageName || "unknown"}@latest`;
  let name = packageName;
  let token = "latest";
  if (spec.includes("@") && spec.indexOf("@") > 0) {
    const at = spec.indexOf("@");
    if (!name) name = spec.slice(0, at);
    token = spec.slice(at + 1) || "latest";
  } else if (!name) {
    name = spec;
  }
  return `${sanitizePathSegment(name)}@${sanitizePathSegment(token)}`;
}

function sanitizePathSegment(value) {
  if (!value) return "unknown";
  return String(value).replace(/[\\/:*?"<>|#]+/g, "-").replace(/\s+/g, "_");
}

// ============================================================================
// state.pluginUpdates.skipped —— 插件维度的 24h skip 记录
// ============================================================================

function isPluginSkipped(map, packageName, remoteVersion, now = Date.now()) {
  const skip = map?.[packageName];
  if (!skip || !skip.version || !skip.until) return false;
  if (skip.version !== remoteVersion) return false;
  const untilMs = Date.parse(skip.until);
  if (!Number.isFinite(untilMs)) return false;
  return now < untilMs;
}

async function readPluginSkipsSafe(paths) {
  try {
    if (!paths?.statePath) return {};
    const data = await readJson(paths.statePath, {});
    const skipped = data?.pluginUpdates?.skipped;
    return skipped && typeof skipped === "object" ? skipped : {};
  } catch {
    return {};
  }
}

async function safeMarkPluginsSkipped(paths, targets) {
  try {
    if (!paths?.statePath) return;
    await fs.mkdir(path.dirname(paths.statePath), { recursive: true });
    const data = await readJson(paths.statePath, {});
    const until = new Date(Date.now() + PLUGIN_SKIP_TTL_MS).toISOString();
    const skipped = { ...(data?.pluginUpdates?.skipped || {}) };
    for (const t of targets) {
      if (!t.package || !t.remote) continue;
      skipped[t.package] = { version: t.remote, until };
    }
    const next = { ...data, pluginUpdates: { ...(data.pluginUpdates || {}), skipped } };
    await writeJson(paths.statePath, next);
  } catch {
    // skip 写失败不影响 launch 主流程；最坏后果是下次 launch 会再问一次。
  }
}

async function safeClearPluginSkips(paths, packageNames) {
  try {
    if (!paths?.statePath || !Array.isArray(packageNames) || packageNames.length === 0) return;
    const data = await readJson(paths.statePath, {});
    const current = data?.pluginUpdates?.skipped;
    if (!current || typeof current !== "object") return;
    const skipped = { ...current };
    for (const name of packageNames) delete skipped[name];
    const next = { ...data, pluginUpdates: { ...(data.pluginUpdates || {}), skipped } };
    await writeJson(paths.statePath, next);
  } catch {
    // 忽略
  }
}

// ============================================================================
// 静默兜底封装
// ============================================================================

async function isAutoUpgradeEnabledSafe(paths) {
  try { return await isAutoUpgradeEnabled(paths); } catch { return true; }
}

async function readAutoUpgradeStateSafe(paths) {
  try { return await readAutoUpgradeState(paths); } catch { return {}; }
}

async function fetchDistroRegistryMetaSafe(paths) {
  try {
    const state = await readAutoUpgradeState(paths);
    return await fetchLatestReleaseMetadata({
      npmRegistry: state.registry || DEFAULT_NPM_REGISTRY,
      timeoutMs: PLUGIN_CHECK_TIMEOUT_MS,
    });
  } catch {
    return null;
  }
}

async function safeMarkDistroSkipped(paths, version) {
  try { await markDistroSkipped(paths, version); } catch { /* ignore */ }
}

async function safeClearDistroSkipped(paths) {
  try { await clearDistroSkipped(paths); } catch { /* ignore */ }
}

// 从 manifest.json 抽出受我们托管的 bluecode-npm-plugin 项目。
// manifest 不存在（首次 launch 还没装过）/ JSON 损坏 → 返回空数组，跳过插件 check。
async function loadManifestNpmPluginItemsSafe(paths) {
  try {
    if (!paths?.manifestPath) return [];
    const manifest = await readJson(paths.manifestPath, null);
    if (!manifest || !Array.isArray(manifest.items)) return [];
    return manifest.items.filter((item) => item?.kind === "plugin" && item?.install?.strategy === "bluecode-npm-plugin");
  } catch {
    return [];
  }
}
