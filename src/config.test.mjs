import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { mergeBluecodeConfig } from "./config.mjs";

test("mergeBluecodeConfig removes unselected managed plugin entries", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mitc-config-plugin-remove-"));
  const configPath = path.join(root, "bluecode.json");
  await fs.writeFile(configPath, JSON.stringify({
    plugin: ["oh-my-opencode", "custom-plugin"],
  }, null, 2));

  await mergeBluecodeConfig({
    configPath,
  }, {
    items: [
      {
        name: "superpowers",
        kind: "plugin",
        component: "superpowers",
        install: { strategy: "github-archive-plugin" },
        source: {
          installSubdir: "globalPluginDir/superpowers",
          pluginEntryRel: ".opencode/plugins/superpowers.js",
        },
      },
    ],
    availableItems: [
      {
        name: "omo",
        kind: "plugin",
        component: "omo",
        install: { strategy: "bluecode-npm-plugin" },
        source: {
          package: "oh-my-opencode",
          pluginEntry: "oh-my-opencode",
          legacyPluginEntries: ["oh-my-openagent"],
        },
      },
      {
        name: "superpowers",
        kind: "plugin",
        component: "superpowers",
        install: { strategy: "github-archive-plugin" },
        source: {
          installSubdir: "globalPluginDir/superpowers",
          pluginEntryRel: ".opencode/plugins/superpowers.js",
        },
      },
    ],
  });

  const nextConfig = JSON.parse(await fs.readFile(configPath, "utf8"));
  assert.deepEqual(nextConfig.plugin, ["custom-plugin"]);
});

test("mergeBluecodeConfig purges omo agents/categories from bluecode.json when omo is unselected", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mitc-config-omo-purge-"));
  const configPath = path.join(root, "bluecode.json");
  const omoPath = path.join(root, "oh-my-openagent.json");
  await fs.writeFile(configPath, JSON.stringify({
    plugin: ["oh-my-opencode"],
    agent: {
      existing: { model: "bluecode-ai/existing" },
      sisyphus: { model: "previously-folded-from-omo" },
    },
    categories: {
      omo: { description: "OMO agents (previously folded)" },
      "user-custom": { description: "keep me" },
    },
  }, null, 2));
  await fs.writeFile(omoPath, JSON.stringify({
    agents: {
      sisyphus: { model: "bluecode-ai/minimax-m2-vivo" },
    },
    categories: {
      omo: { description: "OMO agents" },
    },
  }, null, 2));

  await mergeBluecodeConfig({
    configPath,
    configDir: root,
  }, {
    items: [],
    availableItems: [
      {
        name: "omo",
        kind: "plugin",
        component: "omo",
        install: { strategy: "bluecode-npm-plugin" },
        source: {
          package: "oh-my-opencode",
          pluginEntry: "oh-my-opencode",
          legacyPluginEntries: ["oh-my-openagent"],
        },
      },
    ],
  });

  const nextConfig = JSON.parse(await fs.readFile(configPath, "utf8"));
  assert.deepEqual(nextConfig.plugin, []);
  // omo 注入的 sisyphus 被精确剔除，用户自定义的 existing 保留
  assert.deepEqual(nextConfig.agent, { existing: { model: "bluecode-ai/existing" } });
  // omo 类别被剔除，user-custom 保留
  assert.deepEqual(nextConfig.categories, { "user-custom": { description: "keep me" } });
  await assert.rejects(fs.stat(omoPath), /ENOENT/);
});

test("mergeBluecodeConfig drops empty agent/categories objects after purge", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mitc-config-omo-purge-empty-"));
  const configPath = path.join(root, "bluecode.json");
  const omoPath = path.join(root, "oh-my-openagent.json");
  await fs.writeFile(configPath, JSON.stringify({
    plugin: ["oh-my-opencode"],
    agent: { sisyphus: { model: "x" } },
    categories: { omo: { description: "x" } },
  }, null, 2));
  await fs.writeFile(omoPath, JSON.stringify({
    agents: { sisyphus: {} },
    categories: { omo: {} },
  }, null, 2));

  await mergeBluecodeConfig({ configPath, configDir: root }, {
    items: [],
    availableItems: [{
      name: "omo",
      kind: "plugin",
      component: "omo",
      install: { strategy: "bluecode-npm-plugin" },
      source: { package: "oh-my-opencode", pluginEntry: "oh-my-opencode" },
    }],
  });

  const next = JSON.parse(await fs.readFile(configPath, "utf8"));
  assert.equal("agent" in next, false, "empty agent should be dropped");
  assert.equal("categories" in next, false, "empty categories should be dropped");
});

test("mergeBluecodeConfig purges omo agents/categories via backup when sidecar already deleted", async () => {
  // 复现：之前的旧 fold 逻辑已经合并 sidecar 内容到 bluecode.json 并删除了 sidecar；
  // 这次重装时 oh-my-openagent.json 不在，但 configDir 下还留着 oh-my-openagent.json.backup-* 备份。
  // 期望：purge 函数读取最新的 backup 拿到 keys，精确剔除 bluecode.json 中 omo 注入的内容。
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mitc-config-omo-backup-fallback-"));
  const configPath = path.join(root, "bluecode.json");
  await fs.writeFile(configPath, JSON.stringify({
    plugin: [],
    agent: {
      "user-keep": { model: "user/keep" },
      sisyphus: { model: "bluecode-ai/minimax-m2-vivo" },
      gru: { model: "bluecode-ai/minimax-m2-vivo" },
    },
    categories: {
      "user-cat": { description: "keep me" },
      omo: { description: "omo agents" },
    },
  }, null, 2));
  // 模拟两份历史 backup：旧的不应被选中，新的才提供 keys
  await fs.writeFile(
    path.join(root, "oh-my-openagent.json.backup-2026-05-11T00-00-00-000Z"),
    JSON.stringify({ agents: { sisyphus: {} }, categories: { omo: {} } }, null, 2),
  );
  await fs.writeFile(
    path.join(root, "oh-my-openagent.json.backup-2026-05-13T10-30-00-000Z"),
    JSON.stringify({
      agents: { sisyphus: {}, gru: {} },
      categories: { omo: {} },
    }, null, 2),
  );

  await mergeBluecodeConfig({ configPath, configDir: root }, {
    items: [],
    availableItems: [{
      name: "omo",
      kind: "plugin",
      component: "omo",
      install: { strategy: "bluecode-npm-plugin" },
      source: { package: "oh-my-opencode", pluginEntry: "oh-my-opencode" },
    }],
  });

  const next = JSON.parse(await fs.readFile(configPath, "utf8"));
  assert.deepEqual(next.agent, { "user-keep": { model: "user/keep" } });
  assert.deepEqual(next.categories, { "user-cat": { description: "keep me" } });
  // 备份文件保留不动（仅 sidecar 才会被删；sidecar 本来就不在，所以无操作）
  await fs.stat(path.join(root, "oh-my-openagent.json.backup-2026-05-13T10-30-00-000Z"));
});

test("mergeBluecodeConfig leaves bluecode.json untouched when sidecar and backups all missing", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mitc-config-omo-no-info-"));
  const configPath = path.join(root, "bluecode.json");
  await fs.writeFile(configPath, JSON.stringify({
    plugin: [],
    agent: { unknown: { model: "x" } },
    categories: { unknown: { description: "x" } },
  }, null, 2));

  await mergeBluecodeConfig({ configPath, configDir: root }, {
    items: [],
    availableItems: [{
      name: "omo",
      kind: "plugin",
      component: "omo",
      install: { strategy: "bluecode-npm-plugin" },
      source: { package: "oh-my-opencode", pluginEntry: "oh-my-opencode" },
    }],
  });

  const next = JSON.parse(await fs.readFile(configPath, "utf8"));
  // 没有任何可信信息源时不动 agent/categories，避免误伤
  assert.deepEqual(next.agent, { unknown: { model: "x" } });
  assert.deepEqual(next.categories, { unknown: { description: "x" } });
});

test("mergeBluecodeConfig removes legacy managed plugins not in current registry", async () => {
  // 模拟 release-preinstall.json 已移除 opencode-agent-memory/opencode-damage-control，
  // 但 bluecode.json 里还残留这些历史预装字符串：应被 KNOWN_MANAGED_IDENTITIES 兜底剔除。
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mitc-config-legacy-managed-"));
  const configPath = path.join(root, "bluecode.json");
  await fs.writeFile(configPath, JSON.stringify({
    plugin: [
      "bluecode-guard",
      "opencode-agent-memory",
      "opencode-damage-control@1.5.0",
      "G:/some/path/superpowers/.opencode/plugins/superpowers.js",
      "user-custom-plugin",
    ],
  }, null, 2));

  await mergeBluecodeConfig({ configPath, configDir: root }, {
    items: [
      {
        name: "bluecode-guard",
        kind: "plugin",
        component: "bluecode-guard",
        install: { strategy: "bluecode-npm-plugin" },
        source: { package: "bluecode-guard", pluginEntry: "bluecode-guard" },
      },
    ],
    // 当前 build registry 只剩 bluecode-guard，模拟 release-preinstall.json 删掉 superpowers/agent-memory/damage-control
    availableItems: [
      {
        name: "bluecode-guard",
        kind: "plugin",
        component: "bluecode-guard",
        install: { strategy: "bluecode-npm-plugin" },
        source: { package: "bluecode-guard", pluginEntry: "bluecode-guard" },
      },
    ],
  });

  const next = JSON.parse(await fs.readFile(configPath, "utf8"));
  // 预期：兜底命中 KNOWN_MANAGED 的 3 个被剔除，用户自定义 user-custom-plugin 保留
  assert.deepEqual(next.plugin, ["bluecode-guard", "user-custom-plugin"]);
});

test("mergeBluecodeConfig treats renamed guard package as a new managed identity", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mitc-config-renamed-guard-"));
  const configPath = path.join(root, "bluecode.json");
  await fs.writeFile(configPath, JSON.stringify({
    plugin: ["bluecode-guard", "user-custom-plugin"],
  }, null, 2));

  await mergeBluecodeConfig({ configPath }, {
    items: [
      {
        name: "mitc-bluecode-guard",
        kind: "plugin",
        component: "mitc-bluecode-guard",
        install: { strategy: "bluecode-npm-plugin" },
        source: { package: "mitc-bluecode-guard", spec: "mitc-bluecode-guard" },
      },
    ],
    availableItems: [
      {
        name: "mitc-bluecode-guard",
        kind: "plugin",
        component: "mitc-bluecode-guard",
        install: { strategy: "bluecode-npm-plugin" },
        source: { package: "mitc-bluecode-guard", spec: "mitc-bluecode-guard" },
      },
    ],
  });

  const next = JSON.parse(await fs.readFile(configPath, "utf8"));
  assert.deepEqual(next.plugin, ["mitc-bluecode-guard", "user-custom-plugin"]);
});
