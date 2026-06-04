import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";

const POLICY_SCHEMA_VERSION = 1;
const VALID_LEVELS = new Set(["readOnly", "noDelete", "noWrite"]);
const VALID_KINDS = new Set(["literal", "subpath"]);

export function sandboxUserPolicyPath(paths) {
  return path.join(paths.dataRoot, "sandbox", "user-policy.json");
}

export async function mergeSandboxUserPolicy(paths, incomingEntries, options = {}) {
  const entries = normalizePolicyEntries(incomingEntries);
  if (entries.length === 0 && !options.replace) {
    return { action: "skipped", reason: "no custom sandbox paths" };
  }

  const target = sandboxUserPolicyPath(paths);
  const existing = readSandboxUserPolicySync(paths);
  const merged = options.replace
    ? entries
    : mergePolicyEntries(existing.paths || [], entries);
  const payload = {
    schemaVersion: POLICY_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    paths: merged,
  };

  if (!options.dryRun) {
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  }

  return {
    action: options.dryRun ? "would-write" : "written",
    target,
    added: entries.length,
    replace: Boolean(options.replace),
    total: merged.length,
  };
}

export function readSandboxUserPolicySync(paths) {
  const target = sandboxUserPolicyPath(paths);
  try {
    const parsed = JSON.parse(fsSync.readFileSync(target, "utf8"));
    return {
      schemaVersion: parsed.schemaVersion || POLICY_SCHEMA_VERSION,
      target,
      exists: true,
      paths: normalizePolicyEntries(parsed.paths || []),
    };
  } catch (error) {
    if (error.code === "ENOENT") {
      return { schemaVersion: POLICY_SCHEMA_VERSION, target, exists: false, paths: [] };
    }
    return { schemaVersion: POLICY_SCHEMA_VERSION, target, exists: true, paths: [], error: error.message };
  }
}

export function buildSandboxUserPolicySbpl(paths) {
  const policy = readSandboxUserPolicySync(paths);
  if (!policy.paths || policy.paths.length === 0) return "";

  const readOnly = [];
  const noDelete = [];
  for (const entry of policy.paths) {
    const form = sbplPathForm(entry);
    if (!form) continue;
    if (entry.level === "noDelete") {
      noDelete.push(form);
    } else {
      // noWrite is kept for backwards compatibility with earlier user-policy
      // files; the wizard now exposes this as readOnly because both compile to
      // the same file-write* deny.
      readOnly.push(form);
    }
  }

  const blocks = [
    ";; ---- User custom sandbox policy (from user-policy.json) ----",
    `;; source: ${sandboxUserPolicyPath(paths)}`,
  ];
  if (readOnly.length > 0) {
    blocks.push(
      "(deny file-write*",
      ...readOnly.map((form) => `  ${form}`),
      ")",
    );
  }
  if (noDelete.length > 0) {
    blocks.push(
      "(deny file-write-unlink",
      ...noDelete.map((form) => `  ${form}`),
      ")",
    );
  }
  return `${blocks.join("\n")}\n`;
}

function normalizePolicyEntries(entries) {
  if (!Array.isArray(entries)) return [];
  return entries
    .map((entry) => {
      const rawPath = typeof entry?.path === "string" ? entry.path.trim() : "";
      const level = VALID_LEVELS.has(entry?.level) ? entry.level : "";
      const kind = VALID_KINDS.has(entry?.kind) ? entry.kind : "";
      if (!rawPath || !level || !kind) return null;
      return { path: rawPath, kind, level };
    })
    .filter(Boolean);
}

function mergePolicyEntries(existing, incoming) {
  const byPath = new Map();
  for (const entry of [...normalizePolicyEntries(existing), ...normalizePolicyEntries(incoming)]) {
    byPath.set(`${entry.path}\0${entry.kind}`, entry);
  }
  return Array.from(byPath.values()).sort((left, right) => {
    const pathOrder = left.path.localeCompare(right.path);
    return pathOrder || left.kind.localeCompare(right.kind);
  });
}

function sbplPathForm(entry) {
  const normalized = normalizeUserPath(entry.path);
  if (!normalized) return null;
  const matcher = entry.kind === "subpath" ? "subpath" : "literal";
  if (normalized.startsWith("~/")) {
    const suffix = normalized.slice(1);
    return `(${matcher} (string-append (param "HOME") "${escapeSbplString(suffix)}"))`;
  }
  if (normalized === "~") {
    return `(${matcher} (param "HOME"))`;
  }
  return `(${matcher} "${escapeSbplString(normalized)}")`;
}

function normalizeUserPath(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const home = os.homedir();
  if (text === home) return "~";
  if (text.startsWith(`${home}${path.sep}`)) {
    return `~/${text.slice(home.length + 1).replace(/\\/g, "/")}`;
  }
  if (text.startsWith("~/")) return text.replace(/\\/g, "/");
  if (text === "~") return text;
  return path.resolve(text).replace(/\\/g, "/");
}

function escapeSbplString(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/"/g, "\\\"");
}
