import path from "node:path";
import { fileURLToPath } from "node:url";
import { pathExists, readJson } from "./fs-utils.mjs";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function loadRegistry(registryPath) {
  const defaultPath = registryPath || await defaultRegistryPath();
  const resolved = path.resolve(defaultPath);
  // ENOENT 兜底：pkg 6.x assets 偶发漏打 + 兜底 mitc-bluecode-env-uninstall.exe 从
  // {tmp} 抽出来旁边没有 registry/ 时，宁可返回空 items 也别让 uninstall/rollback/
  // paths 等只依赖 install index、不依赖 registry 内容的子命令直接崩。真正依赖
  // registry 内容的 init/install/components 路径会自然走到 "items 为空，无事可做"
  // 的兜底分支或显式 error，不会静默成功。
  if (!(await pathExists(resolved))) {
    return { path: resolved, items: [] };
  }
  const registry = await readJson(resolved);
  if (registry.schemaVersion !== 1 || !Array.isArray(registry.items)) {
    throw new Error(`Invalid registry file: ${resolved}`);
  }
  return {
    path: resolved,
    items: registry.items,
  };
}

export function filterRegistryComponents(registry, options = {}) {
  const selected = parseComponentList(options.components);
  const skipped = parseComponentList(options.skipComponents);
  const items = registry.items.filter((item) => {
    if (item.required) return true;
    const defaultSelected = item.defaultSelected !== false;
    const componentName = item.component || item.name;
    const explicitlySelected = selected.has(componentName) || selected.has(item.name);
    const selectedByDefault = selected.size === 0 && defaultSelected;
    const explicitlySkipped = skipped.has(componentName) || skipped.has(item.name);
    return (selectedByDefault || explicitlySelected) && !explicitlySkipped;
  });
  return {
    ...registry,
    items,
    availableItems: registry.items,
    selection: {
      components: [...selected],
      skipped: [...skipped],
    },
  };
}

function parseComponentList(value) {
  if (!value || value === "all") return new Set();
  return new Set(String(value).split(",").map((entry) => entry.trim()).filter(Boolean));
}

async function defaultRegistryPath() {
  // 优先级：
  //   1) 与 exe 同目录的 registry/managed-items.json（pkg 二进制最常见的部署形态：
  //      Inno [Files] 把 build/registry/* 拷到 {app}\registry\）
  //   2) snapshot 内置的 build/registry overlay（pkg assets 命中时可用）
  //   3) snapshot 内置的仓库根 registry/（dev / 源码运行）
  //
  // 历史上这里有 `process.pkg &&` 守卫，但 @yao-pkg/pkg 6.x 起不再设置 process.pkg，
  // 导致 external override 永远跳过、直接落到 snapshot fallback；assets glob 又
  // 偶发漏打就抛 ENOENT。去掉守卫让 external 在 pkg 与 node 源码下都能生效；
  // dev 模式 packageRoot/registry/managed-items.json 与 process.execPath 同目录的
  // dist/registry 不会冲突，因为 dev 模式下不存在 dist/registry 路径。
  const external = path.join(path.dirname(process.execPath), "registry", "managed-items.json");
  if (await pathExists(external)) return external;
  const embeddedOverlay = path.join(packageRoot, "build", "registry", "managed-items.json");
  if (await pathExists(embeddedOverlay)) return embeddedOverlay;
  return path.join(packageRoot, "registry", "managed-items.json");
}

export function buildManifest(registry, paths, recipes = null) {
  return {
    schemaVersion: 1,
    managedBy: "@vivo/bluecode-launch",
    updatedAt: new Date().toISOString(),
    profile: paths.profile || "isolated",
    configPath: paths.configPath,
    dataRoot: paths.dataRoot,
    recipesDir: recipes?.root,
    items: registry.items.map((item) => ({
      name: item.name,
      kind: item.kind,
      source: item.source,
      install: item.install,
      recipe: item.recipe || null,
      effects: item.effects || {},
      compatibility: item.compatibility || {},
      recipeSummary: item.recipe && recipes?.items?.has(item.recipe)
        ? {
            installModes: recipes.items.get(item.recipe).installModes || [],
            payloadRequired: Boolean(recipes.items.get(item.recipe).payload?.required),
            verification: recipes.items.get(item.recipe).verification || [],
          }
        : null,
    })),
  };
}
