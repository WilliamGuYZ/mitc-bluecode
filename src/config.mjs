import fs from "node:fs/promises";
import path from "node:path";
import { pathExists, readJson, uniqueSorted, writeJson } from "./fs-utils.mjs";

export async function mergeBluecodeConfig(paths, registry, options = {}) {
  const logger = options.logger;
  const config = await readJson(paths.configPath, {});
  const managedPluginEntries = registry.items
    .filter((item) => item.kind === "plugin")
    .map((item) => resolvePluginEntry(paths, item))
    .filter(Boolean);
  const managedPluginIdentities = collectManagedPluginIdentities(registry.items);
  const availableManagedPluginIdentities = collectManagedPluginIdentities(registry.availableItems || registry.items);

  const legacyPluginRemovals = collectLegacyPluginRemovals(registry, managedPluginEntries);
  const existingPlugins = Array.isArray(config.plugin) ? config.plugin : [];
  const { kept: keptExistingPlugins, removed: staleEntriesRemoved } =
    filterLegacyPluginEntries(existingPlugins, legacyPluginRemovals, {
      availableManagedPluginIdentities,
      selectedManagedPluginIdentities: managedPluginIdentities,
    });

  const importedAgents = normalizeImportedEntries(options.importedAgents || []);
  const agentMerge = mergeNamedMap(config.agent, importedAgents);
  // mcp 与 agent 是同构的命名 map，复用同一个 merge 实现，existing-wins。
  // skipMcpNames：GUI 勾选页面上用户主动取消勾选的 MCP 名称集合，
  // 在 merge 前从目标 map 中移除，实现"选择性迁移"而非纯增量。
  const importedMcps = normalizeImportedEntries(options.importedMcps || []);
  const skipMcpNames = new Set(options.skipMcpNames || []);
  const mcpMerge = mergeNamedMap(config.mcp, importedMcps, { skipNames: skipMcpNames });
  const nextConfig = {
    ...withoutManagedMetadata(config),
    plugin: uniqueSorted([...keptExistingPlugins, ...managedPluginEntries]),
  };
  if (agentMerge.shouldWrite) nextConfig.agent = agentMerge.value;
  if (mcpMerge.shouldWrite) nextConfig.mcp = mcpMerge.value;
  const omoSidecarMerge = await purgeOmoSidecarWhenUnselected(paths, nextConfig, {
    availableManagedPluginIdentities,
    selectedManagedPluginIdentities: managedPluginIdentities,
    dryRun: Boolean(options.dryRun),
  });

  const before = JSON.stringify(config);
  const after = JSON.stringify(nextConfig);
  await writeJson(paths.configPath, nextConfig, options);
  // 同时把合并前/后的 plugin 数组扔给 logger，让用户出问题时能直接看到 init
  // 改动了什么。staleEntriesRemoved 已经在 collectInstallFailures 之外的入口
  // 单独 progress.note，但日志仍要保留一份机器可读快照。
  logger?.info("config", "merge.done", {
    changed: before !== after,
    pluginCountBefore: existingPlugins.length,
    pluginCountAfter: nextConfig.plugin.length,
    staleEntriesRemovedCount: staleEntriesRemoved.length,
    importedAgentCount: agentMerge.importedCount,
    skippedImportedAgentCount: agentMerge.skippedCount,
    targetAgentState: agentMerge.state,
    importedMcpCount: mcpMerge.importedCount,
    skippedImportedMcpCount: mcpMerge.skippedCount,
    skippedMcpRemovalCount: mcpMerge.skippedRemovalCount,
    targetMcpState: mcpMerge.state,
    pluginBefore: existingPlugins,
    pluginAfter: nextConfig.plugin,
    staleEntriesRemoved,
    omoSidecarMerge,
  });
  return {
    changed: before !== after,
    pluginCount: nextConfig.plugin.length,
    importedAgentCount: agentMerge.importedCount,
    skippedImportedAgentCount: agentMerge.skippedCount,
    targetAgentState: agentMerge.state,
    importedMcpCount: mcpMerge.importedCount,
    skippedImportedMcpCount: mcpMerge.skippedCount,
    skippedMcpRemovalCount: mcpMerge.skippedRemovalCount,
    targetMcpState: mcpMerge.state,
    staleEntriesRemoved,
    omoSidecarMerge,
  };
}

// omo 未选时，把 oh-my-openagent.json 里登记的 agent/category key 从 bluecode.json
// 中精确剔除，再删除 sidecar 本身。
// 设计要点（保留兼容性，避免误伤用户自定义）：
//   - 只删除 sidecar 中列出的 key，不动其它 key；
//   - sidecar 缺失时回退到 configDir 下最新的 oh-my-openagent.json.backup-* 备份（omo 自身在
//     rewriteOmoModel 时产生）；再不济回退到 paths.backupDir 下的 omo-*.json（本工具产生）；
//     都没有时 → skipped，绝不盲猜，避免误伤用户自定义 agent/categories。
//   - 删完后若 nextConfig.agent / nextConfig.categories 为空对象，则把这两个顶层 key 一并去掉。
async function purgeOmoSidecarWhenUnselected(paths, nextConfig, options = {}) {
  const isAvailableManaged =
    options.availableManagedPluginIdentities?.has("omo") || KNOWN_MANAGED_IDENTITIES.has("omo");
  if (!isAvailableManaged) {
    return { action: "skipped", reason: "omo not in available managed plugins" };
  }
  if (options.selectedManagedPluginIdentities?.has("omo")) {
    return { action: "skipped", reason: "omo selected" };
  }
  if (!paths.configDir) {
    return { action: "skipped", reason: "configDir unavailable" };
  }
  const sidecarPath = path.join(paths.configDir, "oh-my-openagent.json");

  let sidecar = null;
  let sidecarSource = null;
  if (await pathExists(sidecarPath)) {
    try {
      sidecar = await readJson(sidecarPath);
      sidecarSource = { kind: "sidecar", path: sidecarPath };
    } catch (error) {
      return { action: "warning", reason: `cannot parse oh-my-openagent.json: ${error?.message || String(error)}`, target: sidecarPath };
    }
  }
  if (!sidecar) {
    const fallback = await loadLatestOmoBackup(paths);
    if (fallback) {
      sidecar = fallback.content;
      sidecarSource = { kind: "backup", path: fallback.path };
    }
  }
  if (!sidecar) {
    return {
      action: "skipped",
      reason: "oh-my-openagent.json (and no usable backup) not found; bluecode.json agent/categories left untouched to avoid clobbering user-defined entries",
      target: sidecarPath,
    };
  }

  const sidecarAgents = plainObjectOrNull(sidecar.agents);
  const sidecarCategories = plainObjectOrNull(sidecar.categories);
  const removedAgentKeys = [];
  const removedCategoryKeys = [];

  if (sidecarAgents && plainObjectOrNull(nextConfig.agent)) {
    for (const key of Object.keys(sidecarAgents)) {
      if (Object.prototype.hasOwnProperty.call(nextConfig.agent, key)) {
        delete nextConfig.agent[key];
        removedAgentKeys.push(key);
      }
    }
    if (Object.keys(nextConfig.agent).length === 0) {
      delete nextConfig.agent;
    }
  }
  if (sidecarCategories && plainObjectOrNull(nextConfig.categories)) {
    for (const key of Object.keys(sidecarCategories)) {
      if (Object.prototype.hasOwnProperty.call(nextConfig.categories, key)) {
        delete nextConfig.categories[key];
        removedCategoryKeys.push(key);
      }
    }
    if (Object.keys(nextConfig.categories).length === 0) {
      delete nextConfig.categories;
    }
  }

  if (!options.dryRun && sidecarSource?.kind === "sidecar") {
    await fs.rm(sidecarPath, { force: true });
  }
  return {
    action: "purged",
    target: sidecarPath,
    source: sidecarSource,
    removedAgentKeys,
    removedCategoryKeys,
  };
}

// 兜底：当 oh-my-openagent.json 已被旧版 fold 逻辑删掉时，按时间倒序回退到：
//   1) configDir 下的 oh-my-openagent.json.backup-* （omo install 跑 rewriteOmoModel 前的备份，
//      与 sidecar 同结构，含完整 agents/categories）
//   2) paths.backupDir 下的 omo-*.json （本工具 backupOmoConfig 写的备份，同样含完整结构）
// 任何一个能解析成 { agents | categories } 的 plain object 即视为可用。
async function loadLatestOmoBackup(paths) {
  const candidates = [];
  if (paths.configDir && (await pathExists(paths.configDir))) {
    try {
      const entries = await fs.readdir(paths.configDir);
      for (const name of entries) {
        if (/^oh-my-openagent\.json\.backup-/i.test(name)) {
          candidates.push(path.join(paths.configDir, name));
        }
      }
    } catch (_) {
      // ignore: 目录不可读时回退到下一来源
    }
  }
  if (paths.backupDir && (await pathExists(paths.backupDir))) {
    try {
      const entries = await fs.readdir(paths.backupDir);
      for (const name of entries) {
        if (/^omo-.*\.json$/i.test(name)) {
          candidates.push(path.join(paths.backupDir, name));
        }
      }
    } catch (_) {
      // 同上
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort(); // 文件名带 ISO timestamp，字典序即时间序
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const candidate = candidates[i];
    try {
      const content = await readJson(candidate);
      if (content && typeof content === "object" && (content.agents || content.categories)) {
        return { path: candidate, content };
      }
    } catch (_) {
      // 解析失败的备份直接跳过
    }
  }
  return null;
}

function plainObjectOrNull(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value;
}

// 收集所有 managed plugin 的 legacyPluginEntries（用于改名场景剔除旧别名）。
// 严格剔除当前 pluginEntry 自己，避免 registry 配错时出现"先剔除再加回"的环形。
function collectLegacyPluginRemovals(registry, managedPluginEntries) {
  const currentManaged = new Set(
    managedPluginEntries.filter((entry) => typeof entry === "string").map((entry) => entry),
  );
  const removals = new Map(); // legacyEntry -> [{ itemName, replacement }]
  for (const item of registry.items) {
    if (item.kind !== "plugin") continue;
    const legacy = Array.isArray(item.source?.legacyPluginEntries)
      ? item.source.legacyPluginEntries
      : [];
    if (legacy.length === 0) continue;
    const replacement = item.source?.pluginEntry || item.source?.spec || item.source?.package || item.name;
    for (const legacyEntry of legacy) {
      if (typeof legacyEntry !== "string" || legacyEntry.length === 0) continue;
      if (currentManaged.has(legacyEntry)) continue; // 防御 registry 配错（环形）
      const list = removals.get(legacyEntry) || [];
      list.push({ itemName: item.name, replacement });
      removals.set(legacyEntry, list);
    }
  }
  return removals;
}

// 仅按字符串字面值精确匹配剔除；非字符串项（对象/null 等）一律保留，避免误伤用户自定义结构。
//
// "未选 managed 剔除"的判定来源有两个，二选一即生效：
//   1. availableManagedPluginIdentities：当前 registry 实际声明的 managed plugin（动态、跟随 release-preinstall.json）；
//   2. KNOWN_MANAGED_IDENTITIES：硬编码的"曾经被本工具管理过的 plugin"兜底集合。
// 加入兜底是为了处理一种回退场景：旧版本预装过的 plugin（如 opencode-agent-memory / opencode-damage-control），
// 在新版 release-preinstall.json 不再列出时会被 apply-preinstall-defaults.ps1 从 build registry 中删掉。
// 没有兜底集合的话，bluecode.json 里残留的字符串会被误判为"用户自定义"而保留下来。
// 添加新 plugin 时必须同步更新 KNOWN_MANAGED_IDENTITIES 与 pluginIdentity()。
function filterLegacyPluginEntries(plugins, legacyRemovals, managedSelection = {}) {
  const availableManagedPluginIdentities = managedSelection.availableManagedPluginIdentities || new Set();
  const selectedManagedPluginIdentities = managedSelection.selectedManagedPluginIdentities || new Set();
  const kept = [];
  const removed = [];
  for (const entry of plugins) {
    if (typeof entry === "string" && legacyRemovals.has(entry)) {
      const owners = legacyRemovals.get(entry) || [];
      removed.push({
        entry,
        replacedBy: owners.map((o) => o.replacement),
        owners: owners.map((o) => o.itemName),
      });
      continue;
    }
    if (typeof entry === "string") {
      const identity = pluginIdentity(entry);
      const isManaged =
        availableManagedPluginIdentities.has(identity) || KNOWN_MANAGED_IDENTITIES.has(identity);
      if (isManaged && !selectedManagedPluginIdentities.has(identity)) {
        removed.push({
          entry,
          replacedBy: [],
          owners: ["unselected-managed-plugin"],
        });
        continue;
      }
    }
    kept.push(entry);
  }
  return { kept, removed };
}

// 与 pluginIdentity() 中的硬编码列表保持一致；任何被识别为下列 identity 之一的 plugin
// 都视为"工具管理过的 plugin"，未选时应被清理（即便当前 release-preinstall 已剔除它）。
const KNOWN_MANAGED_IDENTITIES = new Set([
  "omo",
  "opencode-agent-memory",
  "opencode-damage-control",
  "opencode-mem",
  "bluecode-guard",
  "mitc-bluecode-guard",
  "superpowers",
]);

function collectManagedPluginIdentities(items = []) {
  const identities = new Set();
  for (const item of items || []) {
    if (item?.kind !== "plugin") continue;
    [
      item.name,
      item.component,
      item.source?.pluginEntry,
      item.source?.package,
      ...(item.source?.legacyPluginEntries || []),
    ]
      .filter(Boolean)
      .forEach((value) => identities.add(pluginIdentity(value)));
  }
  return identities;
}

function pluginIdentity(value) {
  const text = String(value || "").toLowerCase();
  if (text.includes("oh-my-openagent") || text.includes("oh-my-opencode")) return "omo";
  if (text.includes("opencode-agent-memory")) return "opencode-agent-memory";
  if (text.includes("opencode-damage-control")) return "opencode-damage-control";
  if (text.includes("opencode-mem")) return "opencode-mem";
  if (text.includes("mitc-bluecode-guard")) return "mitc-bluecode-guard";
  if (text.includes("bluecode-guard")) return "bluecode-guard";
  if (text.includes("superpowers")) return "superpowers";
  return text.replace(/^file:\/\//, "").replace(/[\\/@]+/g, "-");
}

export function resolvePluginEntry(paths, item) {
  const strategy = item.install?.strategy;
  if (strategy === "bluecode-npm-plugin") {
    return item.source?.pluginEntry || item.source?.spec || item.source?.package || item.name;
  }
  if (strategy === "github-archive-plugin") {
    const installSubdir = item.source?.installSubdir;
    const pluginEntryRel = item.source?.pluginEntryRel;
    if (!installSubdir || !pluginEntryRel) return null;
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
    const segments = String(installSubdir).split(/[\\/]+/).filter(Boolean);
    if (segments.length === 0) return null;
    const base = baseMap[segments[0]];
    if (!base) return null;
    const target = path.join(base, ...segments.slice(1), ...pluginEntryRel.split(/[\\/]+/));
    return target.replace(/\\/g, "/");
  }
  return null;
}

function withoutManagedMetadata(config) {
  const { xBluecodeEnv, ...rest } = config;
  return rest;
}

// 通用入口：把 importExistingItems 输出（数组形态、含 action）规范成
// "{ name, value, sourceConfigPath }" 的列表。agent 与 mcp 都用这个。
function normalizeImportedEntries(entries) {
  const result = [];
  for (const entry of entries) {
    if (!entry || entry.action !== "ready") continue;
    const name = String(entry.name || "").trim();
    if (!name) continue;
    if (!entry.value || typeof entry.value !== "object" || Array.isArray(entry.value)) continue;
    result.push({ name, value: entry.value, sourceConfigPath: entry.sourceConfigPath });
  }
  return result;
}

// 命名 map（agent / mcp 同构）合并：existing-wins。
// - existingMap 为非 plain object 时保持不动并把 imported 全部计入 skipped
// - options.skipNames: 需要从目标 map 中移除的 key 集合（大小写不敏感），
//   用于 MCP 迁移场景：用户在 GUI 取消勾选的 MCP 应从目标 bluecode.json 中删除。
// - 返回 { shouldWrite, value, importedCount, skippedCount, skippedRemovalCount, state }
function mergeNamedMap(existingMap, importedEntries, options = {}) {
  const skipNames = options.skipNames || new Set();
  const hasSkips = skipNames.size > 0;

  if (importedEntries.length === 0 && !hasSkips) {
    return {
      shouldWrite: isPlainObject(existingMap),
      value: existingMap,
      importedCount: 0,
      skippedCount: 0,
      skippedRemovalCount: 0,
      state: isPlainObject(existingMap) ? "unchanged" : "absent",
    };
  }
  if (existingMap !== undefined && !isPlainObject(existingMap)) {
    return {
      shouldWrite: false,
      value: existingMap,
      importedCount: 0,
      skippedCount: importedEntries.length,
      skippedRemovalCount: 0,
      state: "skipped-invalid-target",
    };
  }

  const base = isPlainObject(existingMap) ? { ...existingMap } : {};
  let skippedRemovalCount = 0;

  // 先移除 skipNames 中的条目
  if (hasSkips) {
    for (const key of Object.keys(base)) {
      if (skipNames.has(key.toLowerCase())) {
        delete base[key];
        skippedRemovalCount += 1;
      }
    }
  }

  let importedCount = 0;
  let skippedCount = 0;
  for (const entry of importedEntries) {
    if (Object.prototype.hasOwnProperty.call(base, entry.name)) {
      skippedCount += 1;
      continue;
    }
    base[entry.name] = entry.value;
    importedCount += 1;
  }

  const changed = importedCount > 0 || skippedRemovalCount > 0;
  return {
    shouldWrite: Object.keys(base).length > 0,
    value: base,
    importedCount,
    skippedCount,
    skippedRemovalCount,
    state: changed ? "merged" : "unchanged",
  };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export async function mergePackageJson(paths, registry, options = {}) {
  const pkg = await readJson(paths.packageJsonPath, {
    private: true,
    dependencies: {},
  });
  const dependencies = { ...(pkg.dependencies || {}) };
  const localDeps = registry.items.flatMap((item) => item.dependencies || []);
  for (const dep of localDeps) {
    if (dep?.name && dep?.version) dependencies[dep.name] = dep.version;
  }
  const nextPackage = {
    ...pkg,
    private: true,
    dependencies,
  };
  await writeJson(paths.packageJsonPath, nextPackage, options);
  return {
    changed: JSON.stringify(pkg) !== JSON.stringify(nextPackage),
    dependencyCount: Object.keys(dependencies).length,
  };
}
