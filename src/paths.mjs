import os from "node:os";
import path from "node:path";
import fsSync from "node:fs";

// 安装模式（profile）：
//   - "isolated"：隔离路径模式（Windows 默认）。configDir / dataRoot 落到 GUI/CLI
//     显式注入的非 C 盘路径，5 个用户级环境变量无条件写入，npm plugin 预装到
//     mitc 私有 cache (<dataRoot>/cache/xdg/bluecode/packages/)。
//   - "default"：BlueCode 默认路径模式（mac/Linux 默认）。configDir = ~/.config/bluecode、
//     dataRoot = ~/.bluecode-env、xdgCacheHome = ~/.cache（借用 BlueCode 默认 cache 路径，
//     裸 BlueCode 启动时无需任何环境变量协助即可命中预装 plugin）。环境变量 first-write-wins、
//     C 盘禁令放开、卸载只动 dataRoot 与环境变量。
export const INSTALL_PROFILES = Object.freeze(["isolated", "default"]);

// mac / Linux 工号白名单：在白名单里的用户，默认 profile 仍是 isolated
// （而不是平台默认的 default）。维护时直接改这个 Set 即可。
// 已确认两个工号都需要强制 isolated（历史灰度阶段在这两台 mac 上完成的回归）。
const ISOLATED_USER_ALLOWLIST = new Set(["10935665", "11131223"]);

// 决策默认 profile。优先级：
//   1) MITC_BLUECODE_PROFILE 环境变量强制 override（isolated|default）
//   2) Windows → isolated；mac/Linux → default
//   3) 工号白名单：mac/Linux 上若 username 命中白名单，强制 isolated
export function getDefaultProfile() {
  const override = process.env.MITC_BLUECODE_PROFILE;
  if (override === "isolated" || override === "default") return override;
  if (process.platform === "win32") return "isolated";
  let userId = "";
  try {
    userId = os.userInfo().username || "";
  } catch {
    userId = "";
  }
  if (ISOLATED_USER_ALLOWLIST.has(userId)) return "isolated";
  return "default";
}

// 默认路径模式下的"默认值"。isolated 模式不返回硬编码默认值——它的 configDir/dataRoot
// 由 GUI/CLI 显式注入（默认会被推到非 C 盘），这里返回 null 让 getDefaultPaths 走兜底逻辑。
//
// 注意：default profile 不读 process.env.XDG_CACHE_HOME——这个变量在用户机器上
// 通常被前一次 isolated 安装写到 HKCU 指向隔离 cache 路径，对 default profile 是
// stale 值，会污染 bluecodeCacheDir。直接锚定到平台默认 cache 根即可。
export function getProfileDefaults(profile, homeDir = os.homedir()) {
  if (profile === "default") {
    const xdgCacheHome = path.join(homeDir, ".cache");
    return {
      configDir: path.join(homeDir, ".config", "bluecode"),
      dataRoot: path.join(homeDir, ".bluecode-env"),
      xdgCacheHome,
      bluecodeCacheDir: path.join(xdgCacheHome, "bluecode"),
    };
  }
  return null;
}

export function getDefaultPaths(options = {}) {
  const homeDir = os.homedir();
  const detected = resolveInstalledPathOptions(options, homeDir);
  const profile = resolveProfile(options, detected);
  const profileDefaults = getProfileDefaults(profile, homeDir);
  // 路径解析策略按 profile 分流：
  //   - "default" profile：profileDefaults 主导；env (BLUECODE_*) 与 detected 都不读
  //     （这两者通常源自之前的 isolated 安装，对 default 是 stale）。用户若想让
  //     default profile 落到自定义路径，必须显式传 --config-dir / --data-root。
  //   - "isolated" profile：走现有 env > detected > 平台 fallback 链路，确保对
  //     v1.2.x 老用户与现有 GUI/CLI 注入路径的逻辑保持向后兼容。
  // 已装实例的"是否需要先卸载切模式"由调用方（cli.mjs / GUI）通过
  // detectExistingInstall 单独处理，与 path 解析解耦。
  const honorEnvAndDetected = profile === "isolated";
  const detectedConfigDir = honorEnvAndDetected ? detected.configDir : null;
  const detectedDataRoot = honorEnvAndDetected ? detected.dataRoot : null;
  const envConfigDir = honorEnvAndDetected ? process.env.BLUECODE_CONFIG_DIR : null;
  const envDataRoot = honorEnvAndDetected ? process.env.BLUECODE_ENV_HOME : null;
  const envConfigPath = honorEnvAndDetected ? process.env.BLUECODE_CONFIG : null;
  const unixDefaultRoot = path.join(homeDir, "mitc-bluecode");
  const configDir = path.resolve(
    options.configDir ||
      envConfigDir ||
      detectedConfigDir ||
      profileDefaults?.configDir ||
      (process.platform !== "win32"
        ? path.join(unixDefaultRoot, ".config", "bluecode")
        : null) ||
      path.join(homeDir, ".config", "bluecode"),
  );
  const configPath = path.resolve(
    options.configPath ||
      envConfigPath ||
      path.join(configDir, "bluecode.json"),
  );
  const dataRoot = path.resolve(
    options.dataRoot ||
      envDataRoot ||
      detectedDataRoot ||
      profileDefaults?.dataRoot ||
      (process.platform !== "win32"
        ? path.join(unixDefaultRoot, ".bluecode-env")
        : null) ||
      path.join(homeDir, ".bluecode-env"),
  );
  // default profile 的关键差异：xdgCacheHome 借用 BlueCode 官方默认 cache 根
  // (~/.cache 或 $XDG_CACHE_HOME)，使预装的 npm plugin 落到 ~/.cache/bluecode/packages/，
  // 裸 BlueCode 启动期按它默认行为命中，无需环境变量协助。
  const xdgCacheHomeDefault = profileDefaults?.xdgCacheHome
    || path.join(dataRoot, "cache", "xdg");
  const xdgCacheHome = path.resolve(options.xdgCacheHome || xdgCacheHomeDefault);

  return {
    profile,
    homeDir,
    configDir,
    configPath,
    packageJsonPath: path.join(configDir, "package.json"),
    globalPluginDir: path.join(configDir, "plugin"),
    globalCommandDir: path.join(configDir, "command"),
    globalSkillsDir: path.join(configDir, "skills"),
    globalAgentsDir: path.join(configDir, "agents"),
    xdgCacheHome,
    bluecodeCacheDir: path.join(xdgCacheHome, "bluecode"),
    dataRoot,
    manifestPath: path.join(dataRoot, "manifest.json"),
    statePath: path.join(dataRoot, "state.json"),
    pluginsDir: path.join(dataRoot, "plugins"),
    skillsDir: path.join(dataRoot, "skills"),
    commandsDir: path.join(dataRoot, "commands"),
    runtimesDir: path.join(dataRoot, "runtimes"),
    nodeRuntimeDir: path.join(dataRoot, "runtimes", "node"),
    bunRuntimeDir: path.join(dataRoot, "runtimes", "bun"),
    npmGlobalDir: path.join(dataRoot, "runtimes", "npm-global"),
    npmInstallDir: path.join(dataRoot, "cache", "npm"),
    downloadsDir: path.join(dataRoot, "cache", "downloads"),
    reportsDir: path.join(dataRoot, "reports"),
    backupDir: path.join(dataRoot, "migration-backup"),
    opencodeCompatDir: path.join(dataRoot, "compat", "opencode"),
    opencodeCompatPluginDir: path.join(dataRoot, "compat", "opencode", "plugin"),
    opencodeCompatCommandDir: path.join(dataRoot, "compat", "opencode", "command"),
    opencodeCompatSkillsDir: path.join(dataRoot, "compat", "opencode", "skills"),
    userOpencodeDir: path.join(homeDir, ".opencode"),
  };
}

// profile 解析优先级：options.profile > 已装 install index 中的 profile（含 legacy-inference）
// > getDefaultProfile()
function resolveProfile(options, detected) {
  if (options.profile === "isolated" || options.profile === "default") {
    return options.profile;
  }
  if (detected?.profile === "isolated" || detected?.profile === "default") {
    return detected.profile;
  }
  return getDefaultProfile();
}

export function writeInstallIndex(paths, options = {}) {
  if (options.dryRun) return null;
  const indexPath = getInstallIndexPath(paths.homeDir);
  const payload = {
    schemaVersion: 1,
    managedBy: "@vivo/bluecode-launch",
    profile: paths.profile || "isolated",
    updatedAt: new Date().toISOString(),
    dataRoot: paths.dataRoot,
    configDir: paths.configDir,
    configPath: paths.configPath,
    manifestPath: paths.manifestPath,
  };
  fsSync.mkdirSync(path.dirname(indexPath), { recursive: true });
  fsSync.writeFileSync(indexPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return indexPath;
}

// 公开导出：让 cli.mjs 的跨模式自动引导 detectExistingInstall 复用同一份探测逻辑。
export function readInstallIndex(homeDir = os.homedir()) {
  return readIndexedInstall(homeDir);
}

export function detectExistingInstall(homeDir = os.homedir()) {
  const fromIndex = readIndexedInstall(homeDir);
  if (fromIndex) return fromIndex;

  const candidates = scanInstallCandidates(homeDir);
  if (candidates.length === 0) return null;
  if (candidates.length > 1) {
    const list = candidates.map((candidate) => candidate.manifestPath).join(", ");
    throw new Error(`Multiple mitc-bluecode installs found; pass --data-root and --config-dir explicitly. Candidates: ${list}`);
  }
  return candidates[0];
}

export function getInstallIndexFilePath(homeDir = os.homedir()) {
  return getInstallIndexPath(homeDir);
}

function getInstallIndexPath(homeDir = os.homedir()) {
  return path.join(homeDir, ".mitc-bluecode-install.json");
}

function resolveInstalledPathOptions(options, homeDir) {
  // 显式路径参数或 BLUECODE_* 环境变量只应该影响"路径值"本身，不能阻断
  // install index / legacy manifest 对 profile 的权威判断。否则 Windows default
  // 安装后的新终端里若还保留旧 BLUECODE_CONFIG_DIR，doctor/uninstall 会回落到
  // 平台默认 isolated，误走 isolated 分支。
  //
  // 但这里不能在显式路径 / env 分支下扫描 manifest-only candidates：用户显式传
  // --data-root/--config-dir 正是为了解歧，多候选 manifest 此时不该再抛错。
  // 所以该分支只读取 install index 的 profile；完整 legacy manifest detector
  // 留给无显式路径的默认解析和 CLI 跨模式检测使用。
  if (options.dataRoot || options.configDir || options.configPath) {
    const fromIndex = readIndexedInstall(homeDir);
    return fromIndex ? { profile: fromIndex.profile } : {};
  }
  if (process.env.BLUECODE_ENV_HOME || process.env.BLUECODE_CONFIG_DIR || process.env.BLUECODE_CONFIG) {
    const fromIndex = readIndexedInstall(homeDir);
    return fromIndex ? { profile: fromIndex.profile } : {};
  }
  return detectExistingInstall(homeDir) || {};
}

function readIndexedInstall(homeDir) {
  const indexPath = getInstallIndexPath(homeDir);
  try {
    const index = JSON.parse(fsSync.readFileSync(indexPath, "utf8"));
    const dataRoot = typeof index.dataRoot === "string" ? index.dataRoot : "";
    const manifestPath = typeof index.manifestPath === "string"
      ? index.manifestPath
      : dataRoot
        ? path.join(dataRoot, "manifest.json")
        : "";
    if (!dataRoot || !manifestPath) return null;
    const configDir = typeof index.configDir === "string" && index.configDir
      ? index.configDir
      : inferConfigDirFromManifest(manifestPath);
    if (!configDir) return null;
    // legacy-inference: v1.2.x 之前写出的 index 没有 profile 字段，统一推断为 isolated
    // （v1.2.x 之前只有这一种模式）。新版本的 index 直接读 profile 字段。
    const profile = (index.profile === "default" || index.profile === "isolated")
      ? index.profile
      : "isolated";
    return { dataRoot, configDir, manifestPath, profile };
  } catch {
    return null;
  }
}

function scanInstallCandidates(homeDir) {
  if (process.platform === "win32") return [];
  const roots = [
    {
      dataRoot: path.join(homeDir, "mitc-bluecode", ".bluecode-env"),
      configDir: path.join(homeDir, "mitc-bluecode", ".config", "bluecode"),
    },
    {
      dataRoot: path.join(homeDir, ".bluecode-env"),
      configDir: path.join(homeDir, ".config", "bluecode"),
    },
    {
      dataRoot: path.join(homeDir, ".mitc-bluecode", "env"),
      configDir: path.join(homeDir, ".config", "bluecode"),
    },
  ];
  const found = [];
  const seen = new Set();
  for (const candidate of roots) {
    const manifestPath = path.join(candidate.dataRoot, "manifest.json");
    if (!fsSync.existsSync(manifestPath)) continue;
    const dataRoot = path.resolve(candidate.dataRoot);
    if (seen.has(dataRoot)) continue;
    seen.add(dataRoot);
    // legacy-inference: 没有 install index 但磁盘上有 manifest.json 的老用户，
    // 一律按 isolated 处理（v1.2.x 之前只有这一种模式）。
    found.push({
      dataRoot,
      configDir: inferConfigDirFromManifest(manifestPath) || path.resolve(candidate.configDir),
      manifestPath,
      profile: "isolated",
    });
  }
  return found;
}

function inferConfigDirFromManifest(manifestPath) {
  try {
    const manifest = JSON.parse(fsSync.readFileSync(manifestPath, "utf8"));
    if (typeof manifest.configPath === "string" && manifest.configPath) {
      return path.dirname(manifest.configPath);
    }
  } catch {
    return null;
  }
  return null;
}
