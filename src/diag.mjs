import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import AdmZip from "adm-zip";
import { CLI_VERSION } from "./version.mjs";

// 收集 process.env 时只输出"我们自己 / Node / pkg 生态"相关的变量名前缀，
// 避免把用户家里跟我们无关的 env（含潜在敏感值）一并写进诊断包。
const ENV_PREFIX_ALLOWLIST = /^(PKG_|NODE_|NPM_|MITC_|BLUECODE_|OPENCODE_)/;
// secret 二级过滤：变量名（小写）命中以下任一关键词时，值统一 redact，
// 只保留 "<redacted, len=N>" 用于排查"变量是否设置 + 长度量级"。
// 把 token/auth/password/secret/credential/api[_-]?key 全覆盖了；
// 真正敏感的 NPM_TOKEN / NPM_CONFIG_..._authToken / NODE_AUTH_TOKEN 都会被命中。
const SECRET_KEYWORD_PATTERN = /(token|auth|password|secret|cred|apikey|api[_-]key)/i;
// 单个 env 值打印上限；命中即截断尾部并追加 "(truncated)"。
const ENV_VALUE_MAX_LEN = 200;
// process.execPath 文件 sha256 计算超时，避免慢盘 / 杀软锁文件场景下把 diag 卡几十秒。
const EXEC_DIGEST_TIMEOUT_MS = 3000;
// process.execPath 文件超过此阈值就跳过 sha256（不应该是我们的 exe 了，
// 47MB 的 mitc-bluecode-env 远远低于这个阈值）。
const EXEC_DIGEST_MAX_BYTES = 200 * 1024 * 1024;
// 父进程查询超时；wmic / Get-CimInstance 偶尔会拖到几秒。
const PARENT_PROCESS_QUERY_TIMEOUT_MS = 2000;
// 启动期 env 快照（由 bin/mitc-bluecode-env.mjs 写入）的固定收集根路径。
function getStartupEnvDir() {
  const home = process.env.USERPROFILE || os.homedir();
  return path.join(home, ".mitc-bluecode", "startup-env");
}

// 一次 diag 收集的最近 init log / migration report 数量。多份 init 共存时
// 让用户能看到多次执行的对比，但避免把上百份历史报告全打进 zip。
const MAX_RECENT_REPORT_COUNT = 5;

// 目录树打包时的最大递归深度。runtimes / packages / plugin 目录可能很深，
// 我们只关心顶部几层结构 + 文件大小，深层细节走不进诊断关键路径。
const TREE_MAX_DEPTH = 4;

// 单个 path tree 文件的字节上限，防止巨大的 packages/ 目录把 zip 撑爆。
const TREE_MAX_BYTES = 512 * 1024;

export async function runDiag(paths, options = {}) {
  const startedAt = new Date();
  const outputPath = resolveOutputPath(paths, options, startedAt);

  const zip = new AdmZip();
  const collected = {
    addedFiles: [],
    skipped: [],
  };

  await collectSummary(zip, paths, options, startedAt, collected);
  await collectBluecodeConfig(zip, paths, collected);
  await collectEnvFiles(zip, paths, collected);
  await collectReports(zip, paths, collected);
  await collectTrees(zip, paths, collected);
  await collectDoctor(zip, paths, collected);
  await collectSystem(zip, paths, collected);

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  zip.writeZip(outputPath);

  const result = {
    command: "diag",
    output: outputPath,
    addedCount: collected.addedFiles.length,
    skippedCount: collected.skipped.length,
    addedFiles: collected.addedFiles,
    skipped: collected.skipped,
  };
  console.log(JSON.stringify(result, null, 2));
  return result;
}

function resolveOutputPath(paths, options, startedAt) {
  if (options.output) return path.resolve(options.output);
  const ts = formatStamp(startedAt);
  // 默认输出落在 reports 目录里，这样 diag 包跟 init log 自然同源；
  // reports 不可写时退回桌面，再不行就家目录根。
  const candidates = [
    paths?.reportsDir ? path.join(paths.reportsDir, `bluecode-diag-${ts}.zip`) : null,
    process.env.USERPROFILE ? path.join(process.env.USERPROFILE, "Desktop", `bluecode-diag-${ts}.zip`) : null,
    path.join(os.homedir(), `bluecode-diag-${ts}.zip`),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      fsSync.mkdirSync(path.dirname(candidate), { recursive: true });
      return candidate;
    } catch {
      // 试下一个
    }
  }
  return path.join(os.tmpdir(), `bluecode-diag-${ts}.zip`);
}

async function collectSummary(zip, paths, options, startedAt, collected) {
  const summary = {
    generatedAt: startedAt.toISOString(),
    diagVersion: 1,
    blueCodeLaunchPackageVersion: await readSelfVersion(),
    profile: paths.profile || "isolated",
    platform: { type: process.platform, arch: process.arch, release: os.release() },
    nodeVersion: process.versions.node,
    paths: redactPaths({
      configDir: paths.configDir,
      configPath: paths.configPath,
      dataRoot: paths.dataRoot,
      reportsDir: paths.reportsDir,
      bluecodeCacheDir: paths.bluecodeCacheDir,
    }),
    notes: [
      "User-state directories (e.g. ~/.local/share/bluecode) are intentionally NOT collected.",
      "Paths are redacted to <USERPROFILE>/<HOMEDIR> placeholders to limit accidental disclosure.",
    ],
    requestedOutput: options.output || null,
  };
  zip.addFile("summary.json", Buffer.from(JSON.stringify(summary, null, 2), "utf8"));
  collected.addedFiles.push("summary.json");
}

async function readSelfVersion() {
  // 直接复用 src/version.mjs 的 CLI_VERSION（编译期由 scripts/sync-version.mjs
  // 从 package.json 同步注入）。这是 pkg 打包/dev 源码两种运行态下唯一稳定可读的版本源。
  // 历史上靠 process.env.npm_package_version，但 pkg exe 启动时该变量不存在，
  // 报告里就一直是 "unknown" —— 这次排查为此多花了好几轮。
  return CLI_VERSION;
}

async function collectBluecodeConfig(zip, paths, collected) {
  const targets = [
    { src: paths.configPath, dest: "bluecode-config/bluecode.json" },
    { src: paths.packageJsonPath, dest: "bluecode-config/package.json" },
    { src: path.join(paths.configDir, "package-lock.json"), dest: "bluecode-config/package-lock.json" },
    { src: path.join(paths.configDir, "oh-my-openagent.json"), dest: "bluecode-config/oh-my-openagent.json" },
  ];
  for (const target of targets) {
    await addFileIfExists(zip, target.src, target.dest, collected);
  }
}

async function collectEnvFiles(zip, paths, collected) {
  const targets = [
    { src: path.join(paths.dataRoot, "pre-install-snapshot.json"), dest: "env/pre-install-snapshot.json" },
    { src: path.join(paths.runtimesDir, "runtime-state.json"), dest: "env/runtime-state.json" },
    { src: paths.manifestPath, dest: "env/manifest.json" },
  ];
  for (const target of targets) {
    await addFileIfExists(zip, target.src, target.dest, collected);
  }
}

async function collectReports(zip, paths, collected) {
  if (await pathExistsSafe(paths.reportsDir)) {
    let entries;
    try {
      entries = await fs.readdir(paths.reportsDir, { withFileTypes: true });
    } catch (error) {
      collected.skipped.push({ src: paths.reportsDir, reason: `readdir failed: ${error?.message || String(error)}` });
      entries = [];
    }
    const initLogs = entries
      .filter((e) => e.isFile() && /^init-.*\.log$/i.test(e.name))
      .map((e) => path.join(paths.reportsDir, e.name));
    const migrationReports = entries
      .filter((e) => e.isFile() && /^migration-report-.*\.json$/i.test(e.name))
      .map((e) => path.join(paths.reportsDir, e.name));
    for (const file of await pickRecentByMtime(initLogs, MAX_RECENT_REPORT_COUNT)) {
      await addFileIfExists(zip, file, `reports/${path.basename(file)}`, collected);
    }
    for (const file of await pickRecentByMtime(migrationReports, MAX_RECENT_REPORT_COUNT)) {
      await addFileIfExists(zip, file, `reports/${path.basename(file)}`, collected);
    }
  }

  // 启动期 env 快照（bin/mitc-bluecode-env.mjs 写入）：与 paths.reportsDir 解耦，
  // 固定落在 <home>\.mitc-bluecode\startup-env\，因为 entry point 在 parseArgs
  // 之前还推不出 paths。挑最近 5 份打包；过老的由写入侧做 rotation 保留 10。
  const startupEnvDir = getStartupEnvDir();
  if (await pathExistsSafe(startupEnvDir)) {
    let entries;
    try {
      entries = await fs.readdir(startupEnvDir, { withFileTypes: true });
    } catch (error) {
      collected.skipped.push({ src: startupEnvDir, reason: `readdir failed: ${error?.message || String(error)}` });
      entries = [];
    }
    const startupFiles = entries
      .filter((e) => e.isFile() && /^startup-env-.*\.json$/i.test(e.name))
      .map((e) => path.join(startupEnvDir, e.name));
    for (const file of await pickRecentByMtime(startupFiles, MAX_RECENT_REPORT_COUNT)) {
      await addFileIfExists(zip, file, `reports/startup-env/${path.basename(file)}`, collected);
    }
  }
}

async function collectTrees(zip, paths, collected) {
  // 三个 tree 是诊断现场的核心：runtimes 看 node/bun/npm-global 是否真的有内容，
  // packages 看 npm plugin 真实安装状态，plugin/* 看用户级 plugin 目录。
  const trees = [
    { root: paths.runtimesDir, name: "runtimes" },
    { root: path.join(paths.bluecodeCacheDir, "packages"), name: "packages" },
    { root: paths.globalPluginDir, name: "plugin-dir" },
  ];
  for (const tree of trees) {
    if (!(await pathExistsSafe(tree.root))) {
      zip.addFile(`trees/${tree.name}-tree.txt`, Buffer.from(`MISSING: ${tree.root}\n`, "utf8"));
      collected.addedFiles.push(`trees/${tree.name}-tree.txt`);
      continue;
    }
    const text = await renderTree(tree.root, TREE_MAX_DEPTH, TREE_MAX_BYTES);
    zip.addFile(`trees/${tree.name}-tree.txt`, Buffer.from(text, "utf8"));
    collected.addedFiles.push(`trees/${tree.name}-tree.txt`);
  }
}

async function collectDoctor(zip, paths, collected) {
  // diag 不依赖 doctor 也能跑；doctor 失败时把失败文本塞进 doctor.txt，避免吞错。
  let text = "";
  try {
    const { runDoctor } = await import("./doctor.mjs");
    const { buildManagedEnv } = await import("./runtime.mjs");
    const { loadRegistry } = await import("./registry.mjs");
    const registry = await loadRegistry();
    const checks = await runDoctor(paths, registry, { commandEnv: buildManagedEnv(paths) });
    text = checks
      .map((c) => `${c.severity === "warning" ? "WARN" : c.ok ? "OK" : "FAIL"} ${c.name}: ${c.detail}`)
      .join("\n");
  } catch (error) {
    text = `doctor failed to run: ${error?.message || String(error)}\n${error?.stack || ""}`;
  }
  zip.addFile("doctor.txt", Buffer.from(text + "\n", "utf8"));
  collected.addedFiles.push("doctor.txt");
}

async function collectSystem(zip, paths, collected) {
  const lines = [];
  lines.push(`platform=${process.platform} arch=${process.arch}`);
  lines.push(`os.release=${os.release()}`);
  lines.push(`os.totalmem=${os.totalmem()}`);
  lines.push(`hostname=${os.hostname()}`);
  lines.push(`node=${process.versions.node}`);

  for (const [name, args] of [
    ["node", ["--version"]],
    ["npm", ["--version"]],
    ["bun", ["--version"]],
  ]) {
    const result = spawnSync(name, args, {
      stdio: "pipe",
      encoding: "utf8",
      shell: process.platform === "win32",
    });
    lines.push(
      `${name}.${args.join(" ")} status=${result.status} stdout=${(result.stdout || "").trim()} stderr=${(result.stderr || "").trim()}`,
    );
  }

  // PATH 片段：避免无界长度，按分隔符切并截到前 80 项。redactPaths 只替换 USERPROFILE
  // 字符串前缀，仍保留环境结构信息。
  const pathSep = process.platform === "win32" ? ";" : ":";
  const pathItems = (process.env.Path || process.env.PATH || "").split(pathSep);
  const truncatedItems = pathItems.slice(0, 80);
  lines.push(`PATH.length=${pathItems.length}`);
  truncatedItems.forEach((item, idx) => lines.push(`PATH[${idx}]=${redactSingle(item)}`));
  if (pathItems.length > truncatedItems.length) {
    lines.push(`PATH[...] (truncated, ${pathItems.length - truncatedItems.length} more entries)`);
  }

  // 环境变量白名单 dump：用于排查 pkg / Node / npm 生态相关污染问题
  // （典型场景：PKG_EXECPATH=PKG_INVOKE_NODEJS 泄漏导致 init "Cannot find module" 报错）。
  appendEnvSnapshot(lines);
  // process.execPath + 文件 sha256：用于验证 exe 是否真的被自升级覆盖、
  // 是否是预期的版本（结合 summary.json 里的 CLI_VERSION 一起看）。
  await appendExecDigest(lines);
  // ppid + 父进程信息：用于看清"是谁拉起了本进程"——
  // 自升级链路（mitc-bluecode-env → setup.exe → cmd → 新 exe）下能直接看到上一级。
  await appendParentProcess(lines);

  zip.addFile("system.txt", Buffer.from(lines.join("\n") + "\n", "utf8"));
  collected.addedFiles.push("system.txt");
}

function appendEnvSnapshot(lines) {
  lines.push("");
  lines.push("# === environment variable snapshot (allowlisted prefixes) ===");
  const keys = Object.keys(process.env)
    .filter((k) => ENV_PREFIX_ALLOWLIST.test(k))
    .sort();
  // 始终显式输出几个关键 pkg/node 变量的状态——即使 unset 也要打 <unset>，
  // 因为"未设置"本身就是重要诊断信号（说明 sanitize 生效或没踩到污染场景）。
  const alwaysReport = ["PKG_EXECPATH", "PKG_LAUNCHER_PATH", "NODE_OPTIONS"];
  const allKeys = Array.from(new Set([...keys, ...alwaysReport])).sort();
  if (allKeys.length === 0) {
    lines.push("(no env vars matched the allowlist)");
    return;
  }
  for (const key of allKeys) {
    const raw = process.env[key];
    if (raw === undefined) {
      lines.push(`ENV.${key}=<unset>`);
      continue;
    }
    if (SECRET_KEYWORD_PATTERN.test(key)) {
      lines.push(`ENV.${key}=<redacted, len=${raw.length}>`);
      continue;
    }
    let value = redactSingle(raw);
    if (value.length > ENV_VALUE_MAX_LEN) {
      value = value.slice(0, ENV_VALUE_MAX_LEN) + " (truncated)";
    }
    lines.push(`ENV.${key}=${value}`);
  }
}

async function appendExecDigest(lines) {
  lines.push("");
  lines.push("# === process.execPath digest ===");
  const execPath = process.execPath;
  lines.push(`process.execPath=${redactSingle(execPath)}`);
  let stat;
  try {
    stat = await fs.stat(execPath);
  } catch (error) {
    lines.push(`process.execPath.stat=<error: ${error?.message || String(error)}>`);
    return;
  }
  lines.push(`process.execPath.size=${stat.size}`);
  lines.push(`process.execPath.mtime=${new Date(stat.mtimeMs).toISOString()}`);
  if (stat.size > EXEC_DIGEST_MAX_BYTES) {
    lines.push(`process.execPath.sha256=<skipped: file > ${EXEC_DIGEST_MAX_BYTES} bytes>`);
    return;
  }
  try {
    const digest = await computeSha256WithTimeout(execPath, EXEC_DIGEST_TIMEOUT_MS);
    lines.push(`process.execPath.sha256=${digest}`);
  } catch (error) {
    lines.push(`process.execPath.sha256=<error: ${error?.message || String(error)}>`);
  }
}

function computeSha256WithTimeout(filePath, timeoutMs) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fsSync.createReadStream(filePath);
    // 单一 disposed 标志避免 timeout / error / end 互相竞争重复 resolve/reject。
    let disposed = false;
    const timer = setTimeout(() => {
      if (disposed) return;
      disposed = true;
      stream.destroy();
      reject(new Error(`timeout after ${timeoutMs}ms`));
    }, timeoutMs);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", (err) => {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      reject(err);
    });
    stream.on("end", () => {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      resolve(hash.digest("hex"));
    });
  });
}

async function appendParentProcess(lines) {
  lines.push("");
  lines.push("# === parent process ===");
  lines.push(`process.pid=${process.pid}`);
  const ppid = process.ppid;
  lines.push(`process.ppid=${ppid}`);
  const info = await resolveParentProcess(ppid);
  lines.push(`parent.name=${info.name || "<unresolved>"}`);
  lines.push(`parent.commandLine=${info.commandLine ? redactSingle(info.commandLine) : "<unresolved>"}`);
  if (info.errors.length > 0) {
    lines.push(`parent.lookup.errors=${info.errors.join(" | ")}`);
  }
}

async function resolveParentProcess(ppid) {
  const result = { name: "", commandLine: "", errors: [] };
  if (!ppid || ppid <= 0) {
    result.errors.push("invalid ppid");
    return result;
  }
  if (process.platform === "win32") {
    // Win11 24H2+ 的精简映像里 wmic.exe 已被微软移除，所以这里走两阶
    // 备选：先试 wmic（Win10 / 部分 Win11 上快且稳），失败再退到 PowerShell
    // 的 Get-CimInstance。两条命令都给 2s 超时硬卡，避免某条命令挂住时把整个
    // diag 拖死。
    const wmic = spawnSync(
      "wmic",
      ["process", "where", `ProcessId=${ppid}`, "get", "Name,CommandLine", "/format:list"],
      { encoding: "utf8", timeout: PARENT_PROCESS_QUERY_TIMEOUT_MS, windowsHide: true },
    );
    if (wmic.status === 0 && typeof wmic.stdout === "string") {
      const parsed = parseWmicListFormat(wmic.stdout);
      if (parsed.Name || parsed.CommandLine) {
        result.name = parsed.Name || "";
        result.commandLine = parsed.CommandLine || "";
        return result;
      }
      result.errors.push("wmic returned 0 rows");
    } else {
      result.errors.push(`wmic exit=${wmic.status} err=${(wmic.stderr || "").trim().slice(0, 80)}`);
    }
    // 退到 PowerShell Get-CimInstance
    const psScript =
      `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${ppid}" -ErrorAction SilentlyContinue;` +
      ` if ($p) { Write-Output ("NAME=" + $p.Name); Write-Output ("CMDLINE=" + $p.CommandLine) }`;
    const ps = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", psScript], {
      encoding: "utf8",
      timeout: PARENT_PROCESS_QUERY_TIMEOUT_MS,
      windowsHide: true,
    });
    if (ps.status === 0 && typeof ps.stdout === "string") {
      const lines = ps.stdout.split(/\r?\n/);
      for (const line of lines) {
        if (line.startsWith("NAME=")) result.name = line.slice("NAME=".length).trim();
        if (line.startsWith("CMDLINE=")) result.commandLine = line.slice("CMDLINE=".length).trim();
      }
      if (result.name || result.commandLine) return result;
      result.errors.push("powershell returned 0 rows");
    } else {
      result.errors.push(`powershell exit=${ps.status} err=${(ps.stderr || "").trim().slice(0, 80)}`);
    }
    return result;
  }
  // 非 Windows 一律走 ps -p：BSD/GNU 行为对 `-o comm=,args=` 都兼容。
  const ps = spawnSync("ps", ["-p", String(ppid), "-o", "comm=,args="], {
    encoding: "utf8",
    timeout: PARENT_PROCESS_QUERY_TIMEOUT_MS,
  });
  if (ps.status === 0 && typeof ps.stdout === "string") {
    const trimmed = ps.stdout.trim();
    if (trimmed) {
      // ps -o comm=,args= 输出形如 "node /path/script.mjs --foo bar"，
      // 第一个 token 当 name，整行当 commandLine。
      const firstSpace = trimmed.indexOf(" ");
      result.name = firstSpace > 0 ? trimmed.slice(0, firstSpace) : trimmed;
      result.commandLine = trimmed;
      return result;
    }
    result.errors.push("ps returned empty");
  } else {
    result.errors.push(`ps exit=${ps.status} err=${(ps.stderr || "").trim().slice(0, 80)}`);
  }
  return result;
}

function parseWmicListFormat(stdout) {
  // wmic /format:list 输出形如：
  //   CommandLine=cmd /c foo.bat
  //   Name=cmd.exe
  // 中间有空行/BOM；忽略空行，按第一个 '=' 切 key/value。
  const out = {};
  const lines = stdout.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.replace(/^\uFEFF/, "").trim();
    if (!line) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (key) out[key] = value;
  }
  return out;
}

async function addFileIfExists(zip, src, dest, collected) {
  try {
    const stat = await fs.stat(src);
    if (!stat.isFile()) {
      collected.skipped.push({ src, reason: "not a file" });
      return;
    }
    const data = await fs.readFile(src);
    zip.addFile(dest, data);
    collected.addedFiles.push(dest);
  } catch (error) {
    if (error?.code === "ENOENT") {
      collected.skipped.push({ src, reason: "not found" });
    } else {
      collected.skipped.push({ src, reason: `read failed: ${error?.message || String(error)}` });
    }
  }
}

async function pickRecentByMtime(files, limit) {
  const stats = [];
  for (const f of files) {
    try {
      const st = await fs.stat(f);
      stats.push({ file: f, mtimeMs: st.mtimeMs });
    } catch {
      // 忽略
    }
  }
  stats.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return stats.slice(0, limit).map((s) => s.file);
}

async function pathExistsSafe(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function renderTree(root, maxDepth, maxBytes) {
  const lines = [`# tree of ${root}`, `# max depth=${maxDepth}, max bytes=${maxBytes}`];
  const queue = [{ dir: root, depth: 0, prefix: "" }];
  let bytes = lines.reduce((acc, l) => acc + Buffer.byteLength(l, "utf8") + 1, 0);
  while (queue.length > 0) {
    const { dir, depth, prefix } = queue.shift();
    if (depth > maxDepth) continue;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      const errLine = `${prefix}[error reading: ${error?.message || String(error)}]`;
      lines.push(errLine);
      bytes += Buffer.byteLength(errLine, "utf8") + 1;
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      let line;
      if (entry.isDirectory()) {
        line = `${prefix}${entry.name}/`;
        queue.push({ dir: fullPath, depth: depth + 1, prefix: prefix + "  " });
      } else if (entry.isFile()) {
        let size = "?";
        let mtime = "?";
        try {
          const st = await fs.stat(fullPath);
          size = String(st.size);
          mtime = new Date(st.mtimeMs).toISOString();
        } catch {
          // ignore
        }
        line = `${prefix}${entry.name}  size=${size}  mtime=${mtime}`;
      } else {
        line = `${prefix}${entry.name}  (other)`;
      }
      const lineBytes = Buffer.byteLength(line, "utf8") + 1;
      if (bytes + lineBytes > maxBytes) {
        const cutoff = `${prefix}[... truncated (over ${maxBytes} bytes) ...]`;
        lines.push(cutoff);
        return lines.join("\n");
      }
      lines.push(line);
      bytes += lineBytes;
    }
  }
  return lines.join("\n");
}

function redactPaths(input) {
  if (!input || typeof input !== "object") return input;
  const home = os.homedir();
  const userProfile = process.env.USERPROFILE;
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    out[k] = typeof v === "string" ? redactSingle(v, home, userProfile) : v;
  }
  return out;
}

function redactSingle(value, home, userProfile) {
  if (typeof value !== "string" || !value) return value;
  const homeNow = home || os.homedir();
  const userProfileNow = userProfile || process.env.USERPROFILE || "";
  let out = value;
  if (userProfileNow && out.toLowerCase().startsWith(userProfileNow.toLowerCase())) {
    out = "<USERPROFILE>" + out.slice(userProfileNow.length);
  }
  if (homeNow && out.toLowerCase().startsWith(homeNow.toLowerCase())) {
    out = "<HOMEDIR>" + out.slice(homeNow.length);
  }
  return out;
}

function formatStamp(date) {
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  return (
    date.getFullYear() +
    pad(date.getMonth() + 1) +
    pad(date.getDate()) +
    "-" +
    pad(date.getHours()) +
    pad(date.getMinutes()) +
    pad(date.getSeconds())
  );
}
