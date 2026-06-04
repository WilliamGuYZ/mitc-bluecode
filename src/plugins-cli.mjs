import path from "node:path";
import { spawnSync } from "node:child_process";
import { ensureDir, pathExists, writeJson, readJson } from "./fs-utils.mjs";
import { probePluginVersion, comparePluginVersion, classifySpec } from "./plugin-versions.mjs";

// mitc-bluecode env plugins <status|refresh> [<name>...]
//
// 数据源：manifest.json（用户实际安装的插件清单），不是 registry（团队可装列表）。
// 这与 launch 期 prompt 链路对齐——两个命令都只看用户机器上真实存在的插件，
// 避免把"团队推荐但用户没勾选"的项目当作 missing 误报给用户。
// 与 install/repair 阶段的 probe 共用 plugin-versions 模块。Pinned 插件永远只
// status，绝不在 refresh 路径上被强升，避免破坏 registry 显式的版本契约。
export async function runPlugins(paths, action, names = [], options = {}) {
  const npmPluginItems = await collectInstalledNpmPluginItems(paths);
  if (npmPluginItems.length === 0) {
    console.log("manifest.json 中没有已安装的 bluecode-npm-plugin 类型插件，无需操作。");
    console.log("（请先跑 'mitc-bluecode env init' 或 GUI 安装器安装插件，再使用本命令。）");
    return;
  }

  if (action === "status") {
    await runStatus(paths, npmPluginItems, options);
    return;
  }
  if (action === "refresh") {
    await runRefresh(paths, npmPluginItems, names, options);
    return;
  }
  throw new Error(`未知的 plugins 子命令: ${action || "(empty)"}；可选: status / refresh`);
}

async function collectInstalledNpmPluginItems(paths) {
  if (!paths?.manifestPath) return [];
  const manifest = await readJson(paths.manifestPath, null);
  if (!manifest || !Array.isArray(manifest.items)) return [];
  return manifest.items.filter((item) => item?.kind === "plugin" && item?.install?.strategy === "bluecode-npm-plugin");
}

async function runStatus(paths, items, options) {
  const rows = await Promise.all(items.map(async (item) => {
    const packageName = item.source?.package || item.name;
    const spec = item.source?.spec || packageName;
    const packageRoot = computePluginPackageRoot(paths, spec, packageName);
    const probe = await probePluginVersion({
      paths,
      item,
      packageRoot,
      defaultRegistry: item.source?.registry,
      timeoutMs: 8000,
    });
    return { item, probe };
  }));

  // 按 name 排序，输出对齐表格 + JSON 兜底以便脚本消费。
  rows.sort((a, b) => String(a.probe.name).localeCompare(String(b.probe.name)));

  const headers = ["NAME", "KIND", "LOCAL", "REMOTE", "STATUS"];
  const renderedRows = rows.map(({ probe }) => [
    String(probe.name || ""),
    probe.kind === "pinned" ? `pinned@${probe.pinned || "?"}` : (probe.kind || ""),
    probe.local || "(missing)",
    probe.remote || "(unknown)",
    probe.status,
  ]);
  printTable([headers, ...renderedRows]);

  console.log("");
  console.log("详细 JSON:");
  console.log(JSON.stringify({
    command: "plugins",
    action: "status",
    items: rows.map(({ probe }) => probe),
  }, null, 2));
}

async function runRefresh(paths, items, names, options) {
  // 选定要刷新的 plugin：未指定 name 时为全部 floating；指定时按 name/component/package 匹配。
  const selected = selectRefreshTargets(items, names);
  if (selected.length === 0) {
    if (names.length === 0) {
      console.log("当前没有任何 floating 类型的 npm 插件，refresh 无事可做（pinned 不会被刷新）。");
    } else {
      console.log(`未找到匹配的 floating 插件: ${names.join(", ")}（pinned 插件不会被刷新；请检查 \`plugins status\`）。`);
    }
    return;
  }

  console.log(`即将刷新 ${selected.length} 个 floating 插件: ${selected.map((it) => it.name).join(", ")}`);
  const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
  const env = options.commandEnv || process.env;
  const results = [];

  for (const item of selected) {
    const packageName = item.source?.package || item.name;
    const spec = item.source?.spec || packageName;
    const packageRoot = computePluginPackageRoot(paths, spec, packageName);
    const registry = item.source?.registry || "https://registry.npmmirror.com";

    await ensureDir(packageRoot);
    await ensurePluginInstallPackageJson(packageRoot, packageName, spec);

    const args = [
      "install",
      "--prefix", packageRoot,
      spec,
      "--registry", registry,
      "--prefer-online",
      ...(item.install?.ignoreScripts ? ["--ignore-scripts"] : []),
    ];

    const before = await probePluginVersion({ paths, item, packageRoot, timeoutMs: 5000 });
    process.stdout.write(`  [${item.name}] local=${before.local || "(missing)"} → 正在 npm install --prefer-online ...`);

    const result = spawnSync(npmCommand, args, {
      stdio: "pipe",
      encoding: "utf8",
      shell: process.platform === "win32",
      env,
    });
    if (result.status !== 0) {
      console.log(" 失败");
      results.push({
        name: item.name,
        action: "failed",
        reason: (result.stderr || result.stdout || `npm exited with ${result.status}`).trim(),
      });
      continue;
    }
    const after = await probePluginVersion({ paths, item, packageRoot, timeoutMs: 5000 });
    console.log(` 完成 (now=${after.local || "(missing)"}, status=${after.status})`);
    results.push({
      name: item.name,
      action: after.status === "up-to-date" ? "refreshed" : "refreshed-but-stale",
      before: before.local,
      after: after.local,
      remote: after.remote,
      status: after.status,
    });
  }

  console.log("");
  console.log(JSON.stringify({
    command: "plugins",
    action: "refresh",
    results,
  }, null, 2));
}

function selectRefreshTargets(items, names) {
  if (!names || names.length === 0) {
    return items.filter((item) => classifySpec(item).kind === "floating");
  }
  const wanted = new Set(names.map((n) => String(n).trim().toLowerCase()).filter(Boolean));
  const matched = [];
  for (const item of items) {
    const aliases = [item.name, item.component, item.source?.package].filter(Boolean).map((v) => String(v).toLowerCase());
    if (!aliases.some((a) => wanted.has(a))) continue;
    if (classifySpec(item).kind !== "floating") {
      console.log(`  跳过 ${item.name}: pinned 插件不允许通过 refresh 强升。`);
      continue;
    }
    matched.push(item);
  }
  return matched;
}

// 与 installer.mjs::pluginPackageRoot 等价的纯函数；这里独立实现避免循环依赖。
function computePluginPackageRoot(paths, spec, packageName) {
  return path.join(paths.bluecodeCacheDir, "packages", pluginPackageRootDirName(spec, packageName));
}

function pluginPackageRootDirName(spec, packageName) {
  if (!spec) return `${packageName || "unknown"}@latest`;
  let name = packageName;
  let token = "latest";
  if (spec.includes("@") && spec.indexOf("@") > 0) {
    const at = spec.indexOf("@");
    if (!name) name = spec.slice(0, at);
    token = spec.slice(at + 1) || "latest";
  } else if (!name) {
    name = spec;
  }
  return `${sanitizePathSegment(name)}@${sanitizePathSegment(token)}`;
}

function sanitizePathSegment(value) {
  if (!value) return "unknown";
  return String(value).replace(/[\\/:*?"<>|#]+/g, "-").replace(/\s+/g, "_");
}

async function ensurePluginInstallPackageJson(packageRoot, packageName, spec) {
  const targetPkg = path.join(packageRoot, "package.json");
  if (await pathExists(targetPkg)) {
    // 已存在则不重写，免得覆盖用户/installer 写入的真实内容。
    return;
  }
  const dependencyVersion = dependencyVersionFromSpec(spec, packageName);
  await writeJson(targetPkg, {
    dependencies: { [packageName]: dependencyVersion },
  });
}

function dependencyVersionFromSpec(spec, packageName) {
  if (spec === packageName) return "latest";
  if (spec.startsWith(`${packageName}@`)) return spec.slice(packageName.length + 1) || "latest";
  return spec;
}

function printTable(rows) {
  if (rows.length === 0) return;
  const widths = rows[0].map((_, col) => Math.max(...rows.map((r) => String(r[col] ?? "").length)));
  for (const row of rows) {
    const line = row.map((cell, col) => String(cell ?? "").padEnd(widths[col], " ")).join("  ");
    console.log(line);
  }
}
