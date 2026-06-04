import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { readJson, writeJson, pathExists, copyDir } from "./fs-utils.mjs";
import { robustDownload, robustFetchJson } from "./net.mjs";
import { CLI_VERSION } from "./version.mjs";

const RELEASE_PACKAGE = "@mitc/mitc-bluecode-install";
export const DEFAULT_NPM_REGISTRY = "https://npm.vmic.xyz/";
// HTTP 超时统一上限。前台 check / launch 期 check 都用这个；如需更短由调用方
// 通过 AbortSignal 自行收紧（launch 期会卡 telemetry 一起在 ~3s 内收口）。
const CHECK_TIMEOUT_MS = 10_000;
const STAGED_DOWNLOAD_TIMEOUT_MS = 30_000;
// 用户按 N 后跳过 24 小时再问；超时后再次提示（D2 对齐方案）。
export const DISTRO_SKIP_TTL_MS = 24 * 60 * 60 * 1000;

// ============================================================================
// state.autoUpgrade —— 自动升级状态
// ============================================================================
//
// state.json 中的 autoUpgrade 字段：
//   - enabled            : 用户开关（默认 true）。控制 launch 是否弹发行版 prompt。
//   - registry / package : 升级源；CLI/launch 兜底使用 DEFAULT_NPM_REGISTRY。
//   - lastCheckAt        : 上次检查时间（信息记录，给 doctor / status 看）。
//   - lastResult         : up-to-date | outdated | error。
//   - lastRemoteVersion  : 上次拿到的远端版本。
//   - lastError          : 错误摘要。
//   - staged             : 已下载的 tarball 记录，下次 `upgrade` 复用避免重新下载。
//       { version, tarballPath, downloadedAt, shasum }
//   - skipped            : 用户在 launch 按 N 后跳过的版本；24h 后自动失效。
//       { version, until }
//
// 设计要点：
//   - launch 不再 detached fork 也不再 60s 节流——HTTP 请求与 telemetry 并行，
//     失败静默跳过 prompt，跟 telemetry 失败行为对称。
//   - `mitc-bluecode env upgrade` 与 `auto-upgrade now` 都是前台同步执行。
//   - skipped 仅影响 launch 的 prompt 决策，CLI 主动跑 upgrade 时不受影响。
export function defaultAutoUpgradeState() {
  return {
    enabled: true,
    registry: DEFAULT_NPM_REGISTRY,
    package: RELEASE_PACKAGE,
    lastCheckAt: null,
    lastResult: null,
    lastRemoteVersion: null,
    lastError: null,
    staged: null,
    skipped: null,
  };
}

export async function readAutoUpgradeState(paths) {
  if (!paths?.statePath) return defaultAutoUpgradeState();
  const data = await readJson(paths.statePath, {});
  const cur = data && typeof data.autoUpgrade === "object" && data.autoUpgrade ? data.autoUpgrade : {};
  return { ...defaultAutoUpgradeState(), ...cur };
}

export async function writeAutoUpgradeState(paths, patch) {
  if (!paths?.statePath) return;
  await fs.mkdir(path.dirname(paths.statePath), { recursive: true });
  const data = await readJson(paths.statePath, {});
  const previous = data && typeof data.autoUpgrade === "object" && data.autoUpgrade ? data.autoUpgrade : {};
  const next = { ...defaultAutoUpgradeState(), ...previous, ...patch };
  await writeJson(paths.statePath, { ...data, autoUpgrade: next });
}

// 给 launch 用的轻量读接口
export async function isAutoUpgradeEnabled(paths) {
  const state = await readAutoUpgradeState(paths);
  return state.enabled !== false;
}

// 判断当前 remote 版本是否仍在 24h skip 窗口内。
// remote 升到新版本 → skip 失效（自动重新询问）；
// 时间过期 → skip 失效；
// 都满足 → 不弹 prompt。
export function isDistroSkipped(state, remoteVersion, now = Date.now()) {
  const skip = state?.skipped;
  if (!skip || !skip.version || !skip.until) return false;
  if (skip.version !== remoteVersion) return false;
  const untilMs = Date.parse(skip.until);
  if (!Number.isFinite(untilMs)) return false;
  return now < untilMs;
}

export async function markDistroSkipped(paths, remoteVersion, ttlMs = DISTRO_SKIP_TTL_MS) {
  const until = new Date(Date.now() + ttlMs).toISOString();
  await writeAutoUpgradeState(paths, { skipped: { version: remoteVersion, until } });
}

export async function clearDistroSkipped(paths) {
  await writeAutoUpgradeState(paths, { skipped: null });
}

// launch 期、CLI `upgrade --check`、`auto-upgrade now` 都用同一份 metadata 抓取入口。
// 通过 AbortSignal 控制超时；调用方可以套自己的 deadline。
export async function fetchLatestReleaseMetadata({ npmRegistry, timeoutMs = CHECK_TIMEOUT_MS, signal } = {}) {
  const registry = npmRegistry || DEFAULT_NPM_REGISTRY;
  const url = buildLatestMetaUrl(registry);

  let timer = null;
  let effectiveSignal = signal || null;
  if (!effectiveSignal && timeoutMs > 0) {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), timeoutMs);
    effectiveSignal = controller.signal;
  }
  try {
    const data = await robustFetchJson(url, effectiveSignal ? { signal: effectiveSignal } : {});
    const version = String(data?.version || "").trim();
    const tarball = String(data?.dist?.tarball || "").trim();
    const shasum = String(data?.dist?.shasum || "").trim();
    if (!version || !tarball) {
      throw new Error(`registry response missing version/tarball: ${url}`);
    }
    return { version, tarball, shasum, url };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ============================================================================
// 用户入口：mitc-bluecode env upgrade [...]
// ============================================================================

export async function runUpgrade(paths, options = {}) {
  const npmRegistry = options.npmRegistry || DEFAULT_NPM_REGISTRY;
  const currentVersion = await readCurrentVersion();

  if (options.check) {
    let meta;
    try {
      meta = await fetchLatestReleaseMetadata({ npmRegistry, timeoutMs: CHECK_TIMEOUT_MS });
    } catch (error) {
      await writeAutoUpgradeState(paths, {
        lastCheckAt: new Date().toISOString(),
        lastResult: "error",
        lastError: error?.message || String(error),
      });
      throw error;
    }
    printVersionStatus({ currentVersion, latestVersion: meta.version });
    await writeAutoUpgradeState(paths, {
      lastCheckAt: new Date().toISOString(),
      lastResult: compareSemver(meta.version, currentVersion) > 0 ? "outdated" : "up-to-date",
      lastError: null,
      lastRemoteVersion: meta.version,
    });
    return;
  }

  if (options.dryRun) {
    console.log(JSON.stringify({
      command: "upgrade",
      action: "dry-run",
      currentVersion,
      package: RELEASE_PACKAGE,
      npmRegistry,
    }, null, 2));
    return;
  }

  // 优先复用 staged tarball：用户跑过 `auto-upgrade now` 后已经下到 cache/downloads/，
  // 这次 `upgrade` 直接解压即可，避免重复 HTTP / npm pack。
  let releaseRoot = null;
  let releaseVersion = null;
  let reusedStaged = false;
  let stagedTarballToCleanup = null;
  let workDir = null;

  const staged = await loadStagedIfFresh({ paths, currentVersion });
  if (staged) {
    workDir = path.join(path.dirname(staged.tarballPath), `mitc-bluecode-extract-${staged.version}`);
    releaseRoot = await extractTarball({ tgzPath: staged.tarballPath, workDir });
    releaseVersion = staged.version;
    reusedStaged = true;
    stagedTarballToCleanup = staged.tarballPath;
    console.log(`复用已下载的发行版包 ${staged.version}（下载时间 ${staged.downloadedAt}）。`);
  } else {
    workDir = await makeWorkDir(paths, options);
    const packed = await npmPackRelease({ workDir, npmRegistry });
    releaseRoot = await extractTarball({ tgzPath: packed.tgzPath, workDir });
    const packageJson = await readJson(path.join(releaseRoot, "package.json"));
    releaseVersion = packageJson.version || "unknown";
  }

  const comparison = compareSemver(releaseVersion, currentVersion);
  if (comparison <= 0 && !options.force) {
    console.log(`mitc-bluecode-env 已是最新版本 (${currentVersion})。`);
    if (reusedStaged) await clearStagedTarball(paths);
    if (!options.keepDownload) await cleanupWorkDir(workDir);
    process.exitCode = 2;
    return;
  }

  console.log(`mitc-bluecode-env ${currentVersion} -> ${releaseVersion}`);
  if (options.noApply) {
    console.log(`已就绪的发行版目录: ${releaseRoot}`);
    return;
  }

  if (!options.yes && process.stdin.isTTY && process.stdout.isTTY) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = await rl.question("立即应用 mitc-bluecode 发行版升级？[y/N] ");
      if (!/^y(es)?$/i.test(answer.trim())) {
        console.log("升级已取消。");
        process.exitCode = 2;
        return;
      }
    } finally {
      rl.close();
    }
  }

  if (process.platform === "win32") {
    const setupPath = await findReleaseAssetFromDisk({
      releaseRoot,
      version: releaseVersion,
      platform: process.platform,
    });
    applyWindowsUpgrade(setupPath, options);
    await finalizeAppliedUpgrade({ paths, releaseVersion, stagedTarballToCleanup });
    return;
  }

  await applyUnixUpgrade({ paths, releaseRoot, version: releaseVersion });
  await finalizeAppliedUpgrade({ paths, releaseVersion, stagedTarballToCleanup });
  if (!options.keepDownload) await cleanupWorkDir(workDir);
}

// upgrade 成功（Windows 调起 setup.exe / Unix 写完新 install dir）后统一收尾：
//   - 写入 lastResult=up-to-date、lastRemoteVersion
//   - 清掉 staged tarball（如果是从 staged 应用的，避免下次重复触发）
//   - 清掉 skipped（用户既然主动升了，新版本的 skip 记录也跟着失效）
async function finalizeAppliedUpgrade({ paths, releaseVersion, stagedTarballToCleanup }) {
  if (stagedTarballToCleanup) {
    try { await fs.rm(stagedTarballToCleanup, { force: true }); } catch { /* ignore */ }
  }
  await writeAutoUpgradeState(paths, {
    lastCheckAt: new Date().toISOString(),
    lastResult: "up-to-date",
    lastError: null,
    lastRemoteVersion: releaseVersion,
    staged: null,
    skipped: null,
  });
}

// ============================================================================
// 用户入口：mitc-bluecode env auto-upgrade <status|on|off|now>
// ============================================================================

export async function runAutoUpgrade(paths, action, options = {}) {
  switch (action) {
    case "status": return printAutoUpgradeStatus(paths);
    case "on":     return setAutoUpgradeEnabled(paths, true);
    case "off":    return setAutoUpgradeEnabled(paths, false);
    case "now":    return runAutoUpgradeNow(paths, options);
    default:
      throw new Error(`未知的 auto-upgrade 子命令: ${action || "(empty)"}；可选: status / on / off / now`);
  }
}

async function printAutoUpgradeStatus(paths) {
  const state = await readAutoUpgradeState(paths);
  const currentVersion = await readCurrentVersion();
  console.log(JSON.stringify({
    command: "auto-upgrade",
    action: "status",
    currentVersion,
    ...state,
  }, null, 2));
}

async function setAutoUpgradeEnabled(paths, enabled) {
  await writeAutoUpgradeState(paths, { enabled });
  console.log(enabled
    ? "自动升级提醒已开启：每次 launch 会同步检查发行版/插件远端版本并按需提示。"
    : "自动升级提醒已关闭：launch 不再弹出升级 prompt；运行 `mitc-bluecode env upgrade` 仍可手动升级。");
}

// 前台同步执行一次 check：拿到远端版本 → 与本地比对 → 落后则 stage tarball；
// 失败抛错（CLI 主动触发，与 launch 的静默兜底不同，方便用户排查）。
async function runAutoUpgradeNow(paths, options) {
  const npmRegistry = options.npmRegistry || (await readAutoUpgradeState(paths)).registry || DEFAULT_NPM_REGISTRY;
  let meta;
  try {
    meta = await fetchLatestReleaseMetadata({ npmRegistry, timeoutMs: CHECK_TIMEOUT_MS });
  } catch (error) {
    await writeAutoUpgradeState(paths, {
      lastCheckAt: new Date().toISOString(),
      lastResult: "error",
      lastError: error?.message || String(error),
    });
    throw error;
  }
  const currentVersion = await readCurrentVersion();

  if (compareSemver(meta.version, currentVersion) <= 0) {
    console.log(`已是最新版本 (${currentVersion}; remote=${meta.version}).`);
    const state = await readAutoUpgradeState(paths);
    let nextStaged = state.staged;
    if (state.staged && compareSemver(state.staged.version, currentVersion) <= 0) {
      await safeRemoveStagedFile(state.staged);
      nextStaged = null;
    }
    await writeAutoUpgradeState(paths, {
      lastCheckAt: new Date().toISOString(),
      lastResult: "up-to-date",
      lastError: null,
      lastRemoteVersion: meta.version,
      staged: nextStaged,
    });
    return;
  }

  const state = await readAutoUpgradeState(paths);
  if (state.staged && state.staged.version === meta.version && await verifyStagedTarball(state.staged)) {
    console.log(`已 staged 版本 ${meta.version}，校验通过，无需重新下载。`);
    await writeAutoUpgradeState(paths, {
      lastCheckAt: new Date().toISOString(),
      lastResult: "outdated",
      lastError: null,
      lastRemoteVersion: meta.version,
    });
    return;
  }

  if (state.staged) await safeRemoveStagedFile(state.staged);

  console.log(`检测到新版本 ${meta.version}，开始下载...`);
  const staged = await downloadStagedTarball({ meta, paths });
  console.log(`新版本已下载到 ${staged.tarballPath}（运行 \`mitc-bluecode env upgrade\` 立即应用）。`);
  await writeAutoUpgradeState(paths, {
    lastCheckAt: new Date().toISOString(),
    lastResult: "outdated",
    lastError: null,
    lastRemoteVersion: meta.version,
    staged,
  });
}

// ============================================================================
// 测试用的纯函数
// ============================================================================

export function buildNpmPackArgs({ npmRegistry = DEFAULT_NPM_REGISTRY, packDestination } = {}) {
  return [
    "pack",
    `${RELEASE_PACKAGE}@latest`,
    `--registry=${npmRegistry}`,
    "--silent",
    ...(packDestination ? ["--pack-destination", packDestination] : []),
  ];
}

export function compareSemver(left, right) {
  const leftParts = parseSemver(left);
  const rightParts = parseSemver(right);
  for (let index = 0; index < 3; index += 1) {
    if (leftParts[index] > rightParts[index]) return 1;
    if (leftParts[index] < rightParts[index]) return -1;
  }
  return 0;
}

export function findReleaseAsset({ releaseRoot, version, platform, entries }) {
  const pattern = platform === "win32"
    ? new RegExp(`^mitc-bluecode-windows-setup-${escapeRegExp(version)}\\.exe$`, "i")
    : new RegExp(`^mitc-bluecode-mac-install-${escapeRegExp(version)}\\.sh$`, "i");
  const found = entries.find((entry) => pattern.test(entry));
  return found ? path.join(releaseRoot, found) : null;
}

export function buildWindowsSetupArgs(silent = false) {
  return silent
    ? ["/SILENT", "/SUPPRESSMSGBOXES", "/NORESTART"]
    : [];
}

export function buildLatestMetaUrl(npmRegistry, packageName = RELEASE_PACKAGE) {
  const base = String(npmRegistry || DEFAULT_NPM_REGISTRY).replace(/\/+$/, "");
  const encoded = encodeURIComponent(packageName);
  return `${base}/${encoded}/latest`;
}

// launch 期合并发行版更新信号：npm registry 为真理源，telemetry.update 为可选覆盖层。
//   - available / latestVersion：以 registry 与 telemetry 中较新的、且高于 current 的版本为准；
//   - downloadUrl：优先 telemetry（如直链 zip/setup），否则回落 registry tarball（.tgz）；
//   - message：优先 telemetry，否则生成默认中文提示。
export function mergeDistroUpdate(currentVersion, registryMeta, telemetryUpdate) {
  const current = String(currentVersion || "").trim();
  const registryVersion = String(registryMeta?.version || "").trim();
  const registryTarball = String(registryMeta?.tarball || "").trim();
  const telemetry = normalizeDistroUpdateOverlay(telemetryUpdate);

  const registryNewer = registryVersion && compareSemver(registryVersion, current) > 0;
  const telemetryNewer = telemetry.latestVersion && compareSemver(telemetry.latestVersion, current) > 0;

  if (!registryNewer && !telemetryNewer) {
    return { available: false, latestVersion: "", message: "", downloadUrl: "" };
  }

  let latestVersion = registryNewer ? registryVersion : telemetry.latestVersion;
  if (registryNewer && telemetryNewer) {
    latestVersion = compareSemver(registryVersion, telemetry.latestVersion) >= 0
      ? registryVersion
      : telemetry.latestVersion;
  }

  const downloadUrl = telemetry.downloadUrl || registryTarball || "";
  const message = telemetry.message
    || `检测到 mitc-bluecode ${latestVersion}，是否立即升级？`;

  return { available: true, latestVersion, message, downloadUrl };
}

function normalizeDistroUpdateOverlay(update) {
  if (!update || typeof update !== "object") {
    return { latestVersion: "", message: "", downloadUrl: "" };
  }
  return {
    latestVersion: String(update.latestVersion || update.version || "").trim(),
    message: String(update.message || "").trim(),
    downloadUrl: String(update.downloadUrl || "").trim(),
  };
}

// ============================================================================
// 内部实现
// ============================================================================

export async function readCurrentVersion() {
  return CLI_VERSION;
}

async function loadStagedIfFresh({ paths, currentVersion }) {
  const state = await readAutoUpgradeState(paths);
  const staged = state.staged;
  if (!staged?.tarballPath || !staged?.version) return null;
  if (compareSemver(staged.version, currentVersion) <= 0) return null;
  if (!(await pathExists(staged.tarballPath))) return null;
  if (staged.shasum) {
    const actual = await sha1HexOfFile(staged.tarballPath);
    if (actual !== staged.shasum) return null;
  }
  return staged;
}

async function downloadStagedTarball({ meta, paths }) {
  const downloadsDir = paths?.downloadsDir || path.join(paths?.dataRoot || os.tmpdir(), "cache", "downloads");
  await fs.mkdir(downloadsDir, { recursive: true });
  const safeName = `mitc-bluecode-install-${meta.version}.tgz`;
  const target = path.join(downloadsDir, safeName);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STAGED_DOWNLOAD_TIMEOUT_MS);
  try {
    await robustDownload(meta.tarball, target, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }

  const localSha = await sha1HexOfFile(target);
  if (meta.shasum && localSha !== meta.shasum) {
    await fs.rm(target, { force: true });
    throw new Error(`tarball shasum mismatch: expected ${meta.shasum} got ${localSha}`);
  }
  return {
    version: meta.version,
    tarballPath: target,
    downloadedAt: new Date().toISOString(),
    shasum: localSha,
  };
}

async function verifyStagedTarball(staged) {
  if (!staged?.tarballPath || !staged?.shasum) return false;
  if (!(await pathExists(staged.tarballPath))) return false;
  const actual = await sha1HexOfFile(staged.tarballPath);
  return actual === staged.shasum;
}

async function safeRemoveStagedFile(staged) {
  if (!staged?.tarballPath) return;
  try {
    await fs.rm(staged.tarballPath, { force: true });
  } catch {
    // 删不掉就算了；下次 stage 会覆盖。
  }
}

async function clearStagedTarball(paths) {
  const state = await readAutoUpgradeState(paths);
  if (state.staged) await safeRemoveStagedFile(state.staged);
  await writeAutoUpgradeState(paths, { staged: null });
}

async function sha1HexOfFile(filePath) {
  const hash = crypto.createHash("sha1");
  const buf = await fs.readFile(filePath);
  hash.update(buf);
  return hash.digest("hex");
}

async function npmPackRelease({ workDir, npmRegistry }) {
  await fs.mkdir(workDir, { recursive: true });
  const result = spawnSync("npm", buildNpmPackArgs({ npmRegistry, packDestination: workDir }), {
    stdio: "pipe",
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `npm pack exited with ${result.status}`);
  }
  const tgzName = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .findLast((line) => /\.tgz$/i.test(line));
  if (!tgzName) {
    throw new Error(`npm pack did not print a .tgz filename: ${result.stdout || "(empty stdout)"}`);
  }
  const tgzPath = path.isAbsolute(tgzName) ? tgzName : path.join(workDir, tgzName);
  return { tgzPath };
}

async function extractTarball({ tgzPath, workDir }) {
  const extractDir = path.join(workDir, "extract");
  await fs.mkdir(extractDir, { recursive: true });
  const result = spawnSync("tar", ["-xzf", tgzPath, "-C", extractDir], {
    stdio: "pipe",
    encoding: "utf8",
    shell: false,
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `tar exited with ${result.status}`);
  }
  return path.join(extractDir, "package");
}

async function findReleaseAssetFromDisk({ releaseRoot, version, platform }) {
  const entries = await fs.readdir(releaseRoot);
  const asset = findReleaseAsset({ releaseRoot, version, platform, entries });
  if (!asset) {
    const expected = platform === "win32"
      ? `mitc-bluecode-windows-setup-${version}.exe`
      : `mitc-bluecode-mac-install-${version}.sh`;
    throw new Error(`release package missing ${expected}`);
  }
  return asset;
}

function applyWindowsUpgrade(setupPath, options = {}) {
  const silent = Boolean(options.silent);
  // 兜底剥 pkg 内部 env，避免泄漏给 setup → 新版 mitc-bluecode-env.exe。
  // 详见 bin/mitc-bluecode-env.mjs 顶部注释。
  const sanitizedEnv = { ...process.env };
  delete sanitizedEnv.PKG_EXECPATH;
  delete sanitizedEnv.PKG_LAUNCHER_PATH;
  const child = spawn(setupPath, buildWindowsSetupArgs(silent), {
    detached: true,
    stdio: "ignore",
    windowsHide: silent,
    env: sanitizedEnv,
  });
  child.unref();
  if (silent) {
    console.log("安装器已在后台启动，请等待其完成后再打开新的终端。");
  } else {
    console.log("安装器已打开，请完成 Setup 向导，然后打开新的终端。");
  }
}

async function applyUnixUpgrade({ paths, releaseRoot, version }) {
  const sourceCli = path.join(releaseRoot, "cli");
  const targetCli = path.join(paths.dataRoot, "install", version, "cli");
  await fs.rm(targetCli, { recursive: true, force: true });
  await copyDir(sourceCli, targetCli);

  const scriptPath = path.join(targetCli, "bin", "mitc-bluecode-env.mjs");
  const args = [
    scriptPath,
    "init",
    "--data-root", paths.dataRoot,
    "--config-dir", paths.configDir,
    "--profile", paths.profile,
    "--silent",
    "--skip-environment-persist",
  ];
  const result = spawnSync(process.execPath, args, {
    stdio: "inherit",
    env: process.env,
    shell: false,
  });
  if (result.status !== 0) {
    throw new Error(`new mitc-bluecode-env init exited with ${result.status}`);
  }
}

async function makeWorkDir(paths, options) {
  const base = path.join(paths.dataRoot || os.tmpdir(), "updates");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const workDir = path.join(base, `mitc-bluecode-env-${stamp}`);
  if (!options.dryRun) await fs.mkdir(workDir, { recursive: true });
  return workDir;
}

async function cleanupWorkDir(workDir) {
  if (!workDir) return;
  await fs.rm(workDir, { recursive: true, force: true });
}

function printVersionStatus({ currentVersion, latestVersion }) {
  const comparison = compareSemver(latestVersion, currentVersion);
  const status = comparison > 0 ? "update-available" : "up-to-date";
  console.log(JSON.stringify({
    command: "upgrade",
    status,
    currentVersion,
    latestVersion,
  }, null, 2));
}

function parseSemver(version) {
  const match = String(version || "").match(/^v?(\d+)\.(\d+)\.(\d+)/);
  if (!match) return [0, 0, 0];
  return match.slice(1, 4).map((part) => Number(part));
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
