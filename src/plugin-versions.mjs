import path from "node:path";
import { pathExists, readJson } from "./fs-utils.mjs";
import { robustFetchJson } from "./net.mjs";

// 把 registry 里的 npm 插件 spec 分类成 floating（不 pin 版本，每次拉 latest）
// 和 pinned（pin 到具体版本，不允许越权升级）。识别规则故意保持简单：
//   - spec === packageName               → floating
//   - spec 以 "packageName@latest" 结尾  → floating
//   - 其余形如 "pkg@1.2.3" / "pkg@^1.0"  → pinned，pin 值即 @ 之后的串
// 注意：tag（如 "@next"）会被当作 pinned 处理，避免把 tag 拉到 latest，
// 这是符合直觉的：tag 就是 registry 显式指定的一类"非 floating"。
export function classifySpec(item) {
  const spec = item?.source?.spec || item?.source?.package || item?.name || "";
  const packageName = item?.source?.package || item?.name || "";
  if (!spec || !packageName) return { kind: "unknown", pinned: null };

  if (spec === packageName) return { kind: "floating", pinned: null };
  const prefix = `${packageName}@`;
  if (!spec.startsWith(prefix)) return { kind: "unknown", pinned: null };

  const tail = spec.slice(prefix.length);
  if (!tail || tail === "latest") return { kind: "floating", pinned: null };
  return { kind: "pinned", pinned: tail };
}

// 读 <packageRoot>/node_modules/<pkg>/package.json 的 version 字段。
// 没装 / 解析失败 → null（绝不抛，让上层把 null 当 "unknown" 处理）。
export async function readInstalledPluginVersion(packageRoot, packageName) {
  if (!packageRoot || !packageName) return null;
  const manifestPath = path.join(
    packageRoot,
    "node_modules",
    ...packageName.split("/"),
    "package.json",
  );
  if (!(await pathExists(manifestPath))) return null;
  try {
    const manifest = await readJson(manifestPath);
    const version = typeof manifest?.version === "string" ? manifest.version.trim() : "";
    return version || null;
  } catch {
    return null;
  }
}

// 从 npm registry 拉 "<registry>/<package>/latest" 取 .version。
// 走 robustFetchJson（undici → curl.exe 兜底），自带 corporate DNS 兼容。
// 超时由调用方通过 AbortSignal 控制；网络失败/HTTP 错均归 { ok:false }。
export async function fetchRemotePluginVersion(item, options = {}) {
  const packageName = item?.source?.package || item?.name || "";
  const registry = item?.source?.registry || options.defaultRegistry || "https://registry.npmmirror.com";
  if (!packageName) return { ok: false, reason: "missing-package-name" };

  const url = buildLatestMetaUrl(registry, packageName);
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 5000;

  let signal;
  let timer = null;
  if (timeoutMs > 0) {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), timeoutMs);
    signal = controller.signal;
  }
  try {
    const data = await robustFetchJson(url, signal ? { signal } : {});
    const version = typeof data?.version === "string" ? data.version.trim() : "";
    if (!version) return { ok: false, reason: "no-version-field", url };
    return { ok: true, version, url };
  } catch (error) {
    return {
      ok: false,
      reason: error?.message || String(error),
      url,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// registry URL 拼接。npmjs 风格 registry 都允许 GET <registry>/<package>/latest
// （包含 scope 的包要把 "/" 编码为 %2F；npmmirror / npm.vmic.xyz / registry.npmjs.org 均兼容）。
export function buildLatestMetaUrl(registry, packageName) {
  const base = String(registry || "").replace(/\/+$/, "");
  const encoded = packageName.startsWith("@")
    ? encodeURIComponent(packageName)
    : packageName.split("/").map(encodeURIComponent).join("/");
  return `${base}/${encoded}/latest`;
}

// 把 local / remote / classification 折成一个状态机，方便 init log 和 CLI 输出复用。
//   up-to-date            : floating 已是远端最新
//   outdated              : floating 本地落后远端
//   pinned-ok             : pinned，本地 == pin 值
//   pinned-mismatch       : pinned，本地 != pin 值（真 bug，会让 install 报 failed）
//   pinned-remote-newer   : pinned，远端比 pin 值新（提示但不强升）
//   missing               : 还没装
//   remote-unknown        : 网络/registry 探测失败
//   unknown               : 其他无法判定的情形（spec 形态怪）
export function comparePluginVersion({ local, remote, kind, pinned }) {
  if (kind === "pinned") {
    if (!local) return { status: "missing", local, remote, pinned };
    if (local !== pinned) return { status: "pinned-mismatch", local, remote, pinned };
    if (remote && compareSemver(remote, pinned) > 0) {
      return { status: "pinned-remote-newer", local, remote, pinned };
    }
    return { status: "pinned-ok", local, remote, pinned };
  }
  if (kind === "floating") {
    if (!remote) return { status: "remote-unknown", local, remote, pinned: null };
    if (!local) return { status: "missing", local, remote, pinned: null };
    const cmp = compareSemver(remote, local);
    if (cmp > 0) return { status: "outdated", local, remote, pinned: null };
    return { status: "up-to-date", local, remote, pinned: null };
  }
  return { status: "unknown", local, remote, pinned: pinned || null };
}

// 简易 semver 比较：只看 major.minor.patch；prerelease / build metadata 忽略。
// 这里不引第三方依赖；插件版本号几乎都是干净的 x.y.z，足够用了。
export function compareSemver(left, right) {
  const l = parseSemver(left);
  const r = parseSemver(right);
  for (let i = 0; i < 3; i += 1) {
    if (l[i] > r[i]) return 1;
    if (l[i] < r[i]) return -1;
  }
  return 0;
}

function parseSemver(version) {
  const match = String(version || "").match(/^v?(\d+)\.(\d+)\.(\d+)/);
  if (!match) return [0, 0, 0];
  return match.slice(1, 4).map((part) => Number(part));
}

// 给 launch 入口用：在共享的 deadline 下并行查所有 floating 插件的远端版本。
// 设计要点：
//   - 一次性获取所有 items 的 remote 版本；返回 Map<packageName, { ok, version, reason }>。
//   - 调用方负责传入 deadline（通常 ~3s，与 telemetry 同窗口并行）；HTTP 失败静默吞。
//   - pinned 插件也跑（status 命令会用），但 launch prompt 只关心 floating-outdated。
//   - 不读本地 / 不算 compare，纯远端查询；本地版本由 readInstalledPluginVersion 单独取。
export async function fetchAllFloatingPluginsRemote(items, { timeoutMs = 3000, defaultRegistry } = {}) {
  const targets = (items || []).filter((item) => classifySpec(item).kind === "floating");
  if (targets.length === 0) return new Map();

  const controller = new AbortController();
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const results = await Promise.allSettled(targets.map((item) => fetchRemotePluginVersion(item, {
      defaultRegistry,
      // 单个请求的兜底超时取 deadline 一致；上面的 AbortController 是更早触发的总开关。
      timeoutMs,
    }).then((res) => ({ item, res }))));
    const map = new Map();
    for (const settled of results) {
      if (settled.status !== "fulfilled") continue;
      const { item, res } = settled.value;
      const key = item?.source?.package || item?.name;
      if (!key) continue;
      map.set(key, res);
    }
    return map;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// 给一个 item 跑一次完整的版本探测（local + remote 并行），返回结构化结果。
// preserveRemoteResult: 调用方已经拿到了 remote，可以传进来避免重复 HTTP。
export async function probePluginVersion({
  paths,
  item,
  packageRoot,
  remoteResult = null,
  defaultRegistry,
  timeoutMs,
}) {
  const packageName = item?.source?.package || item?.name || "";
  const classification = classifySpec(item);

  const localPromise = readInstalledPluginVersion(packageRoot, packageName);
  const remotePromise = remoteResult
    ? Promise.resolve(remoteResult)
    : fetchRemotePluginVersion(item, { defaultRegistry, timeoutMs });

  const [local, remote] = await Promise.all([localPromise, remotePromise]);
  const remoteVersion = remote?.ok ? remote.version : null;
  const compare = comparePluginVersion({
    local,
    remote: remoteVersion,
    kind: classification.kind,
    pinned: classification.pinned,
  });

  return {
    name: item?.name,
    package: packageName,
    kind: classification.kind,
    pinned: classification.pinned,
    local: local || null,
    remote: remoteVersion,
    remoteError: remote?.ok ? null : remote?.reason || "unknown",
    status: compare.status,
  };
}
