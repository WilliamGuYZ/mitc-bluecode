import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { stdin as input, stdout as output } from "node:process";
import { checkbox, confirm, input as textInput, select } from "@inquirer/prompts";
import { buildImportManifestText, scanExistingItems } from "./import-scan.mjs";
import { readSandboxUserPolicySync } from "./sandbox-policy.mjs";
import { getDefaultProfile, getProfileDefaults } from "./paths.mjs";

const ANSI = {
  reset: "\x1b[0m",
  redBold: "\x1b[31;1m",
  yellowBold: "\x1b[33;1m",
};

/**
 * @inquirer/checkbox 的 `pageSize` 是列表视口占用的终端行数，不是选项条数。
 * 库默认 pageSize=7，在 SSH 终端上只渲染 7 行列表区域，可视窗口极矮。
 * 按终端实际行数预算，下限 20 行保证 ~10 条短选项可见。
 */
function checkboxListViewportLineBudget() {
  const rows = output.rows && output.rows > 0 ? output.rows : 40;
  const reserved = 10;
  return Math.max(20, rows - reserved);
}

export async function runInteractiveInstallWizard({ initialOptions = {}, paths, registry }) {
  if (!input.isTTY || !output.isTTY) {
    throw new Error("Interactive install requires a TTY. Use init --components/--skip-components in non-interactive environments.");
  }

  try {
    console.log("MITC BlueCode CLI Installer\n");
    const next = { ...initialOptions };

    console.log("1. 检查运行环境");
    console.log(`   - node: ${process.versions.node}`);
    console.log(`   - platform: ${process.platform} ${process.arch}\n`);

    // 第 2 步：选择安装模式（v1.3.x 新增）。这是整个向导里最关键的一步，
    // 决定后续所有路径策略、环境变量持久化策略、卸载策略的分支。
    // 默认高亮优先级：
    //   1) initialOptions.profile（命令行 --profile 显式指定，最高优先级）
    //   2) paths.profile（detectExistingInstall 从 install index / legacy candidate
    //      推断出的当前已安装 profile —— 沿用现状，不会让重装老用户在向导里
    //      "意外切到另一种模式"）
    //   3) getDefaultProfile()（平台默认值，全新安装走这条）
    console.log("2. 选择安装模式");
    const detectedProfile = (paths && (paths.profile === "default" || paths.profile === "isolated"))
      ? paths.profile
      : null;
    next.profile = await select({
      message: "请选择安装模式",
      choices: [
        {
          name: "默认路径模式（default）— 使用 BlueCode 原生路径 ~/.config/bluecode 与 ~/.cache/bluecode；卸载干净由 bluecode 自己接管",
          value: "default",
        },
        {
          name: "隔离路径模式（isolated）— 自定义 dataRoot/configDir（默认推非 C 盘），mitc 全程托管，卸载支持精细回收",
          value: "isolated",
        },
      ],
      default: initialOptions.profile === "isolated" || initialOptions.profile === "default"
        ? initialOptions.profile
        : (detectedProfile || getDefaultProfile()),
    });
    const profileDefaults = getProfileDefaults(next.profile);
    console.log("");

    if (next.profile === "default") {
      // 默认路径模式：路径固定，不需要用户选择
      next.dataRoot = defaultDataRoot(next.profile);
      next.configDir = defaultConfigDir(next.profile);
      console.log("3. 安装路径（默认路径模式）");
      console.log(`   - dataRoot:  ${next.dataRoot}`);
      console.log(`   - configDir: ${next.configDir}\n`);
    } else {
      console.log("3. 选择安装路径");
      next.dataRoot = await askText("dataRoot", initialOptions.dataRoot || defaultDataRoot(next.profile));
      next.configDir = await askText("configDir", initialOptions.configDir || defaultConfigDir(next.profile));
    }
    const selectedPaths = {
      ...paths,
      dataRoot: path.resolve(next.dataRoot),
      configDir: path.resolve(next.configDir),
      configPath: path.resolve(initialOptions.configPath || path.join(next.configDir, "bluecode.json")),
    };
    selectedPaths.profile = next.profile;
    selectedPaths.globalPluginDir = path.join(selectedPaths.configDir, "plugin");
    selectedPaths.globalCommandDir = path.join(selectedPaths.configDir, "command");
    selectedPaths.globalSkillsDir = path.join(selectedPaths.configDir, "skills");
    selectedPaths.globalAgentsDir = path.join(selectedPaths.configDir, "agents");
    // default profile 下 xdgCacheHome 锚定 BlueCode 默认 cache 根 (~/.cache)，
    // 让 npm plugin 预装到 ~/.cache/bluecode/packages/，裸 BlueCode 启动时按它默认行为命中。
    selectedPaths.xdgCacheHome = profileDefaults?.xdgCacheHome
      || path.join(selectedPaths.dataRoot, "cache", "xdg");
    selectedPaths.bluecodeCacheDir = path.join(selectedPaths.xdgCacheHome, "bluecode");
    selectedPaths.manifestPath = path.join(selectedPaths.dataRoot, "manifest.json");
    selectedPaths.statePath = path.join(selectedPaths.dataRoot, "state.json");
    selectedPaths.pluginsDir = path.join(selectedPaths.dataRoot, "plugins");
    selectedPaths.skillsDir = path.join(selectedPaths.dataRoot, "skills");
    selectedPaths.commandsDir = path.join(selectedPaths.dataRoot, "commands");
    selectedPaths.runtimesDir = path.join(selectedPaths.dataRoot, "runtimes");
    selectedPaths.nodeRuntimeDir = path.join(selectedPaths.dataRoot, "runtimes", "node");
    selectedPaths.bunRuntimeDir = path.join(selectedPaths.dataRoot, "runtimes", "bun");
    selectedPaths.npmGlobalDir = path.join(selectedPaths.dataRoot, "runtimes", "npm-global");
    selectedPaths.npmInstallDir = path.join(selectedPaths.dataRoot, "cache", "npm");
    selectedPaths.downloadsDir = path.join(selectedPaths.dataRoot, "cache", "downloads");
    selectedPaths.reportsDir = path.join(selectedPaths.dataRoot, "reports");
    selectedPaths.backupDir = path.join(selectedPaths.dataRoot, "migration-backup");
    selectedPaths.opencodeCompatDir = path.join(selectedPaths.dataRoot, "compat", "opencode");
    selectedPaths.opencodeCompatPluginDir = path.join(selectedPaths.dataRoot, "compat", "opencode", "plugin");
    selectedPaths.opencodeCompatCommandDir = path.join(selectedPaths.dataRoot, "compat", "opencode", "command");
    selectedPaths.opencodeCompatSkillsDir = path.join(selectedPaths.dataRoot, "compat", "opencode", "skills");

    const plugins = (registry.items || []).filter((item) => item.kind === "plugin");
    const skills = (registry.items || []).filter((item) => item.kind === "skill");
    const selectedPlugins = await askPluginSelections(plugins);
    const selectedSkills = await askPreinstallSkillSelections(skills);
    next.components = [...selectedPlugins, ...selectedSkills].map((item) => item.component || item.name).join(",");

    // default profile 直接落到 BlueCode 原生 configDir，本地"已有配置"就是 BlueCode
    // 自己的配置；强行扫描 + 迁移会让 mitc 接管原本属于用户的内容，违反 default 模式
    // 的最小侵入语义。这里直接跳过整个 import-existing 步骤。
    if (next.profile === "default") {
      console.log("6. 扫描本地已有配置");
      console.log("   默认路径模式：configDir 即 BlueCode 原生路径，跳过扫描/迁移环节。\n");
    } else {
      console.log("6. 扫描本地已有配置");
      const wantsScan = await askYesNo("是否扫描并迁移本地已有 skills/agents？plugin 只提示不自动迁移", true);
      if (wantsScan) {
        const selectedRegistry = { ...registry, items: [...selectedPlugins, ...selectedSkills] };
        const scan = await scanExistingItems(selectedPaths, selectedRegistry);
        printImportScanRoots(scan);
        const importSelection = await askImportSelection(scan);
        if (hasImportSelection(importSelection)) {
          const manifestPath = await writeTemporaryImportManifest(importSelection);
          next.importManifest = manifestPath;
        }
      }
    }

    if (process.platform !== "win32") {
      next.persistShellProfile = await askYesNo("是否写入 ~/.bashrc 或 ~/.zshrc，使新终端可直接使用 mitc-bluecode？", true);
    }
    if (process.platform === "darwin") {
      next.enableMacSandbox = await askYesNo("是否开启 macOS sandbox 沙盒？", true);
      if (next.enableMacSandbox) {
        next.sandboxUserPolicy = await askMacSandboxUserPolicy(selectedPaths);
      }
    }

    printPlan(next, selectedPlugins, selectedSkills);
    const confirmed = await askYesNo("继续执行安装？", true);
    if (!confirmed) {
      throw new Error("用户取消安装。");
    }
    next.progressFormat = next.progressFormat || "line";
    return next;
  } catch (error) {
    if (error?.name === "ExitPromptError") {
      throw new Error("用户取消安装。");
    }
    throw error;
  }
}

async function askText(label, defaultValue) {
  return textInput({
    message: label,
    default: defaultValue,
  });
}

async function askCheckboxList(title, items) {
  if (items.length === 0) {
    console.log(`\n${title}`);
    console.log("未发现可选择项。");
    return [];
  }
  console.log("\n提示：方向键移动，空格切换勾选，回车确认。");
  const selectedNames = await checkbox({
    message: title,
    choices: items.map((item) => ({
      name: item.displayName || item.name,
      value: item.name,
      checked: item.defaultSelected !== false,
    })),
    pageSize: checkboxListViewportLineBudget(),
  });
  const selected = new Set(selectedNames);
  return items.filter((item) => selected.has(item.name));
}

function getItemRiskText(item) {
  return String(item?.ui?.risk || "").trim();
}

function getPluginDisplayName(item) {
  return item?.ui?.displayName || item?.displayName || item?.name;
}

function getPluginDescription(item) {
  return String(item?.ui?.description || item?.description || "无描述").trim() || "无描述";
}

function getPluginSourceUrl(item) {
  return String(item?.ui?.sourceUrl || item?.sourceUrl || "").trim();
}

function getSkillVersion(item) {
  return String(item?.ui?.version || item?.version || "").trim();
}

function getSkillSize(item) {
  return String(item?.ui?.size || item?.size || "").trim();
}

function getSkillCategory(item) {
  return String(item?.ui?.category || item?.category || "").trim();
}

function isSkillRecommended(item) {
  if (typeof item?.ui?.recommended === "boolean") return item.ui.recommended;
  if (typeof item?.recommended === "boolean") return item.recommended;
  return false;
}

function withColor(text, color) {
  return `${color}${text}${ANSI.reset}`;
}

export function toPluginChoice(item) {
  const baseName = getPluginDisplayName(item);
  const sourceUrl = getPluginSourceUrl(item);
  const description = getPluginDescription(item);
  const riskText = getItemRiskText(item);

  // 第一行：名称 | 来源：xxx
  const sourcePart = sourceUrl ? `  |  来源：${sourceUrl}` : "";
  const line1 = `${baseName}${sourcePart}`;

  // 风险单独一行（仅风险项有）
  const riskLine = riskText
    ? `\n  ${withColor("⚠ 风险：" + riskText, ANSI.redBold)}`
    : "";

  // 描述行
  const descLine = `\n  描述：${description}`;

  return {
    name: `${line1}${riskLine}${descLine}`,
    value: item.name,
    checked: item.defaultSelected === true,
  };
}

export function toPreinstallSkillChoice(item) {
  const baseName = getPluginDisplayName(item);
  const sourceUrl = getPluginSourceUrl(item);
  const description = getPluginDescription(item);
  const riskText = getItemRiskText(item);
  const version = getSkillVersion(item);
  const size = getSkillSize(item);
  const category = getSkillCategory(item);
  const recommended = isSkillRecommended(item);

  // 名称行：name  [推荐] · <category> · v<version> · <size>
  const headerParts = [baseName];
  if (recommended) headerParts.push("[推荐]");
  if (category) headerParts.push(category);
  if (version) headerParts.push(`v${version}`);
  if (size) headerParts.push(size);
  const header = headerParts.length > 1
    ? `${headerParts[0]}  ${headerParts.slice(1).join(" · ")}`
    : headerParts[0];

  // 第一行：header | 来源：xxx
  const sourcePart = sourceUrl ? `  |  来源：${sourceUrl}` : "";
  const line1 = `${header}${sourcePart}`;

  // 风险单独一行（仅风险项有）
  const riskLine = riskText
    ? `\n  ${withColor("⚠ 风险：" + riskText, ANSI.redBold)}`
    : "";

  // 描述行
  const descLine = `\n  描述：${description}`;

  return {
    name: `${line1}${riskLine}${descLine}`,
    value: item.name,
    checked: item.defaultSelected === true,
  };
}

async function askPluginSelections(plugins) {
  if (plugins.length === 0) {
    console.log("\n4. 选择预装 plugins");
    console.log("未发现可选择项。");
    return [];
  }
  console.log(`\n${withColor("4. 选择预装 plugins（可选）", ANSI.redBold)}`);
  console.log("每项展示名称、描述、风险；风险非空的插件请确认理解后再勾选。");
  console.log("\n提示：方向键移动，空格切换勾选，回车确认。");
  // 无风险排前面，有风险排后面
  const sorted = [...plugins].sort((a, b) => {
    const aRisk = getItemRiskText(a) ? 1 : 0;
    const bRisk = getItemRiskText(b) ? 1 : 0;
    return aRisk - bRisk;
  });
  const selectedPluginNames = await checkbox({
    message: "预装 plugins",
    choices: sorted.map((item) => toPluginChoice(item)),
    pageSize: checkboxListViewportLineBudget(),
  });
  const selected = new Set(selectedPluginNames);
  return plugins.filter((item) => selected.has(item.name));
}

async function askPreinstallSkillSelections(skills) {
  if (skills.length === 0) {
    console.log("\n5. 选择预装 skills");
    console.log("未发现可选择项。");
    return [];
  }
  console.log(`\n${withColor("5. 选择预装 skills（可选）", ANSI.redBold)}`);
  console.log("每项展示名称、描述、风险；与 Windows 安装器一致，默认勾选项来自 release-preinstall.json。");
  console.log("\n提示：方向键移动，空格切换勾选，回车确认。");
  const selectedSkillNames = await checkbox({
    message: "预装 skills",
    choices: skills.map((item) => toPreinstallSkillChoice(item)),
    pageSize: checkboxListViewportLineBudget(),
  });
  const selected = new Set(selectedSkillNames);
  return skills.filter((item) => selected.has(item.name));
}

async function askImportSelection(scan) {
  const skills = scan.skills.filter((item) => item.state === "manual");
  const managedSkills = scan.skills.filter((item) => item.state === "managed");
  const skippedSkills = scan.skills.filter((item) => item.state !== "manual" && item.state !== "managed");
  const selectedSkills = await askCheckboxList(
    "原生/自动加载路径中的 skills（勾选=迁移；不勾选=不迁移，不删除源目录）",
    skills.map((item) => ({ ...item, defaultSelected: true })),
  );
  const keptManagedSkills = await askCheckboxList(
    "隔离路径中已接管的 skills（勾选=保留；不勾选=从隔离路径删除）",
    managedSkills.map((item) => ({ ...item, defaultSelected: true })),
  );
  const keptManagedSkillNames = new Set(keptManagedSkills.map((item) => item.name.toLowerCase()));
  const removeSkills = managedSkills.filter((item) => !keptManagedSkillNames.has(item.name.toLowerCase()));
  if (skippedSkills.length > 0) {
    console.log("\n以下 skills 已预装或会自动加载，默认不迁移:");
    skippedSkills.forEach((item) => console.log(`- ${item.name} (${item.state})`));
  }
  const selectedAgents = await askCheckboxList("本地已有 markdown agents", scan.agents.map((item) => ({ ...item, defaultSelected: true })));
  const selectedConfigAgents = await askCheckboxList("bluecode.json 中的 agents", scan.configAgents.map((item) => ({ ...item, defaultSelected: true })));
  // mcp 题：扫到的条目以 "name (originalKey)" 形态展示，让用户看清楚是 BlueCode 原生 (mcp)
  // 还是 Cursor/Claude 风格 (mcpServers, 后者会自动转换为 BlueCode 形态后写入)。
  const selectedConfigMcps = await askCheckboxList(
    "bluecode.json 中的 MCP servers",
    (scan.configMcps || []).map((item) => ({
      ...item,
      displayName: `${item.name} (${item.originalKey})`,
      defaultSelected: true,
    })),
  );
  if (scan.plugins.length > 0) {
    console.log("\n发现本地已有 plugins，仅提示，不自动迁移:");
    scan.plugins.forEach((plugin) => console.log(`- ${plugin.value}`));
  }
  return {
    skills: selectedSkills,
    removeSkills,
    agents: selectedAgents,
    configAgents: selectedConfigAgents,
    configMcps: selectedConfigMcps,
    plugins: scan.plugins,
  };
}

function printImportScanRoots(scan) {
  const roots = scan.scanRoots || {};
  const nativeRoots = roots.nativeSkillRoots || [];
  const managedRoots = roots.managedSkillRoots || [];
  console.log("\nSkills 扫描路径：");
  console.log("  原生/自动加载路径（迁移候选，不勾选不删除源目录）：");
  if (nativeRoots.length === 0) {
    console.log("    (none)");
  } else {
    nativeRoots.forEach((root) => console.log(`    - ${root}`));
  }
  console.log("  隔离/已接管路径（保留候选，不勾选会删除该隔离路径目录）：");
  if (managedRoots.length === 0) {
    console.log("    (none)");
  } else {
    managedRoots.forEach((root) => console.log(`    - ${root}`));
  }
}

async function askYesNo(question, defaultYes) {
  return confirm({
    message: question,
    default: defaultYes,
  });
}

async function askMacSandboxUserPolicy(selectedPaths) {
  console.log("\n7. macOS sandbox 自定义保护路径（可选）");
  const existingPolicy = readSandboxUserPolicySync(selectedPaths);
  const existing = existingPolicy.paths || [];
  console.log(`扫描已有 sandbox 自定义规则: ${existingPolicy.target}`);
  if (existingPolicy.error) {
    console.log(`读取已有规则失败，将按无历史规则处理: ${existingPolicy.error}`);
  } else if (existing.length === 0) {
    console.log(existingPolicy.exists
      ? "已有规则文件存在，但没有可用规则。"
      : "未发现已有 sandbox 自定义规则。");
  }
  if (existing.length > 0) {
    console.log("检测到已有自定义 sandbox 规则：");
    existing.forEach((entry, index) => {
      console.log(`  ${index + 1}. ${formatSandboxPolicyEntry(entry)}`);
    });
    const keepExisting = await askYesNo("是否保留以上已有自定义 sandbox 规则？", true);
    if (keepExisting) {
      const wantsMore = await askYesNo("是否继续追加新的自定义 sandbox 保护路径？", false);
      return {
        replace: false,
        existingCount: existing.length,
        entries: wantsMore ? await collectMacSandboxUserPolicyEntries() : [],
      };
    }

    const wantsReplace = await askYesNo("是否清空已有规则并重新配置？", true);
    return {
      replace: true,
      existingCount: 0,
      entries: wantsReplace ? await collectMacSandboxUserPolicyEntries() : [],
    };
  }

  const wantsPolicy = await askYesNo("是否追加自定义 sandbox 保护路径？", false);
  return {
    replace: false,
    existingCount: 0,
    entries: wantsPolicy ? await collectMacSandboxUserPolicyEntries() : [],
  };
}

async function collectMacSandboxUserPolicyEntries() {
  const entries = [];
  while (true) {
    const targetPath = (await askText("保护路径（支持 ~，例如 ~/work/secrets 或 ~/project/README.md）", "")).trim();
    if (!targetPath) {
      console.log("路径为空，跳过本条。");
    } else {
      const kind = await select({
        message: "这个路径是目录还是单个文件？",
        choices: [
          { name: "目录（包含子路径）", value: "subpath" },
          { name: "单个文件 / 精确路径", value: "literal" },
        ],
        default: "subpath",
      });
      const level = await select({
        message: "选择保护级别",
        choices: [
          { name: "只读：允许读，禁止创建/修改/删除/重命名（file-write*）", value: "readOnly" },
          { name: "不允许删除：允许读写，只禁止 rm/unlink（file-write-unlink）", value: "noDelete" },
        ],
        default: "readOnly",
      });
      entries.push({ path: targetPath, kind, level });
      console.log(`已添加：${targetPath} (${kind}, ${level})`);
    }

    const more = await askYesNo("继续添加下一条保护路径？", false);
    if (!more) break;
  }
  return entries;
}

function formatSandboxPolicyEntry(entry) {
  const kindLabel = entry.kind === "literal" ? "精确路径" : "目录/子路径";
  const levelLabel = entry.level === "noDelete"
    ? "不允许删除"
    : "只读";
  return `${entry.path} | ${kindLabel} | ${levelLabel}`;
}

function hasImportSelection(selection) {
  return selection.skills.length > 0
    || (selection.removeSkills?.length || 0) > 0
    || selection.agents.length > 0
    || selection.configAgents.length > 0
    || (selection.configMcps?.length || 0) > 0
    || selection.plugins.length > 0;
}

async function writeTemporaryImportManifest(selection) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mitc-bluecode-import-"));
  const manifestPath = path.join(dir, "import-manifest.tsv");
  await fs.writeFile(manifestPath, buildImportManifestText(selection), "utf8");
  return manifestPath;
}

function printPlan(options, plugins, skills) {
  console.log("\n安装计划");
  console.log(`- 安装模式: ${options.profile === "default" ? "default（BlueCode 原生路径）" : "isolated（隔离路径）"}`);
  console.log(`- dataRoot: ${options.dataRoot}`);
  console.log(`- configDir: ${options.configDir}`);
  console.log(`- plugins: ${plugins.map((item) => item.name).join(", ") || "(none)"}`);
  console.log(`- skills: ${skills.map((item) => item.name).join(", ") || "(none)"}`);
  if (options.importManifest) {
    console.log("- 历史 skills/agents/MCP servers: 将按已选择项迁移；plugin 仅提示不迁移");
  }
  if (options.profile === "default") {
    console.log("- 环境变量: 5 个用户级变量走 first-write-wins（已有值不覆盖）");
    console.log("- 卸载策略: 仅清环境变量与 dataRoot；configDir / ~/.cache/bluecode 由 BlueCode 自己接管");
  } else {
    console.log("- 环境变量: 5 个用户级变量无条件写入指向隔离路径");
    console.log("- 卸载策略: 按 manifest 精细回收 plugin/skill/runtime 等托管内容");
  }
  if (process.platform === "win32") {
    console.log("- Windows HOME: 若用户级 HOME 未设置，将补齐为 %USERPROFILE%；若已存在则保留不覆盖");
  }
  if (process.platform !== "win32") {
    console.log(`- shell profile: ${options.persistShellProfile ? "写入新终端自动生效配置" : "不写入，仅生成 source 文件"}`);
  }
  if (process.platform === "darwin") {
    console.log(`- macOS sandbox: ${options.enableMacSandbox ? "开启" : "不开启"}`);
    if (options.enableMacSandbox) {
      const policy = options.sandboxUserPolicy || {};
      const existingCount = policy.replace ? 0 : (policy.existingCount || 0);
      const incomingCount = Array.isArray(policy.entries) ? policy.entries.length : 0;
      console.log(`- macOS sandbox 自定义保护路径: ${existingCount + incomingCount} 条${policy.replace ? "（重新配置）" : ""}`);
    }
  }
}

function defaultDataRoot(profile) {
  if (profile === "default") {
    return path.join(os.homedir(), ".bluecode-env");
  }
  return path.join(os.homedir(), "mitc-bluecode", ".bluecode-env");
}

function defaultConfigDir(profile) {
  if (profile === "default") {
    return path.join(os.homedir(), ".config", "bluecode");
  }
  return path.join(os.homedir(), "mitc-bluecode", ".config", "bluecode");
}
