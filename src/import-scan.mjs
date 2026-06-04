import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathExists, readJson } from "./fs-utils.mjs";

const SUPERPOWERS_SKILLS = new Set([
  "brainstorming",
  "dispatching-parallel-agents",
  "executing-plans",
  "finishing-a-development-branch",
  "receiving-code-review",
  "requesting-code-review",
  "subagent-driven-development",
  "systematic-debugging",
  "test-driven-development",
  "using-git-worktrees",
  "using-superpowers",
  "verification-before-completion",
  "writing-plans",
  "writing-skills",
]);

export async function scanExistingItems(paths, registry, options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const selectedComponents = new Set((registry.items || []).map((item) => item.component || item.name));
  const managedSkillRoots = uniquePaths([
    paths?.globalSkillsDir,
    paths?.configDir ? path.join(paths.configDir, "skills") : null,
    process.env.OPENCODE_CONFIG_DIR ? path.join(process.env.OPENCODE_CONFIG_DIR, "skills") : null,
    process.env.BLUECODE_CONFIG_DIR ? path.join(process.env.BLUECODE_CONFIG_DIR, "skills") : null,
  ]);
  const nativeSkillRoots = uniquePaths([
    path.join(homeDir, ".config", "opencode", "skills"),
    path.join(homeDir, ".config", "bluecode", "skills"),
    path.join(homeDir, ".claude", "skills"),
    path.join(homeDir, ".agents", "skills"),
  ]);
  const skillRoots = uniquePaths([
    ...managedSkillRoots,
    ...nativeSkillRoots,
  ]);
  const agentRoots = uniquePaths([
    process.env.OPENCODE_CONFIG_DIR ? path.join(process.env.OPENCODE_CONFIG_DIR, "agents") : null,
    process.env.OPENCODE_CONFIG_DIR ? path.join(process.env.OPENCODE_CONFIG_DIR, "agent") : null,
    process.env.BLUECODE_CONFIG_DIR ? path.join(process.env.BLUECODE_CONFIG_DIR, "agents") : null,
    process.env.BLUECODE_CONFIG_DIR ? path.join(process.env.BLUECODE_CONFIG_DIR, "agent") : null,
    path.join(homeDir, ".config", "opencode", "agents"),
    path.join(homeDir, ".config", "opencode", "agent"),
    path.join(homeDir, ".config", "bluecode", "agents"),
    path.join(homeDir, ".config", "bluecode", "agent"),
  ]);
  const configFiles = uniquePaths([
    process.env.OPENCODE_CONFIG_DIR ? path.join(process.env.OPENCODE_CONFIG_DIR, "bluecode.json") : null,
    process.env.BLUECODE_CONFIG_DIR ? path.join(process.env.BLUECODE_CONFIG_DIR, "bluecode.json") : null,
    path.join(homeDir, ".config", "opencode", "bluecode.json"),
    path.join(homeDir, ".config", "bluecode", "bluecode.json"),
  ]);

  const skills = await scanSkillRoots(skillRoots, homeDir, selectedComponents, managedSkillRoots);
  const agents = await scanAgentRoots(agentRoots);
  const config = await scanConfigFiles(configFiles);
  return {
    scanRoots: {
      nativeSkillRoots,
      managedSkillRoots,
    },
    skills,
    agents,
    configAgents: config.configAgents,
    configMcps: config.configMcps,
    plugins: filterPreinstalledPlugins(config.plugins, registry),
  };
}

export function buildImportManifestText(selection) {
  const lines = ["ENABLED\t1"];
  for (const skill of selection.skills || []) {
    lines.push(["SKILL", skill.name, skill.sourceDir].join("\t"));
  }
  for (const skill of selection.removeSkills || []) {
    lines.push(["REMOVE_SKILL", skill.name, skill.sourceDir].join("\t"));
  }
  for (const agent of selection.agents || []) {
    lines.push(["AGENT", agent.name, agent.sourcePath].join("\t"));
  }
  for (const agent of selection.configAgents || []) {
    lines.push(["JSON_AGENT", agent.name, agent.sourceConfigPath].join("\t"));
  }
  for (const mcp of selection.configMcps || []) {
    // 4 列: name | sourceConfigPath | originalKey(mcp|mcpServers)
    // originalKey 决定 importExisting 阶段从源 JSON 的哪个字段把对象体读回来。
    lines.push(["JSON_MCP", mcp.name, mcp.sourceConfigPath, mcp.originalKey || "mcp"].join("\t"));
  }
  for (const plugin of selection.plugins || []) {
    lines.push(["JSON_PLUGIN", plugin.value, plugin.sourceConfigPath].join("\t"));
  }
  return `${lines.join("\n")}\n`;
}

async function scanSkillRoots(roots, homeDir, selectedComponents, managedSkillRoots = []) {
  const byName = new Map();
  for (const root of roots) {
    if (!(await pathExists(root))) continue;
    const entries = await fs.readdir(root, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const skillDir = path.join(root, entry.name);
      if (!(await pathExists(path.join(skillDir, "SKILL.md")))) continue;
      const key = entry.name.toLowerCase();
      const candidate = {
        name: entry.name,
        sourceDir: skillDir,
        state: classifySkill(entry.name, root, homeDir, selectedComponents, managedSkillRoots),
      };
      const existing = byName.get(key);
      if (!existing) {
        byName.set(key, candidate);
        continue;
      }
      // 同名冲突时 managed 优先，确保隔离路径条目覆盖原生/自动加载条目。
      if (existing.state !== "managed" && candidate.state === "managed") {
        byName.set(key, candidate);
      }
    }
  }
  return sortByName([...byName.values()]);
}

async function scanAgentRoots(roots) {
  const seen = new Set();
  const result = [];
  for (const root of roots) {
    if (!(await pathExists(root))) continue;
    const entries = await fs.readdir(root, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !/\.md$/i.test(entry.name)) continue;
      const name = entry.name.replace(/\.md$/i, "");
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({ name, sourcePath: path.join(root, entry.name) });
    }
  }
  return sortByName(result);
}

async function scanConfigFiles(files) {
  const configAgents = [];
  const configMcps = [];
  const plugins = [];
  const seenAgents = new Set();
  const seenMcps = new Set();
  const seenPlugins = new Set();
  for (const file of files) {
    if (!(await pathExists(file))) continue;
    let config;
    try {
      config = await readJson(file);
    } catch {
      continue;
    }
    if (config?.agent && typeof config.agent === "object" && !Array.isArray(config.agent)) {
      for (const name of Object.keys(config.agent)) {
        const key = name.toLowerCase();
        if (!seenAgents.has(key)) {
          seenAgents.add(key);
          configAgents.push({ name, sourceConfigPath: file });
        }
      }
    }
    // BlueCode 原生字段：config.mcp（直接迁，无需转换）。
    if (config?.mcp && typeof config.mcp === "object" && !Array.isArray(config.mcp)) {
      for (const name of Object.keys(config.mcp)) {
        const key = name.toLowerCase();
        if (seenMcps.has(key)) continue;
        seenMcps.add(key);
        configMcps.push({ name, sourceConfigPath: file, originalKey: "mcp" });
      }
    }
    // Claude Desktop / Cursor 等风格在 BlueCode 配置里出现的 mcpServers：
    // 仅识别名字，对象体在 import 阶段再做结构归一化。
    if (config?.mcpServers && typeof config.mcpServers === "object" && !Array.isArray(config.mcpServers)) {
      for (const name of Object.keys(config.mcpServers)) {
        const key = name.toLowerCase();
        if (seenMcps.has(key)) continue;
        seenMcps.add(key);
        configMcps.push({ name, sourceConfigPath: file, originalKey: "mcpServers" });
      }
    }
    if (Array.isArray(config?.plugin)) {
      for (const value of config.plugin) {
        if (typeof value !== "string" || !value.trim() || seenPlugins.has(value)) continue;
        seenPlugins.add(value);
        plugins.push({ value, sourceConfigPath: file });
      }
    }
  }
  return {
    configAgents: sortByName(configAgents),
    configMcps: sortByName(configMcps),
    plugins: sortByValue(plugins),
  };
}

// Claude Desktop / Cursor 风格的 mcpServers 条目 -> BlueCode 原生 mcp 形态。
// 转换映射：
//   command(string) + args(array)  ->  command([command, ...args]) ; type=local
//   env                            ->  environment
// 缺失关键字段（command 与 args 都没有，且没有 url/type=remote）按 unconvertible 拒绝，绝不写残缺数据。
export function normalizeMcpServerEntry(value, originalKey) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, reason: "value is not a plain object" };
  }
  if (originalKey === "mcp") {
    // BlueCode 原生形态，按用户原意原样返回。enabled 默认 true。
    if (value.type !== "remote" && !Array.isArray(value.command)) {
      return { ok: false, reason: "mcp.command must be an array (BlueCode native form)" };
    }
    return { ok: true, value: { ...value } };
  }
  if (originalKey === "mcpServers") {
    if (typeof value.command === "string" && value.command.trim()) {
      const args = Array.isArray(value.args) ? value.args.map(String) : [];
      const next = {
        type: "local",
        command: [value.command, ...args],
        enabled: typeof value.enabled === "boolean" ? value.enabled : true,
      };
      if (value.env && typeof value.env === "object" && !Array.isArray(value.env)) {
        next.environment = { ...value.env };
      } else if (value.environment && typeof value.environment === "object" && !Array.isArray(value.environment)) {
        next.environment = { ...value.environment };
      }
      return { ok: true, value: next };
    }
    if (typeof value.url === "string" && value.url.trim()) {
      // Claude Desktop 风格的远端：少见，但有些工具会写 { url: "..." }
      return {
        ok: true,
        value: {
          type: "remote",
          url: value.url,
          enabled: typeof value.enabled === "boolean" ? value.enabled : true,
        },
      };
    }
    return { ok: false, reason: "mcpServers entry has neither command nor url" };
  }
  return { ok: false, reason: `unsupported originalKey: ${originalKey}` };
}

function classifySkill(name, root, homeDir, selectedComponents, managedSkillRoots = []) {
  const normalized = normalizePath(root);
  if (managedSkillRoots.some((managedRoot) => normalizePath(managedRoot) === normalized)) {
    return "managed";
  }
  if (
    name === "bluecode-plugin-installation"
    || name === "hyhub-flow-cli"
    || name === "mitc-skillhub-cli"
    || name === "mitc-skillhub-cli-registry"
    || (selectedComponents.has("superpowers") && SUPERPOWERS_SKILLS.has(name))
  ) {
    return "preinstalled";
  }
  if (
    normalized === normalizePath(path.join(homeDir, ".claude", "skills"))
    || normalized === normalizePath(path.join(homeDir, ".agents", "skills"))
  ) {
    return "auto";
  }
  return "manual";
}

function filterPreinstalledPlugins(plugins, registry) {
  const identities = new Set((registry.items || [])
    .filter((item) => item.kind === "plugin")
    .flatMap((item) => [
      item.name,
      item.component,
      item.source?.pluginEntry,
      item.source?.package,
      ...(item.source?.legacyPluginEntries || []),
    ])
    .filter(Boolean)
    .map(pluginIdentity));
  return plugins.filter((plugin) => !identities.has(pluginIdentity(plugin.value)));
}

function pluginIdentity(value) {
  const text = String(value || "").toLowerCase();
  if (text.includes("oh-my-openagent") || text.includes("oh-my-opencode")) return "omo";
  if (text.includes("opencode-agent-memory")) return "opencode-agent-memory";
  if (text.includes("opencode-mem")) return "opencode-mem";
  if (text.includes("superpowers")) return "superpowers";
  return text.replace(/^file:\/\//, "").replace(/[\\/@]+/g, "-");
}

function uniquePaths(values) {
  const seen = new Set();
  const result = [];
  for (const value of values.filter(Boolean)) {
    const normalized = normalizePath(value);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(value);
  }
  return result;
}

function normalizePath(value) {
  return path.resolve(String(value)).replace(/[\\/]+$/, "").toLowerCase();
}

function sortByName(items) {
  return items.sort((left, right) => left.name.localeCompare(right.name));
}

function sortByValue(items) {
  return items.sort((left, right) => left.value.localeCompare(right.value));
}
