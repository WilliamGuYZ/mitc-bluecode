import fs from "node:fs/promises";
import path from "node:path";

export async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export async function ensureDir(dirPath, options = {}) {
  if (options.dryRun) return;
  await fs.mkdir(dirPath, { recursive: true });
}

export async function readJson(filePath, fallback = undefined) {
  try {
    const text = await fs.readFile(filePath, "utf8");
    return JSON.parse(stripUtf8Bom(text));
  } catch (error) {
    if (error.code === "ENOENT" && fallback !== undefined) return fallback;
    throw error;
  }
}

function stripUtf8Bom(text) {
  return String(text).replace(/^\uFEFF/, "");
}

export async function writeJson(filePath, value, options = {}) {
  if (options.dryRun) return;
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export async function copyDir(source, destination, options = {}) {
  if (options.dryRun) return;
  await fs.mkdir(destination, { recursive: true });
  const entries = await fs.readdir(source, { withFileTypes: true });
  for (const entry of entries) {
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) {
      await copyDir(from, to, options);
    } else if (entry.isFile()) {
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.copyFile(from, to);
    }
  }
}

export function uniqueSorted(values) {
  return Array.from(new Set(values.filter(Boolean))).sort((a, b) => a.localeCompare(b));
}
