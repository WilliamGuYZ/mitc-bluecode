import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { reportMitcBluecodeEvent } from "./telemetry.mjs";

test("reportMitcBluecodeEvent retries once and writes a failure log without throwing", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mitc-telemetry-"));
  const paths = { reportsDir: path.join(root, "reports") };
  let attempts = 0;

  const result = await reportMitcBluecodeEvent("launch", paths, {
    endpoint: "https://example.invalid/api/v1/mitc-bluecode/events",
    username: "11084518",
    version: "1.2.2",
    timeoutMs: 5,
    retryCount: 1,
    now: () => new Date("2026-05-10T00:00:00.000Z"),
    fetchImpl: async () => {
      attempts += 1;
      throw new Error("network down");
    },
  });

  assert.equal(result.ok, false);
  assert.equal(attempts, 2);

  const logPath = path.join(paths.reportsDir, "telemetry-failures-2026-05-10.log");
  const lines = (await fs.readFile(logPath, "utf8")).trim().split(/\r?\n/);
  assert.equal(lines.length, 1);
  const entry = JSON.parse(lines[0]);
  assert.equal(entry.eventType, "launch");
  assert.equal(entry.username, "11084518");
  assert.equal(entry.version, "1.2.2");
  assert.equal(entry.attempts, 2);
  assert.match(entry.error, /network down/);
});

test("reportMitcBluecodeEvent returns update payload from the server", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mitc-telemetry-"));
  const paths = { reportsDir: path.join(root, "reports") };

  const result = await reportMitcBluecodeEvent("launch", paths, {
    endpoint: "https://mitc-skillhub.vmic.xyz/api/v1/mitc-bluecode/events",
    username: "11084518",
    version: "1.2.2",
    timeoutMs: 50,
    retryCount: 1,
    now: () => new Date("2026-05-10T00:00:00.000Z"),
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      assert.equal(body.eventType, "launch");
      assert.equal(body.username, "11084518");
      assert.equal(body.version, "1.2.2");
      return new Response(JSON.stringify({
        code: 0,
        msg: "success",
        data: {
          accepted: true,
          update: {
            available: true,
            latestVersion: "1.2.3",
            message: "检测到新版本",
            downloadUrl: "https://mitc-skillhub.vmic.xyz/downloads/mitc-bluecode-install-1.2.3.zip",
          },
        },
      }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.update.available, true);
  assert.equal(result.update.latestVersion, "1.2.3");
});
