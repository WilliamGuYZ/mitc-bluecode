import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathExists, readJson, writeJson } from "./fs-utils.mjs";
import { resolvePluginEntry } from "./config.mjs";
import { pluginPackageRoot, resolveInstallSubdir } from "./installer.mjs";
import { createProgressEmitter } from "./progress.mjs";
import {
  applyRestorePlan,
  loadSnapshot,
  planRestore,
  readUserEnvValue,
  MANAGED_ENV_VARS,
} from "./snapshot.mjs";
import { managedPathEntries } from "./runtime.mjs";
import { reportMitcBluecodeEvent } from "./telemetry.mjs";

// Uninstall is intentionally surgical: only assets recorded in the managed
// manifest are removed. User-authored plugin entries, custom skills, runtimes
// not under our managed directories, and unrelated files in the config dir
// are preserved. Use --purge-runtimes / --purge-data for opt-in cleanups.
//
// default profile 走极简分支：只恢复环境变量、清 path-shim、删 dataRoot 与
// install index；configDir (~/.config/bluecode) 与 ~/.cache/bluecode 由 BlueCode
// 自身接管，mitc 不主动接触。详见 runDefaultProfileUninstall。

export async function runUninstall(paths, options = {}) {
  const dryRun = Boolean(options.dryRun);
  const confirm = Boolean(options.confirm) || dryRun;

  if (!confirm) {
    throw new Error("Uninstall requires --confirm (or --dry-run). Refusing to proceed without explicit confirmation.");
  }

  if (paths.profile === "default") {
    return runDefaultProfileUninstall(paths, options);
  }

  const progress = createProgressEmitter(options.progressFormat || "none", { total: 7 });
  const manifest = await readJson(paths.manifestPath, null);
  if (!manifest) {
    progress.advance("shim", "Removing path-shims (manifest missing)");
    const shimCleanup = await removePathShims(paths, { dryRun });

    progress.advance("env", "Restoring managed environment variables (manifest missing)");
    const envCleanup = await removeUserEnvironment(paths, { dryRun });

    progress.advance("data", options.purgeData ? "Purging dataRoot (manifest missing)" : "Skipping dataRoot purge (manifest missing)");
    const dataRootCleanup = options.purgeData
      ? await removeDataRoot(paths, { dryRun })
      : { action: "skipped", reason: "--purge-data not requested" };

    progress.advance("install-index", "Removing install index (manifest missing)");
    const indexCleanup = await removeInstallIndex(paths, { dryRun });

    const result = {
      command: "uninstall",
      dryRun,
      reason: "No managed manifest found; nothing to uninstall.",
      manifestPath: paths.manifestPath,
      shimCleanup,
      envCleanup,
      dataRootCleanup,
      indexCleanup,
    };
    if (!options.silent && !progress.suppressFinalJson()) console.log(JSON.stringify(result, null, 2));
    progress.done("Manifest missing; safe cleanup complete");
    return result;
  }

  progress.advance("plugin-files", "Removing managed plugin payloads");
  const pluginRemoval = await removePluginPayloads(paths, manifest, { dryRun });

  progress.advance("skill-files", "Removing managed skill payloads");
  const skillRemoval = await removeSkillPayloads(paths, manifest, { dryRun });

  progress.advance("config", "Cleaning bluecode.json plugin entries");
  const configCleanup = await cleanupBluecodeConfig(paths, manifest, { dryRun, keepUserConfig: Boolean(options.keepUserConfig) });

  progress.advance("shim", "Removing path-shims");
  const shimCleanup = await removePathShims(paths, { dryRun });

  progress.advance("env", "Removing managed environment variables");
  const envCleanup = await removeUserEnvironment(paths, { dryRun });

  progress.advance("runtimes", options.purgeRuntimes ? "Removing managed runtimes" : "Skipping managed runtimes (not requested)");
  const runtimeCleanup = options.purgeRuntimes
    ? await removeManagedRuntimes(paths, { dryRun })
    : { action: "skipped", reason: "--purge-runtimes not requested" };

  progress.advance("manifest", options.purgeData ? "Purging dataRoot" : "Removing manifest only");
  const manifestCleanup = await finalizeManifest(paths, { dryRun, purgeData: Boolean(options.purgeData) });

  // install index 在 isolated 卸载也一并清掉，与 default 分支语义对齐。
  // USER-GUIDE.md 与 architecture.md 都承诺"卸载会移除安装索引"，留 stale 索引
  // 会让下一次 init 走入 paths.mjs 的 readIndexedInstall 分支并把已经被删掉
  // 的旧 dataRoot/configDir 当作"已装实例"，触发误报或路径漂移。
  const indexCleanup = await removeInstallIndex(paths, { dryRun });

  const result = {
    command: "uninstall",
    dryRun,
    manifestPath: paths.manifestPath,
    pluginRemoval,
    skillRemoval,
    configCleanup,
    shimCleanup,
    envCleanup,
    runtimeCleanup,
    manifestCleanup,
    indexCleanup,
  };

  if (!dryRun) {
    await reportMitcBluecodeEvent("uninstall", paths);
  }

  if (!options.silent && !progress.suppressFinalJson()) console.log(JSON.stringify(result, null, 2));
  progress.done("Uninstall complete");
  return result;
}

// default profile 卸载：极简策略。
//   保留：configDir（~/.config/bluecode：bluecode.json / plugin/ / skills/ 等都是 BlueCode 原生路径，
//        其管理由 BlueCode 自己负责；~/.cache/bluecode 同理）。
//   清理：用户级环境变量（按 snapshot 还原）、path-shims（mitc 自己装的入口）、
//        dataRoot（mitc 私有目录 ~/.bluecode-env）、install index。
//   不需要 --purge-data：dataRoot 在 default 模式下完全是 mitc 私有，默认就该删。
async function runDefaultProfileUninstall(paths, options) {
  const dryRun = Boolean(options.dryRun);
  const progress = createProgressEmitter(options.progressFormat || "none", { total: 4 });

  progress.advance("env", "Restoring user-level environment variables");
  const envCleanup = await removeUserEnvironment(paths, { dryRun });

  progress.advance("shim", "Removing mitc path-shims");
  const shimCleanup = await removePathShims(paths, { dryRun });

  progress.advance("data-root", "Removing mitc-managed dataRoot");
  const dataRootCleanup = await removeDataRoot(paths, { dryRun });

  // Mac fresh-install 时 mac_install.sh 会在 `~/mitc-bluecode/.bluecode-env/runtimes/node/`
  // bootstrap 一份 Node 22 LTS（路径硬编码，不会跟着用户向导里选择的 dataRoot 变）。
  // default profile 下 paths.dataRoot 锚定 `~/.bluecode-env`，与 bootstrap 路径不重合，
  // 不主动清理会让"默认模式卸载干净"承诺落空：磁盘上仍残留几十兆 Node + 半个目录壳。
  // Windows / isolated profile 不走 mac_install.sh 这条路径，对它们这步是 noop。
  const bootstrapCleanup = await removeMacBootstrapResidue(paths, { dryRun });

  progress.advance("install-index", "Removing install index");
  const indexCleanup = await removeInstallIndex(paths, { dryRun });

  const result = {
    command: "uninstall",
    profile: "default",
    dryRun,
    note: "default profile uninstall — configDir / ~/.cache/bluecode 由 BlueCode 自身接管，mitc 不主动接触",
    paths: {
      configDir: paths.configDir,
      dataRoot: paths.dataRoot,
      bluecodeCacheDir: paths.bluecodeCacheDir,
    },
    envCleanup,
    shimCleanup,
    dataRootCleanup,
    bootstrapCleanup,
    indexCleanup,
  };

  if (!dryRun) {
    await reportMitcBluecodeEvent("uninstall", paths);
  }

  if (!options.silent && !progress.suppressFinalJson()) console.log(JSON.stringify(result, null, 2));
  progress.done("Default-profile uninstall complete");
  return result;
}

async function removeDataRoot(paths, { dryRun }) {
  if (!(await pathExists(paths.dataRoot))) {
    return { action: "missing", target: paths.dataRoot };
  }
  try {
    if (!dryRun) await fs.rm(paths.dataRoot, { recursive: true, force: true });
    return { action: dryRun ? "would-remove" : "removed", target: paths.dataRoot };
  } catch (error) {
    return { action: "failed", target: paths.dataRoot, reason: error.message };
  }
}

async function removeInstallIndex(paths, { dryRun }) {
  const indexPath = path.join(paths.homeDir, ".mitc-bluecode-install.json");
  if (!(await pathExists(indexPath))) {
    return { action: "missing", target: indexPath };
  }
  try {
    if (!dryRun) await fs.unlink(indexPath);
    return { action: dryRun ? "would-remove" : "removed", target: indexPath };
  } catch (error) {
    return { action: "failed", target: indexPath, reason: error.message };
  }
}

// 仅 macOS / Linux + default profile 下使用：清理 mac_install.sh 的 bootstrap 残留。
// 设计要点：
//   1) 只删 `~/mitc-bluecode/.bluecode-env`（mac_install.sh bootstrap node 的硬编码位置），
//      绝不动 `~/mitc-bluecode/` 之外任何路径。
//   2) 与 paths.dataRoot 不同时才清，避免用户用 `--data-root ~/mitc-bluecode/.bluecode-env`
//      的极冷门组合下被双删（前面 removeDataRoot 已经删过同一目录）。
//   3) 父目录 `~/mitc-bluecode/` 若清完后变空，再 rmdir 一下，不留空壳。
async function removeMacBootstrapResidue(paths, { dryRun }) {
  if (process.platform === "win32") {
    return { action: "skipped", reason: "windows" };
  }
  const homeDir = paths.homeDir || os.homedir();
  const bootstrapRoot = path.join(homeDir, "mitc-bluecode", ".bluecode-env");
  if (path.resolve(bootstrapRoot) === path.resolve(paths.dataRoot)) {
    return { action: "skipped", reason: "same as paths.dataRoot", target: bootstrapRoot };
  }
  if (!(await pathExists(bootstrapRoot))) {
    return { action: "missing", target: bootstrapRoot };
  }
  try {
    if (!dryRun) await fs.rm(bootstrapRoot, { recursive: true, force: true });
    const parentDir = path.dirname(bootstrapRoot);
    let parentRemoved = false;
    try {
      const remaining = await fs.readdir(parentDir);
      if (remaining.length === 0) {
        if (!dryRun) await fs.rmdir(parentDir);
        parentRemoved = true;
      }
    } catch {
      // parentDir 不存在 / 不可读：忽略，主目标已清掉就算成功
    }
    return {
      action: dryRun ? "would-remove" : "removed",
      target: bootstrapRoot,
      parentDir,
      parentRemoved,
    };
  } catch (error) {
    return { action: "failed", target: bootstrapRoot, reason: error.message };
  }
}

async function removePluginPayloads(paths, manifest, { dryRun }) {
  const removed = [];
  const errors = [];
  for (const item of manifest.items || []) {
    if (item.kind !== "plugin") continue;
    const targets = computePluginPayloadTargets(paths, item);
    for (const target of targets) {
      try {
        if (await pathExists(target)) {
          if (!dryRun) await fs.rm(target, { recursive: true, force: true });
          removed.push({ name: item.name, target, action: dryRun ? "would-remove" : "removed" });
        } else {
          removed.push({ name: item.name, target, action: "missing" });
        }
      } catch (error) {
        errors.push({ name: item.name, target, error: error.message });
      }
    }
  }
  return { removed, errors };
}

function computePluginPayloadTargets(paths, item) {
  const strategy = item.install?.strategy;
  if (strategy === "bluecode-npm-plugin") {
    const spec = item.source?.spec || item.source?.package || item.name;
    const packageName = item.source?.package || item.name;
    return [pluginPackageRoot(paths, spec, packageName)];
  }
  if (strategy === "github-archive-plugin") {
    const installSubdir = item.source?.installSubdir;
    if (!installSubdir) return [];
    try {
      return [resolveInstallSubdir(paths, installSubdir)];
    } catch {
      return [];
    }
  }
  return [];
}

async function removeSkillPayloads(paths, manifest, { dryRun }) {
  const removed = [];
  const errors = [];
  for (const item of manifest.items || []) {
    if (item.kind !== "skill") continue;
    const skillTarget = path.join(paths.globalSkillsDir, item.name);
    const skillNameAlias = item.source?.expectedSkillName
      || item.recipeSummary?.expectedSkillName
      || item.expectedSkillName;
    const aliasTarget = skillNameAlias ? path.join(paths.globalSkillsDir, skillNameAlias) : null;
    const candidates = [skillTarget, aliasTarget].filter(Boolean);
    for (const target of candidates) {
      try {
        if (await pathExists(target)) {
          if (!dryRun) await fs.rm(target, { recursive: true, force: true });
          removed.push({ name: item.name, target, action: dryRun ? "would-remove" : "removed" });
        } else {
          removed.push({ name: item.name, target, action: "missing" });
        }
      } catch (error) {
        errors.push({ name: item.name, target, error: error.message });
      }
    }
    // Some skill strategies (install-package-and-copy-skill) leave a cache copy.
    if (item.install?.strategy === "install-package-and-copy-skill") {
      const spec = item.source?.spec || item.source?.package || item.name;
      const packageName = item.source?.package || item.name;
      const cacheRoot = pluginPackageRoot(paths, spec, packageName);
      try {
        if (await pathExists(cacheRoot)) {
          if (!dryRun) await fs.rm(cacheRoot, { recursive: true, force: true });
          removed.push({ name: item.name, target: cacheRoot, action: dryRun ? "would-remove" : "removed" });
        }
      } catch (error) {
        errors.push({ name: item.name, target: cacheRoot, error: error.message });
      }
    }
  }
  return { removed, errors };
}

async function cleanupBluecodeConfig(paths, manifest, { dryRun, keepUserConfig }) {
  if (!(await pathExists(paths.configPath))) {
    return { action: "skipped", reason: "config not found" };
  }
  if (keepUserConfig) {
    return { action: "skipped", reason: "--keep-user-config requested" };
  }
  const config = await readJson(paths.configPath, {});
  const managedEntries = new Set(
    (manifest.items || [])
      .filter((item) => item.kind === "plugin")
      .map((item) => resolvePluginEntry(paths, item))
      .filter(Boolean),
  );
  const before = Array.isArray(config.plugin) ? config.plugin : [];
  const after = before.filter((entry) => !managedEntries.has(entry));
  const changed = before.length !== after.length;
  if (!changed) return { action: "no-change", removed: 0 };
  const next = { ...config, plugin: after };
  if (!dryRun) await writeJson(paths.configPath, next);
  return {
    action: dryRun ? "would-update" : "updated",
    removedEntries: before.filter((entry) => managedEntries.has(entry)),
    remainingEntries: after,
  };
}

export async function removePathShims(paths, { dryRun }) {
  if (process.platform !== "win32") return removeUnixLaunchers(paths, { dryRun });
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const windowsAppsDir = path.join(localAppData, "Microsoft", "WindowsApps");
  // Cover both the current shim name (`mitc-bluecode`) and the legacy
  // `bluecode-test` name so that an uninstall run by a newer build wipes both
  // sets, never leaving an orphan shim on PATH after a rename.
  const shims = [
    path.join(windowsAppsDir, "mitc-bluecode.cmd"),
    path.join(windowsAppsDir, "mitc-bluecode.ps1"),
    path.join(windowsAppsDir, "bluecode-test.cmd"),
    path.join(windowsAppsDir, "bluecode-test.ps1"),
  ];
  const removed = [];
  for (const target of shims) {
    if (!(await pathExists(target))) {
      removed.push({ target, action: "missing" });
      continue;
    }
    let content = "";
    try {
      content = await fs.readFile(target, "utf8");
    } catch {
      removed.push({ target, action: "skipped", reason: "unreadable" });
      continue;
    }
    // Only delete if the shim is one of ours (carries our env signatures).
    const ownsShim = content.includes(paths.dataRoot)
      || content.includes("BLUECODE_ENV_HOME")
      || content.includes("BLUECODE_CONFIG_DIR");
    if (!ownsShim) {
      removed.push({ target, action: "preserved", reason: "shim does not match managed signature" });
      continue;
    }
    try {
      if (!dryRun) await fs.unlink(target);
      removed.push({ target, action: dryRun ? "would-remove" : "removed" });
    } catch (error) {
      removed.push({ target, action: "failed", reason: error.message });
    }
  }
  return { removed };
}

async function removeUnixLaunchers(paths, { dryRun }) {
  const targets = [
    path.join(paths.dataRoot, "bin", "mitc-bluecode"),
    path.join(paths.dataRoot, "bin", "mitc-bluecode-env"),
    path.join(paths.dataRoot, "mitc-bluecode-env.sh"),
  ];
  const removed = [];
  for (const target of targets) {
    if (!(await pathExists(target))) {
      removed.push({ target, action: "missing" });
      continue;
    }
    let content = "";
    try {
      content = await fs.readFile(target, "utf8");
    } catch {
      removed.push({ target, action: "skipped", reason: "unreadable" });
      continue;
    }
    const ownsFile = content.includes("BLUECODE_ENV_HOME")
      || content.includes("mitc-bluecode")
      || content.includes(paths.dataRoot);
    if (!ownsFile) {
      removed.push({ target, action: "preserved", reason: "file does not match managed signature" });
      continue;
    }
    try {
      if (!dryRun) await fs.unlink(target);
      removed.push({ target, action: dryRun ? "would-remove" : "removed" });
    } catch (error) {
      removed.push({ target, action: "failed", reason: error.message });
    }
  }

  // macOS-only: mac_install.sh creates /usr/local/bin/{node,npm,npx,mitc-bluecode,
  // mitc-bluecode-env} symlinks pointing into our managed dirs. Surgically remove
  // only those whose readlink target is inside our managed paths; never touch
  // unrelated binaries (Homebrew node, manually installed tools, etc.).
  const systemSymlinks = process.platform === "darwin"
    ? await removeMacSystemSymlinks(paths, { dryRun })
    : null;

  // macOS-only: remove the sandbox-exec profile copied to <dataRoot>/sandbox/
  // by installUnixLauncher. We always know the exact filename and dir, so we
  // never recurse / scan, and we leave the directory in place if it contains
  // anything else the user dropped in (defense against future additions).
  const sandboxProfile = process.platform === "darwin"
    ? await removeMacSandboxProfile(paths, { dryRun })
    : null;

  const result = { removed };
  if (systemSymlinks) result.systemSymlinks = systemSymlinks;
  if (sandboxProfile) result.sandboxProfile = sandboxProfile;
  return result;
}

async function removeMacSandboxProfile(paths, { dryRun }) {
  const target = path.join(paths.dataRoot, "sandbox", "bluecode-sandbox.sb");
  const dir = path.dirname(target);
  if (!(await pathExists(target))) {
    return { action: "missing", target };
  }
  // Sanity check: only remove if the file looks like our profile. SBPL is
  // niche enough that the magic line "(version 1)" plus a comment with our
  // package name is a strong-enough signature; preserve anything else the
  // user may have placed at this path under their own dataRoot.
  let content = "";
  try {
    content = await fs.readFile(target, "utf8");
  } catch (error) {
    return { action: "skipped", target, reason: `unreadable: ${error.message}` };
  }
  const ownsFile = content.includes("mitc-bluecode macOS sandbox profile")
    || content.includes("BLUECODE_SANDBOX");
  if (!ownsFile) {
    return { action: "preserved", target, reason: "file does not match managed signature" };
  }
  if (dryRun) {
    return { action: "would-remove", target };
  }
  try {
    await fs.unlink(target);
  } catch (error) {
    return { action: "failed", target, reason: error.message };
  }
  // If the sandbox directory is now empty, prune it too. If not (user dropped
  // extra files in there), leave it intact.
  try {
    const remaining = await fs.readdir(dir);
    if (remaining.length === 0) {
      await fs.rmdir(dir);
      return { action: "removed", target, dirRemoved: dir };
    }
    return { action: "removed", target, dirRemoved: null, dirRemainingEntries: remaining.length };
  } catch {
    return { action: "removed", target };
  }
}

const MAC_SYSTEM_BIN_DIR = "/usr/local/bin";
const MAC_SYSTEM_BIN_NAMES = ["mitc-bluecode", "mitc-bluecode-env", "node", "npm", "npx"];

// Is `absLinkTarget` (output of readlink, resolved to absolute) inside one of
// our managed roots? We accept BOTH the active dataRoot (the user may have
// chosen a custom path in the install wizard) AND the default location
// $HOME/mitc-bluecode/.bluecode-env, because mac_install.sh always bootstraps
// node into the default location regardless of what dataRoot the wizard later
// picks.
function isManagedSymlinkTarget(absLinkTarget, paths) {
  const candidates = [
    path.resolve(paths.dataRoot),
    path.resolve(path.join(os.homedir(), "mitc-bluecode", ".bluecode-env")),
  ];
  for (const root of candidates) {
    if (absLinkTarget === root) return true;
    if (absLinkTarget.startsWith(root + path.sep)) return true;
  }
  return false;
}

async function removeMacSystemSymlinks(paths, { dryRun }) {
  const items = [];
  const ours = [];
  for (const name of MAC_SYSTEM_BIN_NAMES) {
    const target = path.join(MAC_SYSTEM_BIN_DIR, name);
    let lstat;
    try {
      lstat = await fs.lstat(target);
    } catch {
      items.push({ target, action: "missing" });
      continue;
    }
    if (!lstat.isSymbolicLink()) {
      items.push({ target, action: "preserved", reason: "not a symlink (likely Homebrew or manual install)" });
      continue;
    }
    let linkTarget = "";
    try {
      linkTarget = await fs.readlink(target);
    } catch (error) {
      items.push({ target, action: "failed", reason: `readlink: ${error.message}` });
      continue;
    }
    const absLinkTarget = path.isAbsolute(linkTarget)
      ? path.resolve(linkTarget)
      : path.resolve(MAC_SYSTEM_BIN_DIR, linkTarget);
    if (!isManagedSymlinkTarget(absLinkTarget, paths)) {
      items.push({
        target,
        link: linkTarget,
        action: "preserved",
        reason: "symlink does not point into managed paths",
      });
      continue;
    }
    ours.push({ target, link: linkTarget, absLinkTarget });
  }

  if (ours.length === 0) {
    return { action: "no-managed-symlinks", items };
  }

  if (dryRun) {
    for (const entry of ours) items.push({ ...entry, action: "would-remove" });
    return { action: "would-remove", items };
  }

  // First pass: try plain unlink. /usr/local/bin is normally root-owned and
  // this will EACCES/EPERM, but some setups (e.g. Homebrew that previously
  // chowned /usr/local/bin to the user) let it succeed without sudo.
  const needSudo = [];
  for (const entry of ours) {
    try {
      await fs.unlink(entry.target);
      items.push({ ...entry, action: "removed" });
    } catch (error) {
      if (error.code === "EACCES" || error.code === "EPERM") {
        needSudo.push(entry);
      } else {
        items.push({ ...entry, action: "failed", reason: error.message });
      }
    }
  }

  if (needSudo.length > 0) {
    // Batch all sudo-needed deletions into one call so the user is prompted
    // for their password at most once. stdio:inherit so the sudo prompt is
    // actually visible/typable; non-interactive contexts (no TTY) will get a
    // failure here, which we surface in the result.
    if (process.stderr.isTTY) {
      process.stderr.write(
        `\n[mitc-bluecode] Removing ${needSudo.length} symlink(s) in ${MAC_SYSTEM_BIN_DIR}; sudo will prompt for your password if needed.\n`,
      );
    }
    const sudoArgs = ["rm", "-f", ...needSudo.map((entry) => entry.target)];
    const result = spawnSync("sudo", sudoArgs, { stdio: "inherit" });
    if (result.status === 0) {
      for (const entry of needSudo) items.push({ ...entry, action: "removed-via-sudo" });
    } else {
      const reason = result.error
        ? `sudo failed to start: ${result.error.message}`
        : `sudo rm exited ${result.status}`;
      for (const entry of needSudo) items.push({ ...entry, action: "failed", reason });
    }
  }

  return { action: "done", items };
}

// Restoration is now snapshot-driven: if the user had values for managed env
// vars (or a particular user PATH) before installing, we restore those exact
// values rather than blanking them out. When no snapshot is available (legacy
// installs that predate the snapshot mechanism) we fall back to the original
// "delete only when the current value matches our managed value" behaviour so
// upgrade paths remain safe.
async function removeUserEnvironment(paths, { dryRun }) {
  if (process.platform !== "win32") {
    const target = path.join(paths.dataRoot, "mitc-bluecode-env.sh");
    return { action: "skipped", reason: "non-windows-shell-env-file", target, dryRun };
  }

  const snapshot = await loadSnapshot(paths);
  if (snapshot) {
    const currentUserPath = readUserEnvValue("Path") || "";
    const plan = planRestore({
      snapshot,
      currentUserPath,
      managedPathEntries: managedPathEntries(paths),
    });
    const result = applyRestorePlan(plan, { dryRun });
    if (!dryRun) broadcastEnvironmentChange();
    return { mode: "snapshot-restore", snapshotCapturedAt: snapshot.capturedAt, ...result };
  }

  // Legacy fallback: no snapshot available. Use the previous "delete-only-when-managed"
  // logic, which never restores user-original values but at least doesn't drop
  // unrelated env vars belonging to the user.
  const removedVars = [];
  for (const name of MANAGED_ENV_VARS) {
    const current = readUserEnvValue(name);
    if (current === undefined) {
      removedVars.push({ name, action: "missing" });
      continue;
    }
    if (!matchesManagedValue(name, current, paths)) {
      removedVars.push({ name, action: "preserved", reason: "value does not match managed paths" });
      continue;
    }
    if (!dryRun) {
      const r = spawnSync("reg", ["delete", "HKCU\\Environment", "/v", name, "/f"], {
        stdio: "pipe", encoding: "utf8", shell: false,
      });
      if (r.status !== 0 && r.status !== 1) {
        removedVars.push({ name, action: "failed", reason: r.stderr || r.stdout || `exit ${r.status}` });
        continue;
      }
    }
    removedVars.push({ name, action: dryRun ? "would-remove" : "removed" });
  }

  // PATH: strip managed entries only.
  const pathBefore = readUserEnvValue("Path") || "";
  const managedEntries = new Set([
    nodeBinDir(paths.nodeRuntimeDir),
    paths.nodeRuntimeDir,
    bunBinDir(paths.bunRuntimeDir),
    paths.bunRuntimeDir,
    paths.npmGlobalDir,
  ].filter(Boolean).map((e) => e.replace(/\\+$/, "").toLowerCase()));
  const pathParts = pathBefore.split(";").filter(Boolean);
  const remaining = pathParts.filter((entry) => !managedEntries.has(entry.replace(/\\+$/, "").toLowerCase()));
  let pathAction = "no-change";
  if (remaining.length !== pathParts.length) {
    if (!dryRun) {
      const value = remaining.join(";");
      const r = spawnSync("reg", ["add", "HKCU\\Environment", "/v", "Path", "/t", "REG_EXPAND_SZ", "/d", value, "/f"], {
        stdio: "pipe", encoding: "utf8", shell: false,
      });
      pathAction = r.status === 0 ? "updated" : "failed";
      if (r.status !== 0) {
        removedVars.push({ name: "Path", action: "failed", reason: r.stderr || r.stdout || `exit ${r.status}` });
      }
    } else {
      pathAction = "would-update";
    }
  }
  removedVars.push({
    name: "Path",
    action: pathAction,
    removedEntries: pathParts.filter((entry) => managedEntries.has(entry.replace(/\\+$/, "").toLowerCase())),
  });

  if (!dryRun) broadcastEnvironmentChange();
  return { mode: "legacy-fallback", removedVars };
}

function matchesManagedValue(name, current, paths) {
  if (!current) return true; // empty value is a remnant of a partial install — safe to delete
  if (name === "XDG_CONFIG_HOME") return path.resolve(current) === path.resolve(path.dirname(paths.configDir));
  if (name === "XDG_CACHE_HOME") return path.resolve(current) === path.resolve(paths.xdgCacheHome);
  if (name === "OPENCODE_CONFIG_DIR") return path.resolve(current) === path.resolve(paths.configDir);
  if (name === "BLUECODE_CONFIG_DIR") return path.resolve(current) === path.resolve(paths.configDir);
  if (name === "BLUECODE_ENV_HOME") return path.resolve(current) === path.resolve(paths.dataRoot);
  return false;
}

export function nodeBinDir(nodeRuntimeDir) {
  if (!nodeRuntimeDir) return null;
  if (!fsSync.existsSync(nodeRuntimeDir)) return nodeRuntimeDir;
  const entries = fsSync.readdirSync(nodeRuntimeDir, { withFileTypes: true });
  const candidates = entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(nodeRuntimeDir, entry.name));
  for (const candidate of candidates) {
    if (fsSync.existsSync(path.join(candidate, "node.exe"))) return candidate;
  }
  return nodeRuntimeDir;
}

export function bunBinDir(bunRuntimeDir) {
  if (!bunRuntimeDir) return null;
  if (!fsSync.existsSync(bunRuntimeDir)) return bunRuntimeDir;
  const entries = fsSync.readdirSync(bunRuntimeDir, { withFileTypes: true });
  const candidates = entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(bunRuntimeDir, entry.name));
  for (const candidate of candidates) {
    if (fsSync.existsSync(path.join(candidate, "bun.exe"))) return candidate;
  }
  return bunRuntimeDir;
}

export function broadcastEnvironmentChange() {
  if (process.platform !== "win32") return;
  const script = [
    'Add-Type @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'public class BroadcastEnv {',
    '  [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]',
    '  public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);',
    '  public static void Notify() {',
    '    UIntPtr result;',
    '    SendMessageTimeout((IntPtr)0xFFFF, 0x1A, UIntPtr.Zero, "Environment", 0x0002, 5000, out result);',
    '  }',
    '}',
    '"@',
    "[BroadcastEnv]::Notify()",
  ].join("\r\n");
  spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: "pipe", encoding: "utf8", shell: false });
}

async function removeManagedRuntimes(paths, { dryRun }) {
  const targets = [paths.nodeRuntimeDir, paths.bunRuntimeDir, paths.npmGlobalDir, paths.runtimesDir];
  const removed = [];
  for (const target of targets) {
    if (!target) continue;
    if (!(await pathExists(target))) {
      removed.push({ target, action: "missing" });
      continue;
    }
    try {
      if (!dryRun) await fs.rm(target, { recursive: true, force: true });
      removed.push({ target, action: dryRun ? "would-remove" : "removed" });
    } catch (error) {
      removed.push({ target, action: "failed", reason: error.message });
    }
  }
  return { removed };
}

async function finalizeManifest(paths, { dryRun, purgeData }) {
  if (purgeData) {
    if (!(await pathExists(paths.dataRoot))) return { action: "missing", target: paths.dataRoot };
    try {
      if (!dryRun) await fs.rm(paths.dataRoot, { recursive: true, force: true });
      return { action: dryRun ? "would-purge-data" : "purged-data", target: paths.dataRoot };
    } catch (error) {
      return { action: "failed", target: paths.dataRoot, reason: error.message };
    }
  }
  const removed = [];
  for (const target of [paths.manifestPath, paths.statePath]) {
    if (!(await pathExists(target))) {
      removed.push({ target, action: "missing" });
      continue;
    }
    try {
      if (!dryRun) await fs.unlink(target);
      removed.push({ target, action: dryRun ? "would-remove" : "removed" });
    } catch (error) {
      removed.push({ target, action: "failed", reason: error.message });
    }
  }
  return { action: "trimmed", removed };
}
