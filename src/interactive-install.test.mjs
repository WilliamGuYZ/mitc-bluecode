import assert from "node:assert/strict";
import test from "node:test";
import { toPluginChoice, toPreinstallSkillChoice } from "./interactive-install.mjs";

test("toPluginChoice includes name, description, and risk fields", () => {
  const choice = toPluginChoice({
    name: "omo",
    ui: {
      displayName: "Oh-My-OpenCode",
      description: "enhanced plugin",
      risk: "high token usage",
      sourceUrl: "https://example.com/omo",
    },
    defaultSelected: false,
  });
  assert.equal(choice.value, "omo");
  assert.equal(choice.checked, false);
  assert.match(choice.name, /Oh-My-OpenCode/);
  assert.match(choice.name, /来源：https:\/\/example\.com\/omo/);
  assert.match(choice.name, /enhanced plugin/);
  assert.match(choice.name, /high token usage/);
});

test("toPluginChoice only checks plugins explicitly marked defaultSelected", () => {
  assert.equal(toPluginChoice({ name: "a", defaultSelected: true }).checked, true);
  assert.equal(toPluginChoice({ name: "b", defaultSelected: false }).checked, false);
  assert.equal(toPluginChoice({ name: "c" }).checked, false);
});

test("toPreinstallSkillChoice respects defaultSelected from release-preinstall", () => {
  const choice = toPreinstallSkillChoice({
    name: "bluecode-plugin-installation",
    defaultSelected: true,
    ui: {
      description: "Install BlueCode plugins",
      risk: "May change bluecode.json",
      sourceUrl: "https://example.com/skill",
    },
  });
  assert.equal(choice.value, "bluecode-plugin-installation");
  assert.equal(choice.checked, true);
  assert.match(choice.name, /bluecode-plugin-installation/);
  assert.match(choice.name, /来源：https:\/\/example\.com\/skill/);
  assert.match(choice.name, /Install BlueCode plugins/);
  assert.match(choice.name, /May change bluecode\.json/);
});

test("toPreinstallSkillChoice surfaces recommended/category/version/size suffixes", () => {
  const choice = toPreinstallSkillChoice({
    name: "mitc-skillhub",
    defaultSelected: false,
    ui: {
      displayName: "mitc-skillhub",
      description: "SkillHub 集成管理工具",
      sourceUrl: "https://example.com/mitc-skillhub",
      version: "2.1.3",
      size: "5.8 MB",
      category: "Skill 管理",
      recommended: true,
      tags: ["技能", "检索"],
    },
  });
  assert.equal(choice.checked, false);
  assert.match(choice.name, /\[推荐\]/);
  assert.match(choice.name, /Skill 管理/);
  assert.match(choice.name, /v2\.1\.3/);
  assert.match(choice.name, /5\.8 MB/);
});

test("toPreinstallSkillChoice omits missing optional fields", () => {
  const choice = toPreinstallSkillChoice({
    name: "barebones",
    defaultSelected: false,
    ui: {
      description: "minimal",
    },
  });
  assert.doesNotMatch(choice.name, /\[推荐\]/);
  assert.doesNotMatch(choice.name, /v · /);
  assert.doesNotMatch(choice.name, / · undefined/);
  assert.match(choice.name, /barebones/);
});
