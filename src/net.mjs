// Robust HTTP fetch helpers tuned for corporate Windows environments.
//
// Why this module exists:
//   pkg-bundled Node 20 wraps an older internal undici. On networks where
//   DNS for external hostnames (github.com, nodejs.org, etc.) is intermittently
//   slow on cold-start (>10s on first miss, fast on cache hit), undici's
//   default 10s connect timeout fires before resolution completes, surfacing
//   as `UND_ERR_CONNECT_TIMEOUT`. The pkg binary is the first process resolving
//   that hostname after the corporate DNS cache expired, so it always loses.
//
// What we do:
//   1. Use the external `undici` dependency directly (NOT `globalThis.fetch`).
//      That way `setGlobalDispatcher` here actually controls the dispatcher
//      used by every fetch call inside this process — Node's built-in fetch
//      keeps its own internal dispatcher state we cannot reach.
//   2. Widen connect/headers/body timeouts to values that survive cold-start
//      corporate DNS (60s connect, 5min body).
//   3. If undici still fails with a connect-class error, fall back to
//      Windows-bundled `curl.exe` (Schannel + OS DNS resolver, respects
//      system proxy) — robust under MITM proxies and intermittent DNS.

import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fetch as undiciFetch, Agent, setGlobalDispatcher } from "undici";
import { ensureDir } from "./fs-utils.mjs";

const CONNECT_TIMEOUT_MS = 60_000;
const HEADERS_TIMEOUT_MS = 60_000;
const BODY_TIMEOUT_MS = 300_000;
const FETCH_OVERALL_TIMEOUT_MS = 180_000;

const FALLBACK_TRIGGER_CODES = new Set([
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_SOCKET",
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
]);

let dispatcherConfigured = false;

export function setupGlobalFetch() {
  if (dispatcherConfigured) return;
  dispatcherConfigured = true;
  try {
    setGlobalDispatcher(new Agent({
      connect: { timeout: CONNECT_TIMEOUT_MS },
      headersTimeout: HEADERS_TIMEOUT_MS,
      bodyTimeout: BODY_TIMEOUT_MS,
      keepAliveTimeout: 30_000,
      keepAliveMaxTimeout: 120_000,
    }));
  } catch {
    // Per-call AbortSignal.timeout in our helpers still bounds runtime.
  }
}

function isWindows() {
  return process.platform === "win32";
}

function curlPath() {
  if (!isWindows()) return null;
  const candidates = [
    path.join(process.env.SystemRoot || "C:\\Windows", "System32", "curl.exe"),
    "C:\\Windows\\System32\\curl.exe",
  ];
  for (const candidate of candidates) {
    try {
      if (fsSync.existsSync(candidate)) return candidate;
    } catch {
      /* ignore */
    }
  }
  return null;
}

function describeFetchError(error) {
  const cause = error?.cause;
  if (!cause) return error?.message || String(error);
  return `${error?.message || String(error)} cause=[code=${cause.code || ""} errno=${cause.errno || ""} syscall=${cause.syscall || ""} hostname=${cause.hostname || ""} message=${cause.message || ""}]`;
}

function shouldFallback(error) {
  const code = error?.cause?.code || error?.code;
  if (code && FALLBACK_TRIGGER_CODES.has(code)) return true;
  if (error?.name === "AbortError" || error?.name === "TimeoutError") return true;
  return false;
}

async function tryFetch(url, init = {}) {
  const signal = init.signal || AbortSignal.timeout(FETCH_OVERALL_TIMEOUT_MS);
  return undiciFetch(url, { redirect: "follow", ...init, signal });
}

function curlBaseArgs(extraArgs = []) {
  return [
    "-fsSL",
    "--retry", "2",
    "--retry-delay", "2",
    "--connect-timeout", "30",
    "--max-time", "600",
    ...extraArgs,
  ];
}

function curlFetchText(url) {
  const exe = curlPath();
  if (!exe) return null;
  const result = spawnSync(exe, curlBaseArgs([url]), { stdio: "pipe", encoding: "utf8", windowsHide: true });
  if (result.status === 0) return { ok: true, text: result.stdout };
  return {
    ok: false,
    error: `curl exited with ${result.status}: ${(result.stderr || "").trim() || "(no stderr)"}`,
  };
}

async function curlFetchToFile(url, targetPath) {
  const exe = curlPath();
  if (!exe) return null;
  await ensureDir(path.dirname(targetPath));
  const result = spawnSync(exe, curlBaseArgs(["-o", targetPath, url]), { stdio: "pipe", encoding: "utf8", windowsHide: true });
  if (result.status === 0) {
    let bytes = 0;
    try { bytes = fsSync.statSync(targetPath).size; } catch { /* ignore */ }
    return { ok: true, bytes };
  }
  return {
    ok: false,
    error: `curl exited with ${result.status}: ${(result.stderr || "").trim() || "(no stderr)"}`,
  };
}

export async function robustFetchText(url, init = {}) {
  setupGlobalFetch();
  let primaryError = null;
  try {
    const response = await tryFetch(url, init);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}: ${url}`);
    }
    return await response.text();
  } catch (error) {
    primaryError = error;
    if (!shouldFallback(error)) {
      throw new Error(`robustFetchText(${url}): ${describeFetchError(error)}`);
    }
  }

  const curlResult = curlFetchText(url);
  if (curlResult && curlResult.ok) return curlResult.text;
  const curlMessage = curlResult ? curlResult.error : "curl.exe unavailable";
  throw new Error(`robustFetchText(${url}) failed: fetch=${describeFetchError(primaryError)} | curl=${curlMessage}`);
}

export async function robustDownload(url, targetPath, init = {}) {
  setupGlobalFetch();
  let primaryError = null;
  try {
    const response = await tryFetch(url, init);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}: ${url}`);
    }
    await ensureDir(path.dirname(targetPath));
    await fs.writeFile(targetPath, Buffer.from(await response.arrayBuffer()));
    let bytes = 0;
    try { bytes = fsSync.statSync(targetPath).size; } catch { /* ignore */ }
    return { mode: "fetch", bytes };
  } catch (error) {
    primaryError = error;
    if (!shouldFallback(error)) {
      throw new Error(`robustDownload(${url} -> ${targetPath}): ${describeFetchError(error)}`);
    }
  }

  const curlResult = await curlFetchToFile(url, targetPath);
  if (curlResult && curlResult.ok) return { mode: "curl", bytes: curlResult.bytes };
  const curlMessage = curlResult ? curlResult.error : "curl.exe unavailable";
  throw new Error(`robustDownload(${url} -> ${targetPath}) failed: fetch=${describeFetchError(primaryError)} | curl=${curlMessage}`);
}

export async function robustFetchJson(url, init = {}) {
  const text = await robustFetchText(url, init);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`robustFetchJson(${url}): JSON parse failed: ${error?.message || String(error)} | body[0..200]=${text.slice(0, 200)}`);
  }
}
