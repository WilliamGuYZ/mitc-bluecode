import fs from "node:fs/promises";
import path from "node:path";
import { copyDir, ensureDir, pathExists, readJson } from "./fs-utils.mjs";
import { normalizeMcpServerEntry } from "./import-scan.mjs";

export async function importExistingItems(paths, options = {}) {
  const logger = options.logger;
  const manifestPath = options.importManifest;
  if (!manifestPath) {
    logger?.info("import-existing", "skipped", { reason: "no import manifest provided" });
    return { enabled: false, action: "skipped", reason: "no import manifest provided" };
  }
  if (!(await pathExists(manifestPath))) {
    logger?.warn("import-existing", "skipped", { reason: "import manifest not found", manifestPath });
    return { enabled: false, action: "skipped", reason: `import manifest not found: ${manifestPath}` };
  }

  const manifest = parseImportManifest(await fs.readFile(manifestPath, "utf8"));
  // GUI 1.3.9.2 起：MCP / Plugin 与 Skills/Agents 解耦，前者独立成页且始终生效；
  // 因此 manifest.enabled=0 仅跳过 Skills/Agents/AgentMd/JSON_AGENT/REMOVE_SKILL 的处理，
  // JSON_MCP / JSON_PLUGIN / REMOVE_JSON_PLUGIN 仍走完整流程。
  // CLI 仍始终写 ENABLED=1，行为零回归。
  const skillsAgentsEnabled = Boolean(manifest.enabled);

  const result = {
    enabled: skillsAgentsEnabled,
    action: "completed",
    manifestPath,
    scannedPaths: manifest.scannedPaths,
    skills: [],
    agents: [],
    configAgents: [],
    configMcps: [],
    skipMcpNames: manifest.skipMcps.map((m) => m.name.toLowerCase()),
    detectedPlugins: [],
    removedSkills: [],
    removedPlugins: [],
  };

  logger?.info("import-existing", "start", {
    manifestPath,
    skillsAgentsEnabled,
    scannedPathCount: manifest.scannedPaths.length,
    skillCandidateCount: manifest.skills.length,
    agentCandidateCount: manifest.agents.length,
    configAgentCandidateCount: manifest.configAgents.length,
    configMcpCandidateCount: manifest.configMcps.length,
    skipMcpCount: manifest.skipMcps.length,
    pluginCandidateCount: manifest.plugins.length,
    removeSkillCandidateCount: manifest.removeSkills.length,
    removePluginCandidateCount: manifest.removePlugins.length,
  });

  await ensureDir(paths.globalSkillsDir, options);
  await ensureDir(paths.globalAgentsDir, options);

  if (skillsAgentsEnabled) {
    for (const skill of dedupeByName(manifest.skills)) {
      const entry = await importSkill(paths, skill, options);
      result.skills.push(entry);
      logger?.[entry.action === "copied" ? "info" : "warn"]("import-existing", "skill", {
        name: entry.name,
        action: entry.action,
        reason: entry.reason,
        target: entry.target,
      });
    }
    for (const skill of dedupeByName(manifest.removeSkills)) {
      const entry = await removeSkill(skill, options);
      result.removedSkills.push(entry);
      logger?.[entry.action === "removed" ? "info" : "warn"]("import-existing", "skill.remove", {
        name: entry.name,
        action: entry.action,
        reason: entry.reason,
        target: entry.target,
      });
    }
    for (const agent of dedupeByName(manifest.agents)) {
      const entry = await importAgent(paths, agent, options);
      result.agents.push(entry);
      logger?.[entry.action === "copied" ? "info" : "warn"]("import-existing", "agent.markdown", {
        name: entry.name,
        action: entry.action,
        reason: entry.reason,
        target: entry.target,
      });
    }
    for (const agent of dedupeByName(manifest.configAgents)) {
      const entry = await collectConfigAgent(agent);
      result.configAgents.push(entry);
      logger?.[entry.action === "ready" ? "info" : "warn"]("import-existing", "agent.json", {
        name: entry.name,
        action: entry.action,
        reason: entry.reason,
      });
    }
  }
  for (const mcp of dedupeByName(manifest.configMcps)) {
    const entry = await collectConfigMcp(mcp);
    result.configMcps.push(entry);
    logger?.[entry.action === "ready" ? "info" : "warn"]("import-existing", "mcp.json", {
      name: entry.name,
      action: entry.action,
      originalKey: entry.originalKey,
      reason: entry.reason,
    });
  }
  for (const plugin of dedupeByValue(manifest.plugins)) {
    result.detectedPlugins.push({
      ...plugin,
      action: "detected",
      reason: "manual migration only to protect mitc-bluecode startup stability",
    });
    logger?.info("import-existing", "plugin.detected", { value: plugin.value });
  }
  for (const plugin of dedupeByValue(manifest.removePlugins)) {
    const entry = await removePluginConfigEntry(plugin, options);
    result.removedPlugins.push(entry);
    logger?.[entry.action === "removed" ? "info" : "warn"]("import-existing", "plugin.remove", {
      value: entry.value,
      action: entry.action,
      reason: entry.reason,
      sourceConfigPath: entry.sourceConfigPath,
    });
  }

  result.importedSkillCount = result.skills.filter((entry) => entry.action === "copied").length;
  result.importedAgentCount = result.agents.filter((entry) => entry.action === "copied").length;
  result.importedConfigAgentCount = result.configAgents.filter((entry) => entry.action === "ready").length;
  result.importedConfigMcpCount = result.configMcps.filter((entry) => entry.action === "ready").length;
  result.detectedPluginCount = result.detectedPlugins.length;
  result.removedSkillCount = result.removedSkills.filter((entry) => entry.action === "removed").length;
  result.removedPluginCount = result.removedPlugins.filter((entry) => entry.action === "removed").length;
  logger?.info("import-existing", "done", {
    importedSkillCount: result.importedSkillCount,
    importedAgentCount: result.importedAgentCount,
    importedConfigAgentCount: result.importedConfigAgentCount,
    importedConfigMcpCount: result.importedConfigMcpCount,
    detectedPluginCount: result.detectedPluginCount,
    removedSkillCount: result.removedSkillCount,
    removedPluginCount: result.removedPluginCount,
  });
  return result;
}

function parseImportManifest(text) {
  const manifest = {
    enabled: false,
    scannedPaths: [],
    skills: [],
    agents: [],
    configAgents: [],
    configMcps: [],
    skipMcps: [],
    plugins: [],
    removeSkills: [],
    removePlugins: [],
  };

  const lines = String(text).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (const line of lines) {
    const parts = line.split("\t");
    const kind = parts[0];
    if (kind === "ENABLED") {
      manifest.enabled = parts[1] === "1";
      continue;
    }
    if (kind === "SCANNED" && parts.length >= 5) {
      manifest.scannedPaths.push({
        type: parts[1],
        path: parts[2],
        status: parts[3],
        count: Number(parts[4]) || 0,
      });
      continue;
    }
    if (kind === "SKILL" && parts.length >= 3) {
      manifest.skills.push({ name: parts[1], sourceDir: parts[2] });
      continue;
    }
    if (kind === "REMOVE_SKILL" && parts.length >= 3) {
      manifest.removeSkills.push({ name: parts[1], sourceDir: parts[2] });
      continue;
    }
    if (kind === "AGENT" && parts.length >= 3) {
      manifest.agents.push({ name: parts[1], sourcePath: parts[2] });
      continue;
    }
    if (kind === "JSON_AGENT" && parts.length >= 3) {
      manifest.configAgents.push({ name: parts[1], sourceConfigPath: parts[2] });
      continue;
    }
    if (kind === "JSON_MCP" && parts.length >= 3) {
      // 第 4 列 originalKey 是 v1.2.5 起新增。旧 manifest（无该列）按 "mcp" 处理，向后兼容。
      manifest.configMcps.push({
        name: parts[1],
        sourceConfigPath: parts[2],
        originalKey: parts[3] === "mcpServers" ? "mcpServers" : "mcp",
      });
      continue;
    }
    if (kind === "SKIP_MCP" && parts.length >= 2) {
      manifest.skipMcps.push({ name: parts[1] });
      continue;
    }
    if (kind === "JSON_PLUGIN" && parts.length >= 3) {
      manifest.plugins.push({ value: parts[1], sourceConfigPath: parts[2] });
      continue;
    }
    if (kind === "REMOVE_JSON_PLUGIN" && parts.length >= 3) {
      manifest.removePlugins.push({ value: parts[1], sourceConfigPath: parts[2] });
    }
  }
  return manifest;
}

function dedupeByName(items) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    const key = String(item?.name || "").toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

function dedupeByValue(items) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    const key = String(item?.value || "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

async function importSkill(paths, skill, options) {
  const targetDir = path.join(paths.globalSkillsDir, skill.name);
  if (!(await pathExists(skill.sourceDir))) {
    return { ...skill, action: "skipped", reason: "source missing", target: targetDir };
  }
  if (await pathExists(targetDir)) {
    return { ...skill, action: "skipped", reason: "target already exists", target: targetDir };
  }
  if (!options.dryRun) await copyDir(skill.sourceDir, targetDir, options);
  return { ...skill, action: "copied", target: targetDir };
}

async function removeSkill(skill, options) {
  const target = skill.sourceDir;
  if (!target) {
    return { ...skill, action: "skipped", reason: "source missing", target };
  }
  if (!(await pathExists(target))) {
    return { ...skill, action: "skipped", reason: "target missing", target };
  }
  if (!options.dryRun) {
    await fs.rm(target, { recursive: true, force: true });
  }
  return { ...skill, action: "removed", target };
}

async function removePluginConfigEntry(plugin, options) {
  const sourceConfigPath = plugin.sourceConfigPath;
  if (!sourceConfigPath || !(await pathExists(sourceConfigPath))) {
    return { ...plugin, action: "skipped", reason: "source config missing" };
  }
  let config;
  try {
    config = await readJson(sourceConfigPath);
  } catch (error) {
    return { ...plugin, action: "skipped", reason: `cannot parse source config: ${error?.message || String(error)}` };
  }
  if (!Array.isArray(config.plugin)) {
    return { ...plugin, action: "skipped", reason: "source config plugin array missing" };
  }
  const before = config.plugin.length;
  config.plugin = config.plugin.filter((value) => value !== plugin.value);
  if (config.plugin.length === before) {
    return { ...plugin, action: "skipped", reason: "plugin entry not found" };
  }
  if (!options.dryRun) {
    await fs.writeFile(sourceConfigPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  }
  return { ...plugin, action: "removed" };
}

async function importAgent(paths, agent, options) {
  const targetPath = path.join(paths.globalAgentsDir, path.basename(agent.sourcePath));
  if (!(await pathExists(agent.sourcePath))) {
    return { ...agent, action: "skipped", reason: "source missing", target: targetPath };
  }
  if (await pathExists(targetPath)) {
    return { ...agent, action: "skipped", reason: "target already exists", target: targetPath };
  }
  if (!options.dryRun) {
    await ensureDir(paths.globalAgentsDir, options);
    await fs.copyFile(agent.sourcePath, targetPath);
  }
  return { ...agent, action: "copied", target: targetPath };
}

async function collectConfigAgent(agent) {
  if (!(await pathExists(agent.sourceConfigPath))) {
    return { ...agent, action: "skipped", reason: "source config missing" };
  }
  let config;
  try {
    config = await readJson(agent.sourceConfigPath);
  } catch (error) {
    return { ...agent, action: "skipped", reason: `cannot parse source config: ${error?.message || String(error)}` };
  }
  const value = config?.agent?.[agent.name];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...agent, action: "skipped", reason: "source config agent missing or invalid" };
  }
  return { ...agent, action: "ready", value };
}

// 从源 bluecode.json 把指定的 mcp / mcpServers 条目读出并归一化到 BlueCode 原生形态。
// 与 collectConfigAgent 对齐：缺失/无法转换 -> action: "skipped"，绝不写残缺数据。
async function collectConfigMcp(mcp) {
  if (!(await pathExists(mcp.sourceConfigPath))) {
    return { ...mcp, action: "skipped", reason: "source config missing" };
  }
  let config;
  try {
    config = await readJson(mcp.sourceConfigPath);
  } catch (error) {
    return { ...mcp, action: "skipped", reason: `cannot parse source config: ${error?.message || String(error)}` };
  }
  const sourceMap = mcp.originalKey === "mcpServers" ? config?.mcpServers : config?.mcp;
  const raw = sourceMap?.[mcp.name];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...mcp, action: "skipped", reason: "source config mcp entry missing or invalid" };
  }
  const normalized = normalizeMcpServerEntry(raw, mcp.originalKey);
  if (!normalized.ok) {
    return { ...mcp, action: "skipped", reason: `unconvertible: ${normalized.reason}` };
  }
  return { ...mcp, action: "ready", value: normalized.value };
}
