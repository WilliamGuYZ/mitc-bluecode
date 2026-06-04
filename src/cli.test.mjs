import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { maybeAutoUninstallForCrossMode } from "./cli.mjs";

async function writeInstallIndex(homeDir, install) {
  await fs.mkdir(homeDir, { recursive: true });
  await fs.writeFile(
    path.join(homeDir, ".mitc-bluecode-install.json"),
    `${JSON.stringify({
      schemaVersion: 1,
      managedBy: "@vivo/bluecode-launch",
      profile: install.profile,
      dataRoot: install.dataRoot,
      configDir: install.configDir,
      configPath: path.join(install.configDir, "bluecode.json"),
      manifestPath: path.join(install.dataRoot, "manifest.json"),
    }, null, 2)}\n`,
    "utf8",
  );
}

test("cross-mode init without confirm gives an actionable error", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bluecode-cli-cross-mode-"));
  const homeDir = path.join(root, "home");
  const existing = {
    profile: "isolated",
    dataRoot: path.join(root, "isolated-data"),
    configDir: path.join(root, "isolated-config"),
  };
  await writeInstallIndex(homeDir, existing);

  await assert.rejects(
    maybeAutoUninstallForCrossMode({
      requestedProfile: "default",
      paths: { homeDir, profile: "default" },
      options: { interactive: false },
      runUninstallFn: async () => {
        throw new Error("should not uninstall without explicit confirmation");
      },
    }),
    /请加 --confirm 自动卸载现有安装后继续/,
  );
});

test("cross-mode init with confirm auto-uninstalls old profile and purges dataRoot", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bluecode-cli-cross-mode-"));
  const homeDir = path.join(root, "home");
  const existing = {
    profile: "isolated",
    dataRoot: path.join(root, "isolated-data"),
    configDir: path.join(root, "isolated-config"),
  };
  await writeInstallIndex(homeDir, existing);

  let captured = null;
  const result = await maybeAutoUninstallForCrossMode({
    requestedProfile: "default",
    paths: { homeDir, profile: "default" },
    options: { confirm: true, interactive: false, silent: true },
    runUninstallFn: async (paths, options) => {
      captured = { paths, options };
      return { command: "uninstall" };
    },
  });

  assert.deepEqual(result, {
    action: "auto-uninstalled",
    from: "isolated",
    to: "default",
  });
  assert.equal(captured.paths.profile, "isolated");
  assert.equal(captured.paths.homeDir, homeDir);
  assert.equal(captured.paths.dataRoot, existing.dataRoot);
  assert.equal(captured.paths.configDir, existing.configDir);
  assert.equal(captured.options.confirm, true);
  assert.equal(captured.options.purgeData, true);
  assert.equal(captured.options.silent, true);
});
