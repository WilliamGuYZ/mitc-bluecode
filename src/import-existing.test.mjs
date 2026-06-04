import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { importExistingItems } from "./import-existing.mjs";

test("importExistingItems removes unchecked historical plugin config entries", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mitc-import-remove-plugin-"));
  const configDir = path.join(root, "config");
  const configPath = path.join(configDir, "bluecode.json");
  const manifestPath = path.join(root, "manifest.tsv");
  await fs.mkdir(configDir, { recursive: true });
  await fs.writeFile(configPath, JSON.stringify({
    plugin: ["oh-my-opencode", "custom-plugin"],
  }, null, 2));
  await fs.writeFile(manifestPath, [
    "ENABLED\t1",
    `REMOVE_JSON_PLUGIN\toh-my-opencode\t${configPath}`,
    "",
  ].join("\n"));

  const result = await importExistingItems({
    globalSkillsDir: path.join(configDir, "skills"),
    globalAgentsDir: path.join(configDir, "agents"),
  }, { importManifest: manifestPath });

  const nextConfig = JSON.parse(await fs.readFile(configPath, "utf8"));
  assert.deepEqual(nextConfig.plugin, ["custom-plugin"]);
  assert.equal(result.removedPluginCount, 1);
});

test("importExistingItems removes unchecked historical skill directories", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mitc-import-remove-skill-"));
  const skillDir = path.join(root, "skills", "legacy-skill");
  const manifestPath = path.join(root, "manifest.tsv");
  await fs.mkdir(skillDir, { recursive: true });
  await fs.writeFile(path.join(skillDir, "SKILL.md"), "---\nname: legacy-skill\n---\n");
  await fs.writeFile(manifestPath, [
    "ENABLED\t1",
    `REMOVE_SKILL\tlegacy-skill\t${skillDir}`,
    "",
  ].join("\n"));

  const result = await importExistingItems({
    globalSkillsDir: path.join(root, "target-skills"),
    globalAgentsDir: path.join(root, "agents"),
  }, { importManifest: manifestPath });

  await assert.rejects(fs.stat(skillDir), /ENOENT/);
  assert.equal(result.removedSkillCount, 1);
});

test("importExistingItems processes plugin removal even when skills/agents disabled (ENABLED=0)", async () => {
  // GUI 1.3.9.2 起 MCP/Plugin 独立于 ImportExistingCheckBox：当用户关闭 Skills/Agents
  // 迁移开关时，第二页的 plugin remove 选择仍应被后端执行；skill 目录则不应被改动。
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mitc-import-disabled-mcpplugin-"));
  const configDir = path.join(root, "config");
  const configPath = path.join(configDir, "bluecode.json");
  const skillDir = path.join(root, "skills", "legacy-skill");
  const manifestPath = path.join(root, "manifest.tsv");
  await fs.mkdir(configDir, { recursive: true });
  await fs.mkdir(skillDir, { recursive: true });
  await fs.writeFile(path.join(skillDir, "SKILL.md"), "---\nname: legacy\n---\n");
  await fs.writeFile(configPath, JSON.stringify({
    plugin: ["oh-my-opencode", "custom-plugin"],
  }, null, 2));
  await fs.writeFile(manifestPath, [
    "ENABLED\t0",
    `REMOVE_SKILL\tlegacy-skill\t${skillDir}`,
    `REMOVE_JSON_PLUGIN\toh-my-opencode\t${configPath}`,
    "",
  ].join("\n"));

  const result = await importExistingItems({
    globalSkillsDir: path.join(configDir, "skills"),
    globalAgentsDir: path.join(configDir, "agents"),
  }, { importManifest: manifestPath });

  // skill 目录不动（受 ENABLED=0 保护）
  await fs.stat(skillDir);
  assert.equal(result.removedSkillCount, 0);
  // plugin 仍然被处理
  const nextConfig = JSON.parse(await fs.readFile(configPath, "utf8"));
  assert.deepEqual(nextConfig.plugin, ["custom-plugin"]);
  assert.equal(result.removedPluginCount, 1);
});
