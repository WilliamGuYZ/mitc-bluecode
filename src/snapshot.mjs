// Pre-install environment snapshot module.
//
// On the very first `init`, before we mutate HKCU\Environment, we capture the
// user's current values for the 5 managed env vars, conditional HOME, and the
// user-level Path.
// This snapshot lives alongside the manifest at <dataRoot>/pre-install-snapshot.json
// and is consumed by:
//
//   - rollback : restore env vars + Path, but keep <dataRoot> data intact
//   - uninstall: same restoration, then delete <dataRoot> data and shims
//
// Important design points:
//
//   1. We treat "variable was never set" (reg query returns ENOENT) and
//      "variable was set to empty string" as semantically different states.
//      `undefined` -> unset, `""` -> set but empty.
//   2. Snapshot is written ONCE (idempotent on repeat init). Subsequent
//      `init` calls leave the original snapshot untouched so we always know
//      the *true* pre-install state, not the post-install state.
//   3. PATH restoration is non-destructive: we strip exactly the entries we
//      know we appended, but preserve any extra entries the user may have
//      added manually after install.

import fs from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ensureDir, pathExists, readJson, writeJson } from "./fs-utils.mjs";

export const MANAGED_ENV_VARS = [
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "OPENCODE_CONFIG_DIR",
  "BLUECODE_CONFIG_DIR",
  "BLUECODE_ENV_HOME",
];

export const CONDITIONAL_ENV_VARS = [
  "HOME",
];

const SNAPSHOT_ENV_VARS = [
  ...MANAGED_ENV_VARS,
  ...CONDITIONAL_ENV_VARS,
];

export const SNAPSHOT_VERSION = 1;

export function snapshotPath(paths) {
  return path.join(paths.dataRoot, "pre-install-snapshot.json");
}

// Read a single HKCU\Environment value with precise semantics:
//   undefined -> not set (key missing)
//   ""        -> set but empty
//   string    -> actual value
export function readUserEnvValue(name) {
  if (process.platform !== "win32") return undefined;
  const result = spawnSync("reg", ["query", "HKCU\\Environment", "/v", name], {
    stdio: "pipe",
    encoding: "utf8",
    shell: false,
  });
  if (result.status !== 0) return undefined;
  const line = result.stdout
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => entry.toLowerCase().startsWith(name.toLowerCase()));
  if (!line) return undefined;
  const parts = line.split(/\s{2,}/);
  if (parts.length < 3) return "";
  return parts.slice(2).join("  ");
}

// Capture a fresh snapshot. Returns the snapshot object (whether or not it was
// actually persisted). Callers decide based on `wrote` whether to trust this
// as the "pre-install" version.
export async function captureSnapshot(paths, options = {}) {
  if (process.platform !== "win32") {
    return { skipped: true, reason: "non-windows", wrote: false };
  }
  const target = snapshotPath(paths);

  // First-write-wins: if a snapshot already exists from a previous init we
  // must NOT overwrite it. The whole point is that the file always reflects
  // the *original* pre-install state, never a partial post-install state.
  if (await pathExists(target)) {
    const existing = await readJson(target, null);
    if (existing && !Object.prototype.hasOwnProperty.call(existing.env || {}, "HOME")) {
      existing.env = existing.env || {};
      const value = readUserEnvValue("HOME");
      existing.env.HOME = value === undefined ? null : value;
      await writeJson(target, existing);
      return { skipped: true, reason: "snapshot-already-exists-home-added", wrote: false, snapshot: existing, target };
    }
    return { skipped: true, reason: "snapshot-already-exists", wrote: false, snapshot: existing };
  }

  const env = {};
  for (const name of SNAPSHOT_ENV_VARS) {
    const value = readUserEnvValue(name);
    env[name] = value === undefined ? null : value; // null = unset
  }
  const userPath = readUserEnvValue("Path");

  const snapshot = {
    version: SNAPSHOT_VERSION,
    capturedAt: new Date().toISOString(),
    bluecodeEnvVersion: options.bluecodeEnvVersion || null,
    configDir: paths.configDir,
    dataRoot: paths.dataRoot,
    env,
    userPath: userPath === undefined ? null : userPath,
  };

  await ensureDir(paths.dataRoot);
  await writeJson(target, snapshot);
  return { skipped: false, wrote: true, snapshot, target };
}

export async function loadSnapshot(paths) {
  const target = snapshotPath(paths);
  if (!(await pathExists(target))) return null;
  return readJson(target, null);
}

// Build the restored env-var assignments and Path value from a snapshot,
// preserving any post-install additions the user made by hand.
//
// Inputs:
//   snapshot           - loaded JSON object (may be null)
//   currentUserPath    - present user-level Path string ("" if unset)
//   managedPathEntries - the entries init appended (so we know what to strip)
//
// Returns: { vars: [{ name, action, value }], pathPlan: { action, value, removed, kept } }
export function planRestore({ snapshot, currentUserPath, managedPathEntries }) {
  const vars = [];

  if (!snapshot) {
    // No snapshot available (legacy install). Caller falls back to the old
    // "delete managed values" behaviour. We surface that decision here.
    for (const name of MANAGED_ENV_VARS) {
      vars.push({ name, action: "delete-fallback", value: null });
    }
    return {
      vars,
      pathPlan: { action: "strip-managed-only", value: null, removed: [], kept: [] },
      legacyFallback: true,
    };
  }

  for (const name of MANAGED_ENV_VARS) {
    const original = snapshot.env?.[name];
    if (original === null || original === undefined) {
      vars.push({ name, action: "delete", value: null });
    } else {
      vars.push({ name, action: "restore", value: original });
    }
  }
  if (Object.prototype.hasOwnProperty.call(snapshot.env || {}, "HOME")) {
    const originalHome = snapshot.env.HOME;
    if (originalHome === null) {
      vars.push({ name: "HOME", action: "delete", value: null, conditional: true });
    } else if (originalHome === "") {
      vars.push({ name: "HOME", action: "restore", value: "", conditional: true });
    } else {
      vars.push({ name: "HOME", action: "preserve", value: originalHome, conditional: true });
    }
  }

  const norm = (entry) => entry.replace(/\\+$/, "").toLowerCase();
  const beforeEntries = (snapshot.userPath || "").split(";").filter(Boolean);
  const beforeSet = new Set(beforeEntries.map(norm));
  const managedSet = new Set(managedPathEntries.map(norm));
  const currentEntries = (currentUserPath || "").split(";").filter(Boolean);

  const removed = [];
  const userAddedDuringInstall = [];
  for (const entry of currentEntries) {
    const n = norm(entry);
    if (managedSet.has(n)) {
      removed.push(entry);
      continue;
    }
    if (beforeSet.has(n)) continue; // already represented by beforeEntries
    userAddedDuringInstall.push(entry);
  }

  const restored = [...beforeEntries, ...userAddedDuringInstall];
  const restoredValue = restored.join(";");

  let action;
  if (snapshot.userPath === null || snapshot.userPath === undefined) {
    // Path was unset before install. If we have nothing to keep, just delete.
    action = userAddedDuringInstall.length === 0 ? "delete" : "set";
  } else {
    action = "set";
  }

  return {
    vars,
    pathPlan: {
      action,
      value: restoredValue,
      removed,
      kept: userAddedDuringInstall,
      original: beforeEntries,
    },
    legacyFallback: false,
  };
}

// Apply the plan from planRestore() to HKCU\Environment.
// Returns a structured result with per-variable status, suitable for logging.
export function applyRestorePlan(plan, { dryRun = false } = {}) {
  if (process.platform !== "win32") return { skipped: true };

  const results = { vars: [], path: null };

  for (const v of plan.vars) {
    if (v.action === "delete" || v.action === "delete-fallback") {
      if (dryRun) {
        results.vars.push({ name: v.name, action: "would-delete" });
        continue;
      }
      const r = spawnSync("reg", ["delete", "HKCU\\Environment", "/v", v.name, "/f"], {
        stdio: "pipe",
        encoding: "utf8",
        shell: false,
      });
      // exit 1 simply means the value did not exist; treat as success
      if (r.status === 0 || r.status === 1) {
        results.vars.push({ name: v.name, action: "deleted" });
      } else {
        results.vars.push({ name: v.name, action: "failed", reason: r.stderr || r.stdout || `exit ${r.status}` });
      }
      continue;
    }
    if (v.action === "restore") {
      if (dryRun) {
        results.vars.push({ name: v.name, action: "would-restore", value: v.value });
        continue;
      }
      const r = spawnSync("reg", [
        "add", "HKCU\\Environment", "/v", v.name, "/t", "REG_EXPAND_SZ", "/d", v.value, "/f",
      ], { stdio: "pipe", encoding: "utf8", shell: false });
      if (r.status === 0) results.vars.push({ name: v.name, action: "restored", value: v.value });
      else results.vars.push({ name: v.name, action: "failed", reason: r.stderr || r.stdout || `exit ${r.status}` });
      continue;
    }
    if (v.action === "preserve") {
      results.vars.push({ name: v.name, action: "preserved", reason: "existing before install" });
      continue;
    }
  }

  const pp = plan.pathPlan;
  if (pp.action === "delete") {
    if (dryRun) results.path = { action: "would-delete" };
    else {
      const r = spawnSync("reg", ["delete", "HKCU\\Environment", "/v", "Path", "/f"], {
        stdio: "pipe", encoding: "utf8", shell: false,
      });
      results.path = (r.status === 0 || r.status === 1)
        ? { action: "deleted", removed: pp.removed, kept: pp.kept }
        : { action: "failed", reason: r.stderr || r.stdout || `exit ${r.status}` };
    }
  } else if (pp.action === "set") {
    if (dryRun) results.path = { action: "would-set", value: pp.value, removed: pp.removed, kept: pp.kept };
    else {
      const r = spawnSync("reg", [
        "add", "HKCU\\Environment", "/v", "Path", "/t", "REG_EXPAND_SZ", "/d", pp.value, "/f",
      ], { stdio: "pipe", encoding: "utf8", shell: false });
      results.path = r.status === 0
        ? { action: "set", value: pp.value, removed: pp.removed, kept: pp.kept }
        : { action: "failed", reason: r.stderr || r.stdout || `exit ${r.status}` };
    }
  } else if (pp.action === "strip-managed-only") {
    // Legacy fallback: snapshot missing. Strip our managed entries from
    // current Path without restoring anything else.
    if (dryRun) results.path = { action: "would-strip-managed-only" };
    else {
      const current = readUserEnvValue("Path") || "";
      const norm = (e) => e.replace(/\\+$/, "").toLowerCase();
      // Caller should have populated managedPathEntries via plan.pathPlan.removed candidates
      // but we don't have them here; rely on uninstaller's existing logic instead.
      results.path = { action: "skipped-strip-managed-only", note: "fallback handled by caller" };
      void current;
    }
  }

  return results;
}

// Inspect snapshot for the GUI Detect page (read-only). Returns a compact
// payload describing what will change once init runs.
export function describeImpact({ snapshot, paths, currentUserPath }) {
  const rows = [];
  for (const name of MANAGED_ENV_VARS) {
    const before = snapshot ? snapshot.env?.[name] : readUserEnvValue(name);
    let plannedAfter;
    if (name === "XDG_CONFIG_HOME") plannedAfter = path.dirname(paths.configDir);
    else if (name === "XDG_CACHE_HOME") plannedAfter = paths.xdgCacheHome;
    else if (name === "OPENCODE_CONFIG_DIR") plannedAfter = paths.configDir;
    else if (name === "BLUECODE_CONFIG_DIR") plannedAfter = paths.configDir;
    else if (name === "BLUECODE_ENV_HOME") plannedAfter = paths.dataRoot;
    rows.push({
      name,
      before: before === null || before === undefined ? null : before,
      after: plannedAfter,
      changed: !!(before == null || before !== plannedAfter),
    });
  }
  const homeBefore = snapshot && Object.prototype.hasOwnProperty.call(snapshot.env || {}, "HOME")
    ? snapshot.env.HOME
    : readUserEnvValue("HOME");
  rows.push({
    name: "HOME",
    before: homeBefore === null || homeBefore === undefined ? null : homeBefore,
    after: homeBefore == null || homeBefore === "" ? "%USERPROFILE%" : homeBefore,
    changed: homeBefore == null || homeBefore === "",
    conditional: true,
  });
  return { rows, hasSnapshot: !!snapshot, currentUserPath };
}
