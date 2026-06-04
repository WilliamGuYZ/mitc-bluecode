import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import AdmZip from "adm-zip";
import { ensureDir, writeJson } from "./fs-utils.mjs";
import { robustFetchText, robustDownload } from "./net.mjs";
import { captureSnapshot } from "./snapshot.mjs";
import { buildSandboxUserPolicySbpl } from "./sandbox-policy.mjs";

const NODE_SHASUMS_URL = "https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt";
const BUN_WINDOWS_ZIP_URL = "https://github.com/oven-sh/bun/releases/latest/download/bun-windows-x64.zip";
const BLUECODE_NPM_PACKAGE = "bluecode-ai";
const BLUECODE_NPM_REGISTRY = "https://npm.vmic.xyz";

export async function ensureRuntimeDependencies(paths, options = {}) {
  const logger = options.logger || createSilentLogger();
  if (options.skipDependencyInstall) {
    logger.info("runtime", "skip", { reason: "skipDependencyInstall enabled" });
    return { skipped: true, reason: "skipDependencyInstall enabled", env: buildManagedEnv(paths, options.commandEnv) };
  }
  if (options.dryRun) {
    logger.info("runtime", "skip", { reason: "dry-run" });
    return { skipped: true, reason: "dry-run", env: buildManagedEnv(paths, options.commandEnv) };
  }

  await ensureDir(paths.runtimesDir);
  await ensureDir(paths.downloadsDir);
  await ensureDir(paths.npmGlobalDir);

  const results = [];
  const progress = options.progress;
  let env = buildManagedEnv(paths, options.commandEnv);
  logger.info("runtime", "start", {
    nodeDir: paths.nodeRuntimeDir,
    bunDir: paths.bunRuntimeDir,
    npmGlobalDir: paths.npmGlobalDir,
  });

  // Snapshot the user's pre-install HKCU\Environment state before we mutate
  // anything. First-write-wins: if a snapshot already exists from a previous
  // init, we leave it untouched so rollback/uninstall always restore the
  // *true* original state.
  if (progress) progress.note("runtime.snapshot", "Capturing pre-install environment snapshot");
  try {
    const snapshotResult = await captureSnapshot(paths, { bluecodeEnvVersion: options.bluecodeEnvVersion });
    results.push({ name: "pre-install-snapshot", ...snapshotResult });
    logger.info("runtime", "snapshot", { action: snapshotResult.action || "captured", target: snapshotResult.target });
  } catch (e) {
    results.push({ name: "pre-install-snapshot", action: "failed", reason: e.message });
    logger.error("runtime", "snapshot.failed", { reason: e.message });
  }

  if (progress) progress.note("runtime.node", "Checking Node.js runtime");
  const nodeOk = commandOk("node", ["--version"], env, logger, "runtime", "node.check");
  const npmOk = commandOk("npm", ["--version"], env, logger, "runtime", "npm.check");
  if (!nodeOk || !npmOk) {
    if (process.platform !== "win32") {
      const missing = [nodeOk ? null : "node", npmOk ? null : "npm"].filter(Boolean).join(" and ");
      throw new Error(`${missing} must be available on PATH for macOS/Linux CLI installs. Install standard Node.js 20+ with npm, then re-run init.`);
    }
    const managedNodeBinDir = findExistingExecutableDir(paths.nodeRuntimeDir, platformExecutableNames("node"));
    if (managedNodeBinDir) {
      results.push({ name: "node", action: "already-managed", target: managedNodeBinDir, reason: "managed Node runtime exists; skipping re-download" });
      results.push({ name: "npm", action: "already-managed", target: managedNodeBinDir });
      logger.info("runtime", "node.already-managed", { target: managedNodeBinDir });
    } else {
      if (progress) progress.note("runtime.node", "Downloading Node.js v22 LTS runtime");
      const nodeResult = await installNodeRuntime(paths, logger);
      results.push(nodeResult);
      env = buildManagedEnv(paths, options.commandEnv);
    }
  } else {
    results.push({ name: "node", action: "already-available" });
    results.push({ name: "npm", action: "already-available" });
    logger.info("runtime", "node.already-available", {});
  }

  if (progress) progress.note("runtime.bun", "Checking Bun runtime");
  const bunOk = commandOk("bun", ["--version"], env, logger, "runtime", "bun.check");
  if (!bunOk) {
    const managedBunBinDir = findExistingExecutableDir(paths.bunRuntimeDir, platformExecutableNames("bun"));
    if (managedBunBinDir) {
      results.push({ name: "bun", action: "already-managed", target: managedBunBinDir, reason: "managed Bun runtime exists; skipping re-download" });
      logger.info("runtime", "bun.already-managed", { target: managedBunBinDir });
    } else {
      if (progress) progress.note("runtime.bun", "Downloading Bun runtime");
      const bunResult = await installBunRuntime(paths, env, logger);
      results.push(bunResult);
      env = buildManagedEnv(paths, options.commandEnv);
    }
  } else {
    results.push({ name: "bun", action: "already-available" });
    logger.info("runtime", "bun.already-available", {});
  }

  if (progress) progress.note("runtime.bluecode", "Checking BlueCode CLI");
  const bluecodeOk = commandOk("bluecode", ["--version"], env, logger, "runtime", "bluecode.check");
  let bluecodeNativeBinDir = null;
  if (!bluecodeOk) {
    const managedBluecode = managedBluecodeCommandPath(paths);
    if (isUsableManagedCommand(managedBluecode)) {
      results.push({ name: "bluecode", action: "already-managed", target: managedBluecode, reason: "managed BlueCode launcher exists; skipping re-install" });
      logger.info("runtime", "bluecode.already-managed", { target: managedBluecode });
    } else {
      if (progress) progress.note("runtime.bluecode", "Installing BlueCode CLI from enterprise registry");
      results.push(installBluecode(paths, env, logger));
      env = buildManagedEnv(paths, options.commandEnv);
    }
  } else {
    results.push({ name: "bluecode", action: "already-available" });
    logger.info("runtime", "bluecode.already-available", {});
    // 把命中的原生 bluecode 所在目录固化到 env 文件 / launcher，避免依赖
    // 用户 .bashrc 里手写的 PATH 注入；resolveExecutableProbe 已自动拒绝
    // /mnt/c 等 Windows 挂载路径与 .exe/.cmd/.bat 后缀。
    if (process.platform !== "win32") {
      const probe = resolveExecutableProbe("bluecode", env);
      if (probe?.absolutePath) {
        const candidate = path.dirname(probe.absolutePath);
        if (!managedPathEntries(paths).includes(candidate)) {
          bluecodeNativeBinDir = candidate;
          env = buildManagedEnv(paths, options.commandEnv, [candidate]);
          logger.info("runtime", "bluecode.native-bin-dir.captured", { target: candidate });
        }
      }
    }
  }
  if (progress) progress.note("runtime.cache", "Warming BlueCode plugin cache");
  results.push(warmBluecodeCache(env, logger));
  if (progress) progress.note("runtime.shim", "Installing path-shims (mitc-bluecode)");
  results.push(installPathShims(paths, logger, {
    extraPathEntries: bluecodeNativeBinDir ? [bluecodeNativeBinDir] : [],
  }));

  await writeJson(path.join(paths.runtimesDir, "runtime-state.json"), {
    updatedAt: new Date().toISOString(),
    nodeDir: paths.nodeRuntimeDir,
    bunDir: paths.bunRuntimeDir,
    npmGlobalDir: paths.npmGlobalDir,
    bluecodePackage: BLUECODE_NPM_PACKAGE,
    bluecodeRegistry: BLUECODE_NPM_REGISTRY,
  });
  logger.info("runtime", "state.written", { path: path.join(paths.runtimesDir, "runtime-state.json") });

  const persistedEnvironment = options.skipEnvironmentPersist
    ? { name: "user-environment", action: "skipped", reason: "skipEnvironmentPersist enabled" }
    : persistUserEnvironment(paths, env, logger, {
      persistShellProfile: Boolean(options.persistShellProfile),
      extraPathEntries: bluecodeNativeBinDir ? [bluecodeNativeBinDir] : [],
    });
  results.push(persistedEnvironment);

  if (process.platform === "win32") {
    results.push(writeRollbackShortcut(paths, logger));
  }

  logger.info("runtime", "done", {
    items: results.length,
    failures: results.filter((r) => r.action === "failed").length,
  });
  return { skipped: false, results, env };
}

// Drop a one-line CMD script next to the manifest so users can roll back
// without having to remember the full mitc-bluecode-env.exe path.
function writeRollbackShortcut(paths, logger) {
  try {
    const exePath = process.execPath; // resolves to mitc-bluecode-env.exe under pkg
    const lines = [
      "@echo off",
      'rem BlueCode 集成环境 - rollback shortcut',
      'rem Equivalent to: mitc-bluecode-env.exe rollback --confirm',
      `"${exePath}" rollback --config-dir "${paths.configDir}" --data-root "${paths.dataRoot}" --confirm %*`,
      "exit /b %ERRORLEVEL%",
    ];
    const target = path.join(paths.dataRoot, "rollback.cmd");
    fsSync.writeFileSync(target, lines.join("\r\n"), "utf8");
    logger?.info("runtime", "rollback-shortcut.written", { target });
    return { name: "rollback-shortcut", action: "written", target };
  } catch (e) {
    logger?.error("runtime", "rollback-shortcut.failed", { reason: e.message });
    return { name: "rollback-shortcut", action: "failed", reason: e.message };
  }
}

// 不强制依赖 logger：调用方没传时退化成空操作，绝不引发 NPE。所有内部函数
// 都使用 `logger?.method(...)` 风格，单一 createSilentLogger 兜底防御。
function createSilentLogger() {
  const noop = () => {};
  return {
    info: noop,
    warn: noop,
    error: noop,
    fatal: noop,
    note: noop,
    timer: () => () => 0,
    recordSpawn: noop,
    recordSection: noop,
    flush: noop,
    close: noop,
    isSummaryOnly: () => false,
  };
}

export function buildManagedEnv(paths, baseEnv = process.env, extraPathEntries = []) {
  const additions = managedPathEntries(paths);
  const extras = Array.isArray(extraPathEntries)
    ? extraPathEntries.filter(Boolean).filter((entry) => !additions.includes(entry))
    : [];
  const pathName = process.platform === "win32" ? "Path" : "PATH";
  const currentPath = baseEnv[pathName] || baseEnv.PATH || "";
  const windowsHome = resolveWindowsHomeForEnv(baseEnv);
  return {
    ...baseEnv,
    [pathName]: [...additions, ...extras, currentPath].filter(Boolean).join(path.delimiter),
    PATH: [...additions, ...extras, currentPath].filter(Boolean).join(path.delimiter),
    ...(windowsHome ? { HOME: windowsHome } : {}),
    npm_config_prefix: paths.npmGlobalDir,
    npm_config_registry: BLUECODE_NPM_REGISTRY,
    XDG_CONFIG_HOME: path.dirname(paths.configDir),
    XDG_CACHE_HOME: paths.xdgCacheHome,
    OPENCODE_CONFIG_DIR: paths.configDir,
    BLUECODE_CONFIG_DIR: paths.configDir,
    BLUECODE_CONFIG: paths.configPath,
    BLUECODE_ENV_HOME: paths.dataRoot,
  };
}

function warmBluecodeCache(env, logger) {
  const t0 = Date.now();
  const spawned = spawnResolvedCommand("bluecode", ["--version"], env);
  const result = spawned.result;
  logger?.recordSpawn({
    stage: "runtime",
    event: "bluecode.warmCache",
    command: spawned.command,
    args: spawned.args,
    result,
    durationMs: Date.now() - t0,
    extra: spawned.probe
      ? { requestedCommand: "bluecode", resolvedPath: spawned.probe.absolutePath, execStrategy: spawned.probe.kind }
      : { requestedCommand: "bluecode", resolvedPath: null, execStrategy: "not-found" },
  });
  if (result.status !== 0) {
    return {
      name: "bluecode-cache",
      action: "failed",
      reason: result.stderr || result.stdout || `bluecode --version exited with ${result.status}`,
    };
  }
  return {
    name: "bluecode-cache",
    action: "warmed",
    version: (result.stdout || result.stderr || "").trim(),
  };
}

function commandOk(command, args, env, logger, stage, event) {
  // 根因修复（v1.2.2 hotfix）：
  // 同时存在两个独立 bug：
  //   1) shell=true + cwd 在含 mitc-bluecode-env.exe 的目录下时，cmd.exe 的命令解析会
  //      把 `node --version` 误路由到当前可执行文件，pkg 把 --version 当作模块入口，
  //      触发 "Cannot find module '--version'" 假失败；
  //   2) shell=false 时，Node 18.20.2 / 20.12.2 起的安全策略（CVE-2024-27980）
  //      对 .cmd / .bat 文件强制要求 shell:true，否则直接 EINVAL，导致
  //      npm.cmd / bluecode.cmd 探测全部失败。
  // 解决：完全自己解析 PATH+PATHEXT 拿到绝对路径；.exe 走 spawnSync(shell:false)；
  // .cmd / .bat 显式用 cmd.exe /d /s /c <abs> ... 包装，绕开 cwd 污染并满足
  // Node 安全策略。
  const t0 = Date.now();
  const spawned = spawnResolvedCommand(command, args, env);
  if (!spawned.probe) {
    logger?.recordSpawn({
      stage: stage || "runtime",
      event: event || "commandOk",
      command,
      args,
      // 构造一个"未找到"的伪 result，让 recordSpawn 走统一格式（status / stdout / stderr 都为空）。
      result: { status: -1, stdout: "", stderr: "" },
      durationMs: 0,
      levelOverride: "warn",
      extra: {
        requestedCommand: command,
        resolvedPath: null,
        execStrategy: "not-found",
      },
    });
    return false;
  }

  logger?.recordSpawn({
    stage: stage || "runtime",
    event: event || "commandOk",
    command: spawned.probe.absolutePath,
    args,
    result: spawned.result,
    durationMs: Date.now() - t0,
    levelOverride: spawned.result.status === 0 ? "info" : "warn",
    extra: {
      requestedCommand: command,
      resolvedPath: spawned.probe.absolutePath,
      execStrategy: spawned.probe.kind,
    },
  });
  return spawned.result.status === 0;
}

// 在指定 env 的 PATH 中按顺序查找命令的绝对路径。
// Windows 上：把逻辑命令名展开成 .exe / .cmd / .bat 候选，按 PATH 顺序查文件，
// 命中则返回。区分 shell-script (.cmd/.bat) 与 exe，分别用不同执行策略。
// 非 Windows：也必须自己解析 PATH，拒绝 WSL 暴露进来的 Windows 路径或 .exe/.cmd/.bat。
export function resolveExecutableProbe(command, env = process.env) {
  if (process.platform !== "win32") {
    return resolveUnixExecutableProbe(command, env);
  }
  if (!command) return null;

  const cmdString = String(command);
  const hasExtension = /\.(exe|cmd|bat|com)$/i.test(cmdString);
  const candidates = hasExtension
    ? [cmdString]
    // 顺序 .exe → .cmd → .bat：保留对原生 .exe 的优先级（如 bun.exe），
    // 同时让 npm/bluecode 这种典型 shim 通过 .cmd 命中。
    : [`${cmdString}.exe`, `${cmdString}.cmd`, `${cmdString}.bat`];

  const pathString = (env && (env.Path || env.PATH))
    || process.env.Path
    || process.env.PATH
    || "";
  // PATH 中允许带引号包裹（如 "C:\Program Files\..."），统一去掉两侧引号。
  const pathDirs = pathString
    .split(";")
    .map((entry) => entry.trim().replace(/^"|"$/g, ""))
    .filter(Boolean);

  // 命令名带绝对路径（极少见，但要兼容外部直接给 abs 的情况）。
  if (path.isAbsolute(cmdString)) {
    if (fileExistsSafe(cmdString)) {
      return classifyProbe(cmdString);
    }
    return null;
  }

  for (const dir of pathDirs) {
    for (const name of candidates) {
      const abs = path.join(dir, name);
      if (fileExistsSafe(abs)) return classifyProbe(abs);
    }
  }
  return null;
}

function resolveUnixExecutableProbe(command, env = process.env) {
  if (!command) return null;
  const commandString = String(command);
  if (path.isAbsolute(commandString)) {
    return isUsableUnixExecutable(commandString)
      ? { kind: "exe", absolutePath: commandString, shell: null }
      : null;
  }

  const pathString = (env && (env.PATH || env.Path)) || process.env.PATH || "";
  const pathDirs = pathString
    .split(path.delimiter)
    .map((entry) => entry.trim().replace(/^"|"$/g, ""))
    .filter(Boolean);
  for (const dir of pathDirs) {
    const absolutePath = path.join(dir, commandString);
    if (isUsableUnixExecutable(absolutePath)) {
      return { kind: "exe", absolutePath, shell: null };
    }
  }
  return null;
}

function classifyProbe(absolutePath) {
  const ext = path.extname(absolutePath).toLowerCase();
  const isShellScript = ext === ".cmd" || ext === ".bat";
  return {
    kind: isShellScript ? "shell-script" : "exe",
    absolutePath,
    shell: isShellScript ? resolveCmdShellPath() : null,
  };
}

function resolveCmdShellPath() {
  // ComSpec 通常是 cmd.exe 的绝对路径；极端环境 fallback 到 SYSTEMROOT 推算。
  return process.env.ComSpec
    || path.join(process.env.SystemRoot || "C:\\Windows", "System32", "cmd.exe");
}

function fileExistsSafe(target) {
  try {
    return fsSync.statSync(target).isFile();
  } catch {
    return false;
  }
}

export function spawnResolvedCommand(command, args, env, options = {}) {
  const probe = resolveExecutableProbe(command, env);
  if (!probe) {
    return {
      probe: null,
      command,
      args,
      result: { status: -1, stdout: "", stderr: `${command} not found or not native for ${process.platform}` },
    };
  }
  const spawnFile = probe.kind === "shell-script" ? `"${probe.absolutePath}"` : probe.absolutePath;
  const spawnArgs = args;
  const result = spawnSync(spawnFile, spawnArgs, {
    stdio: "pipe",
    encoding: "utf8",
    shell: probe.kind === "shell-script",
    env,
    cwd: options.cwd,
  });
  return { probe, command: spawnFile, args: spawnArgs, result };
}

function isUsableUnixExecutable(target) {
  if (process.platform === "win32") return fileExistsSafe(target);
  try {
    const stat = fsSync.statSync(target);
    if (!stat.isFile()) return false;
    if (isWindowsMountedPath(target)) return false;
    if (hasWindowsExecutableExtension(target)) return false;
    const realPath = fsSync.realpathSync(target);
    if (isWindowsMountedPath(realPath)) return false;
    if (hasWindowsExecutableExtension(realPath)) return false;
    fsSync.accessSync(target, fsSync.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function isWindowsMountedPath(target) {
  return /^\/mnt\/[a-zA-Z]\//.test(path.resolve(target))
    || /^\/cygdrive\/[a-zA-Z]\//.test(path.resolve(target));
}

function hasWindowsExecutableExtension(target) {
  return /\.(exe|cmd|bat|com)$/i.test(path.basename(target));
}

async function installNodeRuntime(paths, logger) {
  if (process.platform !== "win32") {
    throw new Error("Managed Node.js download is only supported by the Windows installer. macOS/Linux CLI users must install Node.js 20+ with npm first.");
  }
  logger?.info("runtime", "node.install.start", { source: NODE_SHASUMS_URL });
  const shasums = await fetchText(NODE_SHASUMS_URL);
  const match = shasums.match(/^[a-f0-9]{64}\s+(node-v[\d.]+-win-x64\.zip)$/m);
  if (!match) throw new Error("Could not resolve latest Node.js Windows x64 zip");
  const filename = match[1];
  const version = filename.match(/node-(v[\d.]+)-/)?.[1] || "latest-v22.x";
  const url = `https://nodejs.org/dist/latest-v22.x/${filename}`;
  const zipPath = path.join(paths.downloadsDir, filename);

  await downloadFile(url, zipPath);
  await fs.rm(paths.nodeRuntimeDir, { recursive: true, force: true });
  await ensureDir(paths.nodeRuntimeDir);
  new AdmZip(zipPath).extractAllTo(paths.nodeRuntimeDir, true);

  logger?.info("runtime", "node.install.done", { version, target: paths.nodeRuntimeDir });
  return { name: "node", action: "downloaded-runtime", version, source: url, target: paths.nodeRuntimeDir };
}

async function installBunRuntime(paths, env, logger) {
  if (process.platform !== "win32") {
    return installBunWithNpm(paths, env, logger, null);
  }
  const zipPath = path.join(paths.downloadsDir, "bun-windows-x64.zip");
  logger?.info("runtime", "bun.install.start", { primarySource: BUN_WINDOWS_ZIP_URL });
  try {
    await downloadFile(BUN_WINDOWS_ZIP_URL, zipPath);
    await fs.rm(paths.bunRuntimeDir, { recursive: true, force: true });
    await ensureDir(paths.bunRuntimeDir);
    new AdmZip(zipPath).extractAllTo(paths.bunRuntimeDir, true);
    logger?.info("runtime", "bun.install.done", { target: paths.bunRuntimeDir, source: BUN_WINDOWS_ZIP_URL });
    return { name: "bun", action: "downloaded-runtime", source: BUN_WINDOWS_ZIP_URL, target: paths.bunRuntimeDir };
  } catch (error) {
    logger?.warn("runtime", "bun.install.primary-failed", { reason: error?.message || String(error) });
    return installBunWithNpm(paths, env, logger, error);
  }
}

function installBunWithNpm(paths, env, logger, fallbackError) {
  const args = ["install", "-g", "bun", "--registry", "https://registry.npmmirror.com", "--prefix", paths.npmGlobalDir];
  const t0 = Date.now();
  const spawned = spawnResolvedCommand(process.platform === "win32" ? "npm.cmd" : "npm", args, env);
  const result = spawned.result;
  logger?.recordSpawn({
    stage: "runtime",
    event: fallbackError ? "bun.install.npm-fallback" : "bun.install.npm",
    command: spawned.command,
    args: spawned.args,
    result,
    durationMs: Date.now() - t0,
    extra: spawned.probe
      ? { requestedCommand: "npm", resolvedPath: spawned.probe.absolutePath, execStrategy: spawned.probe.kind }
      : { requestedCommand: "npm", resolvedPath: null, execStrategy: "not-found" },
  });
  if (result.status === 0) {
    return {
      name: "bun",
      action: "npm-installed-runtime",
      source: "https://registry.npmmirror.com/bun",
      target: paths.npmGlobalDir,
      fallbackReason: fallbackError ? fallbackError?.message || String(fallbackError) : undefined,
    };
  }
  return {
    name: "bun",
    action: "failed",
    source: fallbackError ? BUN_WINDOWS_ZIP_URL : "https://registry.npmmirror.com/bun",
    reason: fallbackError
      ? `${fallbackError?.message || String(fallbackError)}; npm fallback: ${result.stderr || result.stdout || result.status}`
      : result.stderr || result.stdout || `npm exited with ${result.status}`,
  };
}

function installBluecode(paths, env, logger) {
  const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
  const args = ["install", "-g", BLUECODE_NPM_PACKAGE, "--registry", BLUECODE_NPM_REGISTRY, "--prefix", paths.npmGlobalDir];
  const t0 = Date.now();
  const spawned = spawnResolvedCommand(npmCommand, args, env);
  const result = spawned.result;
  logger?.recordSpawn({
    stage: "runtime",
    event: "bluecode.install",
    command: spawned.command,
    args: spawned.args,
    result,
    durationMs: Date.now() - t0,
    extra: spawned.probe
      ? { requestedCommand: "npm", resolvedPath: spawned.probe.absolutePath, execStrategy: spawned.probe.kind }
      : { requestedCommand: "npm", resolvedPath: null, execStrategy: "not-found" },
  });
  if (result.status !== 0) {
    return {
      name: "bluecode",
      action: "failed",
      package: BLUECODE_NPM_PACKAGE,
      registry: BLUECODE_NPM_REGISTRY,
      reason: result.stderr || result.stdout || `npm exited with ${result.status}`,
    };
  }
  return {
    name: "bluecode",
    action: "npm-installed",
    package: BLUECODE_NPM_PACKAGE,
    registry: BLUECODE_NPM_REGISTRY,
    target: paths.npmGlobalDir,
  };
}

function persistUserEnvironment(paths, env, logger, options = {}) {
  if (process.platform !== "win32") {
    return writeUnixEnvironmentFile(paths, env, logger, options);
  }

  const pathEntries = managedPathEntries(paths);
  const existingUserPath = readUserEnvironmentValue("Path");
  const nextUserPath = appendPathEntries(existingUserPath, pathEntries);
  const existingUserHome = readUserEnvironmentValue("HOME");
  const fallbackHome = resolveWindowsUserProfile(env);
  const variables = {
    XDG_CONFIG_HOME: path.dirname(paths.configDir),
    XDG_CACHE_HOME: paths.xdgCacheHome,
    OPENCODE_CONFIG_DIR: paths.configDir,
    BLUECODE_CONFIG_DIR: paths.configDir,
    BLUECODE_ENV_HOME: paths.dataRoot,
    Path: nextUserPath,
  };
  const homeStatus = existingUserHome.trim()
    ? { action: "preserved", value: existingUserHome }
    : fallbackHome
      ? { action: "set", value: fallbackHome }
      : { action: "skipped", reason: "USERPROFILE is not available" };
  if (homeStatus.action === "set") {
    variables.HOME = homeStatus.value;
    logger?.info("runtime", "home.env.missing.set", { variable: "HOME", source: "USERPROFILE" });
  } else if (homeStatus.action === "preserved") {
    logger?.info("runtime", "home.env.exists.preserved", { variable: "HOME" });
  } else {
    logger?.warn("runtime", "home.env.missing.skipped", { variable: "HOME", reason: homeStatus.reason });
  }
  // default profile：5 个用户级变量走 first-write-wins（与 HOME 现行策略对齐）。
  // 因为 default 模式的 configDir/dataRoot 本就是 BlueCode 的标准位置，用户若早已为
  // 自己的工作流（比如 dotfiles 管理）设置过这些变量，强行覆盖会破坏其约定。
  // Path 与 HOME 不在 first-write-wins 范围内：Path 永远要追加 mitc 路径，HOME 单独处理。
  // isolated profile 仍然无条件覆盖（mitc 全程托管路径，必须强制锚定）。
  const honorExistingValue = paths.profile === "default";
  const FIRST_WRITE_WINS_KEYS = new Set([
    "XDG_CONFIG_HOME",
    "XDG_CACHE_HOME",
    "OPENCODE_CONFIG_DIR",
    "BLUECODE_CONFIG_DIR",
    "BLUECODE_ENV_HOME",
  ]);
  const failures = [];
  const writtenVariables = [];
  const preservedVariables = [];
  for (const [name, value] of Object.entries(variables)) {
    if (honorExistingValue && FIRST_WRITE_WINS_KEYS.has(name)) {
      const existing = readUserEnvironmentValue(name);
      if (existing && existing.trim()) {
        preservedVariables.push(name);
        logger?.info("runtime", "user-env.first-write-wins.preserved", {
          variable: name,
          profile: paths.profile,
        });
        continue;
      }
    }
    const t0 = Date.now();
    const result = spawnSync("reg", ["add", "HKCU\\Environment", "/v", name, "/t", "REG_EXPAND_SZ", "/d", value, "/f"], {
      stdio: "pipe",
      encoding: "utf8",
      shell: false,
      env,
    });
    // 不打印 value 字符串本身：Path / XDG_* 都是确定可推导的值；reg add 的
    // 返回 stdout/stderr 仍按 recordSpawn 默认规则保留。
    logger?.recordSpawn({
      stage: "runtime",
      event: "user-environment.reg-add",
      command: "reg",
      args: ["add", "HKCU\\Environment", "/v", name, "/t", "REG_EXPAND_SZ", "/d", "<value>", "/f"],
      result,
      durationMs: Date.now() - t0,
      extra: { variable: name },
    });
    if (result.status !== 0) {
      failures.push(`${name}: ${result.stderr || result.stdout || result.status}`);
    } else {
      writtenVariables.push(name);
    }
  }

  broadcastEnvironmentChange(logger);

  const baseResult = {
    name: "user-environment",
    installProfile: paths.profile,
    variables: writtenVariables,
    preservedVariables,
    home: redactHomeStatus(homeStatus),
  };
  return failures.length === 0
    ? { ...baseResult, action: "persisted" }
    : { ...baseResult, action: "failed", reason: failures.join("; ") };
}

export function buildWindowsMitcBluecodeCmdShim({
  paths,
  managedPaths,
  launcher,
  installProfile = paths.profile || "isolated",
}) {
  return [
    `@echo off`,
    `setlocal`,
    managedPaths ? `set "PATH=${managedPaths};%PATH%"` : null,
    `if not defined HOME if defined USERPROFILE set "HOME=%USERPROFILE%"`,
    `set "XDG_CONFIG_HOME=${path.dirname(paths.configDir)}"`,
    `set "XDG_CACHE_HOME=${paths.xdgCacheHome}"`,
    `set "OPENCODE_CONFIG_DIR=${paths.configDir}"`,
    `set "BLUECODE_CONFIG_DIR=${paths.configDir}"`,
    `set "BLUECODE_CONFIG=${paths.configPath}"`,
    `set "BLUECODE_ENV_HOME=${paths.dataRoot}"`,
    `set "MITC_BLUECODE_PROFILE=${installProfile}"`,
    `if /I "%~1"=="env" (`,
    `  shift /1`,
    `  call ${launcher.cmd} %*`,
    `) else (`,
    `  call ${launcher.cmd} launch -- %*`,
    `)`,
    `endlocal`,
  ].filter(Boolean).join("\r\n");
}

export function buildWindowsMitcBluecodePsShim({
  paths,
  managedPaths,
  launcher,
  installProfile = paths.profile || "isolated",
}) {
  return [
    `$ErrorActionPreference = "Stop"`,
    managedPaths ? `$env:Path = "${escapePowerShellString(managedPaths)};$env:Path"` : null,
    `if (-not $env:HOME -and $env:USERPROFILE) { $env:HOME = $env:USERPROFILE }`,
    `$env:XDG_CONFIG_HOME = "${escapePowerShellString(path.dirname(paths.configDir))}"`,
    `$env:XDG_CACHE_HOME = "${escapePowerShellString(paths.xdgCacheHome)}"`,
    `$env:OPENCODE_CONFIG_DIR = "${escapePowerShellString(paths.configDir)}"`,
    `$env:BLUECODE_CONFIG_DIR = "${escapePowerShellString(paths.configDir)}"`,
    `$env:BLUECODE_CONFIG = "${escapePowerShellString(paths.configPath)}"`,
    `$env:BLUECODE_ENV_HOME = "${escapePowerShellString(paths.dataRoot)}"`,
    `$env:MITC_BLUECODE_PROFILE = "${escapePowerShellString(installProfile)}"`,
    `if ($args.Count -gt 0 -and $args[0] -eq "env") {`,
    `  $mitcArgs = @($args | Select-Object -Skip 1)`,
    `  & ${launcher.ps1} @mitcArgs`,
    `} else {`,
    `  & ${launcher.ps1} "launch" "--" @args`,
    `}`,
    `exit $LASTEXITCODE`,
  ].filter(Boolean).join("\r\n");
}

function installPathShims(paths, logger, options = {}) {
  if (process.platform !== "win32") return installUnixLauncher(paths, logger, options);
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const windowsAppsDir = path.join(localAppData, "Microsoft", "WindowsApps");

  try { fsSync.mkdirSync(windowsAppsDir, { recursive: true }); } catch {}

  // Allow PowerShell to run local .ps1 scripts
  spawnSync("powershell", [
    "-NoProfile", "-NonInteractive", "-Command",
    "Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser -Force",
  ], { stdio: "pipe", encoding: "utf8", shell: false });

  const managedPaths = managedPathEntries(paths).join(";");
  const managedBluecode = path.join(paths.npmGlobalDir, "bluecode.cmd");
  const fallbackBluecode = pathExistsSync(managedBluecode)
    ? null
    : resolveCommandPath("bluecode.cmd", process.env, [paths.npmGlobalDir]);
  const bluecodeCommand = pathExistsSync(managedBluecode)
    ? managedBluecode
    : fallbackBluecode;
  const launcher = resolveBluecodeEnvLauncher();

  if (!bluecodeCommand) {
    return {
      name: "path-shim",
      action: "failed",
      reason: `BlueCode launcher not found at ${managedBluecode} and no system bluecode.cmd fallback is available`,
    };
  }

  // shim 写入的 MITC_BLUECODE_PROFILE 是 v1.3.0 后续 hotfix：
  // 否则用户在 Windows 上选了非平台默认的 profile（比如 default）后，从 shim
  // 启动 launch 进程时 paths.mjs 会重新走 getDefaultProfile() 兜底，平台默认
  // (Windows -> isolated) 会"吃掉"用户实际安装的 default 模式。
  const installProfile = paths.profile || "isolated";
  const shimContent = buildWindowsMitcBluecodeCmdShim({
    paths,
    managedPaths,
    launcher,
    installProfile,
  });
  const psShimContent = buildWindowsMitcBluecodePsShim({
    paths,
    managedPaths,
    launcher,
    installProfile,
  });

  const shimPath = path.join(windowsAppsDir, "mitc-bluecode.cmd");
  const psShimPath = path.join(windowsAppsDir, "mitc-bluecode.ps1");
  // Sweep legacy shims (older builds named the launcher `bluecode-test.*`) so
  // that upgraders never end up with two diverging shim names on PATH.
  for (const legacy of ["bluecode-test.cmd", "bluecode-test.ps1"]) {
    try { fsSync.unlinkSync(path.join(windowsAppsDir, legacy)); } catch { /* not present */ }
  }
  try {
    fsSync.writeFileSync(shimPath, shimContent, "utf8");
    fsSync.writeFileSync(psShimPath, psShimContent, "utf8");
    logger?.info("runtime", "path-shim.installed", { target: shimPath, powerShellTarget: psShimPath });
    return { name: "path-shim", action: "installed", target: shimPath, powerShellTarget: psShimPath };
  } catch (e) {
    logger?.error("runtime", "path-shim.failed", { reason: e.message });
    return { name: "path-shim", action: "failed", reason: e.message };
  }
}

function installUnixLauncher(paths, logger, options = {}) {
  const binDir = path.join(paths.dataRoot, "bin");
  const launcherPath = path.join(binDir, "mitc-bluecode");
  const adminPath = path.join(binDir, "mitc-bluecode-env");
  const scriptPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "mitc-bluecode-env.mjs");
  const managedEntries = managedPathEntries(paths);
  const extraEntries = Array.isArray(options.extraPathEntries)
    ? options.extraPathEntries.filter(Boolean).filter((entry) => !managedEntries.includes(entry))
    : [];
  const pathEntries = [...managedEntries, ...extraEntries];
  // 公用前缀：注入托管 PATH + XDG/BLUECODE 环境变量。两个 shim 仅在最后 exec 行不同：
  //   mitc-bluecode      → 默认 exec node mitc-bluecode-env.mjs launch -- "$@"
  //                        若首参为 env，则执行管理 CLI：mitc-bluecode env doctor
  //   mitc-bluecode-env  → exec node mitc-bluecode-env.mjs "$@"             (管理 CLI: doctor/uninstall/...)
  // launcher 写入的 MITC_BLUECODE_PROFILE 是 v1.3.0 后续 hotfix：
  // 在 macOS / Linux 上若用户选了 isolated（白名单工号），从这里启动的
  // launch / 管理 CLI 进程必须读到正确 profile，否则 paths.mjs 会按平台默认
  // (macOS/Linux -> default) 解析路径，把 isolated install 误当成 default。
  const installProfile = paths.profile || "isolated";
  const header = [
    "#!/usr/bin/env sh",
    "set -eu",
    `export PATH="${shellEscape(pathEntries.join(path.delimiter))}${pathEntries.length ? path.delimiter : ""}$PATH"`,
    `export XDG_CONFIG_HOME="${shellEscape(path.dirname(paths.configDir))}"`,
    `export XDG_CACHE_HOME="${shellEscape(paths.xdgCacheHome)}"`,
    `export OPENCODE_CONFIG_DIR="${shellEscape(paths.configDir)}"`,
    `export BLUECODE_CONFIG_DIR="${shellEscape(paths.configDir)}"`,
    `export BLUECODE_CONFIG="${shellEscape(paths.configPath)}"`,
    `export BLUECODE_ENV_HOME="${shellEscape(paths.dataRoot)}"`,
    `export MITC_BLUECODE_PROFILE="${shellEscape(installProfile)}"`,
  ];
  // mac launcher: sandbox-exec wrapper by default (BLUECODE_SANDBOX=off to opt out)
  // admin launcher: NEVER sandboxed — it has to write /usr/local/bin symlinks,
  // ~/.zshrc on persist, system reg/registry, etc.
  // enableMacSandbox=false 时完全跳过 sandbox，launcher 不含 sandbox-exec 逻辑。
  let sandboxProfile = null;
  const enableSandbox = options.enableMacSandbox !== false;
  if (process.platform === "darwin" && enableSandbox) {
    sandboxProfile = installSandboxProfile(paths, logger);
  }
  const useSandboxLauncher = process.platform === "darwin" && enableSandbox;
  const launcherLines = useSandboxLauncher
    ? [
      ...header,
      ...buildMacSandboxedLauncherTail(paths, scriptPath),
    ]
    : buildUnixMitcBluecodeLauncherLines({
      header,
      scriptPath,
      nodePath: paths.profile === "default" ? "node" : process.execPath,
    });
  const adminLines = [
    ...header,
    `exec "${shellEscape(paths.profile === "default" ? "node" : process.execPath)}" "${shellEscape(scriptPath)}" "$@"`,
    "",
  ];
  try {
    fsSync.mkdirSync(binDir, { recursive: true });
    fsSync.writeFileSync(launcherPath, launcherLines.join("\n"), { encoding: "utf8", mode: 0o755 });
    fsSync.chmodSync(launcherPath, 0o755);
    fsSync.writeFileSync(adminPath, adminLines.join("\n"), { encoding: "utf8", mode: 0o755 });
    fsSync.chmodSync(adminPath, 0o755);
    logger?.info("runtime", "unix-launcher.installed", { target: launcherPath, adminTarget: adminPath });
    return {
      name: "path-shim",
      action: "installed",
      target: launcherPath,
      adminTarget: adminPath,
      kind: "unix-launcher",
      ...(sandboxProfile ? { sandboxProfile } : {}),
    };
  } catch (e) {
    logger?.error("runtime", "unix-launcher.failed", { reason: e.message });
    return { name: "path-shim", action: "failed", reason: e.message };
  }
}

export function buildUnixMitcBluecodeLauncherLines({ header, scriptPath, nodePath }) {
  const nodeBin = shellEscape(nodePath);
  const script = shellEscape(scriptPath);
  return [
    ...header,
    'if [ "${1:-}" = "env" ]; then',
    `  shift`,
    `  exec "${nodeBin}" "${script}" "$@"`,
    `fi`,
    `exec "${nodeBin}" "${script}" launch -- "$@"`,
    "",
  ];
}

// macOS-only: build the tail of the user launcher (mitc-bluecode).
// Respects BLUECODE_SANDBOX env var:
//   on (default)   -> exec via /usr/bin/sandbox-exec with our SBPL profile
//   off            -> exec directly, no sandbox-exec call
//   debug          -> same as on, plus a one-line stderr hint pointing at
//                     `log stream` so the user can tail kernel deny logs
// If /usr/bin/sandbox-exec is missing or the profile file is absent (e.g.
// the user deleted it), we fall through to the unsandboxed exec so the user
// never gets stuck unable to launch BlueCode.
function buildMacSandboxedLauncherTail(paths, scriptPath) {
  const profilePath = sandboxProfileTargetPath(paths);
  const nodeBin = shellEscape(paths.profile === "default" ? "node" : process.execPath);
  const script = shellEscape(scriptPath);
  const profile = shellEscape(profilePath);
  return [
    'if [ "${1:-}" = "env" ]; then',
    `  shift`,
    `  exec "${nodeBin}" "${script}" "$@"`,
    `fi`,
    `BLUECODE_SANDBOX_PROFILE="${profile}"`,
    `BLUECODE_SANDBOX_MODE="\${BLUECODE_SANDBOX:-on}"`,
    `if [ "$BLUECODE_SANDBOX_MODE" = "off" ] || [ ! -x /usr/bin/sandbox-exec ] || [ ! -f "$BLUECODE_SANDBOX_PROFILE" ]; then`,
    `  exec "${nodeBin}" "${script}" launch -- "$@"`,
    `fi`,
    `if [ "$BLUECODE_SANDBOX_MODE" = "debug" ]; then`,
    `  printf '%s\\n' "[mitc-bluecode] sandbox: ON (debug). In another terminal run:" >&2`,
    `  printf '%s\\n' "  log stream --predicate 'sender == \\"Sandbox\\"' --info" >&2`,
    `fi`,
    `exec /usr/bin/sandbox-exec \\`,
    `  -D HOME="$HOME" \\`,
    `  -D DATA_ROOT="$BLUECODE_ENV_HOME" \\`,
    `  -D CONFIG_DIR="$BLUECODE_CONFIG_DIR" \\`,
    `  -D CACHE_DIR="$XDG_CACHE_HOME" \\`,
    `  -f "$BLUECODE_SANDBOX_PROFILE" \\`,
    `  "${nodeBin}" "${script}" launch -- "$@"`,
    "",
  ];
}

export function sandboxProfileTargetPath(paths) {
  return path.join(paths.dataRoot, "sandbox", "bluecode-sandbox.sb");
}

// Copy scripts/bluecode-sandbox.sb from the package tree into
// <dataRoot>/sandbox/. Called from installUnixLauncher on macOS only.
// We always overwrite so upgrades pick up new rules; if the source is missing
// (e.g. user runs an unpacked development tree without scripts/), we log and
// continue — the launcher gracefully falls through to unsandboxed exec.
function installSandboxProfile(paths, logger) {
  const sourceProfile = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "scripts",
    "bluecode-sandbox.sb",
  );
  const targetProfile = sandboxProfileTargetPath(paths);
  try {
    if (!fsSync.existsSync(sourceProfile)) {
      logger?.warn("runtime", "sandbox-profile.missing-source", { source: sourceProfile });
      return { action: "skipped", reason: "source profile not found", source: sourceProfile };
    }
    const baseProfile = fsSync.readFileSync(sourceProfile, "utf8");
    const userPolicy = buildSandboxUserPolicySbpl(paths);
    const composedProfile = userPolicy
      ? `${baseProfile.replace(/\s*$/, "\n\n")}${userPolicy}`
      : baseProfile;
    fsSync.mkdirSync(path.dirname(targetProfile), { recursive: true });
    fsSync.writeFileSync(targetProfile, composedProfile, "utf8");
    fsSync.chmodSync(targetProfile, 0o644);
    logger?.info("runtime", "sandbox-profile.installed", { target: targetProfile, source: sourceProfile, userPolicy: Boolean(userPolicy) });
    return { action: "installed", target: targetProfile, source: sourceProfile, userPolicy: Boolean(userPolicy) };
  } catch (e) {
    logger?.error("runtime", "sandbox-profile.failed", { reason: e.message });
    return { action: "failed", reason: e.message };
  }
}

function writeUnixEnvironmentFile(paths, env, logger, options = {}) {
  const envPath = path.join(paths.dataRoot, "mitc-bluecode-env.sh");
  const managedEntries = managedPathEntries(paths);
  const extraEntries = Array.isArray(options.extraPathEntries)
    ? options.extraPathEntries.filter(Boolean).filter((entry) => !managedEntries.includes(entry))
    : [];
  const pathEntries = [...managedEntries, ...extraEntries];
  // 与 installUnixLauncher / Windows shim 同步：env file 也声明 profile，
  // 让 source 这个文件的 shell 后续调 mitc-bluecode-env 时直接命中正确 profile。
  const installProfile = paths.profile || "isolated";
  const lines = [
    "# Source this file to use mitc-bluecode in the current shell.",
    pathEntries.length > 0
      ? `export PATH="${shellEscape(pathEntries.join(path.delimiter))}:$PATH"`
      : null,
    `export XDG_CONFIG_HOME="${shellEscape(env.XDG_CONFIG_HOME || path.dirname(paths.configDir))}"`,
    `export XDG_CACHE_HOME="${shellEscape(env.XDG_CACHE_HOME || paths.xdgCacheHome)}"`,
    `export OPENCODE_CONFIG_DIR="${shellEscape(env.OPENCODE_CONFIG_DIR || paths.configDir)}"`,
    `export BLUECODE_CONFIG_DIR="${shellEscape(env.BLUECODE_CONFIG_DIR || paths.configDir)}"`,
    `export BLUECODE_CONFIG="${shellEscape(env.BLUECODE_CONFIG || paths.configPath)}"`,
    `export BLUECODE_ENV_HOME="${shellEscape(env.BLUECODE_ENV_HOME || paths.dataRoot)}"`,
    `export MITC_BLUECODE_PROFILE="${shellEscape(installProfile)}"`,
    "",
  ].filter(Boolean);
  try {
    fsSync.mkdirSync(paths.dataRoot, { recursive: true });
    fsSync.writeFileSync(envPath, lines.join("\n"), "utf8");
    const profile = options.persistShellProfile
      ? persistUnixShellProfile(envPath, logger)
      : { action: "skipped", reason: "persistShellProfile not requested" };
    logger?.info("runtime", "unix-env-file.written", { target: envPath, profileAction: profile.action });
    return { name: "user-environment", action: "written-env-file", target: envPath, pathEntries, profile };
  } catch (e) {
    logger?.error("runtime", "unix-env-file.failed", { reason: e.message });
    return { name: "user-environment", action: "failed", reason: e.message };
  }
}

function persistUnixShellProfile(envPath, logger) {
  const sourceCommand = `. "${shellEscape(envPath)}"`;
  const profilePath = resolveUnixShellProfile();
  if (!profilePath) {
    return {
      action: "skipped",
      reason: "unsupported shell; source the env file manually",
      sourceCommand,
    };
  }

  const beginMarker = "# >>> mitc-bluecode managed environment >>>";
  const endMarker = "# <<< mitc-bluecode managed environment <<<";
  const sourceLine = `[ -f "${shellEscape(envPath)}" ] && . "${shellEscape(envPath)}"`;
  const block = [
    "",
    beginMarker,
    sourceLine,
    endMarker,
    "",
  ].join("\n");

  try {
    const existing = fsSync.existsSync(profilePath)
      ? fsSync.readFileSync(profilePath, "utf8")
      : "";
    if (existing.includes(beginMarker) && existing.includes(endMarker)) {
      const next = existing.replace(
        new RegExp(`\\n?${escapeRegExp(beginMarker)}[\\s\\S]*?${escapeRegExp(endMarker)}\\n?`),
        block,
      );
      if (next === existing) {
        logger?.info("runtime", "unix-shell-profile.unchanged", { target: profilePath });
        return { action: "already-present", target: profilePath, sourceCommand };
      }
      fsSync.writeFileSync(profilePath, next, "utf8");
      logger?.info("runtime", "unix-shell-profile.updated", { target: profilePath });
      return { action: "updated", target: profilePath, sourceCommand };
    }
    fsSync.mkdirSync(path.dirname(profilePath), { recursive: true });
    fsSync.appendFileSync(profilePath, block, "utf8");
    logger?.info("runtime", "unix-shell-profile.written", { target: profilePath });
    return { action: "written", target: profilePath, sourceCommand };
  } catch (e) {
    logger?.error("runtime", "unix-shell-profile.failed", { target: profilePath, reason: e.message });
    return { action: "failed", target: profilePath, reason: e.message, sourceCommand };
  }
}

function resolveUnixShellProfile() {
  const shellName = path.basename(process.env.SHELL || "").toLowerCase();
  if (shellName === "zsh") return path.join(os.homedir(), ".zshrc");
  if (shellName === "bash") return path.join(os.homedir(), ".bashrc");
  return null;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function resolveBluecodeEnvLauncher() {
  if (process.pkg) {
    return {
      cmd: cmdQuote(process.execPath),
      ps1: `"${escapePowerShellString(process.execPath)}"`,
    };
  }
  const scriptPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "mitc-bluecode-env.mjs");
  return {
    cmd: `${cmdQuote(process.execPath)} ${cmdQuote(scriptPath)}`,
    ps1: `"${escapePowerShellString(process.execPath)}" "${escapePowerShellString(scriptPath)}"`,
  };
}

function cmdQuote(value) {
  const text = String(value);
  if (/^[A-Za-z0-9_./:=+-]+$/.test(text)) return text;
  return `"${text.replace(/"/g, '""')}"`;
}

function resolveWindowsHomeForEnv(baseEnv) {
  if (process.platform !== "win32") return null;
  const existingHome = baseEnv?.HOME;
  if (typeof existingHome === "string" && existingHome.trim()) return existingHome;
  return resolveWindowsUserProfile(baseEnv);
}

function resolveWindowsUserProfile(env) {
  if (process.platform !== "win32") return "";
  const userProfile = env?.USERPROFILE || process.env.USERPROFILE || "";
  return userProfile || os.homedir();
}

function redactHomeStatus(status) {
  if (!status) return status;
  if (status.action === "set") return { action: "set", value: "%USERPROFILE%" };
  if (status.action === "preserved") return { action: "preserved", value: "<existing>" };
  return { action: status.action, reason: status.reason };
}

function broadcastEnvironmentChange(logger) {
  if (process.platform !== "win32") return;
  const broadcastPs1 = path.join(fsSync.realpathSync.native(os.tmpdir()), "mitc-bluecode-env-broadcast.ps1");
  const script = [
    'Add-Type @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'public class BroadcastEnv {',
    '  [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]',
    '  public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint Flags, uint Timeout, out IntPtr result);',
    '  public static void Notify() {',
    '    IntPtr res;',
    '    SendMessageTimeout((IntPtr)0xffff, 0x001A, UIntPtr.Zero, "Environment", 0x0002, 5000, out res);',
    '  }',
    '}',
    '"@',
    '[BroadcastEnv]::Notify()',
  ].join("\n");
  fsSync.writeFileSync(broadcastPs1, script, "utf8");
  const t0 = Date.now();
  const result = spawnSync("powershell", [
    "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", broadcastPs1,
  ], {
    stdio: "pipe",
    encoding: "utf8",
    shell: false,
  });
  logger?.recordSpawn({
    stage: "runtime",
    event: "user-environment.broadcast",
    command: "powershell",
    args: ["-File", broadcastPs1],
    result,
    durationMs: Date.now() - t0,
  });
}

function readUserEnvironmentValue(name) {
  if (process.platform !== "win32") return "";
  const result = spawnSync("reg", ["query", "HKCU\\Environment", "/v", name], {
    stdio: "pipe",
    encoding: "utf8",
    shell: false,
  });
  if (result.status !== 0) return "";
  const line = result.stdout.split(/\r?\n/).find((entry) => entry.trim().startsWith(name));
  if (!line) return "";
  const parts = line.trim().split(/\s{2,}/);
  return parts.slice(2).join("  ");
}

function appendPathEntries(existingPath, additions) {
  const existing = existingPath ? existingPath.split(";") : [];
  const normalized = new Set(existing.map((entry) => entry.toLowerCase()));
  for (const entry of additions) {
    if (!normalized.has(entry.toLowerCase())) {
      existing.unshift(entry);
      normalized.add(entry.toLowerCase());
    }
  }
  return existing.filter(Boolean).join(";");
}

export function managedPathEntries(paths) {
  return [
    process.platform !== "win32" ? path.join(paths.dataRoot, "bin") : null,
    process.platform !== "win32" ? path.join(paths.npmGlobalDir, "bin") : null,
    findExistingExecutableDir(paths.npmGlobalDir, platformExecutableNames("all")),
    findExistingExecutableDir(paths.nodeRuntimeDir, platformExecutableNames("node")),
    findExistingExecutableDir(paths.bunRuntimeDir, platformExecutableNames("bun")),
  ].filter(Boolean);
}

function managedBluecodeCommandPath(paths) {
  return process.platform === "win32"
    ? path.join(paths.npmGlobalDir, "bluecode.cmd")
    : path.join(paths.npmGlobalDir, "bin", "bluecode");
}

function isUsableManagedCommand(target) {
  return process.platform === "win32" ? pathExistsSync(target) : isUsableUnixExecutable(target);
}

function platformExecutableNames(kind) {
  if (process.platform === "win32") {
    if (kind === "node") return ["node.exe", "npm.cmd"];
    if (kind === "bun") return ["bun.exe", "bun.cmd"];
    return ["bluecode.cmd", "bun.exe", "bun.cmd", "npm.cmd", "node.exe"];
  }
  if (kind === "node") return ["node", "npm"];
  if (kind === "bun") return ["bun"];
  return ["bluecode", "bun", "npm", "node"];
}

function shellEscape(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\$/g, "\\$").replace(/`/g, "\\`");
}

async function fetchText(url) {
  return robustFetchText(url);
}

async function downloadFile(url, targetPath) {
  await robustDownload(url, targetPath);
}

function findExistingDir(root) {
  return pathExistsSync(root) ? findBinDir(root) : null;
}

function findExistingExecutableDir(root, executableNames) {
  return pathExistsSync(root) ? findBinDir(root, executableNames) : null;
}

function pathExistsSync(target) {
  try {
    return Boolean(target) && fsSync.existsSync(target);
  } catch {
    return false;
  }
}

function findBinDir(root, executableNames = ["node.exe", "npm.cmd", "bun.exe"]) {
  const queue = [root];
  while (queue.length > 0) {
    const current = queue.shift();
    const entries = fsSync.readdirSync(current, { withFileTypes: true });
    if (entries.some((entry) => {
      if (!executableNames.includes(entry.name)) return false;
      const candidate = path.join(current, entry.name);
      return process.platform === "win32"
        ? fileExistsSafe(candidate)
        : isUsableUnixExecutable(candidate);
    })) {
      return current;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) queue.push(path.join(current, entry.name));
    }
  }
  return null;
}

function resolveCommandPath(command, env = process.env, excludedDirs = []) {
  const result = spawnSync("where", [command], {
    stdio: "pipe",
    encoding: "utf8",
    shell: false,
    env,
  });
  if (result.status !== 0) return null;
  const excluded = excludedDirs.map((dir) => path.resolve(dir).toLowerCase());
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .find((candidate) => {
      const candidateDir = path.dirname(candidate).toLowerCase();
      return !excluded.some((dir) => candidateDir === dir);
    }) || null;
}

function escapePowerShellString(value) {
  return String(value).replace(/`/g, "``").replace(/"/g, "`\"");
}
