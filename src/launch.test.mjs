import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import {
  buildBluecodeLaunchEnv,
  resolveNpmPrefixFromBluecodePath,
} from "./launch.mjs";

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

test("resolveNpmPrefixFromBluecodePath derives npm prefix from nested package executable", () => {
  const bluecodeExe = [
    "D:",
    "nvm",
    "v24.0.0",
    "node_global",
    "node_modules",
    "bluecode-ai",
    "node_modules",
    "bluecode-windows-x64-baseline",
    "bin",
    "bluecode.exe",
  ].join(path.sep);

  assert.equal(
    resolveNpmPrefixFromBluecodePath(bluecodeExe),
    ["D:", "nvm", "v24.0.0", "node_global"].join(path.sep),
  );
});

test("buildBluecodeLaunchEnv aligns upgrade npm prefix to resolved BlueCode installation", () => {
  const bluecodeExe = [
    "D:",
    "nvm",
    "v24.0.0",
    "node_global",
    "node_modules",
    "bluecode-ai",
    "node_modules",
    "bluecode-windows-x64-baseline",
    "bin",
    "bluecode.exe",
  ].join(path.sep);

  const env = buildBluecodeLaunchEnv({
    paths,
    baseEnv: { Path: "D:\\nvm\\v24.0.0\\node_global" },
    forwardArgs: ["upgrade"],
    bluecodePath: bluecodeExe,
  });

  assert.equal(env.npm_config_prefix, ["D:", "nvm", "v24.0.0", "node_global"].join(path.sep));
  assert.equal(env.BLUECODE_ENV_HOME, paths.dataRoot);
});

test("buildBluecodeLaunchEnv keeps managed npm prefix for normal launch", () => {
  const env = buildBluecodeLaunchEnv({
    paths,
    baseEnv: { Path: "D:\\nvm\\v24.0.0\\node_global" },
    forwardArgs: [],
    bluecodePath: "D:\\nvm\\v24.0.0\\node_global\\node_modules\\bluecode-ai\\bin\\bluecode.exe",
  });

  assert.equal(env.npm_config_prefix, paths.npmGlobalDir);
});
