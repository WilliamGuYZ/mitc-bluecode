import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// 单条 stdout / stderr 的硬上限。32KB 足够覆盖 npm/bun 报错的关键信息，
// 超出截断尾部并标注 [truncated, original=Xbytes]，避免单次大输出把日志吃满。
const PER_STREAM_BYTES_CAP = 32 * 1024;

// 整份日志文件硬上限。达到后切到 summary-only 模式，仅记录 event + status，
// 不再写 stdout/stderr。这是兜底，正常 init 远低于此值。
const TOTAL_LOG_BYTES_CAP = 10 * 1024 * 1024;

// buffered writer 的两种触发条件：
//  1) 内存累计到该字节数；2) 距上次 flush 超过该毫秒数。
// 满足任一即 flush。让正常 init 全程 fs.writeSync 调用 < 100 次，IO 压力可忽略。
const FLUSH_BYTES_THRESHOLD = 4 * 1024;
const FLUSH_INTERVAL_MS = 200;

// 致命级别立即 flush，不等阈值，确保崩溃前关键信息落盘。
const IMMEDIATE_FLUSH_LEVELS = new Set(["error", "fatal"]);

export function createInitLogger(paths, options = {}) {
  const startedAt = new Date();
  const timestamp = formatFileTimestamp(startedAt);
  const target = resolveLogPath(paths, timestamp, options);
  const fd = openLogFile(target);

  if (!fd) {
    return createNoopLogger(target);
  }

  const state = {
    fd,
    target,
    buffer: [],
    bufferBytes: 0,
    writtenBytes: 0,
    summaryOnly: false,
    closed: false,
    lastFlushAt: Date.now(),
    flushTimer: null,
  };

  writeHeader(state, startedAt);

  // 进程异常退出兜底：注册到 'exit' 事件，同步 flush 任何尚未落盘的内容。
  // 不注册 SIGINT/SIGTERM，让 Node 默认处理逻辑保持，避免吞 Ctrl+C。
  const exitHandler = () => {
    try { flushSync(state); } catch { /* logger 自身失败不能反向影响 init */ }
    try { fs.closeSync(fd); } catch { /* 同上 */ }
  };
  process.on("exit", exitHandler);
  state.exitHandler = exitHandler;

  return {
    target,
    info: (stage, event, data) => writeEntry(state, "info", stage, event, data),
    warn: (stage, event, data) => writeEntry(state, "warn", stage, event, data),
    error: (stage, event, data) => writeEntry(state, "error", stage, event, data),
    fatal: (stage, event, data) => writeEntry(state, "fatal", stage, event, data),
    note: (stage, message) => writeEntry(state, "info", stage, "note", { message }),
    timer: (stage, event, data) => createTimer(state, stage, event, data),
    recordSpawn: (entry) => recordSpawn(state, entry),
    recordSection: (stage, event, data) => writeEntry(state, "info", stage, event, data),
    flush: () => flushSync(state),
    close: () => closeLogger(state),
    isSummaryOnly: () => state.summaryOnly,
  };
}

function createNoopLogger(target) {
  // 文件无法创建时退化为 console-only，绝不抛错阻塞 init 主流程。
  // target 仍然返回（即使指向 fallback 路径或 null），方便上层在最终输出
  // 里如实告诉用户"日志这次没拿到"。
  return {
    target,
    info: () => {},
    warn: () => {},
    error: () => {},
    fatal: () => {},
    note: () => {},
    timer: () => () => {},
    recordSpawn: () => {},
    recordSection: () => {},
    flush: () => {},
    close: () => {},
    isSummaryOnly: () => false,
  };
}

function resolveLogPath(paths, timestamp, options) {
  if (options.target) return options.target;
  const reportsDir = paths?.reportsDir;
  if (reportsDir) {
    try {
      fs.mkdirSync(reportsDir, { recursive: true });
      return path.join(reportsDir, `init-${timestamp}.log`);
    } catch {
      // 目标目录不可写时进入 fallback 分支，绝不上抛。
    }
  }
  // fallback: 系统临时目录。即使家目录权限被限制也能拿到一份日志。
  try {
    const tmpDir = os.tmpdir();
    return path.join(tmpDir, `bluecode-init-${timestamp}.log`);
  } catch {
    return null;
  }
}

function openLogFile(target) {
  if (!target) return null;
  try {
    return fs.openSync(target, "a");
  } catch {
    // 文件无法打开时 createNoopLogger 接管。
    return null;
  }
}

function writeHeader(state, startedAt) {
  const lines = [
    "================================================================================",
    `BlueCode init log`,
    `started: ${startedAt.toISOString()}`,
    `pid: ${process.pid}`,
    `platform: ${process.platform} ${process.arch} node=${process.versions.node}`,
    `cwd: ${process.cwd()}`,
    "================================================================================",
    "",
  ];
  appendRaw(state, lines.join("\n"));
}

function writeEntry(state, level, stage, event, data) {
  if (state.closed) return;
  const line = formatEntry(level, stage, event, data, state.summaryOnly);
  appendRaw(state, line + "\n");
  if (IMMEDIATE_FLUSH_LEVELS.has(level)) {
    flushSync(state);
  } else {
    maybeScheduleFlush(state);
  }
}

function formatEntry(level, stage, event, data, summaryOnly) {
  const ts = formatLineTimestamp(new Date());
  const head = `[${ts}] [${stage || "-"}] [${level}] ${event || "-"}`;
  if (!data || typeof data !== "object") return head;

  // summary-only 模式下：只写 status / action / count 这类标量摘要字段；
  // 把 stdout / stderr / detail 这类大文本统一替换成长度标注，防止溢出 10MB 上限。
  const sanitized = summaryOnly ? trimDataForSummary(data) : data;
  const head2 = head + formatScalars(sanitized);
  const blocks = formatBlocks(sanitized);
  return blocks.length === 0 ? head2 : head2 + "\n" + blocks.join("\n");
}

function formatScalars(data) {
  const parts = [];
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined || value === null) continue;
    if (typeof value === "string" && (value.includes("\n") || value.length > 120)) continue;
    if (Array.isArray(value)) {
      // 空数组只在标量行展示 length=0，避免生成空块。非空数组留给 formatBlocks。
      if (value.length === 0) parts.push(`${key}=<empty>`);
      continue;
    }
    if (typeof value === "object") {
      if (Object.keys(value).length === 0) parts.push(`${key}=<empty>`);
      continue;
    }
    parts.push(`${key}=${formatScalarValue(value)}`);
  }
  return parts.length === 0 ? "" : " " + parts.join(" ");
}

function formatScalarValue(value) {
  if (typeof value !== "string") return String(value);
  // 含空格 / 反斜杠路径需要加引号才能让人和 grep 都不歧义。
  if (/[\s"=]/.test(value)) return `"${value.replace(/"/g, '\\"')}"`;
  return value;
}

function formatBlocks(data) {
  const blocks = [];
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined || value === null) continue;
    if (typeof value === "string" && (value.includes("\n") || value.length > 120)) {
      if (value.length === 0) continue;
      blocks.push(formatTextBlock(key, value));
    } else if (Array.isArray(value)) {
      // 空数组 / 长度为 0 的数组放进 scalar 行（length=0），不再生成空块。
      if (value.length === 0) continue;
      blocks.push(formatTextBlock(key, value.map((item) => stringifyArrayItem(item)).join("\n")));
    } else if (typeof value === "object") {
      const keys = Object.keys(value);
      if (keys.length === 0) continue;
      blocks.push(formatTextBlock(key, JSON.stringify(value, null, 2)));
    }
  }
  return blocks;
}

function stringifyArrayItem(item) {
  if (item === null || item === undefined) return "null";
  if (typeof item === "object") return JSON.stringify(item);
  return String(item);
}

function formatTextBlock(label, text) {
  const indent = "    ";
  const body = String(text)
    .split(/\r?\n/)
    .map((line) => indent + line)
    .join("\n");
  return `  ${label}:\n${body}`;
}

function trimDataForSummary(data) {
  const out = {};
  for (const [key, value] of Object.entries(data)) {
    if (typeof value === "string" && value.length > 120) {
      out[key] = `[omitted, ${Buffer.byteLength(value, "utf8")} bytes]`;
    } else if (Array.isArray(value)) {
      out[key] = `[array, length=${value.length}]`;
    } else if (value && typeof value === "object") {
      out[key] = `[object, keys=${Object.keys(value).length}]`;
    } else {
      out[key] = value;
    }
  }
  return out;
}

function appendRaw(state, text) {
  if (state.closed) return;
  const bytes = Buffer.byteLength(text, "utf8");
  state.buffer.push(text);
  state.bufferBytes += bytes;
}

function maybeScheduleFlush(state) {
  if (state.closed) return;
  if (state.bufferBytes >= FLUSH_BYTES_THRESHOLD) {
    flushSync(state);
    return;
  }
  if (state.flushTimer) return;
  // 200ms 周期 flush，让长尾事件及时落盘。
  state.flushTimer = setTimeout(() => {
    state.flushTimer = null;
    flushSync(state);
  }, FLUSH_INTERVAL_MS);
  // 不让定时器阻止进程退出。
  if (typeof state.flushTimer.unref === "function") state.flushTimer.unref();
}

function flushSync(state) {
  if (state.closed || state.bufferBytes === 0) return;
  const text = state.buffer.join("");
  state.buffer = [];
  state.bufferBytes = 0;
  state.lastFlushAt = Date.now();
  if (state.flushTimer) {
    clearTimeout(state.flushTimer);
    state.flushTimer = null;
  }
  try {
    fs.writeSync(state.fd, text);
    state.writtenBytes += Buffer.byteLength(text, "utf8");
    if (!state.summaryOnly && state.writtenBytes >= TOTAL_LOG_BYTES_CAP) {
      state.summaryOnly = true;
      const marker =
        "[" +
        formatLineTimestamp(new Date()) +
        "] [logger] [warn] log.size.cap reached=" +
        TOTAL_LOG_BYTES_CAP +
        " written=" +
        state.writtenBytes +
        " mode=summary-only\n";
      try {
        fs.writeSync(state.fd, marker);
        state.writtenBytes += Buffer.byteLength(marker, "utf8");
      } catch {
        // 已经写不进去了再吃住。
      }
    }
  } catch {
    // 写盘失败不再重试，避免抢占进程时间。下一次 appendRaw 仍会累积，
    // close() 时还有最后一次同步尝试。
  }
}

function closeLogger(state) {
  if (state.closed) return;
  flushSync(state);
  state.closed = true;
  if (state.flushTimer) {
    clearTimeout(state.flushTimer);
    state.flushTimer = null;
  }
  if (state.exitHandler) {
    process.removeListener("exit", state.exitHandler);
    state.exitHandler = null;
  }
  try { fs.closeSync(state.fd); } catch { /* ignore */ }
}

function createTimer(state, stage, event, baseData) {
  const t0 = process.hrtime.bigint();
  return (extraData) => {
    const elapsedMs = Number((process.hrtime.bigint() - t0) / 1_000_000n);
    writeEntry(state, "info", stage, event, { ...(baseData || {}), ...(extraData || {}), durationMs: elapsedMs });
    return elapsedMs;
  };
}

// recordSpawn 是日志工具的核心方法之一：把 spawnSync 返回值统一转成
//   - status / signal / durationMs / stdoutBytes / stderrBytes 元信息
//   - 截断到 32KB 的 stdout / stderr 文本块
// 让所有外部命令调用现场都有一致、可 grep 的格式。
function recordSpawn(state, entry) {
  const {
    stage,
    event,
    command,
    args,
    cwd,
    result,
    durationMs,
    extra,
    levelOverride,
  } = entry;

  const status = result?.status ?? null;
  const signal = result?.signal ?? null;
  const errorMsg = result?.error?.message;
  const stdoutFull = typeof result?.stdout === "string" ? result.stdout : (result?.stdout?.toString?.("utf8") ?? "");
  const stderrFull = typeof result?.stderr === "string" ? result.stderr : (result?.stderr?.toString?.("utf8") ?? "");

  const stdout = truncateText(stdoutFull, PER_STREAM_BYTES_CAP);
  const stderr = truncateText(stderrFull, PER_STREAM_BYTES_CAP);
  const ok = status === 0 && !errorMsg && !signal;
  const level = levelOverride || (ok ? "info" : "error");

  const data = {
    command: command || null,
    args: Array.isArray(args) ? args.join(" ") : args || null,
    cwd: cwd || null,
    status,
    signal,
    durationMs: durationMs != null ? Math.round(durationMs) : null,
    stdoutBytes: Buffer.byteLength(stdoutFull, "utf8"),
    stderrBytes: Buffer.byteLength(stderrFull, "utf8"),
    ...(extra || {}),
  };
  if (errorMsg) data.spawnError = errorMsg;

  // summary-only 模式下不再附 stdout/stderr 文本块；保留元信息让最关键的
  // status / 字节数 / cwd 仍然可见。
  if (!state.summaryOnly) {
    if (stdout.value) data.stdout = stdout.value + (stdout.truncated ? `\n[... truncated, original=${stdoutFull.length} bytes ...]` : "");
    if (stderr.value) data.stderr = stderr.value + (stderr.truncated ? `\n[... truncated, original=${stderrFull.length} bytes ...]` : "");
  }

  writeEntry(state, level, stage, event, data);
}

function truncateText(text, maxBytes) {
  if (!text) return { value: "", truncated: false };
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) return { value: text, truncated: false };
  // 截断到字节级，再回到一个安全的字符边界，避免输出非法 utf-8。
  const sliced = buf.subarray(buf.length - maxBytes);
  return { value: sliced.toString("utf8"), truncated: true };
}

function formatFileTimestamp(date) {
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  return (
    date.getUTCFullYear() +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    "-" +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds())
  );
}

function formatLineTimestamp(date) {
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  return (
    date.getFullYear() +
    "-" +
    pad(date.getMonth() + 1) +
    "-" +
    pad(date.getDate()) +
    " " +
    pad(date.getHours()) +
    ":" +
    pad(date.getMinutes()) +
    ":" +
    pad(date.getSeconds()) +
    "." +
    pad(date.getMilliseconds(), 3)
  );
}
