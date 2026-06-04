import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { buildImportManifestText, scanExistingItems } from "./import-scan.mjs";

async function writeSkill(root, name) {
  const dir = path.join(root, name);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "SKILL.md"), `---\nname: ${name}\n---\n`);
  return dir;
}

test("scanExistingItems separates native migration skills from managed skills", async () => {
  const originalOpenCodeConfigDir = process.env.OPENCODE_CONFIG_DIR;
  const originalBlueCodeConfigDir = process.env.BLUECODE_CONFIG_DIR;
  delete process.env.OPENCODE_CONFIG_DIR;
  delete process.env.BLUECODE_CONFIG_DIR;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mitc-import-scan-"));
  try {
    const homeDir = path.join(root, "home");
    const configDir = path.join(root, "managed", ".config", "bluecode");
    const nativeSkillsRoot = path.join(homeDir, ".config", "bluecode", "skills");
    const managedSkillsRoot = path.join(configDir, "skills");
    await writeSkill(nativeSkillsRoot, "native-skill");
    await writeSkill(managedSkillsRoot, "managed-skill");

    const scan = await scanExistingItems(
      {
        configDir,
        globalSkillsDir: managedSkillsRoot,
      },
      { items: [] },
      { homeDir },
    );

    assert.deepEqual(
      scan.skills.map((skill) => [skill.name, skill.state]),
      [
        ["managed-skill", "managed"],
        ["native-skill", "manual"],
      ],
    );
    assert.deepEqual([...scan.scanRoots.nativeSkillRoots].sort(), [
      nativeSkillsRoot,
      path.join(homeDir, ".config", "opencode", "skills"),
      path.join(homeDir, ".claude", "skills"),
      path.join(homeDir, ".agents", "skills"),
    ].sort());
    assert.deepEqual(scan.scanRoots.managedSkillRoots, [managedSkillsRoot]);
  } finally {
    if (originalOpenCodeConfigDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
    else process.env.OPENCODE_CONFIG_DIR = originalOpenCodeConfigDir;
    if (originalBlueCodeConfigDir === undefined) delete process.env.BLUECODE_CONFIG_DIR;
    else process.env.BLUECODE_CONFIG_DIR = originalBlueCodeConfigDir;
  }
});

test("buildImportManifestText writes removeSkills separately from migration skills", () => {
  const text = buildImportManifestText({
    skills: [{ name: "native-skill", sourceDir: "C:\\native\\native-skill" }],
    removeSkills: [{ name: "managed-skill", sourceDir: "G:\\managed\\managed-skill" }],
  });

  assert.match(text, /^ENABLED\t1/m);
  assert.match(text, /^SKILL\tnative-skill\tC:\\native\\native-skill/m);
  assert.match(text, /^REMOVE_SKILL\tmanaged-skill\tG:\\managed\\managed-skill/m);
});

test("scanExistingItems treats managed env skill roots as isolated paths", async () => {
  const originalOpenCodeConfigDir = process.env.OPENCODE_CONFIG_DIR;
  const originalBlueCodeConfigDir = process.env.BLUECODE_CONFIG_DIR;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mitc-import-scan-env-"));
  try {
    const homeDir = path.join(root, "home");
    const envConfigDir = path.join(root, "env-managed", ".config", "bluecode");
    process.env.OPENCODE_CONFIG_DIR = envConfigDir;
    delete process.env.BLUECODE_CONFIG_DIR;
    await writeSkill(path.join(envConfigDir, "skills"), "env-managed-skill");

    const scan = await scanExistingItems(
      {
        configDir: path.join(root, "target", ".config", "bluecode"),
        globalSkillsDir: path.join(root, "target", ".config", "bluecode", "skills"),
      },
      { items: [] },
      { homeDir },
    );

    assert.deepEqual(scan.skills.map((skill) => [skill.name, skill.state]), [["env-managed-skill", "managed"]]);
    assert.ok(scan.scanRoots.managedSkillRoots.includes(path.join(envConfigDir, "skills")));
  } finally {
    if (originalOpenCodeConfigDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
    else process.env.OPENCODE_CONFIG_DIR = originalOpenCodeConfigDir;
    if (originalBlueCodeConfigDir === undefined) delete process.env.BLUECODE_CONFIG_DIR;
    else process.env.BLUECODE_CONFIG_DIR = originalBlueCodeConfigDir;
  }
});

test("scanExistingItems keeps managed skill when same name exists in native roots", async () => {
  const originalOpenCodeConfigDir = process.env.OPENCODE_CONFIG_DIR;
  const originalBlueCodeConfigDir = process.env.BLUECODE_CONFIG_DIR;
  delete process.env.OPENCODE_CONFIG_DIR;
  delete process.env.BLUECODE_CONFIG_DIR;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mitc-import-scan-dedup-"));
  try {
    const homeDir = path.join(root, "home");
    const configDir = path.join(root, "managed", ".config", "bluecode");
    const nativeSkillsRoot = path.join(homeDir, ".config", "bluecode", "skills");
    const managedSkillsRoot = path.join(configDir, "skills");
    await writeSkill(nativeSkillsRoot, "SameSkill");
    await writeSkill(managedSkillsRoot, "sameskill");

    const scan = await scanExistingItems(
      {
        configDir,
        globalSkillsDir: managedSkillsRoot,
      },
      { items: [] },
      { homeDir },
    );

    assert.equal(scan.skills.length, 1);
    assert.equal(scan.skills[0].name.toLowerCase(), "sameskill");
    assert.equal(scan.skills[0].state, "managed");
  } finally {
    if (originalOpenCodeConfigDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
    else process.env.OPENCODE_CONFIG_DIR = originalOpenCodeConfigDir;
    if (originalBlueCodeConfigDir === undefined) delete process.env.BLUECODE_CONFIG_DIR;
    else process.env.BLUECODE_CONFIG_DIR = originalBlueCodeConfigDir;
  }
});
