import assert from "node:assert/strict";
import test from "node:test";

import {
  buildUnixMitcBluecodeLauncherLines,
  buildWindowsMitcBluecodeCmdShim,
  buildWindowsMitcBluecodePsShim,
} from "./runtime.mjs";

const paths = {
  configDir: "G:\\mitc-bluecode\\.config\\bluecode",
  configPath: "G:\\mitc-bluecode\\.config\\bluecode\\bluecode.json",
  dataRoot: "G:\\mitc-bluecode\\.bluecode-env",
  xdgCacheHome: "G:\\mitc-bluecode\\.bluecode-env\\cache\\xdg",
  npmGlobalDir: "G:\\mitc-bluecode\\.bluecode-env\\runtimes\\npm-global",
  nodeRuntimeDir: "G:\\mitc-bluecode\\.bluecode-env\\runtimes\\node",
  bunRuntimeDir: "G:\\mitc-bluecode\\.bluecode-env\\runtimes\\bun",
  profile: "isolated",
};

test("Windows CMD shim routes only mitc-bluecode env to admin CLI", () => {
  const shim = buildWindowsMitcBluecodeCmdShim({
    paths,
    managedPaths: "G:\\mitc-bluecode\\.bluecode-env\\runtimes\\node",
    launcher: { cmd: '"G:\\app\\mitc-bluecode-env.exe"', ps1: '"G:\\app\\mitc-bluecode-env.exe"' },
  });

  assert.match(shim, /if \/I "%~1"=="env"/);
  assert.match(shim, /shift \/1/);
  assert.match(shim, /call "G:\\app\\mitc-bluecode-env\.exe" %\*/);
  assert.match(shim, /call "G:\\app\\mitc-bluecode-env\.exe" launch -- %\*/);
});

test("Windows PowerShell shim routes only mitc-bluecode env to admin CLI", () => {
  const shim = buildWindowsMitcBluecodePsShim({
    paths,
    managedPaths: "G:\\mitc-bluecode\\.bluecode-env\\runtimes\\node",
    launcher: { cmd: '"G:\\app\\mitc-bluecode-env.exe"', ps1: '"G:\\app\\mitc-bluecode-env.exe"' },
  });

  assert.match(shim, /\$args\.Count -gt 0 -and \$args\[0\] -eq "env"/);
  assert.match(shim, /Select-Object -Skip 1/);
  assert.match(shim, /& "G:\\app\\mitc-bluecode-env\.exe" @mitcArgs/);
  assert.match(shim, /& "G:\\app\\mitc-bluecode-env\.exe" "launch" "--" @args/);
});

test("Unix launcher routes only mitc-bluecode env to admin CLI", () => {
  const lines = buildUnixMitcBluecodeLauncherLines({
    header: ["#!/usr/bin/env sh", "set -eu"],
    scriptPath: "/opt/mitc/bin/mitc-bluecode-env.mjs",
    nodePath: "/usr/local/bin/node",
  });
  const shim = lines.join("\n");

  assert.match(shim, /if \[ "\$\{1:-\}" = "env" \]; then/);
  assert.match(shim, /\n  shift\n/);
  assert.match(shim, /exec "\/usr\/local\/bin\/node" "\/opt\/mitc\/bin\/mitc-bluecode-env\.mjs" "\$@"/);
  assert.match(shim, /exec "\/usr\/local\/bin\/node" "\/opt\/mitc\/bin\/mitc-bluecode-env\.mjs" launch -- "\$@"/);
});
