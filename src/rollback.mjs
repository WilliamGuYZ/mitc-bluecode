// Rollback command: undo HKCU\Environment writes and remove our path-shims,
// while keeping <dataRoot> data intact so the user can re-bind later by
// re-running `mitc-bluecode-env.exe init` (or the GUI installer).
//
// Contrast with `uninstall`:
//   rollback  : restore env + remove shims, KEEP plugin data, manifest, runtimes
//   uninstall : restore env + remove shims + delete <dataRoot> + (opt) runtimes
//
// Both commands now share the same env-restoration mechanism backed by
// `pre-install-snapshot.json` captured at first init.

import { createProgressEmitter } from "./progress.mjs";
import { applyRestorePlan, loadSnapshot, planRestore, readUserEnvValue } from "./snapshot.mjs";
import { broadcastEnvironmentChange, removePathShims } from "./uninstaller.mjs";
import { managedPathEntries } from "./runtime.mjs";

export async function runRollback(paths, options = {}) {
  const dryRun = Boolean(options.dryRun);
  const confirm = Boolean(options.confirm) || dryRun;
  const progress = createProgressEmitter(options.progressFormat || "none", { total: 3 });

  if (!confirm) {
    throw new Error(
      "Rollback requires --confirm (or --dry-run). Refusing to proceed without explicit confirmation.",
    );
  }

  progress.advance("snapshot", "Loading pre-install snapshot");
  const snapshot = await loadSnapshot(paths);

  progress.advance("env", process.platform === "win32" ? "Restoring HKCU\\Environment" : "Skipping user environment restore on Unix");
  const currentUserPath = readUserEnvValue("Path") || "";
  const plan = planRestore({
    snapshot,
    currentUserPath,
    managedPathEntries: managedPathEntries(paths),
  });
  const envResult = applyRestorePlan(plan, { dryRun });
  if (!dryRun) broadcastEnvironmentChange();

  progress.advance("shim", "Removing path-shims");
  const shimResult = await removePathShims(paths, { dryRun });

  const result = {
    command: "rollback",
    dryRun,
    snapshotLoaded: Boolean(snapshot),
    snapshotMissingFallback: plan.legacyFallback,
    envResult,
    shimResult,
    note: snapshot
      ? "Original environment values restored from pre-install snapshot when supported. <dataRoot> data preserved."
      : "No pre-install snapshot found. Managed launcher/env files removed when supported. <dataRoot> data preserved.",
  };

  if (!options.silent && !progress.suppressFinalJson()) {
    console.log(JSON.stringify(result, null, 2));
  }
  progress.done(snapshot ? "Rollback complete (env restored)" : "Rollback complete (legacy fallback)");
  return result;
}
