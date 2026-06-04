import path from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { writeJson } from "./fs-utils.mjs";
import {
  getDefaultPaths,
  writeInstallIndex,
  detectExistingInstall,
  INSTALL_PROFILES,
} from "./paths.mjs";
import { loadRegistry, buildManifest, filterRegistryComponents } from "./registry.mjs";
import { loadRecipes, summarizeRecipes } from "./recipes.mjs";
import { mergeBluecodeConfig, mergePackageJson } from "./config.mjs";
import { ensureBaseDirectories, installManagedItems } from "./installer.mjs";
import { importExistingItems } from "./import-existing.mjs";
import { prepareOpencodeCompatibility } from "./compat.mjs";
import {
  backupConfig,
  inspectExistingEnvironment,
  readExistingManifest,
  writeMigrationReport,
} from "./migration.mjs";
import { runDoctor } from "./doctor.mjs";
import { runValidationScenarios } from "./scenarios.mjs";
import { buildManagedEnv, ensureRuntimeDependencies } from "./runtime.mjs";
import { createProgressEmitter } from "./progress.mjs";
import { runUninstall } from "./uninstaller.mjs";
import { runRollback } from "./rollback.mjs";
import { setupGlobalFetch } from "./net.mjs";
import {
  captureSnapshot,
  describeImpact,
  loadSnapshot,
  readUserEnvValue,
} from "./snapshot.mjs";
import { createInitLogger } from "./init-logger.mjs";
import { runDiag } from "./diag.mjs";
import { runLaunch } from "./launch.mjs";
import { runUpgrade, runAutoUpgrade } from "./upgrade.mjs";
import { runPlugins } from "./plugins-cli.mjs";
import { reportMitcBluecodeEvent } from "./telemetry.mjs";
import { runInteractiveInstallWizard } from "./interactive-install.mjs";
import { mergeSandboxUserPolicy } from "./sandbox-policy.mjs";

import { CLI_VERSION } from "./version.mjs";

// GUI 安装器（installer-gui/BluecodeEnv.iss::RunInit）会给 init 命令追加
//   --exit-marker "<{tmp}\bluecode-exit.txt>"
// 并约定子进程退出时把 "0"/"1" 写到该路径，GUI 据此判定成功/失败。
// 这里实现该契约：所有命令在退出前（含 throw 路径）写入退出码到 marker 文件。
// 在 parseArgs 之前用轻量扫描提前拿到 marker 路径，避免 parseArgs 抛错时漏写。
export function extractExitMarkerFromArgv(argv) {
  if (!Array.isArray(argv)) return null;
  const args = argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] !== "--exit-marker") continue;
    const next = args[i + 1];
    if (!next || next.startsWith("--")) return null;
    return next;
  }
  return null;
}

export function writeExitMarkerSync(markerPath, code) {
  if (!markerPath) return;
  try {
    mkdirSync(path.dirname(markerPath), { recursive: true });
    writeFileSync(markerPath, `${code}\r\n`);
  } catch (error) {
    // 写不进去也不能再让进程崩；只在 stderr 留痕（GUI 会重定向到 NUL，不会污染界面）。
    console.error(`[exit-marker] failed to write ${markerPath}: ${error?.message || error}`);
  }
}

export async function runCli(argv) {
  const markerPath = extractExitMarkerFromArgv(argv);
  let failed = false;
  try {
    return await runCliInner(argv);
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    if (markerPath) {
      // 优先看 process.exitCode（命令如 launch 会显式设置非零退出码）。
      const explicit = typeof process.exitCode === "number" ? process.exitCode : 0;
      const code = failed ? 1 : (explicit !== 0 ? explicit : 0);
      writeExitMarkerSync(markerPath, code);
    }
  }
}

async function runCliInner(argv) {
  // --version / -v / version：在任何副作用（setupGlobalFetch、parseArgs、paths 解析）之前响应。
  // 仅识别第一个用户 token（argv[2]，因为 argv[0]=node、argv[1]=script）；
  // 子命令内部的 --version 不接管，保留给子命令各自处理。
  const firstArg = (argv || process.argv)[2];
  if (firstArg === "--version" || firstArg === "-v" || firstArg === "version") {
    printVersion();
    return;
  }
  setupGlobalFetch();
  const parsed = parseArgs(argv);
  const command = parsed.command || inferCommand(argv[1]) || "init";
  // ⚠️ 不要在这里给 parsed.options.profile 兜底：getDefaultPaths 内部
  // 的 resolveProfile 已经按 options.profile > install index (含
  // legacy-inference) > getDefaultProfile() 顺序解析。如果在这里强行注入
  // 平台默认值，会让 launch / doctor / uninstall 等"已装实例后续操作"
  // 把已存在的 install index 中的 profile 覆盖掉——例如 macOS 上一台
  // 已装 isolated 的机器，再跑 doctor 会被错认成 default。
  // 真正的"全新无 index 安装"场景由 getDefaultPaths 内部的 fallback 处理；
  // GUI/交互向导也各自再做一次 getDefaultProfile() 作为 UI 默认值。
  if (parsed.options.help) {
    printHelp();
    return;
  }

  if (command === "upgrade") {
    const paths = getDefaultPaths(parsed.options);
    await runUpgrade(paths, parsed.options);
    return;
  }

  if (command === "auto-upgrade") {
    const action = (parsed.options.subArgs || [])[0] || "status";
    const paths = getDefaultPaths(parsed.options);
    await runAutoUpgrade(paths, action, parsed.options);
    return;
  }

  const loadedRegistry = await loadRegistry(parsed.options.registry);

  if (command === "install" || (command === "init" && parsed.options.interactive)) {
    const basePaths = getDefaultPaths(parsed.options);
    const interactiveOptions = await runInteractiveInstallWizard({
      initialOptions: parsed.options,
      paths: basePaths,
      registry: loadedRegistry,
    });
    const paths = getDefaultPaths(interactiveOptions);
    await maybeAutoUninstallForCrossMode({
      requestedProfile: paths.profile,
      paths,
      options: { ...interactiveOptions, interactive: true },
    });
    const registry = filterRegistryComponents(loadedRegistry, interactiveOptions);
    const recipes = await loadRecipes(interactiveOptions.recipesDir);
    await runInit(paths, registry, recipes, interactiveOptions);
    return;
  }

  const paths = getDefaultPaths(parsed.options);
  const registry = filterRegistryComponents(loadedRegistry, parsed.options);
  const recipes = await loadRecipes(parsed.options.recipesDir);

  if (command === "init") {
    await maybeAutoUninstallForCrossMode({
      requestedProfile: paths.profile,
      paths,
      options: parsed.options,
    });
    await runInit(paths, registry, recipes, parsed.options);
    return;
  }
  if (command === "launch") {
    const exitCode = await runLaunch(paths, parsed.options);
    process.exitCode = exitCode;
    return;
  }
  if (command === "migrate") {
    await runMigrate(paths, parsed.options);
    return;
  }
  if (command === "doctor") {
    await printDoctor(paths, registry);
    return;
  }
  if (command === "components") {
    printComponents(loadedRegistry);
    return;
  }
  if (command === "validate-scenarios") {
    await runValidationScenarios(parsed.options);
    return;
  }
  if (command === "paths") {
    console.log(JSON.stringify(paths, null, 2));
    return;
  }
  if (command === "env") {
    printEnv(paths);
    return;
  }
  if (command === "uninstall") {
    await runUninstall(paths, parsed.options);
    return;
  }
  if (command === "rollback") {
    await runRollback(paths, parsed.options);
    return;
  }
  if (command === "snapshot") {
    await runSnapshotCommand(paths, parsed.options);
    return;
  }
  if (command === "diag") {
    await runDiag(paths, parsed.options);
    return;
  }
  if (command === "plugins") {
    const subArgs = parsed.options.subArgs || [];
    const action = subArgs[0] || "status";
    const names = subArgs.slice(1);
    await runPlugins(paths, action, names, {
      ...parsed.options,
      commandEnv: buildManagedEnv(paths),
    });
    return;
  }
  throw new Error(`Unknown command: ${command}`);
}

// 跨模式自动引导：检测已装 install 与目标 profile 是否一致；不一致时
//   - interactive：打印冲突 + 用 inquirer confirm 询问"是否自动跑 uninstall 后继续"
//   - 非 interactive + --confirm：自动跑 uninstall 后继续，适合脚本化切换模式
//   - 非 interactive 且无 --confirm：阻止并给出明确下一步，避免静默改用户磁盘
//
// "已装"判据：detectExistingInstall 命中（install index，或 mac/Linux
// manifest-only legacy candidate；v1.2.x 之前统一推断为 isolated profile）。
export async function maybeAutoUninstallForCrossMode({
  requestedProfile,
  paths,
  options,
  runUninstallFn = runUninstall,
}) {
  const existing = detectExistingInstall(paths.homeDir);
  if (!existing) return { action: "no-existing-install" };
  if (existing.profile === requestedProfile) {
    return { action: "same-profile", profile: existing.profile };
  }

  const banner = "------------------------------------------------------------";
  console.log("");
  console.log(banner);
  console.log("检测到已有 mitc-bluecode 安装，与请求的安装模式不一致：");
  console.log(`  现有模式: ${existing.profile}`);
  console.log(`  现有 dataRoot: ${existing.dataRoot}`);
  console.log(`  现有 configDir: ${existing.configDir}`);
  console.log(`  请求模式: ${requestedProfile}`);
  console.log(banner);

  if (!options.interactive && !options.confirm) {
    throw new Error(
      `Cross-mode conflict: 已有 ${existing.profile} 模式安装，与请求的 ${requestedProfile} 模式冲突。`
      + ` 请加 --confirm 自动卸载现有安装后继续，或加 --interactive 让向导确认后处理。`,
    );
  }

  if (options.interactive) {
    const { confirm: confirmFn } = await import("@inquirer/prompts");
    const proceed = await confirmFn({
      message: `是否自动卸载现有 ${existing.profile} 模式安装然后继续 ${requestedProfile} 模式安装？`,
      default: true,
    });
    if (!proceed) {
      throw new Error("用户取消跨模式自动引导：已有 install 与目标 profile 不一致。");
    }
  }

  const existingPaths = getDefaultPaths({
    profile: existing.profile,
    configDir: existing.configDir,
    dataRoot: existing.dataRoot,
  });
  // 测试或嵌入调用可能传入自定义 homeDir；install index 的读写应与 detectExistingInstall
  // 使用同一个 homeDir，避免路径解析回落到当前进程真实用户目录。
  existingPaths.homeDir = paths.homeDir;
  console.log("\n→ 自动卸载现有安装中...\n");
  await runUninstallFn(existingPaths, {
    confirm: true,
    purgeData: true,
    silent: Boolean(options.silent),
    progressFormat: options.progressFormat || "none",
  });
  console.log(`\n→ 现有 ${existing.profile} 模式安装已卸载，继续 ${requestedProfile} 模式安装...\n`);
  return { action: "auto-uninstalled", from: existing.profile, to: requestedProfile };
}

// `snapshot` is intentionally side-effect-free unless `--apply` is passed:
// the GUI Detect page calls `mitc-bluecode-env.exe snapshot --preview --format json`
// to render a read-only impact preview, while CLI users can run `--apply`
// during recovery to replace a missing snapshot with the current state.
async function runSnapshotCommand(paths, options) {
  const wantsPreview = Boolean(options.preview) || !options.apply;
  const snapshot = await loadSnapshot(paths);
  const currentUserPath = readUserEnvValue("Path") || "";
  const impact = describeImpact({ snapshot, paths, currentUserPath });

  if (options.apply) {
    if (snapshot && !options.force) {
      const result = {
        command: "snapshot",
        action: "skipped",
        reason: "snapshot already exists; pass --force to overwrite",
        snapshot,
      };
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    const captured = await captureSnapshot(paths, { force: Boolean(options.force) });
    console.log(JSON.stringify({ command: "snapshot", action: "captured", ...captured }, null, 2));
    return;
  }

  if (wantsPreview) {
    const payload = {
      command: "snapshot",
      action: "preview",
      hasSnapshot: Boolean(snapshot),
      snapshot,
      impact,
      paths: { configDir: paths.configDir, dataRoot: paths.dataRoot },
    };
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
}

export async function initEnvironment(paths, registry, recipes, options = {}) {
  return runInit(paths, registry, recipes, options);
}

export async function doctorEnvironment(paths, registry, options = {}) {
  const checks = await runDoctor(paths, registry, options);
  return {
    ok: checks.every((check) => check.ok),
    checks,
  };
}

async function runInit(paths, registry, recipes, options) {
  const dryRun = Boolean(options.dryRun);
  // 8 milestones: prepare → config → package → compat → runtime → install → manifest → report
  const progress = createProgressEmitter(options.progressFormat || "none", {
    total: 8,
    logFilePath: options.progressLog || null,
  });

  // 1.2.2 起：init 全程把所有阶段、命令、stdout/stderr、状态码写到一份单文件日志，
  // 出问题时只需用户提交一份 init log（或 mitc-bluecode-env.exe diag 打的 zip）即可定位。
  // logger 自身失败不影响 init 主流程；dryRun 模式仍会建一份带"would-do"事件的日志，
  // 方便排查"将要做什么"。
  const initLogger = createInitLogger(paths);
  initLogger.info("init", "start", {
    dryRun,
    importManifest: options.importManifest || null,
    components: options.components || null,
    skipComponents: options.skipComponents || null,
    skipDependencyInstall: Boolean(options.skipDependencyInstall),
    skipEnvironmentPersist: Boolean(options.skipEnvironmentPersist),
    registryItemCount: registry.items.length,
  });

  let outcome = null;
  let reportPath = null;
  let result = null;
  try {
    progress.advance("prepare", "Preparing managed directories");
    const environment = await inspectExistingEnvironment(paths);
    const backupPath = await backupConfig(paths, { dryRun });
    await ensureBaseDirectories(paths, { dryRun });
    initLogger.info("init", "prepare.done", {
      configExists: environment.bluecodeConfig?.exists,
      backupPath,
    });
    const importedExisting = await importExistingItems(paths, {
      dryRun,
      importManifest: options.importManifest,
      logger: initLogger,
    });
    if (importedExisting.enabled) {
      progress.note(
        "import-existing",
        `Imported ${importedExisting.importedSkillCount || 0} skill(s), ${importedExisting.importedAgentCount || 0} markdown agent(s), ${importedExisting.importedConfigAgentCount || 0} bluecode.json agent(s), ${importedExisting.importedConfigMcpCount || 0} mcp server(s); detected ${importedExisting.detectedPluginCount || 0} plugin entry(ies) for manual migration`,
      );
    }

    progress.advance("config", "Merging BlueCode config");
    const configResult = await mergeBluecodeConfig(paths, registry, {
      dryRun,
      importedAgents: importedExisting.configAgents,
      importedMcps: importedExisting.configMcps,
      skipMcpNames: importedExisting.skipMcpNames || [],
      logger: initLogger,
    });
    if (Array.isArray(configResult.staleEntriesRemoved) && configResult.staleEntriesRemoved.length > 0) {
      const removedSummary = configResult.staleEntriesRemoved
        .map((stale) => `${stale.entry} -> ${(stale.replacedBy || []).join(", ") || "(none)"}`)
        .join("; ");
      progress.note(
        "config",
        `Removed ${configResult.staleEntriesRemoved.length} legacy plugin entry(ies) from bluecode.json: ${removedSummary}`,
      );
    }

    progress.advance("package", "Updating package manifest");
    const packageResult = await mergePackageJson(paths, registry, { dryRun });
    initLogger.info("config", "package-json.merged", {
      changed: packageResult?.changed,
      target: packageResult?.target,
    });

    progress.advance("compat", "Preparing OpenCode compatibility layer");
    const compatibility = await prepareOpencodeCompatibility(paths, { dryRun });
    initLogger.info("compat", "done", { action: compatibility?.action });

    let sandboxUserPolicy = null;
    const sandboxPolicyEntries = Array.isArray(options.sandboxUserPolicy)
      ? options.sandboxUserPolicy
      : Array.isArray(options.sandboxUserPolicy?.entries)
        ? options.sandboxUserPolicy.entries
        : [];
    const sandboxPolicyReplace = Boolean(options.sandboxUserPolicy?.replace);
    if (process.platform === "darwin" && (sandboxPolicyEntries.length > 0 || sandboxPolicyReplace)) {
      sandboxUserPolicy = await mergeSandboxUserPolicy(paths, sandboxPolicyEntries, { dryRun, replace: sandboxPolicyReplace });
      initLogger.info("sandbox", "user-policy.merged", sandboxUserPolicy);
      progress.note("sandbox", sandboxPolicyReplace
        ? `Replaced custom sandbox policy with ${sandboxUserPolicy.total || 0} path rule(s)`
        : `Merged ${sandboxUserPolicy.added || 0} custom sandbox path rule(s)`);
    }

    progress.advance("runtime", "Ensuring runtime dependencies (node, bun, bluecode)");
    const runtime = await ensureRuntimeDependencies(paths, {
      dryRun,
      skipDependencyInstall: Boolean(options.skipDependencyInstall),
      skipEnvironmentPersist: Boolean(options.skipEnvironmentPersist),
      persistShellProfile: Boolean(options.persistShellProfile),
      enableMacSandbox: options.enableMacSandbox !== false,
      progress,
      logger: initLogger,
    });
    const runtimeEnv = runtime.env;
    const runtimeSummary = { ...runtime };
    delete runtimeSummary.env;

    progress.advance("install", `Installing ${registry.items.length} managed item(s)`);
    const installResults = await installManagedItems(paths, registry, {
      dryRun,
      skipDependencyInstall: Boolean(options.skipDependencyInstall),
      commandEnv: runtimeEnv,
      progress,
      logger: initLogger,
    });
    const installFailures = collectInstallFailures(installResults);
    const recipeSummary = summarizeRecipes(registry, recipes);

    progress.advance("manifest", "Writing managed manifest");
    const manifest = buildManifest(registry, paths, recipes);
    await writeJson(paths.manifestPath, manifest, { dryRun });

    progress.advance("report", "Generating migration report");
    outcome = {
      initLogPath: initLogger.target,
      initLogSummaryOnly: initLogger.isSummaryOnly(),
      runtime: runtimeSummary,
      configResult,
      importedExisting,
      installResults,
      installFailures,
    };
    reportPath = await writeMigrationReport(paths, environment, { dryRun, outcome });
    initLogger.info("report", "written", { reportPath });

    result = {
      command: "init",
      dryRun,
      paths,
      backupPath,
      reportPath,
      initLogPath: initLogger.target,
      importedExisting,
      configResult,
      packageResult,
      compatibility,
      sandboxUserPolicy,
      runtime: runtimeSummary,
      recipeSummary,
      installResults,
      installFailures,
    };
    if (!options.silent && !progress.suppressFinalJson()) printJson(result);
    if (initLogger.target && !options.silent) {
      // 用户层最终消息：放在 progress.done 之前，避免 GUI 抢屏。"Init log:" 字样
      // 是 BluecodeEnv.iss 失败页正则的可读 hook，未来可被 GUI 直接抓取。
      console.log(`Init log: ${initLogger.target}`);
    }
    if (process.platform === "win32" && !options.silent) {
      printWindowsHomeHint(runtimeSummary);
    }
    if (process.platform !== "win32" && !options.silent) {
      printUnixActivationHint(paths, runtimeSummary);
    }
    progress.done(installFailures.length === 0 ? "Initialization complete" : "Initialization completed with failures");
    if (installFailures.length > 0) {
      const baseMessage = `Managed item installation failed: ${installFailures.map((failure) => `${failure.name}: ${failure.reason}`).join("; ")}`;
      const withLog = initLogger.target ? `${baseMessage} | See init log: ${initLogger.target}` : baseMessage;
      initLogger.error("init", "failed", { reason: baseMessage, initLogPath: initLogger.target });
      throw new Error(withLog);
    }
    const installIndexPath = writeInstallIndex(paths, { dryRun });
    if (installIndexPath) {
      initLogger.info("init", "install-index.written", { target: installIndexPath });
      if (!options.silent) console.log(`Install index: ${installIndexPath}`);
    }
    if (!dryRun) {
      await reportMitcBluecodeEvent("install", paths);
    }
    initLogger.info("init", "done", { reportPath, installFailures: 0 });
    return result;
  } catch (error) {
    // 任何阶段抛错前，确保 outcome 里有 initLogPath，让 migration-report（若已经写出）
    // 保持索引可靠；同时 fatal 立即 flush，避免崩溃丢日志。
    initLogger.fatal("init", "aborted", {
      reason: error?.message || String(error),
      stack: error?.stack || null,
    });
    throw error;
  } finally {
    initLogger.close();
  }
}

function collectInstallFailures(results) {
  return results
    .filter((result) => result.action === "failed" || (result.action === "skipped" && result.reason?.startsWith("Unsupported install strategy")))
    .map((result) => ({
      name: result.name,
      kind: result.kind,
      action: result.action,
      reason: result.reason || "unknown",
    }));
}

function printUnixActivationHint(paths, runtimeSummary) {
  const envFile = path.join(paths.dataRoot, "mitc-bluecode-env.sh");
  const launcherDir = path.join(paths.dataRoot, "bin");
  const userEnvironment = (runtimeSummary?.results || []).find((item) => item.name === "user-environment");
  const profile = userEnvironment?.profile;
  console.log("");
  console.log("mitc-bluecode activation:");
  console.log(`  Current shell: source "${envFile}"`);
  if (profile?.action === "written" || profile?.action === "updated" || profile?.action === "already-present") {
    console.log(`  New shells: profile ${profile.action === "already-present" ? "already configured" : "updated"} (${profile.target})`);
  } else if (profile?.action === "failed") {
    console.log(`  New shells: profile update failed (${profile.reason}); add the source line manually.`);
  } else {
    console.log("  New shells: add the source line to ~/.bashrc or ~/.zshrc if you want automatic activation.");
  }
  console.log("");
  console.log("Commands available after activation:");
  console.log(`  mitc-bluecode               # 启动 BlueCode TUI (launcher: ${launcherDir}/mitc-bluecode)`);
  console.log(`  mitc-bluecode env <cmd>     # 管理 CLI: doctor / paths / env / uninstall / rollback`);
  console.log(`  mitc-bluecode-env <cmd>     # 管理 CLI 兼容入口`);
}

async function runMigrate(paths, options) {
  const dryRun = Boolean(options.dryRun);
  const environment = await inspectExistingEnvironment(paths);
  const existingManifest = await readExistingManifest(paths);
  const backupPath = await backupConfig(paths, { dryRun });
  const reportPath = await writeMigrationReport(paths, environment, { dryRun });
  printJson({
    command: "migrate",
    dryRun,
    backupPath,
    reportPath,
    existingManifestFound: Boolean(existingManifest),
    environment,
  });
}

async function printDoctor(paths, registry) {
  const checks = await runDoctor(paths, registry, { commandEnv: buildManagedEnv(paths) });
  const profileLabel = paths.profile === "default"
    ? "default（BlueCode 原生路径模式）"
    : "isolated（隔离路径模式）";
  console.log(`Install profile: ${profileLabel}`);
  console.log(`  configDir: ${paths.configDir}`);
  console.log(`  dataRoot:  ${paths.dataRoot}`);
  console.log("");
  // ok 判定：warning / info 级 (severity === "warning" / "ok") 都视为 ok=true，
  // 只有真正失败 (severity === "fail" 或 ok=false 且非 warning) 影响 exitCode。
  const ok = checks.every((check) => check.ok || check.severity === "warning");
  for (const check of checks) {
    const status = check.severity === "warning" ? "WARN" : check.ok ? "OK" : "FAIL";
    console.log(`${status} ${check.name}: ${check.detail}`);
  }
  process.exitCode = ok ? 0 : 1;
}

function printEnv(paths) {
  const env = buildManagedEnv(paths);
  const pathName = process.platform === "win32" ? "Path" : "PATH";
  const exports = {
    ...(env.HOME ? { HOME: env.HOME } : {}),
    XDG_CONFIG_HOME: env.XDG_CONFIG_HOME,
    XDG_CACHE_HOME: env.XDG_CACHE_HOME,
    OPENCODE_CONFIG_DIR: env.OPENCODE_CONFIG_DIR,
    BLUECODE_CONFIG_DIR: env.BLUECODE_CONFIG_DIR,
    BLUECODE_ENV_HOME: env.BLUECODE_ENV_HOME,
    [pathName]: env[pathName],
  };
  for (const [key, value] of Object.entries(exports)) {
    if (!value) continue;
    if (process.platform === "win32") {
      console.log(`SET ${key}=${value}`);
    } else {
      console.log(`export ${key}=${shellQuote(value)}`);
    }
  }
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function printWindowsHomeHint(runtimeSummary) {
  const userEnv = runtimeSummary?.results?.find((item) => item?.name === "user-environment");
  const home = userEnv?.home;
  if (!home) return;
  if (home.action === "set") {
    console.log("Windows HOME: 未检测到用户级 HOME，已补齐为 %USERPROFILE%。");
  } else if (home.action === "preserved") {
    console.log("Windows HOME: 检测到已有用户级 HOME，已保留不覆盖。");
  } else if (home.action === "skipped") {
    console.log(`Windows HOME: 未写入（${home.reason || "无法确定 USERPROFILE"}）。`);
  }
}

function parseArgs(argv) {
  const args = argv.slice(2);
  const options = {};
  let command = null;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (command === "launch" && arg === "--") {
      options.forwardArgs = args.slice(index + 1);
      break;
    }
    if (!arg.startsWith("--")) {
      if (!command) {
        command = arg;
      } else {
        (options.subArgs = options.subArgs || []).push(arg);
      }
      continue;
    }
    if (arg === "--dry-run") {
      options.dryRun = true;
      continue;
    }
    if (arg === "--skip-dependency-install") {
      options.skipDependencyInstall = true;
      continue;
    }
    if (arg === "--skip-environment-persist") {
      options.skipEnvironmentPersist = true;
      continue;
    }
    if (arg === "--purge-data") {
      options.purgeData = true;
      continue;
    }
    if (arg === "--purge-runtimes") {
      options.purgeRuntimes = true;
      continue;
    }
    if (arg === "--keep-user-config") {
      options.keepUserConfig = true;
      continue;
    }
    if (arg === "--confirm") {
      options.confirm = true;
      continue;
    }
    if (arg === "--silent") {
      options.silent = true;
      continue;
    }
    if (arg === "--preview") {
      options.preview = true;
      continue;
    }
    if (arg === "--apply") {
      options.apply = true;
      continue;
    }
    if (arg === "--force") {
      options.force = true;
      continue;
    }
    if (arg === "--check") {
      options.check = true;
      continue;
    }
    if (arg === "--yes") {
      options.yes = true;
      continue;
    }
    if (arg === "--no-apply") {
      options.noApply = true;
      continue;
    }
    if (arg === "--keep-download") {
      options.keepDownload = true;
      continue;
    }
    if (arg === "--interactive") {
      options.interactive = true;
      continue;
    }
    if (arg === "--persist-shell-profile") {
      options.persistShellProfile = true;
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    const key = arg.replace(/^--/, "");
    const value = args[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for ${arg}`);
    }
    index += 1;
    if (key === "data-root") options.dataRoot = value;
    else if (key === "config-dir") options.configDir = value;
    else if (key === "config") options.configPath = value;
    else if (key === "registry") options.registry = value;
    else if (key === "recipes-dir") options.recipesDir = value;
    else if (key === "output-dir") options.outputDir = value;
    else if (key === "components") options.components = value;
    else if (key === "skip-components") options.skipComponents = value;
    else if (key === "import-manifest") options.importManifest = value;
    else if (key === "progress-format") options.progressFormat = value;
    else if (key === "progress-log") options.progressLog = value;
    else if (key === "uninstall-mode") options.uninstallMode = value;
    else if (key === "output") options.output = value;
    else if (key === "npm-registry") options.npmRegistry = value;
    else if (key === "exit-marker") options.exitMarker = value;
    else if (key === "profile") {
      if (!INSTALL_PROFILES.includes(value)) {
        throw new Error(`Invalid --profile value: ${value} (expected: ${INSTALL_PROFILES.join("|")})`);
      }
      options.profile = value;
    }
    else throw new Error(`Unknown option: ${arg}`);
  }
  return { command, options };
}

function inferCommand(binName = "") {
  if (binName.includes("doctor")) return "doctor";
  if (binName.includes("migrate")) return "migrate";
  if (binName.includes("init")) return "init";
  return null;
}

function printJson(value) {
  console.log(JSON.stringify(value, null, 2));
}

function printComponents(registry) {
  const groups = new Map([
    ["plugin", []],
    ["skill", []],
  ]);
  for (const item of registry.items || []) {
    const entries = groups.get(item.kind) || [];
    entries.push({
      name: item.component || item.name,
      defaultSelected: item.defaultSelected !== false,
      required: Boolean(item.required),
      risk: item.ui?.risk || "",
    });
    groups.set(item.kind, entries);
  }
  const labels = {
    plugin: "Plugins",
    skill: "Skills",
  };
  for (const [kind, entries] of groups.entries()) {
    if (entries.length === 0) continue;
    console.log(`${labels[kind] || kind}:`);
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      const tags = [
        entry.defaultSelected ? "default" : null,
        entry.required ? "required" : null,
      ].filter(Boolean);
      console.log(`  ${entry.name}${tags.length > 0 ? ` (${tags.join(", ")})` : ""}`);
      if (entry.risk) {
        console.log(`    risk: ${entry.risk}`);
      }
    }
    console.log("");
  }
  console.log('Use --components "name1,name2" to install only selected items.');
  console.log('Use --skip-components "name1,name2" to exclude items from the default set.');
}

function printVersion() {
  // 故意打多行而不是单个版本号：让用户报问题时一次性给到我们排查需要的
  // 全部上下文（CLI 版本、运行时 Node 版本、平台、exe 物理路径）。
  const lines = [
    `mitc-bluecode-env ${CLI_VERSION}`,
    `node:     ${process.versions.node}`,
    `platform: ${process.platform}-${process.arch}`,
    `exe:      ${process.execPath}`,
  ];
  console.log(lines.join("\n"));
}

function printHelp() {
  console.log(`BlueCode environment bootstrapper

Usage:
  mitc-bluecode                                                             # enter BlueCode via managed launcher
  mitc-bluecode-env --version | -v | version                                # print CLI version + runtime info
  mitc-bluecode env <cmd>                                                   # run management CLI without conflicting with BlueCode args
  mitc-bluecode env upgrade    [--check] [--yes] [--silent] [--npm-registry <url>]
                                                                            # 升级 mitc-bluecode 发行版；优先复用之前 'auto-upgrade now' 下载好的 staged 包，
                                                                            # 否则在线 npm pack 下载后再应用。--silent 走 Windows 静默安装器。
  mitc-bluecode env auto-upgrade <status|on|off|now>                        # launch 期自动升级提醒开关：
                                                                            #   status — 查看当前开关与上次检查结果、staged 信息
                                                                            #   on     — 开启提醒（默认开启）；launch 时与 telemetry 并行检查远端版本，
                                                                            #            发现新发行版/插件时弹 y/n 询问是否升级
                                                                            #   off    — 关闭提醒；launch 不再弹 prompt，已下载的 staged 包保留，
                                                                            #            手动跑 'mitc-bluecode env upgrade' 仍可升级
                                                                            #   now    — 立即在前台同步跑一次检查 + 下载 staged（不应用）
  mitc-bluecode env plugins <status|refresh> [<name>...]                    # 托管 npm 插件版本运维：
                                                                            #   status                  — 列出每个 npm 插件本地/远端版本对比
                                                                            #   refresh                 — 对所有 floating 插件强制刷新（pin 不动）
                                                                            #   refresh <name> [...]    — 仅刷新指定插件
  mitc-bluecode-env install                                                    # interactive CLI installer
  mitc-bluecode-env init       [--data-root <path>] [--components <csv>] [--progress-format line]
  mitc-bluecode-env launch     [-- <bluecode args...>]                     # report launch, check update, then enter BlueCode
  mitc-bluecode-env components                                                  # list optional plugins/skills
  mitc-bluecode-env doctor     [--data-root <path>]
  mitc-bluecode-env diag       [--output <zip>]                              # collect diagnostic bundle (no user-state data)
  mitc-bluecode-env upgrade    [--check] [--yes] [--silent] [--npm-registry <url>]
                                                                              # 同 'mitc-bluecode env upgrade'，详见上方中文说明。
  mitc-bluecode-env auto-upgrade <status|on|off|now>                          # 同 'mitc-bluecode env auto-upgrade'。
  mitc-bluecode-env plugins <status|refresh> [<name>...]                      # 同 'mitc-bluecode env plugins'。
  mitc-bluecode-env rollback   [--confirm]                                   # release the distro takeover, keep plugin data
  mitc-bluecode-env uninstall  [--confirm] [--purge-runtimes] [--purge-data] # full removal
  mitc-bluecode-env snapshot   [--preview | --apply [--force]]               # inspect / rebuild pre-install snapshot
  mitc-bluecode-env migrate    [--data-root <path>] [--dry-run]
  mitc-bluecode-env validate-scenarios [--output-dir <path>]
  mitc-bluecode-env paths      [--data-root <path>]
  mitc-bluecode-env env        [--data-root <path>]

rollback vs uninstall:
  rollback  : restore Windows HKCU env or remove Unix launcher/env files;
              KEEPS <dataRoot> data/plugins so a later 'init' can re-enable.
  uninstall : everything rollback does + deletes manifest and <dataRoot> data;
              add --purge-runtimes to also remove managed node/bun runtimes.

Options:
  --profile <isolated|default>  Choose install profile (isolated paths vs. BlueCode default paths).
                              Default: Windows -> isolated; macOS/Linux -> default.
                              Override with env MITC_BLUECODE_PROFILE.
  --data-root <path>          Store managed assets outside the official config dir.
  --config-dir <path>         Override ~/.config/bluecode.
  --config <path>             Override bluecode.json path.
  --registry <path>           Use a custom managed-items registry.
  --npm-registry <url>        Upgrade source registry; default https://npm.vmic.xyz/.
  --recipes-dir <path>        Use a custom recipes directory.
  --output-dir <path>         Scenario validation output directory.
  --components <csv>          Only install the listed components (comma-separated).
  --skip-components <csv>     Exclude the listed components from default install.
  --import-manifest <path>    Import scanned user-level skills/agents from installer manifest.
  --progress-format <fmt>     "line" emits PROGRESS lines for GUI installers; default suppresses them.
  --progress-log <path>       Tee progress lines to a file (used by Inno Setup wizard).
  --dry-run                   Print planned changes without writing files.
  --skip-dependency-install   Configure items without invoking npm install for skills.
  --skip-environment-persist  Do not write Windows user env or Unix env file.
  --persist-shell-profile     Unix init: append source block to ~/.bashrc or ~/.zshrc.
  --confirm                   Required by rollback / uninstall; init cross-mode: auto-uninstall old profile then continue.
  --keep-user-config          Uninstall: keep bluecode.json/package.json (just remove our entries).
  --purge-runtimes            Uninstall: also remove managed node/bun/npm-global runtimes.
  --purge-data                Uninstall: also remove caches, downloads, manifest, state, the dataRoot.
  --preview                   snapshot: read-only preview of the pre-install impact (default).
  --apply                     snapshot: write a fresh pre-install snapshot from current HKCU state.
  --force                     snapshot --apply: overwrite an existing snapshot.
  --interactive               init: run the interactive CLI installer.
  --silent                    Suppress final JSON dump on stdout.
  --output <path>             diag: target zip path (default: <dataRoot>\\reports\\bluecode-diag-<ts>.zip).
`);
}
