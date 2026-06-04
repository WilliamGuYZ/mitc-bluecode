import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pathExists, readJson } from "./fs-utils.mjs";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function loadRecipes(recipesDir) {
  const root = path.resolve(recipesDir || await defaultRecipesDir());
  // ENOENT 兜底（同 registry.mjs 的说明）：pkg 6.x assets 偶发漏打、或 uninstall
  // 兜底走 {tmp}\mitc-bluecode-env-uninstall.exe（旁边没有 recipes/）时，宁可返回
  // 空 recipes 也别让不依赖 recipes 的子命令直接崩。
  if (!(await pathExists(root))) {
    return { root, items: new Map() };
  }
  const entries = await fs.readdir(root, { withFileTypes: true });
  const recipes = new Map();
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const recipePath = path.join(root, entry.name);
    const recipe = await readJson(recipePath);
    if (recipe.schemaVersion !== 1 || !recipe.name) {
      throw new Error(`Invalid recipe file: ${recipePath}`);
    }
    recipes.set(recipe.name, {
      ...recipe,
      path: recipePath,
    });
  }
  return {
    root,
    items: recipes,
  };
}

async function defaultRecipesDir() {
  // 同 src/registry.mjs 的解释：去掉 `process.pkg &&` 守卫，让 external override 在
  // @yao-pkg/pkg 6.x（不再设置 process.pkg）下也能命中 Inno [Files] 写到 {app}\recipes
  // 的真实目录，避免 snapshot 内 assets 未打成功时直接抛 ENOENT。
  const external = path.join(path.dirname(process.execPath), "recipes");
  if (await pathExists(external)) return external;
  return path.join(packageRoot, "recipes");
}

export function recipeForItem(recipes, item) {
  if (!item.recipe) return null;
  return recipes.items.get(item.recipe) || null;
}

export function summarizeRecipes(registry, recipes) {
  return registry.items.map((item) => {
    const recipe = recipeForItem(recipes, item);
    return {
      name: item.name,
      recipe: item.recipe || null,
      found: Boolean(recipe),
      installModes: recipe?.installModes || [],
      payloadRequired: Boolean(recipe?.payload?.required),
    };
  });
}
