import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  buildNpmPackArgs,
  buildWindowsSetupArgs,
  compareSemver,
  findReleaseAsset,
  buildLatestMetaUrl,
  defaultAutoUpgradeState,
  readAutoUpgradeState,
  writeAutoUpgradeState,
  isDistroSkipped,
  markDistroSkipped,
  clearDistroSkipped,
  DISTRO_SKIP_TTL_MS,
  mergeDistroUpdate,
} from "./upgrade.mjs";

test("buildWindowsSetupArgs defaults to GUI installer without silent flags", () => {
  assert.deepEqual(buildWindowsSetupArgs(false), []);
  assert.deepEqual(buildWindowsSetupArgs(true), [
    "/SILENT",
    "/SUPPRESSMSGBOXES",
    "/NORESTART",
  ]);
});

test("buildNpmPackArgs uses npm registry instead of web detail page", () => {
  assert.deepEqual(
    buildNpmPackArgs({ npmRegistry: "https://npm.vmic.xyz/" }),
    [
      "pack",
      "@mitc/mitc-bluecode-install@latest",
      "--registry=https://npm.vmic.xyz/",
      "--silent",
    ],
  );
});

test("compareSemver orders release versions numerically", () => {
  assert.equal(compareSemver("1.4.10", "1.4.6"), 1);
  assert.equal(compareSemver("1.4.6", "1.4.10"), -1);
  assert.equal(compareSemver("1.4.6", "1.4.6"), 0);
});

test("findReleaseAsset locates Windows setup executable by version", () => {
  const root = "G:\\tmp\\package";
  const asset = findReleaseAsset({
    releaseRoot: root,
    version: "1.4.7",
    platform: "win32",
    entries: [
      "README.md",
      "mitc-bluecode-windows-setup-1.4.7.exe",
      "mitc-bluecode-mac-install-1.4.7.sh",
    ],
  });

  assert.equal(asset, "G:\\tmp\\package\\mitc-bluecode-windows-setup-1.4.7.exe");
});

test("mergeDistroUpdate: registry 较新时 available，downloadUrl 回落 tarball", () => {
  const merged = mergeDistroUpdate("1.4.8", {
    version: "1.4.9",
    tarball: "https://npm.vmic.xyz/@mitc/mitc-bluecode-install/-/mitc-bluecode-install-1.4.9.tgz",
  }, null);
  assert.equal(merged.available, true);
  assert.equal(merged.latestVersion, "1.4.9");
  assert.match(merged.downloadUrl, /\.tgz$/);
  assert.match(merged.message, /1\.4\.9/);
});

test("mergeDistroUpdate: registry 与 current 持平时不提示", () => {
  const merged = mergeDistroUpdate("1.4.9", { version: "1.4.9", tarball: "https://x/a.tgz" }, null);
  assert.equal(merged.available, false);
});

test("mergeDistroUpdate: registry 失败时仍可用 telemetry 覆盖", () => {
  const merged = mergeDistroUpdate("1.4.8", null, {
    available: true,
    latestVersion: "1.5.0",
    message: "强制升级",
    downloadUrl: "https://cdn/setup.zip",
  });
  assert.equal(merged.available, true);
  assert.equal(merged.latestVersion, "1.5.0");
  assert.equal(merged.message, "强制升级");
  assert.equal(merged.downloadUrl, "https://cdn/setup.zip");
});

test("mergeDistroUpdate: telemetry downloadUrl/message 优先于 registry tarball", () => {
  const merged = mergeDistroUpdate("1.4.8", {
    version: "1.4.9",
    tarball: "https://npm.vmic.xyz/a.tgz",
  }, {
    latestVersion: "1.4.9",
    message: "自定义文案",
    downloadUrl: "https://cdn/custom.zip",
  });
  assert.equal(merged.latestVersion, "1.4.9");
  assert.equal(merged.message, "自定义文案");
  assert.equal(merged.downloadUrl, "https://cdn/custom.zip");
});

test("mergeDistroUpdate: 取 registry 与 telemetry 中更高的版本", () => {
  const merged = mergeDistroUpdate("1.4.8", {
    version: "1.5.0",
    tarball: "https://npm.vmic.xyz/b.tgz",
  }, {
    latestVersion: "1.4.9",
    downloadUrl: "https://cdn/old.zip",
  });
  assert.equal(merged.latestVersion, "1.5.0");
  assert.equal(merged.downloadUrl, "https://cdn/old.zip");
});

test("buildLatestMetaUrl uses default registry when not provided", () => {
  assert.equal(
    buildLatestMetaUrl("https://npm.vmic.xyz/"),
    "https://npm.vmic.xyz/%40mitc%2Fmitc-bluecode-install/latest",
  );
});

// ---- autoUpgrade state machine -------------------------------------------

async function makeTempDataRoot(name) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), `mitc-upgrade-test-${name}-`));
  return {
    dataRoot: root,
    statePath: path.join(root, "state.json"),
    cleanup: async () => fs.rm(root, { recursive: true, force: true }),
  };
}

test("defaultAutoUpgradeState 默认 enabled=true 且 skipped=null（首次 launch 即开启提醒）", () => {
  const s = defaultAutoUpgradeState();
  assert.equal(s.enabled, true);
  assert.equal(s.staged, null);
  assert.equal(s.skipped, null);
  assert.equal(s.lastResult, null);
});

test("readAutoUpgradeState: state.json 不存在时返回默认值", async () => {
  const { dataRoot, statePath, cleanup } = await makeTempDataRoot("read-missing");
  try {
    const s = await readAutoUpgradeState({ dataRoot, statePath });
    assert.equal(s.enabled, true);
    assert.equal(s.lastCheckAt, null);
    assert.equal(s.skipped, null);
  } finally { await cleanup(); }
});

test("readAutoUpgradeState: 已有 state.json 但无 autoUpgrade 字段时退化为默认值（兼容老用户）", async () => {
  const { dataRoot, statePath, cleanup } = await makeTempDataRoot("read-no-field");
  try {
    await fs.mkdir(path.dirname(statePath), { recursive: true });
    await fs.writeFile(statePath, JSON.stringify({ otherKey: 1 }), "utf8");
    const s = await readAutoUpgradeState({ dataRoot, statePath });
    assert.equal(s.enabled, true);
  } finally { await cleanup(); }
});

test("writeAutoUpgradeState: 部分字段更新合并到既有 state，不破坏同文件其它键", async () => {
  const { dataRoot, statePath, cleanup } = await makeTempDataRoot("write-merge");
  try {
    await fs.mkdir(path.dirname(statePath), { recursive: true });
    await fs.writeFile(statePath, JSON.stringify({ otherKey: "keepme", autoUpgrade: { enabled: true, lastResult: "old" } }), "utf8");

    await writeAutoUpgradeState({ dataRoot, statePath }, { lastResult: "outdated", lastRemoteVersion: "9.9.9" });

    const text = await fs.readFile(statePath, "utf8");
    const parsed = JSON.parse(text);
    assert.equal(parsed.otherKey, "keepme");
    assert.equal(parsed.autoUpgrade.enabled, true);
    assert.equal(parsed.autoUpgrade.lastResult, "outdated");
    assert.equal(parsed.autoUpgrade.lastRemoteVersion, "9.9.9");
  } finally { await cleanup(); }
});

test("writeAutoUpgradeState: enabled=false 持久化（auto-upgrade off 的关键路径）", async () => {
  const { dataRoot, statePath, cleanup } = await makeTempDataRoot("write-off");
  try {
    await writeAutoUpgradeState({ dataRoot, statePath }, { enabled: false });
    const s = await readAutoUpgradeState({ dataRoot, statePath });
    assert.equal(s.enabled, false);
  } finally { await cleanup(); }
});

// ---- skipped {version, until} 24h 跳过窗口 ---------------------------------

test("isDistroSkipped: 无 skip 记录时返回 false", () => {
  assert.equal(isDistroSkipped({}, "1.5.0"), false);
  assert.equal(isDistroSkipped({ skipped: null }, "1.5.0"), false);
});

test("isDistroSkipped: 相同版本 + 未到期 → true（24h 内不再提示）", () => {
  const future = new Date(Date.now() + 60_000).toISOString();
  const state = { skipped: { version: "1.5.0", until: future } };
  assert.equal(isDistroSkipped(state, "1.5.0"), true);
});

test("isDistroSkipped: 远端发新版本 → 立即失效（即使在 24h 内）", () => {
  const future = new Date(Date.now() + 60_000).toISOString();
  const state = { skipped: { version: "1.5.0", until: future } };
  assert.equal(isDistroSkipped(state, "1.6.0"), false);
});

test("isDistroSkipped: 时间过期 → 失效", () => {
  const past = new Date(Date.now() - 60_000).toISOString();
  const state = { skipped: { version: "1.5.0", until: past } };
  assert.equal(isDistroSkipped(state, "1.5.0"), false);
});

test("isDistroSkipped: until 字段不是合法 ISO 时间 → 当作未 skip", () => {
  const state = { skipped: { version: "1.5.0", until: "not-a-date" } };
  assert.equal(isDistroSkipped(state, "1.5.0"), false);
});

test("markDistroSkipped + clearDistroSkipped 往返", async () => {
  const { dataRoot, statePath, cleanup } = await makeTempDataRoot("skip-roundtrip");
  try {
    await markDistroSkipped({ dataRoot, statePath }, "1.5.0");
    const afterMark = await readAutoUpgradeState({ dataRoot, statePath });
    assert.equal(afterMark.skipped.version, "1.5.0");
    const untilMs = Date.parse(afterMark.skipped.until);
    const expected = Date.now() + DISTRO_SKIP_TTL_MS;
    assert.ok(Math.abs(untilMs - expected) < 5000, `until ~24h from now (diff=${untilMs - expected}ms)`);

    await clearDistroSkipped({ dataRoot, statePath });
    const afterClear = await readAutoUpgradeState({ dataRoot, statePath });
    assert.equal(afterClear.skipped, null);
  } finally { await cleanup(); }
});
