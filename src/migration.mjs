import fs from "node:fs/promises";
import path from "node:path";
import { pathExists, readJson, writeJson } from "./fs-utils.mjs";

export async function inspectExistingEnvironment(paths) {
  const checks = [
    ["bluecodeConfig", paths.configPath],
    ["globalPluginDir", paths.globalPluginDir],
    ["globalSkillsDir", paths.globalSkillsDir],
    ["bluecodeCacheDir", paths.bluecodeCacheDir],
    ["userOpencodeDir", paths.userOpencodeDir],
    ["manifest", paths.manifestPath],
  ];

  const found = {};
  for (const [key, targetPath] of checks) {
    found[key] = {
      path: targetPath,
      exists: await pathExists(targetPath),
    };
  }

  return found;
}

export async function writeMigrationReport(paths, environment, options = {}) {
  // outcome 是 1.2.2 引入的可选第四参（向后兼容：1.2.1 调用方仍可传 3 参或省略 outcome）。
  // 用户出问题时这个 report 是第一现场指引：要看完整 init 详情就去 outcome.initLogPath，
  // 看具体哪些 plugin / runtime 出错就翻 outcome.installFailures 和 outcome.runtime。
  const outcome = options.outcome || null;
  const report = {
    generatedAt: new Date().toISOString(),
    profile: paths.profile || "isolated",
    paths: {
      configDir: paths.configDir,
      dataRoot: paths.dataRoot,
      bluecodeCacheDir: paths.bluecodeCacheDir,
      reportsDir: paths.reportsDir,
    },
    environment,
    policy: {
      overwriteUserFiles: false,
      defaultAction: "add-missing-managed-items",
    },
  };
  if (outcome) {
    report.outcome = sanitizeOutcomeForReport(outcome);
  }
  const reportPath = path.join(paths.reportsDir, `migration-report-${Date.now()}.json`);
  await writeJson(reportPath, report, options);
  return reportPath;
}

// 把 init 的全链路结果裁成 report 可序列化的形式，避免循环引用 / 大字段，
// 但保留所有诊断必备字段（initLogPath、installFailures、各阶段 result 摘要）。
function sanitizeOutcomeForReport(outcome) {
  return {
    initLogPath: outcome.initLogPath || null,
    initLogSummaryOnly: Boolean(outcome.initLogSummaryOnly),
    runtime: serializeRuntime(outcome.runtime),
    config: serializeConfig(outcome.configResult),
    importedExisting: serializeImported(outcome.importedExisting),
    installResults: serializeInstallResults(outcome.installResults),
    installFailures: Array.isArray(outcome.installFailures) ? outcome.installFailures : [],
    aborted: Boolean(outcome.aborted),
    abortReason: outcome.abortReason || null,
  };
}

function serializeRuntime(runtime) {
  if (!runtime) return null;
  return {
    skipped: Boolean(runtime.skipped),
    reason: runtime.reason || null,
    results: Array.isArray(runtime.results)
      ? runtime.results.map((entry) => ({
          name: entry.name,
          action: entry.action,
          installProfile: entry.installProfile,
          target: entry.target,
          version: entry.version,
          reason: entry.reason,
          variables: entry.variables,
          preservedVariables: entry.preservedVariables,
          home: entry.home,
          fallbackReason: entry.fallbackReason,
          source: entry.source,
        }))
      : [],
  };
}

function serializeConfig(configResult) {
  if (!configResult) return null;
  return {
    changed: configResult.changed,
    pluginCount: configResult.pluginCount,
    importedAgentCount: configResult.importedAgentCount,
    skippedImportedAgentCount: configResult.skippedImportedAgentCount,
    targetAgentState: configResult.targetAgentState,
    staleEntriesRemoved: configResult.staleEntriesRemoved || [],
  };
}

function serializeImported(importedExisting) {
  if (!importedExisting) return null;
  return {
    enabled: Boolean(importedExisting.enabled),
    action: importedExisting.action,
    reason: importedExisting.reason,
    importedSkillCount: importedExisting.importedSkillCount || 0,
    importedAgentCount: importedExisting.importedAgentCount || 0,
    importedConfigAgentCount: importedExisting.importedConfigAgentCount || 0,
    detectedPluginCount: importedExisting.detectedPluginCount || 0,
  };
}

function serializeInstallResults(installResults) {
  if (!Array.isArray(installResults)) return [];
  return installResults.map((entry) => ({
    name: entry.name,
    kind: entry.kind,
    action: entry.action,
    spec: entry.spec,
    reason: entry.reason,
    package: entry.package,
    target: entry.target,
    omoConfigureAction: entry.omoConfigure?.action,
    omoConfigureReason: entry.omoConfigure?.reason,
    legacyEntryCleanupAction: entry.legacyEntryCleanup?.action,
  }));
}

export async function backupConfig(paths, options = {}) {
  if (!(await pathExists(paths.configPath))) return null;
  const backupPath = path.join(paths.backupDir, `bluecode-${Date.now()}.json`);
  if (!options.dryRun) {
    await fs.mkdir(path.dirname(backupPath), { recursive: true });
    await fs.copyFile(paths.configPath, backupPath);
  }
  return backupPath;
}

export async function readExistingManifest(paths) {
  return readJson(paths.manifestPath, null);
}
