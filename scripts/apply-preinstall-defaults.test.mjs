import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const scriptPath = path.join(repoRoot, "scripts", "apply-preinstall-defaults.ps1");
const buildRegistryPath = path.join(repoRoot, "build", "registry", "managed-items.json");
const buildDefaultsPath = path.join(repoRoot, "build", "preinstall-defaults.json");
const innoEntriesPath = path.join(repoRoot, "build", "preinstall-plugin-entries.iss");
const innoSkillEntriesPath = path.join(repoRoot, "build", "preinstall-skill-entries.iss");

test("apply-preinstall-defaults supports config-only npm plugin entries", { skip: process.platform !== "win32" }, async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "preinstall-config-"));
  const configPath = path.join(tmpDir, "release-preinstall.json");
  await fs.writeFile(configPath, JSON.stringify({
    preinstallPlugins: [
      {
        name: "mitc-test",
        defaultSelected: false,
        description: "MITC test plugin",
        risk: "test risk",
        sourceUrl: "https://example.com/mitc-test",
        install: {
          type: "npm",
          package: "mitc-test",
          spec: "mitc-test@1.2.3",
          ignoreScripts: true,
        },
      },
      {
        name: "oh-my-opencode",
        defaultSelected: false,
        description: "OMO plugin",
        risk: "high token usage",
        install: {
          type: "npm",
          package: "oh-my-opencode",
          spec: "oh-my-opencode",
          pluginEntry: "oh-my-opencode",
          recipe: "oh-my-opencode",
        },
      },
    ],
  }, null, 2));

  await execFileAsync("powershell", [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    scriptPath,
    "-PreinstallConfig",
    configPath,
  ], { cwd: repoRoot });

  const registry = JSON.parse(await fs.readFile(buildRegistryPath, "utf8"));
  const plugin = registry.items.find((item) => item.kind === "plugin" && item.component === "mitc-test");
  assert.ok(plugin);
  assert.equal(plugin.source.type, "npm");
  assert.equal(plugin.source.spec, "mitc-test@1.2.3");
  assert.equal(plugin.defaultSelected, false);
  assert.equal(plugin.ui.description, "MITC test plugin");
  assert.equal(plugin.ui.risk, "test risk");
  assert.equal(plugin.ui.sourceUrl, "https://example.com/mitc-test");

  const defaults = JSON.parse(await fs.readFile(buildDefaultsPath, "utf8"));
  assert.equal(defaults.plugins[0].name, "mitc-test");
  assert.equal(defaults.plugins[0].defaultSelected, false);
  assert.equal(defaults.plugins[0].install.type, "npm");
  assert.equal(defaults.plugins[0].install.package, "mitc-test");
  assert.equal(defaults.plugins[0].install.spec, "mitc-test@1.2.3");
  assert.equal(defaults.plugins[0].install.ignoreScripts, true);
  assert.equal(defaults.plugins[0].sourceUrl, "https://example.com/mitc-test");
  assert.equal("mode" in defaults.plugins[0], false);
  assert.equal(defaults.plugins[1].name, "oh-my-opencode");
  assert.equal(defaults.plugins[1].install.recipe, "omo");

  const omo = registry.items.find((item) => item.kind === "plugin" && item.name === "oh-my-opencode");
  assert.ok(omo);
  assert.equal(omo.recipe, "omo");
  assert.equal(omo.source.pluginEntry, "oh-my-opencode");

  const innoEntries = await fs.readFile(innoEntriesPath, "utf8");
  assert.match(innoEntries, /AddGeneratedPreinstallPlugin\('mitc-test'/);
  assert.match(innoEntries, /MITC test plugin/);
  assert.match(innoEntries, /test risk/);
  assert.match(innoEntries, /https:\/\/example\.com\/mitc-test/);
});

test("apply-preinstall-defaults displays superpowers in lowercase", { skip: process.platform !== "win32" }, async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "preinstall-superpowers-"));
  const configPath = path.join(tmpDir, "release-preinstall.json");
  await fs.writeFile(configPath, JSON.stringify({
    preinstallPlugins: [
      {
        name: "superpowers",
        defaultSelected: false,
        description: "Superpowers plugin",
        risk: "",
        sourceUrl: "https://github.com/obra/superpowers",
        install: {
          type: "builtin",
          recipe: "superpowers",
        },
      },
    ],
  }, null, 2));

  await execFileAsync("powershell", [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    scriptPath,
    "-PreinstallConfig",
    configPath,
  ], { cwd: repoRoot });

  const registry = JSON.parse(await fs.readFile(buildRegistryPath, "utf8"));
  const plugin = registry.items.find((item) => item.kind === "plugin" && item.component === "superpowers");
  assert.ok(plugin);
  assert.equal(plugin.ui.displayName, "superpowers");

  const innoEntries = await fs.readFile(innoEntriesPath, "utf8");
  assert.match(innoEntries, /AddGeneratedPreinstallPlugin\('superpowers', 'superpowers'/);
});

test("apply-preinstall-defaults supports configured preinstall skills", { skip: process.platform !== "win32" }, async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "preinstall-skills-"));
  const configPath = path.join(tmpDir, "release-preinstall.json");
  await fs.writeFile(configPath, JSON.stringify({
    preinstallPlugins: [
      {
        name: "superpowers",
        defaultSelected: false,
        description: "Superpowers plugin",
        risk: "",
        install: {
          type: "builtin",
          recipe: "superpowers",
        },
      },
    ],
    preinstallSkills: [
      {
        name: "bluecode-plugin-installation",
        defaultSelected: false,
        description: "Install BlueCode plugins",
        risk: "May change bluecode.json",
        sourceUrl: "https://example.com/skill",
        version: "1.2.0",
        size: "2.3 MB",
        category: "系统工具",
        recommended: true,
        tags: ["安装", "配置", "必备"],
      },
    ],
  }, null, 2));

  await execFileAsync("powershell", [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    scriptPath,
    "-PreinstallConfig",
    configPath,
  ], { cwd: repoRoot });

  const registry = JSON.parse(await fs.readFile(buildRegistryPath, "utf8"));
  const skill = registry.items.find((item) => item.kind === "skill" && item.component === "bluecode-plugin-installation");
  assert.ok(skill);
  assert.equal(skill.defaultSelected, false);
  assert.equal(skill.ui.description, "Install BlueCode plugins");
  assert.equal(skill.ui.risk, "May change bluecode.json");
  assert.equal(skill.ui.sourceUrl, "https://example.com/skill");
  assert.equal(skill.ui.version, "1.2.0");
  assert.equal(skill.ui.size, "2.3 MB");
  assert.equal(skill.ui.category, "系统工具");
  assert.equal(skill.ui.recommended, true);
  assert.deepEqual(skill.ui.tags, ["安装", "配置", "必备"]);

  const defaults = JSON.parse(await fs.readFile(buildDefaultsPath, "utf8"));
  assert.equal(defaults.skills[0].name, "bluecode-plugin-installation");
  assert.equal(defaults.skills[0].defaultSelected, false);
  assert.equal(defaults.skills[0].description, "Install BlueCode plugins");
  assert.equal(defaults.skills[0].risk, "May change bluecode.json");
  assert.equal(defaults.skills[0].version, "1.2.0");
  assert.equal(defaults.skills[0].size, "2.3 MB");
  assert.equal(defaults.skills[0].category, "系统工具");
  assert.equal(defaults.skills[0].recommended, true);
  assert.deepEqual(defaults.skills[0].tags, ["安装", "配置", "必备"]);

  const innoSkillEntries = await fs.readFile(innoSkillEntriesPath, "utf8");
  assert.match(innoSkillEntries, /AddGeneratedPreinstallSkill\('bluecode-plugin-installation'/);
  assert.match(innoSkillEntries, /Install BlueCode plugins/);
  assert.match(innoSkillEntries, /May change bluecode\.json/);
  assert.match(innoSkillEntries, /https:\/\/example\.com\/skill/);
  // 新增字段：version/size/category/recommended/tags 都要追加到 PascalScript 调用上
  assert.match(innoSkillEntries, /'1\.2\.0'/);
  assert.match(innoSkillEntries, /'2\.3 MB'/);
  assert.match(innoSkillEntries, /'系统工具'/);
  assert.match(innoSkillEntries, /'安装\|配置\|必备'/);
  // 第 6 个参数（DefaultChecked）后紧跟 recommended 标志 1
  assert.match(innoSkillEntries, /, 0, '1\.2\.0', '2\.3 MB', '系统工具', 1, '安装\|配置\|必备'\);/);
});

test("apply-preinstall-defaults tolerates missing optional skill fields", { skip: process.platform !== "win32" }, async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "preinstall-skills-min-"));
  const configPath = path.join(tmpDir, "release-preinstall.json");
  await fs.writeFile(configPath, JSON.stringify({
    preinstallPlugins: [
      {
        name: "superpowers",
        defaultSelected: false,
        description: "Superpowers plugin",
        risk: "",
        install: {
          type: "builtin",
          recipe: "superpowers",
        },
      },
    ],
    preinstallSkills: [
      {
        name: "bluecode-plugin-installation",
        defaultSelected: false,
        description: "Bare",
      },
    ],
  }, null, 2));

  await execFileAsync("powershell", [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    scriptPath,
    "-PreinstallConfig",
    configPath,
  ], { cwd: repoRoot });

  const defaults = JSON.parse(await fs.readFile(buildDefaultsPath, "utf8"));
  assert.equal(defaults.skills[0].name, "bluecode-plugin-installation");
  assert.equal(defaults.skills[0].version, "");
  assert.equal(defaults.skills[0].size, "");
  assert.equal(defaults.skills[0].category, "");
  assert.equal(defaults.skills[0].recommended, false);
  assert.deepEqual(defaults.skills[0].tags, []);

  // PascalScript 调用即便没有新字段也要保留位置占位，方便签名一致
  const innoSkillEntries = await fs.readFile(innoSkillEntriesPath, "utf8");
  assert.match(innoSkillEntries, /, 0, '', '', '', 0, ''\);/);
});
