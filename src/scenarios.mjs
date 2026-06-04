import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { ensureDir, readJson, writeJson } from "./fs-utils.mjs";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cliPath = path.join(packageRoot, "bin", "mitc-bluecode-env.mjs");
const requiredPlugins = [
  "superpowers",
  "omo",
  "opencode-mem@2.11.12",
  "opencode-agent-memory",
  "opencode-damage-control@1.5.0",
];
const requiredSkills = ["bluecode-plugin-installation", "mitc-skillhub-cli", "hyhub-flow-cli"];
const requiredCommands = ["bluecode", "bun", "npm", "mitc-skillhub"];

export async function runValidationScenarios(options = {}) {
  const outputRoot = path.resolve(options.outputDir || path.join(packageRoot, ".validation", "scenarios"));
  await fs.rm(outputRoot, { recursive: true, force: true });
  await ensureDir(outputRoot);

  const scenarios = [
    {
      name: "clean-windows",
      description: "Windows with no system bluecode, bun, npm, or mitc-skillhub. Distribution-provided runtime commands are used.",
      systemCommands: [],
      bundledCommands: ["bluecode", "bun", "npm", "mitc-skillhub"],
      preinstalled: false,
    },
    {
      name: "windows-bluecode",
      description: "Windows with BlueCode already installed. Distribution provides remaining runtime helpers.",
      systemCommands: ["bluecode"],
      bundledCommands: ["bun", "npm", "mitc-skillhub"],
      preinstalled: false,
    },
    {
      name: "windows-bluecode-preinstalled",
      description: "Windows with BlueCode and managed plugins/skills already configured. Init must be idempotent.",
      systemCommands: ["bluecode"],
      bundledCommands: ["bun", "npm", "mitc-skillhub"],
      preinstalled: true,
    },
  ];

  const reports = [];
  for (const scenario of scenarios) {
    reports.push(await runScenario(outputRoot, scenario));
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    outputRoot,
    ok: reports.every((report) => report.ok),
    reports,
  };
  await writeJson(path.join(outputRoot, "summary.json"), summary);
  console.log(JSON.stringify(summary, null, 2));
  process.exitCode = summary.ok ? 0 : 1;
  return summary;
}

async function runScenario(outputRoot, scenario) {
  const root = path.join(outputRoot, scenario.name);
  const fakeUserProfile = path.join(root, "userprofile");
  const configDir = path.join(fakeUserProfile, ".config", "bluecode");
  const dataRoot = path.join(root, "BluecodeHome");
  const systemBin = path.join(root, "system-bin");
  const bundledBin = path.join(root, "bundled-runtime", "bin");
  await ensureDir(configDir);
  await ensureDir(dataRoot);
  await ensureDir(systemBin);
  await ensureDir(bundledBin);

  for (const command of scenario.systemCommands) {
    await writeFakeCommand(systemBin, command, scenario.name);
  }
  for (const command of scenario.bundledCommands) {
    await writeFakeCommand(bundledBin, command, scenario.name);
  }

  if (scenario.preinstalled) {
    await seedPreinstalledConfig(configDir);
  }

  const commandEnv = {
    ...process.env,
    USERPROFILE: fakeUserProfile,
    HOME: fakeUserProfile,
    XDG_CONFIG_HOME: path.join(fakeUserProfile, ".config"),
    OPENCODE_CONFIG_DIR: configDir,
    PATH: `${systemBin}${path.delimiter}${bundledBin}`,
  };

  const init = runCliProcess([
    "init",
    "--config-dir",
    configDir,
    "--data-root",
    dataRoot,
    "--skip-dependency-install",
    "--skip-environment-persist",
  ], commandEnv);
  const secondInit = scenario.preinstalled
    ? runCliProcess([
      "init",
      "--config-dir",
      configDir,
      "--data-root",
      dataRoot,
      "--skip-dependency-install",
      "--skip-environment-persist",
    ], commandEnv)
    : null;
  await seedFakePluginPackages(dataRoot);
  const doctor = runCliProcess(["doctor", "--config-dir", configDir, "--data-root", dataRoot], commandEnv);
  const config = await readJson(path.join(configDir, "bluecode.json"), {});
  const installedSkills = await listSkillNames(path.join(configDir, "skills"));

  const assertions = await buildAssertions({
    scenario,
    config,
    installedSkills,
    commandEnv,
    init,
    secondInit,
    doctor,
    systemBin,
    bundledBin,
  });

  const report = {
    name: scenario.name,
    description: scenario.description,
    root,
    commandEnv: {
      USERPROFILE: commandEnv.USERPROFILE,
      HOME: commandEnv.HOME,
      XDG_CONFIG_HOME: commandEnv.XDG_CONFIG_HOME,
      OPENCODE_CONFIG_DIR: commandEnv.OPENCODE_CONFIG_DIR,
      PATH: commandEnv.PATH,
    },
    init,
    secondInit,
    doctor,
    installedPlugins: config.plugin || [],
    installedSkills,
    assertions,
    ok: assertions.every((assertion) => assertion.ok),
  };
  await writeJson(path.join(root, "scenario-report.json"), report);
  return report;
}

async function seedFakePluginPackages(dataRoot) {
  const packageRoots = [
    ["superpowers@latest", "superpowers"],
    ["omo@latest", "omo"],
    ["opencode-mem@2.11.12", "opencode-mem"],
    ["opencode-agent-memory@latest", "opencode-agent-memory"],
    ["opencode-damage-control@1.5.0", "opencode-damage-control"],
  ];
  for (const [folderName, packageName] of packageRoots) {
    const packageDir = path.join(dataRoot, "cache", "xdg", "bluecode", "packages", folderName);
    await ensureDir(packageDir);
    await fs.writeFile(
      path.join(packageDir, "package.json"),
      JSON.stringify({ dependencies: { [packageName]: folderName.slice(packageName.length + 1) } }, null, 2),
      "utf8",
    );
  }
  const imagePatchDir = path.join(
    dataRoot,
    "cache",
    "xdg",
    "bluecode",
    "packages",
    "opencode-mem@2.11.12",
    "node_modules",
    "@xenova",
    "transformers",
    "src",
    "utils",
  );
  await ensureDir(imagePatchDir);
  await fs.writeFile(
    path.join(imagePatchDir, "image.js"),
    "/* BlueCode Windows bootstrapper patch */\n",
    "utf8",
  );
}

async function buildAssertions(context) {
  const {
    scenario,
    config,
    installedSkills,
    commandEnv,
    init,
    secondInit,
    doctor,
    systemBin,
    bundledBin,
  } = context;
  const plugins = config.plugin || [];
  const assertions = [
    assert(init.status === 0, "init exits successfully", init.stderr || `status=${init.status}`),
    assert(doctor.status === 0, "doctor exits successfully", doctor.stderr || `status=${doctor.status}`),
    assert(
      commandEnv.XDG_CONFIG_HOME.endsWith(path.join("userprofile", ".config")),
      "XDG_CONFIG_HOME points at scenario user config root",
      commandEnv.XDG_CONFIG_HOME,
    ),
    assert(
      commandEnv.HOME === commandEnv.USERPROFILE,
      "HOME points at scenario user profile",
      commandEnv.HOME,
    ),
    assert(
      commandEnv.OPENCODE_CONFIG_DIR.endsWith(path.join("userprofile", ".config", "bluecode")),
      "OPENCODE_CONFIG_DIR points at scenario BlueCode config root",
      commandEnv.OPENCODE_CONFIG_DIR,
    ),
    ...requiredPlugins.map((plugin) => assert(
      plugins.includes(plugin),
      `plugin configured: ${plugin}`,
      JSON.stringify(plugins),
    )),
    ...requiredSkills.map((skill) => assert(
      installedSkills.includes(skill),
      `skill installed: ${skill}`,
      JSON.stringify(installedSkills),
    )),
  ];

  for (const command of requiredCommands) {
    const inSystem = await fileExists(path.join(systemBin, `${command}.cmd`));
    const inBundled = await fileExists(path.join(bundledBin, `${command}.cmd`));
    if (scenario.name === "clean-windows") {
      assertions.push(assert(!inSystem, `clean scenario has no system ${command}`, systemBin));
      assertions.push(assert(inBundled, `clean scenario uses bundled ${command}`, bundledBin));
    }
    if (scenario.name === "windows-bluecode") {
      if (command === "bluecode") assertions.push(assert(inSystem, "bluecode comes from system PATH", systemBin));
      else assertions.push(assert(inBundled, `${command} comes from bundled runtime`, bundledBin));
    }
  }

  if (scenario.preinstalled) {
    assertions.push(assert(Boolean(secondInit), "preinstalled scenario runs init twice", ""));
    assertions.push(assert(secondInit?.status === 0, "second init exits successfully", secondInit?.stderr || ""));
    assertions.push(assert(
      /"changed": false/.test(secondInit?.stdout || ""),
      "second init keeps bluecode.json unchanged",
      secondInit?.stdout || "",
    ));
  }

  return assertions;
}

function assert(ok, name, detail) {
  return { ok: Boolean(ok), name, detail };
}

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function runCliProcess(args, env) {
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    cwd: packageRoot,
    env,
    stdio: "pipe",
    encoding: "utf8",
  });
  return {
    command: `node ${path.relative(packageRoot, cliPath)} ${args.join(" ")}`,
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

async function writeFakeCommand(binDir, command, scenarioName) {
  const cmdPath = path.join(binDir, `${command}.cmd`);
  let body = "";
  if (command === "mitc-skillhub") {
    body = fakeMitcSkillhubCommand();
  } else {
    body = [
      "@echo off",
      `echo ${command} fake-${scenarioName}-1.0.0`,
      "exit /b 0",
      "",
    ].join("\r\n");
  }
  await fs.writeFile(cmdPath, body, "utf8");
}

function fakeMitcSkillhubCommand() {
  return [
    "@echo off",
    "setlocal enabledelayedexpansion",
    "if \"%1\"==\"--version\" (echo 0.0.0-fake& exit /b 0)",
    "if \"%1\"==\"search\" (echo [{\"slug\":\"%2\",\"name\":\"%2\"}]& exit /b 0)",
    "if \"%1\"==\"install\" goto install",
    "echo fake mitc-skillhub",
    "exit /b 0",
    ":install",
    "set \"SLUG=%2\"",
    "set \"TARGET=\"",
    ":loop",
    "if \"%1\"==\"\" goto doneargs",
    "if \"%1\"==\"--dir\" (set \"TARGET=%2\"& shift& shift& goto loop)",
    "shift",
    "goto loop",
    ":doneargs",
    "if \"%TARGET%\"==\"\" set \"TARGET=%USERPROFILE%\\.config\\bluecode\\skills\"",
    "mkdir \"%TARGET%\\%SLUG%\" 2>nul",
    "> \"%TARGET%\\%SLUG%\\SKILL.md\" echo ---",
    ">> \"%TARGET%\\%SLUG%\\SKILL.md\" echo name: %SLUG%",
    ">> \"%TARGET%\\%SLUG%\\SKILL.md\" echo description: Fake installed skill for scenario validation",
    ">> \"%TARGET%\\%SLUG%\\SKILL.md\" echo ---",
    ">> \"%TARGET%\\%SLUG%\\SKILL.md\" echo # %SLUG%",
    "echo installed %SLUG%",
    "exit /b 0",
    "",
  ].join("\r\n");
}

async function seedPreinstalledConfig(configDir) {
  await writeJson(path.join(configDir, "bluecode.json"), {
    plugin: ["superpowers", "omo", "opencode-mem", "opencode-agent-memory"],
  });
  const skillNames = [
    "bluecode-plugin-installation",
    "mitc-skillhub-cli",
    "hyhub-flow-cli",
  ];
  for (const skillName of skillNames) {
    const skillDir = path.join(configDir, "skills", skillName);
    await ensureDir(skillDir);
    await fs.writeFile(
      path.join(skillDir, "SKILL.md"),
      `---\nname: ${skillName}\ndescription: Preinstalled fake skill\n---\n# ${skillName}\n`,
      "utf8",
    );
  }
}

async function listSkillNames(skillsDir) {
  try {
    const entries = await fs.readdir(skillsDir, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  } catch {
    return [];
  }
}
