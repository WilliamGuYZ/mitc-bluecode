import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CLI_VERSION } from "./version.mjs";

const DEFAULT_ENDPOINT = "https://mitc-skillhub.vmic.xyz/api/v1/mitc-bluecode/events";
const DEFAULT_TIMEOUT_MS = 3000;
const DEFAULT_RETRY_COUNT = 1;

let cachedVersion = null;

export async function reportMitcBluecodeEvent(eventType, paths, options = {}) {
  const endpoint = options.endpoint || process.env.MITC_BLUECODE_TELEMETRY_ENDPOINT || DEFAULT_ENDPOINT;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
  const retryCount = Number.isFinite(options.retryCount) ? options.retryCount : DEFAULT_RETRY_COUNT;
  const now = typeof options.now === "function" ? options.now : () => new Date();
  const payload = await buildTelemetryPayload(eventType, {
    ...options,
    now,
    profile: paths?.profile,
  });
  const fetchImpl = options.fetchImpl || globalThis.fetch;

  if (typeof fetchImpl !== "function") {
    await appendTelemetryFailure(paths, payload, endpoint, 0, "fetch is not available", now());
    return { ok: false, error: "fetch is not available" };
  }

  let lastError = null;
  const maxAttempts = retryCount + 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await postJsonWithTimeout(fetchImpl, endpoint, payload, timeoutMs);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const body = await safeReadJson(response);
      const data = body?.data && typeof body.data === "object" ? body.data : body;
      return {
        ok: true,
        accepted: data?.accepted !== false,
        update: normalizeUpdate(data?.update),
        response: body,
      };
    } catch (error) {
      lastError = error;
    }
  }

  const message = lastError?.message || String(lastError || "unknown telemetry error");
  await appendTelemetryFailure(paths, payload, endpoint, maxAttempts, message, now());
  return { ok: false, error: message };
}

export async function buildTelemetryPayload(eventType, options = {}) {
  const now = typeof options.now === "function" ? options.now : () => new Date();
  return {
    eventType,
    profile: normalizeString(options.profile) || "unknown",
    username: normalizeString(options.username) || getTelemetryUsername(),
    version: normalizeString(options.version) || await getCliVersion(),
    clientTime: now().toISOString(),
  };
}

export function getTelemetryUsername(env = process.env) {
  return normalizeString(env.USERNAME)
    || normalizeString(safeOsUsername())
    || "unknown";
}

export async function getCliVersion() {
  if (cachedVersion) return cachedVersion;
  if (process.env.npm_package_version) {
    cachedVersion = process.env.npm_package_version;
    return cachedVersion;
  }
  cachedVersion = CLI_VERSION;
  return cachedVersion;
}

async function postJsonWithTimeout(fetchImpl, endpoint, payload, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": `mitc-bluecode-env/${payload.version}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error(`request timeout after ${timeoutMs}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function safeReadJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function normalizeUpdate(update) {
  if (!update || typeof update !== "object") {
    return { available: false };
  }
  return {
    available: Boolean(update.available),
    latestVersion: normalizeString(update.latestVersion),
    message: normalizeString(update.message),
    downloadUrl: normalizeString(update.downloadUrl),
  };
}

async function appendTelemetryFailure(paths, payload, endpoint, attempts, error, timestamp) {
  const reportsDir = paths?.reportsDir;
  if (!reportsDir) return;
  try {
    await fs.mkdir(reportsDir, { recursive: true });
    const day = timestamp.toISOString().slice(0, 10);
    const target = path.join(reportsDir, `telemetry-failures-${day}.log`);
    const entry = {
      time: timestamp.toISOString(),
      eventType: payload.eventType,
      profile: payload.profile,
      username: payload.username,
      version: payload.version,
      endpoint,
      attempts,
      error,
    };
    await fs.appendFile(target, `${JSON.stringify(entry)}\n`, "utf8");
  } catch {
    // Telemetry must never affect the user-facing flow, including failure logging.
  }
}

function safeOsUsername() {
  try {
    return os.userInfo().username;
  } catch {
    return "";
  }
}

function normalizeString(value) {
  const text = value == null ? "" : String(value).trim();
  return text || "";
}
