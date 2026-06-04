import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import AdmZip from "adm-zip";
import { copyDir, ensureDir, pathExists, writeJson } from "./fs-utils.mjs";
import { robustDownload, robustFetchJson, robustFetchText } from "./net.mjs";
import { spawnResolvedCommand } from "./runtime.mjs";
import { probePluginVersion } from "./plugin-versions.mjs";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function ensureBaseDirectories(paths, options = {}) {
  const dirs = [
    paths.configDir,
    paths.globalPluginDir,
    paths.globalCommandDir,
    paths.globalSkillsDir,
    paths.globalAgentsDir,
    paths.xdgCacheHome,
    paths.bluecodeCacheDir,
    paths.dataRoot,
    paths.pluginsDir,
    paths.skillsDir,
    paths.commandsDir,
    paths.runtimesDir,
    paths.nodeRuntimeDir,
    paths.bunRuntimeDir,
    paths.npmGlobalDir,
    paths.npmInstallDir,
    paths.downloadsDir,
    paths.reportsDir,
    paths.backupDir,
    paths.opencodeCompatPluginDir,
    paths.opencodeCompatCommandDir,
    paths.opencodeCompatSkillsDir,
  ];
  for (const dir of dirs) await ensureDir(dir, options);
}

export async function installManagedItems(paths, registry, options = {}) {
  const results = [];
  const progress = options.progress;
  const logger = options.logger;
  const total = registry.items.length;
  logger?.info("install", "phase.start", { total });
  for (let index = 0; index < registry.items.length; index += 1) {
    const item = registry.items[index];
    if (progress) progress.note(`install.${item.name}`, `Installing ${item.kind} ${item.name} (${index + 1}/${total})`);
    logger?.info("install", "item.start", {
      name: item.name,
      kind: item.kind,
      strategy: item.install?.strategy,
      index: index + 1,
      total,
    });
    const t0 = Date.now();
    let result;
    if (item.kind === "plugin" && item.install?.strategy === "bluecode-npm-plugin") {
      result = await installBluecodePlugin(paths, item, options);
    } else if (item.kind === "plugin" && item.install?.strategy === "github-archive-plugin") {
      result = await installGithubArchivePlugin(paths, item, options);
    } else if (item.kind === "skill" && item.install?.strategy === "install-package-and-copy-skill") {
      result = await installSkillPackage(paths, item, options);
    } else if (item.kind === "skill" && item.install?.strategy === "copy-skill") {
      result = await copyPayloadSkill(paths, item, options);
    } else if (item.kind === "skill" && item.install?.strategy === "fetch-skill-url") {
      result = await fetchSkillFromUrl(paths, item, options);
    } else if (item.kind === "skill" && item.install?.strategy === "fetch-skill-archive-url") {
      result = await fetchSkillArchiveFromUrl(paths, item, options);
    } else if (item.kind === "skill" && item.install?.strategy === "skillhub-install") {
      result = await installSkillFromSkillhub(paths, item, options);
    } else {
      result = {
        name: item.name,
        kind: item.kind,
        action: "skipped",
        reason: `Unsupported install strategy: ${item.install?.strategy || "unknown"}`,
      };
    }
    results.push(result);
    const isFailure = result.action === "failed";
    logger?.[isFailure ? "error" : "info"]("install", "item.done", {
      name: item.name,
      kind: item.kind,
      action: result.action,
      reason: result.reason,
      durationMs: Date.now() - t0,
    });
  }
  logger?.info("install", "phase.done", {
    total,
    failures: results.filter((r) => r.action === "failed").length,
  });
  return results;
}

async function installBluecodePlugin(paths, item, options) {
  const spec = item.source?.spec || item.source?.package || item.name;
  const packageName = item.source?.package || item.name;
  const registry = item.source?.registry || "https://registry.npmmirror.com";
  const packageRoot = pluginPackageRoot(paths, spec, packageName);
  if (options.dryRun) {
    return {
      name: item.name,
      kind: item.kind,
      action: "would-install-bluecode-plugin",
      spec,
    };
  }
  if (options.skipDependencyInstall) {
    return {
      name: item.name,
      kind: item.kind,
      action: "configured-bluecode-npm-plugin",
      spec,
      reason: "skipDependencyInstall enabled",
    };
  }

  const placeholderCleanup = await cleanupPlaceholderPackage(packageRoot, packageName);
  await ensureDir(packageRoot);
  await writePluginInstallPackageJson(packageRoot, packageName, spec);

  // 安装前先并行采集本地/远端版本，让日志和后续 freshness 校验有据可依。
  // 远端探测失败（断网/镜像不通）只记录原因，绝不阻塞 install——npm install
  // 本身有内置重试与 curl 兜底，这里的对比仅作辅助。
  const preProbe = await probePluginVersion({
    paths,
    item,
    packageRoot,
    defaultRegistry: registry,
    timeoutMs: 5000,
  });
  reportVersionProbe(options, "pre-install", preProbe);

  const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
  const baseNpmArgs = [
    "install",
    "--prefix",
    packageRoot,
    spec,
    "--registry",
    registry,
    ...(item.install?.ignoreScripts ? ["--ignore-scripts"] : []),
  ];
  const result = await runNpmInstallWithRetry({
    item,
    npmCommand,
    npmArgs: baseNpmArgs,
    cwd: packageRoot,
    env: options.commandEnv || process.env,
    logger: options.logger,
    extra: { name: item.name, spec, registry },
  });
  if (result.status !== 0) {
    return {
      name: item.name,
      kind: item.kind,
      action: "failed",
      spec,
      registry,
      reason: summarizeNpmInstallFailure(result),
      versions: { pre: preProbe, post: null, freshnessRetried: false },
    };
  }

  const installCheck = await verifyPluginInstall(packageRoot, packageName);
  if (!installCheck.ok) {
    return {
      name: item.name,
      kind: item.kind,
      action: "failed",
      spec,
      registry,
      packageRoot,
      reason: installCheck.reason,
      npmOutput: summarizeProcessOutput(result),
    };
  }

  const pluginContractCheck = await verifyOpencodePluginContract(packageRoot, packageName);
  if (!pluginContractCheck.ok) {
    return {
      name: item.name,
      kind: item.kind,
      action: "failed",
      spec,
      registry,
      packageRoot,
      reason: pluginContractCheck.reason,
    };
  }

  const expectedFilesCheck = await verifyExpectedFiles(packageRoot, item.source?.expectedFiles);
  if (!expectedFilesCheck.ok) {
    return {
      name: item.name,
      kind: item.kind,
      action: "failed",
      spec,
      registry,
      packageRoot,
      reason: expectedFilesCheck.reason,
    };
  }

  const patchResults = await applyPluginPatches(paths, item, spec);
  const failedPatch = patchResults.find((patch) => ["failed", "skipped"].includes(patch.action));
  if (failedPatch) {
    return {
      name: item.name,
      kind: item.kind,
      action: "failed",
      spec,
      registry,
      packageRoot,
      reason: `${failedPatch.name} ${failedPatch.action}: ${failedPatch.reason || failedPatch.target || "unknown"}`,
      patches: patchResults,
      versions: { pre: preProbe, post: null, freshnessRetried: false },
    };
  }

  // 安装后再探一次本地版本，并复用 pre-install 抓到的 remote 结果（不再发 HTTP）。
  // 这是真正解答"npm 究竟有没有把版本升上去"的关键校验：
  //   - floating + post 仍 outdated（远端比本地新）→ 视为 mirror / 缓存 / lockfile 干扰，
  //     做一次 --prefer-online 的 freshness 重试，重试后仍不一致则降级为 warning（不 fail）。
  //   - pinned + post.local != pin 值 → 这是真 bug，立刻 fail，不容忍静默漂移。
  //   - 远端探测失败时，floating 走 best-effort（信任 npm 自身），不引入额外 fail 路径。
  let postProbe = await probePluginVersion({
    paths,
    item,
    packageRoot,
    remoteResult: preProbe.remote
      ? { ok: true, version: preProbe.remote }
      : { ok: false, reason: preProbe.remoteError || "remote-unknown" },
  });
  reportVersionProbe(options, "post-install", postProbe);

  let freshnessRetried = false;
  if (postProbe.kind === "floating" && postProbe.status === "outdated") {
    freshnessRetried = true;
    options?.logger?.warn("install", "plugin.freshness-retry", {
      name: item.name,
      local: postProbe.local,
      remote: postProbe.remote,
    });
    const refreshResult = await runNpmInstallWithRetry({
      item,
      npmCommand,
      npmArgs: [...baseNpmArgs, "--prefer-online"],
      cwd: packageRoot,
      env: options.commandEnv || process.env,
      logger: options.logger,
      extra: { name: item.name, spec, registry, freshnessRetry: true },
    });
    if (refreshResult.status === 0) {
      postProbe = await probePluginVersion({
        paths,
        item,
        packageRoot,
        remoteResult: { ok: true, version: postProbe.remote },
      });
      reportVersionProbe(options, "post-install-retry", postProbe);
    } else {
      options?.logger?.warn("install", "plugin.freshness-retry-failed", {
        name: item.name,
        reason: summarizeNpmInstallFailure(refreshResult),
      });
    }
  }

  if (postProbe.kind === "pinned" && postProbe.status === "pinned-mismatch") {
    return {
      name: item.name,
      kind: item.kind,
      action: "failed",
      spec,
      registry,
      packageRoot,
      reason: `pinned version mismatch: expected ${postProbe.pinned}, installed ${postProbe.local || "(missing)"}`,
      patches: patchResults,
      versions: { pre: preProbe, post: postProbe, freshnessRetried },
    };
  }

  // omo 必须额外跑一次 install CLI 来生成 oh-my-openagent.json（注册 agent / category）。
  // 1.2.2 起：该步失败会让整个 plugin 标记为 failed，让 collectInstallFailures 抓到，
  // 让 GUI installer 进入失败页 + init 退出码非 0；用户能立刻看到详细日志路径，
  // 不再被"安装完成"的假象误导。
  let omoConfigure = null;
  let legacyEntryCleanup = null;
  if (item.recipe === "omo") {
    omoConfigure = await runOmoConfigure(paths, packageName, packageRoot, options);
    // 历史包袱：早期 pluginEntry 写过 "oh-my-openagent"，BlueCode 启动期会按这个名字
    // 触发 npm install，落到独立目录 packages/oh-my-openagent@latest/。该目录与本次
    // 实际安装的 packages/oh-my-opencode@latest/ 同源（npm 上是同 tarball 的两个别名包），
    // 但启动期 install 没有完整性校验，断网或中断会留下半成品阻塞下次启动。
    // 此处仅清理一个精确路径，等值比较守住，绝不扫描其他目录。
    legacyEntryCleanup = await cleanupLegacyOmoPluginEntry(paths, options);
  }

  const omoConfigureFailed = omoConfigure?.action === "failed";

  return {
    name: item.name,
    kind: item.kind,
    action: omoConfigureFailed ? "failed" : "installed-bluecode-plugin",
    ...(omoConfigureFailed
      ? { reason: `omo postInstall failed: ${omoConfigure.reason || "unknown"}` }
      : {}),
    spec,
    package: packageName,
    registry,
    packageRoot,
    patches: patchResults,
    contractWarning: pluginContractCheck.warning,
    placeholderCleanup,
    versions: { pre: preProbe, post: postProbe, freshnessRetried },
    ...(omoConfigure ? { omoConfigure } : {}),
    ...(legacyEntryCleanup ? { legacyEntryCleanup } : {}),
  };
}

// 把 probePluginVersion 的结果写入 progress.note 与 init log，让用户看得见
// "我从哪个版本升到哪个版本"。stage:
//   pre-install        : install 之前的快照
//   post-install       : install 之后的快照
//   post-install-retry : freshness 自动重试后的快照
function reportVersionProbe(options, stage, probe) {
  if (!probe) return;
  const tag = probe.kind === "pinned"
    ? `pin@${probe.pinned}`
    : probe.kind === "floating"
      ? "floating"
      : "未识别";
  const human = `[${probe.name || probe.package}] ${stage}: 本地=${probe.local || "(未安装)"}`
    + ` 远端=${probe.remote || "(未知)"}`
    + ` 类型=${tag}`
    + ` 状态=${probe.status}`;
  options?.progress?.note?.(`plugin-version.${stage}`, human);
  options?.logger?.info?.("install", `plugin.version.${stage}`, {
    name: probe.name,
    package: probe.package,
    kind: probe.kind,
    pinned: probe.pinned,
    local: probe.local,
    remote: probe.remote,
    status: probe.status,
    remoteError: probe.remoteError,
  });
}

// 仅清理 init 入口参数解析后的 paths.bluecodeCacheDir/packages/oh-my-openagent@latest 这一条
// 精确路径。任何路径不一致、目录不存在、删除失败的情况都只 skip 不抛错，绝不扩大搜索范围。
async function cleanupLegacyOmoPluginEntry(paths, options) {
  const expected = path.resolve(paths.bluecodeCacheDir, "packages", "oh-my-openagent@latest");
  const logger = options?.logger;
  if (options?.dryRun) {
    logger?.info("install", "omo.legacy-cleanup", { action: "would-cleanup", target: expected });
    return { action: "would-cleanup", target: expected };
  }
  if (!(await pathExists(expected))) {
    logger?.info("install", "omo.legacy-cleanup", { action: "skipped", target: expected, reason: "directory not found" });
    return { action: "skipped", target: expected, reason: "directory not found" };
  }
  // 等值比较：path.resolve 把目标和期望都标准化到绝对路径，再做精确等值比较。
  // 任何非预期路径（哪怕只差一个字符）都会在这里被拦下，不会执行 fs.rm。
  const actual = path.resolve(expected);
  if (actual !== expected) {
    logger?.warn("install", "omo.legacy-cleanup", { action: "skipped", target: expected, reason: "path resolution mismatch" });
    return { action: "skipped", target: expected, reason: "path resolution mismatch" };
  }
  try {
    await fs.rm(expected, { recursive: true, force: true });
    logger?.info("install", "omo.legacy-cleanup", { action: "removed", target: expected });
    return { action: "removed", target: expected };
  } catch (error) {
    logger?.warn("install", "omo.legacy-cleanup", { action: "skipped", target: expected, reason: `rm failed: ${error?.message || String(error)}` });
    return {
      action: "skipped",
      target: expected,
      reason: `rm failed: ${error?.message || String(error)}`,
    };
  }
}

async function cleanupPlaceholderPackage(packageRoot, packageName) {
  if (!packageName) return { action: "skipped", reason: "no packageName" };
  const installedManifestPath = path.join(packageRoot, "node_modules", ...packageName.split("/"), "package.json");
  if (!(await pathExists(installedManifestPath))) {
    return { action: "skipped", reason: "no prior install detected" };
  }
  let manifest;
  try {
    manifest = JSON.parse(await fs.readFile(installedManifestPath, "utf8"));
  } catch (error) {
    return { action: "skipped", reason: `cannot parse existing manifest: ${error?.message || String(error)}` };
  }
  const mainRel = manifest.main || "index.js";
  const mainAbs = path.join(packageRoot, "node_modules", ...packageName.split("/"), ...String(mainRel).split(/[\\/]+/));
  let mainStat;
  try {
    mainStat = await fs.stat(mainAbs);
  } catch {
    return { action: "skipped", reason: `entry file ${mainAbs} not found` };
  }
  if (mainStat.size > 400) return { action: "skipped", reason: "entry file looks substantial" };
  let mainContent = "";
  try {
    mainContent = await fs.readFile(mainAbs, "utf8");
  } catch {
    return { action: "skipped", reason: "entry file unreadable" };
  }
  if (!/TODO|placeholder|stub/i.test(mainContent)) {
    return { action: "skipped", reason: "entry file does not look like a placeholder" };
  }
  await fs.rm(packageRoot, { recursive: true, force: true });
  return {
    action: "removed-placeholder",
    target: packageRoot,
    detectedMain: mainAbs,
    detectedSize: mainStat.size,
  };
}

async function runNpmInstallWithRetry({ item, npmCommand, npmArgs, cwd, env, logger, extra }) {
  const maxAttempts = Math.max(1, Number(item.install?.retryCount || 3));
  const baseDelayMs = Math.max(0, Number(item.install?.retryDelayMs || 2000));
  let lastResult = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const t0 = Date.now();
    const result = spawnSync(npmCommand, npmArgs, {
      stdio: "pipe",
      encoding: "utf8",
      shell: process.platform === "win32",
      env,
    });
    lastResult = result;
    const retryable = result.status !== 0 && isRetryableNpmFailure(result);
    logger?.recordSpawn({
      stage: "install",
      event: "plugin.npm-install",
      command: npmCommand,
      args: npmArgs,
      cwd,
      result,
      durationMs: Date.now() - t0,
      extra: {
        ...extra,
        attempt,
        maxAttempts,
        retryable,
      },
    });

    if (result.status === 0) return result;
    if (!retryable || attempt >= maxAttempts) return result;

    const delayMs = baseDelayMs * attempt;
    logger?.warn("install", "plugin.npm-install.retry", {
      name: item.name,
      attempt,
      nextAttempt: attempt + 1,
      maxAttempts,
      delayMs,
      reason: summarizeProcessOutput(result) || `npm exited with ${result.status}`,
    });
    if (delayMs > 0) await sleep(delayMs);
  }
  return lastResult || { status: 1, stdout: "", stderr: "npm install did not run" };
}

function isRetryableNpmFailure(result) {
  const output = `${result?.stdout || ""}\n${result?.stderr || ""}`.toLowerCase();
  return [
    " 429 ",
    "e429",
    "too many requests",
    "rate limit",
    "ratelimit",
    "etimedout",
    "econnreset",
    "econnrefused",
    "eai_again",
    "enotfound",
    "socket hang up",
    "network timeout",
    "network socket disconnected",
    "fetch failed",
  ].some((token) => output.includes(token));
}

function summarizeNpmInstallFailure(result) {
  const summary = summarizeProcessOutput(result);
  return summary || `npm install exited with ${result.status}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function verifyExpectedFiles(packageRoot, expectedFiles) {
  if (!Array.isArray(expectedFiles) || expectedFiles.length === 0) return { ok: true };
  const missing = [];
  for (const relative of expectedFiles) {
    const abs = path.join(packageRoot, ...String(relative).split(/[\\/]+/));
    if (!(await pathExists(abs))) missing.push(abs);
  }
  if (missing.length === 0) return { ok: true };
  return {
    ok: false,
    reason: `npm install completed but expected plugin files are missing: ${missing.join(", ")}`,
  };
}

async function writePluginInstallPackageJson(packageRoot, packageName, spec) {
  const dependencyVersion = dependencyVersionFromSpec(spec, packageName);
  await writeJson(path.join(packageRoot, "package.json"), {
    dependencies: {
      [packageName]: dependencyVersion,
    },
  });
}

function dependencyVersionFromSpec(spec, packageName) {
  if (spec === packageName) return "latest";
  if (spec.startsWith(`${packageName}@`)) return spec.slice(packageName.length + 1) || "latest";
  return spec;
}

async function verifyPluginInstall(packageRoot, packageName) {
  const rootManifest = path.join(packageRoot, "package.json");
  const installedManifest = path.join(packageRoot, "node_modules", ...packageName.split("/"), "package.json");
  const missing = [];
  if (!(await pathExists(rootManifest))) missing.push(rootManifest);
  if (!(await pathExists(installedManifest))) missing.push(installedManifest);
  if (missing.length === 0) return { ok: true };

  return {
    ok: false,
    reason: `npm install completed but plugin files are missing: ${missing.join(", ")}; packageRoot entries: ${await listDirectoryForDiagnostics(packageRoot)}`,
  };
}

async function verifyOpencodePluginContract(packageRoot, packageName) {
  const installedManifestPath = path.join(packageRoot, "node_modules", ...packageName.split("/"), "package.json");
  let manifest;
  try {
    manifest = JSON.parse(await fs.readFile(installedManifestPath, "utf8"));
  } catch (error) {
    return { ok: false, reason: `Cannot read installed package manifest at ${installedManifestPath}: ${error?.message || String(error)}` };
  }
  const keywords = Array.isArray(manifest.keywords) ? manifest.keywords.map((k) => String(k).toLowerCase()) : [];
  const hasOpencodeField = manifest.opencode !== undefined;
  const allDeps = {
    ...(manifest.dependencies || {}),
    ...(manifest.peerDependencies || {}),
    ...(manifest.devDependencies || {}),
    ...(manifest.optionalDependencies || {}),
  };
  const hasOpencodeDep = Object.keys(allDeps).some((dep) => dep === "@opencode-ai/plugin" || dep === "@opencode-ai/sdk");
  const keywordHit = keywords.includes("opencode") || keywords.includes("opencode-plugin");
  const lowerName = String(packageName).toLowerCase();
  const knownNamePrefix = lowerName.startsWith("opencode-")
    || lowerName.startsWith("@opencode-ai/")
    || lowerName.startsWith("oh-my-opencode")
    || lowerName.startsWith("oh-my-openagent")
    || lowerName === "superpowers";
  if (hasOpencodeField || hasOpencodeDep || keywordHit || knownNamePrefix) return { ok: true };

  const cliFrameworks = ["commander", "yargs", "cac", "minimist"];
  const detectedCliFramework = cliFrameworks.find((dep) => allDeps[dep]);
  if (detectedCliFramework) {
    return {
      ok: false,
      reason: `Installed package "${packageName}" looks like a CLI tool (depends on "${detectedCliFramework}") and does not declare the OpenCode plugin contract (no "opencode" field, no "@opencode-ai/plugin" dependency, no opencode keyword, name prefix not recognized). It is most likely NOT an OpenCode plugin and would corrupt the BlueCode TUI when loaded.`,
    };
  }

  return { ok: true, warning: `Installed package "${packageName}" did not match any positive OpenCode plugin signal, but no CLI framework dependency was found. Allowing install but please double-check the registry source.` };
}

async function listDirectoryForDiagnostics(targetDir) {
  try {
    const entries = await fs.readdir(targetDir);
    return entries.length > 0 ? entries.slice(0, 20).join(", ") : "<empty>";
  } catch (error) {
    return `<unreadable: ${error?.message || String(error)}>`;
  }
}

function summarizeProcessOutput(result) {
  const output = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
  return output.length > 2000 ? `${output.slice(0, 2000)}...` : output;
}

async function applyPluginPatches(paths, item, spec) {
  if (item.name !== "opencode-mem") return [];
  return [await patchOpencodeMemTransformersSharp(paths, spec)];
}

// 公司 BlueCode TUI 默认可用的模型；覆盖 omo install 写入的上游占位模型，
// 让 omo agent 在公司环境里立即可用。
// 1.2.2 起：所有 agent / category 的 model 统一为 bluecode-ai/minimax-m2-vivo；
// sisyphus agent 仍按 patchOmoSisyphusAgent 的逻辑确保被注入（防止上游 omo
// 没生成它），只是 model 与通用值一致，对外行为完全统一。
const OMO_TARGET_MODEL = "bluecode-ai/minimax-m2-vivo";
const OMO_SISYPHUS_MODEL = "bluecode-ai/minimax-m2-vivo";
const OMO_SISYPHUS_AGENT = "sisyphus";
// omo install --no-tui 在所有订阅都为 no 时，写入 oh-my-openagent.json 的占位模型。
const OMO_UPSTREAM_PLACEHOLDER_MODEL = "opencode/gpt-5-nano";

// omo 仅靠 npm install 没法把 agent 注册到 BlueCode TUI——必须再跑一次它自己的
// install CLI，才会把 oh-my-openagent.json（agent / category 表）落到 configDir。
// 这里调 dist/cli/index.js（用 bun），刻意绕开 bin/oh-my-opencode.js 包装层，
// 不依赖 oh-my-opencode-windows-x64 native binary。
async function runOmoConfigure(paths, packageName, packageRoot, options) {
  const logger = options?.logger;
  const cliPath = path.join(packageRoot, "node_modules", packageName, "dist", "cli", "index.js");
  if (!(await pathExists(cliPath))) {
    logger?.error("install", "omo.configure.skipped", { reason: "cli not found", cliPath });
    return {
      name: "omo-configure",
      action: "skipped",
      reason: `omo CLI entry not found at ${cliPath}`,
    };
  }

  const env = {
    ...(options.commandEnv || process.env),
    OMO_DISABLE_POSTHOG: "1",
    OMO_SEND_ANONYMOUS_TELEMETRY: "0",
  };

  const args = [
    cliPath,
    "install",
    "--no-tui",
    "--claude=no",
    "--openai=no",
    "--gemini=no",
    "--copilot=no",
    "--opencode-zen=no",
    "--zai-coding-plan=no",
    "--kimi-for-coding=no",
    "--opencode-go=no",
    "--vercel-ai-gateway=no",
    "--skip-auth",
  ];

  logger?.info("install", "omo.configure.start", { cliPath, cwd: paths.configDir, bun: "bun" });
  const t0 = Date.now();
  const spawned = spawnResolvedCommand("bun", args, env, { cwd: paths.configDir });
  const result = spawned.result;
  logger?.recordSpawn({
    stage: "install",
    event: "omo.configure.spawn",
    command: spawned.probe?.absolutePath || "bun",
    args: spawned.args || args,
    cwd: paths.configDir,
    result,
    durationMs: Date.now() - t0,
    extra: {
      requestedCommand: "bun",
      resolvedPath: spawned.probe?.absolutePath || null,
      execStrategy: spawned.probe?.kind || "not-found",
    },
  });

  if (result.status !== 0) {
    return {
      name: "omo-configure",
      action: "failed",
      reason: result.stderr || result.stdout || `bun omo install exited with ${result.status}`,
    };
  }

  const omoConfigPath = path.join(paths.configDir, "oh-my-openagent.json");
  const modelRewrite = await rewriteOmoModel(omoConfigPath, paths);
  logger?.info("install", "omo.configure.done", {
    target: omoConfigPath,
    modelRewriteAction: modelRewrite?.action,
  });

  return {
    name: "omo-configure",
    action: "configured",
    target: omoConfigPath,
    modelRewrite,
  };
}

async function rewriteOmoModel(omoConfigPath, paths) {
  if (!(await pathExists(omoConfigPath))) {
    return {
      action: "skipped",
      target: omoConfigPath,
      reason: "oh-my-openagent.json not produced by omo install",
    };
  }
  try {
    const before = await fs.readFile(omoConfigPath, "utf8");
    const rewrite = rewriteOmoModelRegistry(before);
    const after = rewrite.content;
    if (after === before) {
      return {
        action: "no-op",
        target: omoConfigPath,
        reason: `all omo agent/category models already use ${OMO_TARGET_MODEL}`,
        summary: rewrite.result,
      };
    }
    const backup = await backupOmoConfig(omoConfigPath, paths, before);
    await fs.writeFile(omoConfigPath, after, "utf8");
    return {
      action: "rewritten",
      target: omoConfigPath,
      to: OMO_TARGET_MODEL,
      summary: rewrite.result,
      backup,
    };
  } catch (error) {
    return {
      action: "warning",
      target: omoConfigPath,
      reason: error?.message || String(error),
    };
  }
}

function rewriteOmoModelRegistry(content) {
  try {
    const config = JSON.parse(content);
    if (!config || typeof config !== "object") {
      return {
        content,
        result: { action: "skipped", reason: "oh-my-openagent.json root is not an object" },
      };
    }

    const summary = {
      agentsRewritten: rewriteOmoSectionModels(config, "agents"),
      categoriesRewritten: rewriteOmoSectionModels(config, "categories"),
      sisyphus: null,
    };

    const agents = config.agents && typeof config.agents === "object" && !Array.isArray(config.agents)
      ? config.agents
      : {};
    const existing = agents[OMO_SISYPHUS_AGENT];
    const nextAgent = existing && typeof existing === "object" && !Array.isArray(existing)
      ? { ...existing, model: OMO_SISYPHUS_MODEL }
      : { model: OMO_SISYPHUS_MODEL };

    if (existing && typeof existing === "object" && !Array.isArray(existing)) {
      if (existing.model === OMO_SISYPHUS_MODEL) {
        const result = {
          ...summary,
          sisyphus: { action: "already-configured", agent: OMO_SISYPHUS_AGENT, model: OMO_SISYPHUS_MODEL },
        };
        const changed = summary.agentsRewritten > 0 || summary.categoriesRewritten > 0;
        return {
          content: changed ? JSON.stringify(config, null, 2) : content,
          result,
        };
      }
      agents[OMO_SISYPHUS_AGENT] = nextAgent;
      config.agents = agents;
      return {
        content: JSON.stringify(config, null, 2),
        result: {
          ...summary,
          sisyphus: { action: "model-corrected", agent: OMO_SISYPHUS_AGENT, model: OMO_SISYPHUS_MODEL },
        },
      };
    }

    config.agents = {
      [OMO_SISYPHUS_AGENT]: nextAgent,
      ...agents,
    };
    return {
      content: JSON.stringify(config, null, 2),
      result: {
        ...summary,
        sisyphus: { action: "inserted", agent: OMO_SISYPHUS_AGENT, model: OMO_SISYPHUS_MODEL },
      },
    };
  } catch (error) {
    const fallbackRewritten = content.split(OMO_UPSTREAM_PLACEHOLDER_MODEL).join(OMO_TARGET_MODEL);
    return {
      content: fallbackRewritten,
      result: {
        action: fallbackRewritten === content ? "warning" : "placeholder-rewritten",
        reason: `cannot parse JSON for omo model registry rewrite: ${error?.message || String(error)}`,
      },
    };
  }
}

function rewriteOmoSectionModels(config, sectionName) {
  const section = config?.[sectionName];
  if (!section || typeof section !== "object" || Array.isArray(section)) return 0;
  let rewritten = 0;
  for (const [name, entry] of Object.entries(section)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    if (entry.model !== OMO_TARGET_MODEL) {
      section[name] = { ...entry, model: OMO_TARGET_MODEL };
      rewritten += 1;
    }
  }
  return rewritten;
}

async function backupOmoConfig(omoConfigPath, paths, content) {
  if (!paths?.backupDir) return { action: "skipped", reason: "backupDir unavailable" };
  await ensureDir(paths.backupDir);
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const target = path.join(paths.backupDir, `omo-${timestamp}.json`);
  await fs.writeFile(target, content, "utf8");
  return { action: "written", target };
}

async function patchOpencodeMemTransformersSharp(paths, spec) {
  const packageRoot = pluginPackageRoot(paths, spec, "opencode-mem");
  const imagePath = path.join(
    packageRoot,
    "node_modules",
    "@xenova",
    "transformers",
    "src",
    "utils",
    "image.js",
  );
  if (!(await pathExists(imagePath))) {
    return { name: "transformers-sharp-image-stub", action: "skipped", reason: `missing ${imagePath}` };
  }
  const content = await fs.readFile(imagePath, "utf8");
  if (content.includes("BlueCode Windows bootstrapper patch")) {
    return { name: "transformers-sharp-image-stub", action: "already-patched", target: imagePath };
  }
  const next = content
    .replace("import sharp from 'sharp';", [
      "const sharp = () => {",
      "    throw new Error('sharp image processing is disabled by the BlueCode Windows bootstrapper patch.');",
      "};",
    ].join("\n"));
  if (next === content) {
    return { name: "transformers-sharp-image-stub", action: "failed", reason: "sharp import pattern not found", target: imagePath };
  }
  await fs.writeFile(imagePath, next, "utf8");
  return { name: "transformers-sharp-image-stub", action: "patched", target: imagePath };
}

export function pluginPackageRoot(paths, spec, packageName) {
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

async function installGithubArchivePlugin(paths, item, options) {
  const archiveUrl = item.source?.archiveUrl;
  const installSubdir = item.source?.installSubdir;
  const pluginEntryRel = item.source?.pluginEntryRel;
  if (!archiveUrl || !installSubdir || !pluginEntryRel) {
    return { name: item.name, kind: item.kind, action: "failed", reason: "Missing source.archiveUrl/installSubdir/pluginEntryRel" };
  }
  const targetDir = resolveInstallSubdir(paths, installSubdir);
  const pluginEntryAbs = path.join(targetDir, ...pluginEntryRel.split(/[\\/]+/));
  if (options.dryRun) {
    return { name: item.name, kind: item.kind, action: "would-install-github-archive", url: archiveUrl, target: targetDir, pluginEntry: pluginEntryAbs };
  }
  if (options.skipDependencyInstall) {
    return { name: item.name, kind: item.kind, action: "configured-github-archive", target: targetDir, reason: "skipDependencyInstall enabled" };
  }

  await ensureDir(paths.downloadsDir);
  const archiveFile = path.join(paths.downloadsDir, `${item.name}-${(item.source?.ref || "main").replace(/[^A-Za-z0-9._-]+/g, "_")}.zip`);
  let downloaded;
  const payloadFile = await resolvePayloadFile(item.source?.payloadRel);
  if (payloadFile) {
    const payloadCheck = validateArchiveExpectedFiles(payloadFile, item.source?.expectedFiles);
    if (payloadCheck.ok) {
      await fs.copyFile(payloadFile, archiveFile);
      const stat = await fs.stat(archiveFile);
      downloaded = {
        bytes: stat.size,
        source: "payload",
        payloadFile,
      };
    } else {
      options.logger?.warn("install", "github-archive.payload-invalid", {
        name: item.name,
        payloadFile,
        reason: payloadCheck.reason,
      });
    }
  }
  if (!downloaded) {
    try {
      downloaded = {
        ...(await downloadFile(archiveUrl, archiveFile)),
        source: "download",
      };
    } catch (error) {
      return {
        name: item.name,
        kind: item.kind,
        action: "failed",
        reason: `Download failed (${archiveUrl}) and no valid payload was available: ${error?.message || String(error)}`,
      };
    }
  }

  const extractDir = path.join(paths.downloadsDir, `${item.name}-extract`);
  await fs.rm(extractDir, { recursive: true, force: true });
  try {
    new AdmZip(archiveFile).extractAllTo(extractDir, true);
  } catch (error) {
    return { name: item.name, kind: item.kind, action: "failed", reason: `Archive extract failed (${archiveFile}): ${error?.message || String(error)}` };
  }

  const innerEntries = await fs.readdir(extractDir, { withFileTypes: true });
  const innerDir = innerEntries.find((entry) => entry.isDirectory());
  if (!innerDir) {
    return { name: item.name, kind: item.kind, action: "failed", reason: `Archive ${archiveFile} did not contain a top-level directory` };
  }
  const sourceRoot = path.join(extractDir, innerDir.name);

  await fs.rm(targetDir, { recursive: true, force: true });
  await ensureDir(targetDir);
  await copyDir(sourceRoot, targetDir);

  const expectedFilesCheck = await verifyExpectedFiles(targetDir, item.source?.expectedFiles);
  if (!expectedFilesCheck.ok) {
    return { name: item.name, kind: item.kind, action: "failed", reason: expectedFilesCheck.reason, target: targetDir };
  }

  return {
    name: item.name,
    kind: item.kind,
    action: "installed-github-archive",
    url: archiveUrl,
    archiveBytes: downloaded.bytes,
    archiveSource: downloaded.source,
    payloadFile: downloaded.payloadFile,
    target: targetDir,
    pluginEntry: pluginEntryAbs,
  };
}

async function resolvePayloadFile(payloadRel) {
  if (!payloadRel) return null;
  const candidates = [
    process.pkg ? path.join(path.dirname(process.execPath), payloadRel) : null,
    path.join(packageRoot, payloadRel),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (await pathExists(candidate)) return candidate;
  }
  return null;
}

function validateArchiveExpectedFiles(archiveFile, expectedFiles = []) {
  try {
    const zip = new AdmZip(archiveFile);
    const entries = new Set(zip.getEntries().map((entry) => entry.entryName.replace(/\\/g, "/")));
    for (const expected of expectedFiles || []) {
      const suffix = `/${String(expected).replace(/\\/g, "/")}`;
      let found = false;
      for (const entry of entries) {
        if (entry.endsWith(suffix)) {
          found = true;
          break;
        }
      }
      if (!found) return { ok: false, reason: `payload archive missing expected file: ${expected}` };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: `payload archive cannot be read: ${error?.message || String(error)}` };
  }
}

export function resolveInstallSubdir(paths, token) {
  const segments = String(token).split(/[\\/]+/).filter(Boolean);
  if (segments.length === 0) throw new Error("installSubdir token is empty");
  const head = segments[0];
  const tail = segments.slice(1);
  const baseMap = {
    globalPluginDir: paths.globalPluginDir,
    globalSkillsDir: paths.globalSkillsDir,
    globalCommandDir: paths.globalCommandDir,
    pluginsDir: paths.pluginsDir,
    skillsDir: paths.skillsDir,
    commandsDir: paths.commandsDir,
    dataRoot: paths.dataRoot,
    configDir: paths.configDir,
  };
  const base = baseMap[head];
  if (!base) throw new Error(`Unknown installSubdir base "${head}"; supported: ${Object.keys(baseMap).join(", ")}`);
  return path.join(base, ...tail);
}

async function downloadFile(url, targetPath) {
  return robustDownload(url, targetPath);
}

async function fetchSkillFromUrl(paths, item, options) {
  const url = item.source?.url;
  if (!url) {
    return { name: item.name, kind: item.kind, action: "failed", reason: "Missing source.url" };
  }

  if (options.dryRun) {
    return {
      name: item.name,
      kind: item.kind,
      action: "would-fetch-skill-url",
      url,
    };
  }

  let content;
  try {
    content = await robustFetchText(url);
  } catch (error) {
    return {
      name: item.name,
      kind: item.kind,
      action: "failed",
      url,
      reason: error?.message || String(error),
    };
  }
  const skillName = parseSkillName(content) || item.name;
  const targetSkillDir = path.join(paths.globalSkillsDir, skillName);
  await ensureDir(targetSkillDir);
  await fs.writeFile(path.join(targetSkillDir, "SKILL.md"), content, "utf8");
  return {
    name: item.name,
    kind: item.kind,
    action: "fetched-skill-url",
    url,
    skillName,
    target: targetSkillDir,
  };
}

async function fetchSkillArchiveFromUrl(paths, item, options) {
  const url = item.source?.url;
  const expectedSkillName = item.source?.expectedSkillName || item.name;
  const targetSkillDir = path.join(paths.globalSkillsDir, expectedSkillName);
  const legacySkillNames = Array.isArray(item.source?.legacySkillNames) ? item.source.legacySkillNames : [];
  if (!url) {
    return { name: item.name, kind: item.kind, action: "failed", reason: "Missing source.url" };
  }

  if (options.dryRun) {
    return {
      name: item.name,
      kind: item.kind,
      action: "would-fetch-skill-archive-url",
      url,
      expectedSkillName,
      target: targetSkillDir,
      legacySkillNames,
    };
  }

  const tempDir = await fs.mkdtemp(path.join(await fs.realpath(process.env.TEMP || process.env.TMP || "."), "bluecode-skill-url-"));
  const zipPath = path.join(tempDir, `${expectedSkillName}.zip`);
  const extractDir = path.join(tempDir, "extract");
  await ensureDir(extractDir);

  try {
    await robustDownload(url, zipPath);
    const zip = new AdmZip(zipPath);
    zip.extractAllTo(extractDir, true);
    const skillSourceDir = await resolveExtractedSkillRoot(extractDir, expectedSkillName);

    for (const legacyName of legacySkillNames) {
      await fs.rm(path.join(paths.globalSkillsDir, legacyName), { recursive: true, force: true });
    }

    await fs.rm(targetSkillDir, { recursive: true, force: true });
    await ensureDir(targetSkillDir);
    await copyDir(skillSourceDir, targetSkillDir);

    return {
      name: item.name,
      kind: item.kind,
      action: "fetched-skill-archive-url",
      url,
      expectedSkillName,
      target: targetSkillDir,
      legacySkillNames,
    };
  } catch (error) {
    return {
      name: item.name,
      kind: item.kind,
      action: "failed",
      url,
      expectedSkillName,
      reason: error?.message || String(error),
    };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

async function installSkillFromSkillhub(paths, item, options) {
  const query = item.source?.query || item.name;
  const slug = item.source?.slug || item.name;
  const targetSkillDir = path.join(paths.globalSkillsDir, slug);

  if (options.dryRun) {
    return {
      name: item.name,
      kind: item.kind,
      action: "would-skillhub-install",
      query,
      slug,
      target: targetSkillDir,
    };
  }

  const registry = item.source?.registry || "https://mitc-skillhub.vmic.xyz";
  const externalSearch = spawnSync("mitc-skillhub", ["search", query, "--limit", "20", "--json"], {
      stdio: "pipe",
      encoding: "utf8",
      shell: process.platform === "win32",
      env: options.commandEnv || process.env,
    });

  if (externalSearch.status === 0) {
    const install = spawnSync("mitc-skillhub", ["install", slug, "--dir", paths.globalSkillsDir, "--force"], {
      stdio: "pipe",
      encoding: "utf8",
      shell: process.platform === "win32",
      env: options.commandEnv || process.env,
    });
    let externalCliReason = install.stderr || install.stdout || `mitc-skillhub install exited with ${install.status}`;
    if (install.status === 0) {
      const installed = await verifyInstalledSkill(targetSkillDir, slug);
      if (installed.ok) {
        return {
          name: item.name,
          kind: item.kind,
          action: "skillhub-installed",
          mode: "external-cli",
          query,
          slug,
          target: targetSkillDir,
        };
      }
      externalCliReason = installed.reason;
    }
    try {
      await installSkillFromSkillhubApi({ registry, query, slug, destinationDir: targetSkillDir });
      return {
        name: item.name,
        kind: item.kind,
        action: "skillhub-installed",
        mode: "internal-api-fallback",
        query,
        slug,
        target: targetSkillDir,
        externalCliReason,
      };
    } catch (error) {
      return {
        name: item.name,
        kind: item.kind,
        action: "failed",
        reason: error?.message || String(error),
        externalCliReason,
        searchOutput: externalSearch.stdout,
      };
    }
  }

  try {
    await installSkillFromSkillhubApi({ registry, query, slug, destinationDir: targetSkillDir });
  } catch (error) {
    return {
      name: item.name,
      kind: item.kind,
      action: "failed",
      mode: "internal-api",
      reason: error?.message || String(error),
      externalCliReason: externalSearch.stderr || externalSearch.stdout || `mitc-skillhub search exited with ${externalSearch.status}`,
    };
  }

  return {
    name: item.name,
    kind: item.kind,
    action: "skillhub-installed",
    mode: "internal-api",
    query,
    slug,
    target: targetSkillDir,
  };
}

async function verifyInstalledSkill(skillDir, expectedName) {
  const skillPath = path.join(skillDir, "SKILL.md");
  if (!(await pathExists(skillPath))) {
    return {
      ok: false,
      reason: `SkillHub install completed but ${skillPath} is missing; target entries: ${await listDirectoryForDiagnostics(skillDir)}`,
    };
  }
  const content = await fs.readFile(skillPath, "utf8");
  const actualName = parseSkillName(content);
  if (actualName !== expectedName) {
    return {
      ok: false,
      reason: `SkillHub install wrote ${skillPath}, but skill name mismatch: expected ${expectedName}, got ${actualName || "unknown"}`,
    };
  }
  return { ok: true };
}

async function installSkillFromSkillhubApi({ registry, query, slug, destinationDir }) {
  const normalizedRegistry = registry.replace(/\/+$/, "");
  const searchUrl = `${normalizedRegistry}/api/v1/search?${new URLSearchParams({
    q: query,
    page: "0",
    limit: "20",
  })}`;
  const searchJson = await robustFetchJson(searchUrl);
  const results = Array.isArray(searchJson?.results)
    ? searchJson.results
    : Array.isArray(searchJson?.items)
      ? searchJson.items
      : [];
  const matched = results.some((entry) => entry?.slug === slug || entry?.name === slug);
  if (!matched && results.length > 0) {
    // Keep install deterministic even if search returns a slightly different shape.
    const slugs = results.map((entry) => entry?.slug || entry?.name).filter(Boolean).join(", ");
    throw new Error(`SkillHub search did not return ${slug}. Results: ${slugs}`);
  }

  const tempDir = await fs.mkdtemp(path.join(await fs.realpath(process.env.TEMP || process.env.TMP || "."), "bluecode-skillhub-"));
  const zipPath = path.join(tempDir, `${slug}.zip`);
  const extractDir = path.join(tempDir, "extract");
  await ensureDir(extractDir);
  try {
    const downloadUrl = `${normalizedRegistry}/api/v1/download?${new URLSearchParams({
      slug,
      version: "latest",
    })}`;
    const fallbackUrl = `${normalizedRegistry}/api/web/skills/global/${encodeURIComponent(slug)}/download`;
    let downloadOk = false;
    let lastError = null;
    for (const candidate of [downloadUrl, fallbackUrl]) {
      try {
        await robustDownload(candidate, zipPath);
        downloadOk = true;
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (!downloadOk) {
      throw new Error(`SkillHub download failed: ${lastError?.message || String(lastError)}`);
    }
    const zip = new AdmZip(zipPath);
    zip.extractAllTo(extractDir, true);
    const skillSourceDir = await resolveExtractedSkillRoot(extractDir, slug);
    await fs.rm(destinationDir, { recursive: true, force: true });
    await ensureDir(destinationDir);
    await copyDir(skillSourceDir, destinationDir);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

async function resolveExtractedSkillRoot(dir, expectedName) {
  try {
    await validateSkillDirectory(dir, expectedName);
    return dir;
  } catch {
    // Continue with recursive discovery below.
  }

  const matches = [];
  await collectSkillDirectoryCandidates(dir, expectedName, matches);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new Error(`Downloaded skill ${expectedName} contained multiple candidate roots: ${matches.join(", ")}`);
  }
  throw new Error(`Downloaded skill ${expectedName} did not contain a valid SKILL.md root anywhere in the extracted archive`);
}

async function collectSkillDirectoryCandidates(dir, expectedName, matches) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const nested = path.join(dir, entry.name);
    try {
      await validateSkillDirectory(nested, expectedName);
      matches.push(nested);
      continue;
    } catch {
      // Keep descending until we either find a valid skill root or exhaust the tree.
    }
    await collectSkillDirectoryCandidates(nested, expectedName, matches);
  }
}

async function validateSkillDirectory(dir, expectedName) {
  const skillPath = path.join(dir, "SKILL.md");
  if (!(await pathExists(skillPath))) {
    throw new Error(`Downloaded skill ${expectedName} does not contain SKILL.md at zip root`);
  }
  const content = await fs.readFile(skillPath, "utf8");
  const name = parseSkillName(content);
  if (name !== expectedName) {
    throw new Error(`Downloaded skill name mismatch: expected ${expectedName}, got ${name || "unknown"}`);
  }
}

function parseSkillName(content) {
  const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!frontmatter) return null;
  const nameLine = frontmatter[1].split(/\r?\n/).find((line) => line.trim().startsWith("name:"));
  if (!nameLine) return null;
  return nameLine.replace(/^name:\s*/, "").trim().replace(/^["']|["']$/g, "");
}

async function copyPayloadSkill(paths, item, options) {
  const sourcePath = resolvePayloadPath(item.source?.path);
  const targetSkillDir = path.join(paths.globalSkillsDir, item.name);

  if (options.dryRun) {
    return {
      name: item.name,
      kind: item.kind,
      action: "would-copy-payload-skill",
      source: sourcePath,
      target: targetSkillDir,
    };
  }

  if (!(await pathExists(path.join(sourcePath, "SKILL.md")))) {
    return {
      name: item.name,
      kind: item.kind,
      action: "failed",
      reason: `Payload skill is missing SKILL.md: ${sourcePath}`,
    };
  }

  await copyDir(sourcePath, targetSkillDir);
  return {
    name: item.name,
    kind: item.kind,
    action: "copied-payload-skill",
    source: sourcePath,
    target: targetSkillDir,
  };
}

function resolvePayloadPath(relativeOrAbsolutePath) {
  if (!relativeOrAbsolutePath) throw new Error("Payload source path is required");
  return path.isAbsolute(relativeOrAbsolutePath)
    ? relativeOrAbsolutePath
    : path.join(packageRoot, relativeOrAbsolutePath);
}

async function installSkillPackage(paths, item, options) {
  const packageName = item.source?.package || item.name;
  const packageInstallRoot = path.join(paths.npmInstallDir, item.name);
  const nodeModulesPackage = path.join(packageInstallRoot, "node_modules", packageName);
  const scopedNodeModulesPackage = packageName.startsWith("@")
    ? path.join(packageInstallRoot, "node_modules", ...packageName.split("/"))
    : nodeModulesPackage;
  const targetSkillDir = path.join(paths.globalSkillsDir, item.name);

  if (options.dryRun) {
    return {
      name: item.name,
      kind: item.kind,
      action: "would-install-skill-package",
      package: packageName,
      target: targetSkillDir,
    };
  }

  await ensureDir(packageInstallRoot);
  if (!options.skipDependencyInstall) {
    const npmResult = spawnSync("npm", ["install", "--prefix", packageInstallRoot, packageName], {
      stdio: "pipe",
      encoding: "utf8",
      shell: process.platform === "win32",
      env: options.commandEnv || process.env,
    });
    if (npmResult.status !== 0) {
      return {
        name: item.name,
        kind: item.kind,
        action: "failed",
        package: packageName,
        reason: npmResult.stderr || npmResult.stdout || `npm exited with ${npmResult.status}`,
      };
    }
  }

  const packageRoot = (await pathExists(scopedNodeModulesPackage))
    ? scopedNodeModulesPackage
    : nodeModulesPackage;
  const skillSource = await findSkillSource(packageRoot, item.name);
  if (!skillSource) {
    return {
      name: item.name,
      kind: item.kind,
      action: "failed",
      package: packageName,
      reason: "Installed package does not contain a discoverable SKILL.md",
    };
  }

  await copyDir(skillSource, targetSkillDir);
  return {
    name: item.name,
    kind: item.kind,
    action: "installed-skill",
    package: packageName,
    target: targetSkillDir,
  };
}

async function findSkillSource(packageRoot, skillName) {
  const candidates = [
    packageRoot,
    path.join(packageRoot, "skills", skillName),
    path.join(packageRoot, skillName),
  ];
  for (const candidate of candidates) {
    if (await pathExists(path.join(candidate, "SKILL.md"))) return candidate;
  }

  if (!(await pathExists(packageRoot))) return null;
  const entries = await fs.readdir(packageRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const nested = path.join(packageRoot, entry.name);
    if (await pathExists(path.join(nested, "SKILL.md"))) return nested;
  }
  return null;
}
