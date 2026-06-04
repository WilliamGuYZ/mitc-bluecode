import assert from "node:assert/strict";
import test from "node:test";

import {
  classifySpec,
  comparePluginVersion,
  buildLatestMetaUrl,
  compareSemver,
  fetchAllFloatingPluginsRemote,
} from "./plugin-versions.mjs";

test("classifySpec: 不带版本视为 floating", () => {
  assert.deepEqual(
    classifySpec({ name: "omo", source: { package: "oh-my-opencode", spec: "oh-my-opencode" } }),
    { kind: "floating", pinned: null },
  );
});

test("classifySpec: '<pkg>@latest' 也视为 floating", () => {
  assert.deepEqual(
    classifySpec({ name: "x", source: { package: "x", spec: "x@latest" } }),
    { kind: "floating", pinned: null },
  );
});

test("classifySpec: '<pkg>@1.2.3' 视为 pinned 且 pinned 值为 1.2.3", () => {
  assert.deepEqual(
    classifySpec({ name: "opencode-mem", source: { package: "opencode-mem", spec: "opencode-mem@2.11.12" } }),
    { kind: "pinned", pinned: "2.11.12" },
  );
});

test("classifySpec: tag（非 latest）也按 pinned 处理，避免被误升", () => {
  assert.deepEqual(
    classifySpec({ name: "y", source: { package: "y", spec: "y@next" } }),
    { kind: "pinned", pinned: "next" },
  );
});

test("comparePluginVersion: floating 本地落后 → outdated", () => {
  assert.equal(
    comparePluginVersion({ local: "1.2.3", remote: "1.2.5", kind: "floating", pinned: null }).status,
    "outdated",
  );
});

test("comparePluginVersion: floating 本地等于远端 → up-to-date", () => {
  assert.equal(
    comparePluginVersion({ local: "1.2.5", remote: "1.2.5", kind: "floating", pinned: null }).status,
    "up-to-date",
  );
});

test("comparePluginVersion: floating remote 缺失 → remote-unknown", () => {
  assert.equal(
    comparePluginVersion({ local: "1.2.3", remote: null, kind: "floating", pinned: null }).status,
    "remote-unknown",
  );
});

test("comparePluginVersion: pinned 本地 == pin 且 remote == pin → pinned-ok", () => {
  assert.equal(
    comparePluginVersion({ local: "2.11.12", remote: "2.11.12", kind: "pinned", pinned: "2.11.12" }).status,
    "pinned-ok",
  );
});

test("comparePluginVersion: pinned 本地 == pin 但 remote 缺失 → pinned-ok（registry 不通也不影响 pin 校验）", () => {
  assert.equal(
    comparePluginVersion({ local: "2.11.12", remote: null, kind: "pinned", pinned: "2.11.12" }).status,
    "pinned-ok",
  );
});

test("comparePluginVersion: pinned 本地 != pin → pinned-mismatch（应 fail install）", () => {
  assert.equal(
    comparePluginVersion({ local: "2.10.0", remote: "2.12.0", kind: "pinned", pinned: "2.11.12" }).status,
    "pinned-mismatch",
  );
});

test("comparePluginVersion: pinned + remote 更新 → pinned-remote-newer（只提示，不强升）", () => {
  assert.equal(
    comparePluginVersion({ local: "2.11.12", remote: "2.12.0", kind: "pinned", pinned: "2.11.12" }).status,
    "pinned-remote-newer",
  );
});

test("comparePluginVersion: pinned 本地缺失 → missing", () => {
  assert.equal(
    comparePluginVersion({ local: null, remote: "2.12.0", kind: "pinned", pinned: "2.11.12" }).status,
    "missing",
  );
});

test("buildLatestMetaUrl: 普通包", () => {
  assert.equal(
    buildLatestMetaUrl("https://npm.vmic.xyz/", "oh-my-opencode"),
    "https://npm.vmic.xyz/oh-my-opencode/latest",
  );
});

test("buildLatestMetaUrl: scoped 包用 %2F 编码", () => {
  assert.equal(
    buildLatestMetaUrl("https://npm.vmic.xyz/", "@mitc/mitc-bluecode-install"),
    "https://npm.vmic.xyz/%40mitc%2Fmitc-bluecode-install/latest",
  );
});

test("buildLatestMetaUrl: 自动剥离 trailing slash", () => {
  assert.equal(
    buildLatestMetaUrl("https://npm.vmic.xyz///", "x"),
    "https://npm.vmic.xyz/x/latest",
  );
});

test("compareSemver: 基本顺序", () => {
  assert.equal(compareSemver("1.4.10", "1.4.6"), 1);
  assert.equal(compareSemver("1.4.6", "1.4.10"), -1);
  assert.equal(compareSemver("1.4.6", "1.4.6"), 0);
});

test("compareSemver: 容忍 v 前缀和非 semver 字符串", () => {
  assert.equal(compareSemver("v2.0.0", "1.9.9"), 1);
  assert.equal(compareSemver("", "0.0.1"), -1);
});

// ---- fetchAllFloatingPluginsRemote -----------------------------------------

test("fetchAllFloatingPluginsRemote: 空 items 数组 → 空 Map（不发任何 HTTP）", async () => {
  const map = await fetchAllFloatingPluginsRemote([]);
  assert.equal(map.size, 0);
});

test("fetchAllFloatingPluginsRemote: 全部是 pinned → 也跳过（不发 HTTP，size=0）", async () => {
  const items = [
    { name: "p1", source: { package: "p1", spec: "p1@1.0.0" } },
    { name: "p2", source: { package: "p2", spec: "p2@2.0.0" } },
  ];
  const map = await fetchAllFloatingPluginsRemote(items, { timeoutMs: 1 });
  assert.equal(map.size, 0);
});

test("fetchAllFloatingPluginsRemote: floating items 在极短超时下被 abort，每个都返回 { ok:false } 但不抛", async () => {
  const items = [
    { name: "f1", source: { package: "f1", spec: "f1", registry: "http://127.0.0.1:1/" } },
    { name: "f2", source: { package: "f2", spec: "f2@latest", registry: "http://127.0.0.1:1/" } },
  ];
  // 1ms timeout 触发 abort；不应抛出，Map 内每个条目都标记失败。
  const map = await fetchAllFloatingPluginsRemote(items, { timeoutMs: 1 });
  assert.equal(map.size, 2);
  for (const [, res] of map) {
    assert.equal(res.ok, false);
  }
});
