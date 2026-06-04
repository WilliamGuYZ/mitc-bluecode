import os from "node:os";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { pathExists, readJson } from "./fs-utils.mjs";
import { resolveExecutableProbe } from "./runtime.mjs";
import { getProfileDefaults } from "./paths.mjs";
import { readUserEnvValue, MANAGED_ENV_VARS } from "./snapshot.mjs";

export async function runDoctor(paths, registry, options = {}) {
  const checks = [];
  checks.push(buildProfileInfoCheck(paths));
  checks.push(buildProfileDriftCheck(paths));
  const envDrift = buildDefaultProfileEnvDriftCheck(paths);
  if (envDrift) checks.push(envDrift);
  checks.push(await checkCommand("bluecode", ["--version"], "BlueCode CLI is available", options));
  checks.push(await checkCommand("bun", ["--version"], "Bun is available for BlueCode dependency installs", options));
  checks.push(await checkBunRuntimeDetail(paths, options));
  checks.push(await checkCommand("npm", ["--version"], "npm is available for company package installation", options));
  checks.push(await checkSkillhub("MITC SkillHub access is available for SkillHub installs", options));
  checks.push(await checkPath(paths.configPath, "BlueCode global config exists"));
  checks.push(await checkPath(paths.globalPluginDir, "BlueCode global plugin directory exists"));
  checks.push(await checkPath(paths.globalSkillsDir, "BlueCode global skills directory exists"));
  checks.push(await checkPath(paths.manifestPath, "Managed manifest exists"));

  const config = (await pathExists(paths.configPath)) ? await readJson(paths.configPath, {}) : {};
  const configuredPlugins = Array.isArray(config.plugin) ? config.plugin : [];
  for (const item of registry.items.filter((entry) => entry.kind === "plugin")) {
    const strategy = item.install?.strategy;
    if (strategy === "github-archive-plugin") {
      const targetDir = resolveInstallSubdir(paths, item.source?.installSubdir);
      const pluginEntryRel = item.source?.pluginEntryRel || "";
      const expectedConfigEntry = targetDir
        ? path.join(targetDir, ...pluginEntryRel.split(/[\\/]+/)).replace(/\\/g, "/")
        : null;
      checks.push({
        name: `plugin:${item.name}`,
        ok: Boolean(expectedConfigEntry) && configuredPlugins.includes(expectedConfigEntry),
        detail: !expectedConfigEntry
          ? `Cannot resolve installSubdir "${item.source?.installSubdir}"`
          : configuredPlugins.includes(expectedConfigEntry)
            ? `${expectedConfigEntry} is configured`
            : `${expectedConfigEntry} is missing from bluecode.json plugin array`,
      });
      if (targetDir) {
        const expectedFiles = Array.isArray(item.source?.expectedFiles) ? item.source.expectedFiles : [];
        for (const relative of expectedFiles) {
          checks.push(await checkPath(
            path.join(targetDir, ...String(relative).split(/[\\/]+/)),
            `plugin-expected:${item.name}:${relative}`,
          ));
        }
      }
      continue;
    }

    const spec = item.source?.spec || item.source?.package || item.name;
    const expectedConfigEntry = item.source?.pluginEntry || spec;
    const npmPackageName = item.source?.package || item.name;
    const packageRoot = pluginPackageRoot(paths, spec, npmPackageName);
    checks.push({
      name: `plugin:${item.name}`,
      ok: configuredPlugins.includes(expectedConfigEntry),
      detail: configuredPlugins.includes(expectedConfigEntry)
        ? `${expectedConfigEntry} is configured`
        : `${expectedConfigEntry} is missing from bluecode.json plugin array`,
    });
    checks.push(await checkPath(
      path.join(packageRoot, "package.json"),
      `plugin-package-root:${item.name}`,
    ));
    checks.push(await checkPath(
      path.join(packageRoot, "node_modules", ...npmPackageName.split("/"), "package.json"),
      `plugin-package:${item.name}`,
    ));
    const expectedFiles = Array.isArray(item.source?.expectedFiles) ? item.source.expectedFiles : [];
    for (const relative of expectedFiles) {
      checks.push(await checkPath(
        path.join(packageRoot, ...String(relative).split(/[\\/]+/)),
        `plugin-expected:${item.name}:${relative}`,
      ));
    }
    if (item.name === "opencode-mem") {
      checks.push(await checkOpencodeMemPatch(packageRoot));
    }
    if (item.recipe === "omo") {
      checks.push(...(await checkOmoConfigure(paths)));
    }
  }

  for (const item of registry.items.filter((entry) => entry.kind === "skill")) {
    const skillName = item.source?.expectedSkillName || item.source?.slug || item.name;
    checks.push(await checkPath(
      `${paths.globalSkillsDir}/${skillName}/SKILL.md`,
      `skill:${item.name}`,
    ));
  }

  return checks;
}

// 检查 omo install 后置步骤是否生效：oh-my-openagent.json 必须存在且 agent
// 默认模型已被改写成公司可用模型；不满足说明 runOmoConfigure 没跑或被回滚。
// 1.2.2 起：通用 / sisyphus 统一为 bluecode-ai/minimax-m2-vivo；sisyphus 检查
// 退化为"agent 存在 + model 一致"，确保 patchOmoSisyphusAgent 注入逻辑生效。
const OMO_DEFAULT_MODEL = "bluecode-ai/minimax-m2-vivo";
const OMO_SISYPHUS_AGENT = "sisyphus";
const OMO_SISYPHUS_MODEL = "bluecode-ai/minimax-m2-vivo";
const OMO_UPSTREAM_PLACEHOLDER_MODEL = "opencode/gpt-5-nano";

async function checkOmoConfigure(paths) {
  const omoConfigPath = path.join(paths.configDir, "oh-my-openagent.json");
  const exists = await pathExists(omoConfigPath);
  const checks = [{
    name: "plugin-configure:omo:agents-config",
    severity: exists ? "ok" : "fail",
    ok: exists,
    detail: exists
      ? omoConfigPath
      : `${omoConfigPath} (missing — omo install --no-tui likely did not run)`,
  }];
  if (!exists) return checks;
  try {
    const text = await fs.readFile(omoConfigPath, "utf8");
    const hasUpstreamPlaceholder = text.includes(OMO_UPSTREAM_PLACEHOLDER_MODEL);

    let config;
    try {
      config = JSON.parse(text);
    } catch (error) {
      checks.push({
        name: "plugin-configure:omo:model-rewrite",
        severity: "fail",
        ok: false,
        detail: `cannot parse ${omoConfigPath}: ${error?.message || String(error)}`,
      });
      checks.push({
        name: "plugin-configure:omo:sisyphus",
        severity: "fail",
        ok: false,
        detail: `cannot parse ${omoConfigPath}: ${error?.message || String(error)}`,
      });
      return checks;
    }

    const mismatches = collectOmoModelMismatches(config);
    checks.push({
      name: "plugin-configure:omo:model-rewrite",
      severity: mismatches.length === 0 && !hasUpstreamPlaceholder ? "ok" : "fail",
      ok: mismatches.length === 0 && !hasUpstreamPlaceholder,
      detail: mismatches.length === 0 && !hasUpstreamPlaceholder
        ? `all omo agent/category models use ${OMO_DEFAULT_MODEL}`
        : `expected all omo agent/category models to use ${OMO_DEFAULT_MODEL}; upstream placeholder=${hasUpstreamPlaceholder}; mismatches=${mismatches.slice(0, 10).join(", ")}${mismatches.length > 10 ? ` (+${mismatches.length - 10} more)` : ""}`,
    });

    const sisyphusModel = config?.agents?.[OMO_SISYPHUS_AGENT]?.model;
    const sisyphusOk = sisyphusModel === OMO_SISYPHUS_MODEL;
    checks.push({
      name: "plugin-configure:omo:sisyphus",
      severity: sisyphusOk ? "ok" : "warning",
      ok: true,
      detail: sisyphusOk
        ? `${OMO_SISYPHUS_AGENT} uses ${OMO_SISYPHUS_MODEL}`
        : `${OMO_SISYPHUS_AGENT} missing or model mismatch; expected ${OMO_SISYPHUS_MODEL}, actual=${sisyphusModel || "missing"}; repair/install will back up and update oh-my-openagent.json`,
    });
  } catch (error) {
    checks.push({
      name: "plugin-configure:omo:model-rewrite",
      severity: "fail",
      ok: false,
      detail: `cannot read ${omoConfigPath}: ${error?.message || String(error)}`,
    });
  }
  return checks;
}

function collectOmoModelMismatches(config) {
  const mismatches = [];
  for (const sectionName of ["agents", "categories"]) {
    const section = config?.[sectionName];
    if (!section || typeof section !== "object" || Array.isArray(section)) continue;
    for (const [name, entry] of Object.entries(section)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      if (entry.model !== OMO_DEFAULT_MODEL) {
        mismatches.push(`${sectionName}.${name}=${entry.model || "missing"}`);
      }
    }
  }
  return mismatches;
}

async function checkOpencodeMemPatch(packageRoot) {
  const imagePath = path.join(packageRoot, "node_modules", "@xenova", "transformers", "src", "utils", "image.js");
  if (!(await pathExists(imagePath))) {
    return { name: "plugin-patch:opencode-mem", ok: false, detail: `missing ${imagePath}` };
  }
  const content = await fs.readFile(imagePath, "utf8");
  return {
    name: "plugin-patch:opencode-mem",
    ok: content.includes("BlueCode Windows bootstrapper patch"),
    detail: imagePath,
  };
}

function pluginPackageRoot(paths, spec, packageName) {
  return path.join(paths.bluecodeCacheDir, "packages", pluginPackageRootDirName(spec, packageName));
}

function resolveInstallSubdir(paths, token) {
  if (!token) return null;
  const segments = String(token).split(/[\\/]+/).filter(Boolean);
  if (segments.length === 0) return null;
  const baseMap = {
    globalPluginDir: paths.globalPluginDir,
    globalSkillsDir: paths.globalSkillsDir,
    globalCommandDir: paths.globalCommandDir,
    pluginsDir: paths.pluginsDir,
    skillsDir: paths.skillsDir,
    commandsDir: paths.commandsDir,
    dataRoot: paths.dataRoot,
    configDir: paths.configDir,
  };
  const base = baseMap[segments[0]];
  if (!base) return null;
  return path.join(base, ...segments.slice(1));
}

function pluginPackageRootDirName(spec, packageName) {
  if (!spec) return `${packageName || "unknown"}@latest`;
  let name = packageName;
  let token = "latest";
  if (spec.includes("@") && spec.indexOf("@") > 0) {
    const at = spec.indexOf("@");
    if (!name) name = spec.slice(0, at);
    token = spec.slice(at + 1) || "latest";
  } else if (!name) {
    name = spec;
  }
  return `${sanitizePathSegment(name)}@${sanitizePathSegment(token)}`;
}

function sanitizePathSegment(value) {
  if (!value) return "unknown";
  return String(value).replace(/[\\/:*?"<>|#]+/g, "-").replace(/\s+/g, "_");
}

async function checkPath(targetPath, name) {
  const ok = await pathExists(targetPath);
  return {
    name,
    ok,
    detail: targetPath,
  };
}

// 在 doctor 输出最前面打印当前 install profile，让运维/工单一眼看到模式归属。
// 这是 info 级（severity: "ok"），不应该参与 doctor 通过/失败决策。
function buildProfileInfoCheck(paths) {
  const profile = paths.profile || "isolated";
  const profileLabel = profile === "default"
    ? "default（BlueCode 原生路径模式）"
    : "isolated（隔离路径模式）";
  return {
    name: "install-profile",
    ok: true,
    severity: "ok",
    detail: `${profileLabel} | configDir=${paths.configDir} | dataRoot=${paths.dataRoot}`,
  };
}

// 防止 default profile 下 paths 漂移：configDir / bluecodeCacheDir 应严格落在
// BlueCode 原生默认值上。漂移时给 WARN 级提示（不让 doctor 整体 FAIL，但能引起注意），
// 方便排查"我在 default 模式下 configDir 怎么不是 ~/.config/bluecode"这类问题。
// isolated profile 不做此检查（它的路径本就是用户/GUI 自定义的）。
function buildProfileDriftCheck(paths) {
  if (paths.profile !== "default") {
    return {
      name: "install-profile-paths",
      ok: true,
      severity: "ok",
      detail: "isolated profile — paths driven by GUI/CLI explicit values; no drift check",
    };
  }
  const expected = getProfileDefaults("default", paths.homeDir || os.homedir());
  const drifted = [];
  if (path.resolve(paths.configDir) !== path.resolve(expected.configDir)) {
    drifted.push(`configDir actual=${paths.configDir} expected=${expected.configDir}`);
  }
  if (path.resolve(paths.dataRoot) !== path.resolve(expected.dataRoot)) {
    drifted.push(`dataRoot actual=${paths.dataRoot} expected=${expected.dataRoot}`);
  }
  if (path.resolve(paths.bluecodeCacheDir) !== path.resolve(expected.bluecodeCacheDir)) {
    drifted.push(`bluecodeCacheDir actual=${paths.bluecodeCacheDir} expected=${expected.bluecodeCacheDir}`);
  }
  if (drifted.length === 0) {
    return {
      name: "install-profile-paths",
      ok: true,
      severity: "ok",
      detail: `default profile paths anchored to BlueCode native defaults (${expected.configDir}, ${expected.dataRoot}, ${expected.bluecodeCacheDir})`,
    };
  }
  return {
    name: "install-profile-paths",
    ok: true,
    severity: "warning",
    detail: `default profile paths drifted from BlueCode native defaults: ${drifted.join("; ")}`,
  };
}

// default profile + Windows 下检查 HKCU\Environment 中 5 个用户级环境变量是否与
// BlueCode 原生默认值一致。这是 first-write-wins 策略的"已知副作用"补救：
//   - mitc-bluecode 在 default 模式下不会覆盖用户已有的 HKCU XDG_CACHE_HOME 等值
//     （尊重用户在其它工具链里的自定义），但裸 BlueCode 启动会读取这些环境变量，
//     若值指向非 ~/.cache（例如残留自旧 isolated 模式或第三方工具），就会去
//     错误位置寻找预装 plugin / config，表现为"插件丢失 / 配置不识别"。
//   - 这里给 WARN 级提示而非 FAIL：用户的旧值不一定错误，也可能是有意为之；
//     但 doctor 必须把这条线索摆出来，方便排查"我装好了为什么裸 bluecode 看不到插件"。
// 仅 default profile + Windows 下生效；其它情况返回 null（不进入 checks 列表）。
function buildDefaultProfileEnvDriftCheck(paths) {
  if (paths.profile !== "default") return null;
  if (process.platform !== "win32") return null;
  const homeDir = paths.homeDir || os.homedir();
  const expected = {
    XDG_CONFIG_HOME: path.join(homeDir, ".config"),
    XDG_CACHE_HOME: path.join(homeDir, ".cache"),
    OPENCODE_CONFIG_DIR: path.join(homeDir, ".config", "bluecode"),
    BLUECODE_CONFIG_DIR: path.join(homeDir, ".config", "bluecode"),
    BLUECODE_ENV_HOME: path.join(homeDir, ".bluecode-env"),
  };
  const drifted = [];
  for (const name of MANAGED_ENV_VARS) {
    const actual = readUserEnvValue(name);
    if (actual === undefined || actual === null || actual === "") continue;
    const want = expected[name];
    if (!want) continue;
    if (normalizeWinEnvPath(actual) !== normalizeWinEnvPath(want)) {
      drifted.push(`${name} actual=${actual} expected=${want}`);
    }
  }
  if (drifted.length === 0) {
    return {
      name: "install-profile-env-drift",
      ok: true,
      severity: "ok",
      detail: "HKCU env vars align with BlueCode native defaults (or unset, which is fine under first-write-wins)",
    };
  }
  return {
    name: "install-profile-env-drift",
    ok: true,
    severity: "warning",
    detail: `default profile: HKCU env var(s) drift from BlueCode native defaults — bare \`bluecode\` may miss pre-installed plugin/config: ${drifted.join("; ")}. If intentional, ignore; otherwise clear the value in HKCU\\Environment to fall back to defaults.`,
  };
}

// HKCU\Environment 通常以 REG_EXPAND_SZ 存放路径（字面量带 %USERPROFILE% 占位符），
// reg query 返回的也是字面量；我们这里手动展开后再做大小写不敏感比较，避免把
// `%USERPROFILE%\.config` 与 `C:\Users\foo\.config` 误判成 drift。Windows 文件
// 系统不区分大小写，所以最终用 lowercase 标准化即可。
function normalizeWinEnvPath(value) {
  if (!value) return value;
  const expanded = String(value).replace(/%([^%]+)%/g, (whole, name) => {
    const v = process.env[name];
    return v === undefined ? whole : v;
  });
  return path.resolve(expanded).toLowerCase();
}

// 单独定位 bun 运行时：明确输出版本字符串 + 解析路径，方便 init 出问题时
// 一眼看到"系统 bun" / "managed bun" / "缺失"三种状态。
async function checkBunRuntimeDetail(paths, options = {}) {
  const env = options.commandEnv || process.env;
  const bunBin = process.platform === "win32" ? "bun.exe" : "bun";
  const probe = resolveExecutableProbe(bunBin, env);
  if (!probe) {
    return {
      name: "runtime:bun",
      ok: false,
      detail: "bun not found or not native for this platform",
    };
  }
  const versionResult = spawnProbe(probe, ["--version"], env);
  const versionStr = (versionResult.stdout || versionResult.stderr || "").trim();
  const resolvedPath = probe.absolutePath;
  const managedBunBin = process.platform === "win32"
    ? path.join(paths.bunRuntimeDir, bunBin)
    : path.join(paths.npmGlobalDir, "bin", "bun");
  const fromManagedRuntime = resolvedPath && resolvedPath.toLowerCase() === managedBunBin.toLowerCase();
  return {
    name: "runtime:bun",
    ok: versionResult.status === 0,
    detail: versionResult.status === 0
      ? `version=${versionStr} path=${resolvedPath || "<unknown>"} ${fromManagedRuntime ? "(managed)" : "(system or fallback)"}`
      : `bun --version failed: ${(versionResult.stderr || versionResult.stdout || "").trim() || `exit ${versionResult.status}`}`,
  };
}

async function checkCommand(command, args, name, options = {}) {
  const env = options.commandEnv || process.env;
  const probe = resolveExecutableProbe(command, env);
  if (!probe) {
    return {
      name,
      ok: false,
      detail: `${command} not found or not native for ${process.platform}`,
    };
  }
  const result = spawnProbe(probe, args, env);
  return {
    name,
    ok: result.status === 0,
    detail: result.status === 0
      ? `${(result.stdout || result.stderr || "").trim()} path=${probe.absolutePath}`
      : (result.stderr || result.stdout || `${command} exited with ${result.status}`).trim(),
  };
}

function spawnProbe(probe, args, env) {
  const spawnFile = probe.kind === "shell-script" ? probe.shell : probe.absolutePath;
  const spawnArgs = probe.kind === "shell-script"
    ? ["/d", "/s", "/c", probe.absolutePath, ...args]
    : args;
  return spawnSync(spawnFile, spawnArgs, {
    stdio: "pipe",
    encoding: "utf8",
    shell: false,
    env,
  });
}

async function checkSkillhub(name, options = {}) {
  const command = await checkCommand("mitc-skillhub", ["--version"], name, options);
  if (command.ok) return command;
  try {
    const response = await fetch("https://mitc-skillhub.vmic.xyz/api/v1/search?q=hyhub-flow-cli&page=0&limit=1");
    return {
      name,
      ok: response.ok,
      detail: response.ok
        ? "internal SkillHub API access available"
        : `internal SkillHub API failed: HTTP ${response.status} ${response.statusText}`,
    };
  } catch (error) {
    return {
      name,
      ok: false,
      detail: `${command.detail}; internal SkillHub API failed: ${error?.message || String(error)}`,
    };
  }
}
