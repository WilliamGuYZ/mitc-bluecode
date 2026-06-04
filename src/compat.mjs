import fs from "node:fs/promises";
import path from "node:path";
import { copyDir, ensureDir, pathExists } from "./fs-utils.mjs";

export async function prepareOpencodeCompatibility(paths, options = {}) {
  const result = {
    createdDirectories: [
      paths.opencodeCompatPluginDir,
      paths.opencodeCompatCommandDir,
      paths.opencodeCompatSkillsDir,
    ],
    imported: [],
  };

  await ensureDir(paths.opencodeCompatPluginDir, options);
  await ensureDir(paths.opencodeCompatCommandDir, options);
  await ensureDir(paths.opencodeCompatSkillsDir, options);

  if (!(await pathExists(paths.userOpencodeDir))) return result;

  const mappings = [
    ["plugin", paths.globalPluginDir],
    ["plugins", paths.globalPluginDir],
    ["command", paths.globalCommandDir],
    ["commands", paths.globalCommandDir],
    ["skills", paths.globalSkillsDir],
  ];

  for (const [sourceName, targetDir] of mappings) {
    const source = path.join(paths.userOpencodeDir, sourceName);
    if (!(await pathExists(source))) continue;
    const target = path.join(paths.opencodeCompatDir, sourceName);
    if (!options.dryRun) await copyDir(source, target);
    result.imported.push({ source, target });

    // BlueCode expects plugin/command files directly in official directories.
    if (["plugin", "plugins", "command", "commands"].includes(sourceName)) {
      if (!options.dryRun) await flattenCopyFiles(source, targetDir);
      result.imported.push({ source, target: targetDir, mode: "flatten-files" });
    }
  }

  return result;
}

async function flattenCopyFiles(source, targetDir) {
  await ensureDir(targetDir);
  const entries = await fs.readdir(source, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (![".js", ".ts", ".md"].includes(ext)) continue;
    await fs.copyFile(path.join(source, entry.name), path.join(targetDir, entry.name));
  }
}
