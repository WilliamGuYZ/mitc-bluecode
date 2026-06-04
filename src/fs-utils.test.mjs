import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { readJson } from "./fs-utils.mjs";

test("readJson accepts UTF-8 BOM-prefixed JSON files", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mitc-fs-utils-"));
  const filePath = path.join(dir, "package.json");
  await fs.writeFile(filePath, "\uFEFF{\"name\":\"pkg\",\"version\":\"1.2.3\"}", "utf8");

  assert.deepEqual(await readJson(filePath), {
    name: "pkg",
    version: "1.2.3",
  });
});
