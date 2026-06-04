// Structured progress emitter for GUI installers.
//
// `format` semantics:
//   - "none" / undefined: no progress lines emitted; caller handles JSON output.
//   - "line"            : each call writes a tab-delimited line to stdout:
//                           PROGRESS\t<stepId>\t<current>/<total>\t<message>
//                         GUI installers (Inno Setup, etc.) parse these lines to
//                         drive a progress bar without depending on internal JSON
//                         shape. When format=line the caller MUST suppress the
//                         final JSON dump to keep stdout deterministic.
//   - "json"            : reserved for machine-readable streams (one JSON object
//                         per line) — currently aliased to "line".
//
// `logFilePath` semantics:
//   When provided, every progress line is also appended to this file regardless
//   of `format`. GUI installers redirect this file path to a tmp location and
//   poll it on a short timer to drive a UI label. Using a file (rather than a
//   pipe) avoids needing kernel32 process APIs from Pascal Script.

import fs from "node:fs";

const VALID_FORMATS = new Set(["none", "line", "json"]);

export function createProgressEmitter(format = "none", { total = 1, stream = process.stdout, logFilePath = null } = {}) {
  const normalized = VALID_FORMATS.has(format) ? format : "none";
  const state = { total, current: 0, format: normalized, stream, logFilePath, finished: false };

  if (logFilePath) {
    try {
      // Truncate at start so polling readers always see a fresh sequence.
      fs.writeFileSync(logFilePath, "");
    } catch {
      state.logFilePath = null;
    }
  }

  function writeLog(line) {
    if (!state.logFilePath) return;
    try {
      fs.appendFileSync(state.logFilePath, `${line}\n`);
    } catch {
      // Swallow log file errors silently; the stream writer is the source of truth.
    }
  }

  function write(line) {
    if (state.format !== "none") state.stream.write(`${line}\n`);
    writeLog(line);
  }

  return {
    get format() { return state.format; },
    get total() { return state.total; },
    setTotal(value) { if (Number.isFinite(value) && value > 0) state.total = value; },
    advance(stepId, message) {
      state.current = Math.min(state.current + 1, state.total);
      write(`PROGRESS\t${stepId}\t${state.current}/${state.total}\t${message ?? ""}`);
    },
    note(stepId, message) {
      write(`PROGRESS\t${stepId}\t${state.current}/${state.total}\t${message ?? ""}`);
    },
    done(message = "Initialization complete") {
      if (state.finished) return;
      state.finished = true;
      state.current = state.total;
      write(`PROGRESS\tdone\t${state.total}/${state.total}\t${message}`);
      write(`DONE\t${message}`);
    },
    error(stepId, message) {
      write(`ERROR\t${stepId}\t${message ?? ""}`);
    },
    suppressFinalJson() {
      return state.format !== "none";
    },
  };
}

export const NULL_PROGRESS = createProgressEmitter("none");
