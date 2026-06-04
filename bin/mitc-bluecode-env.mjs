#!/usr/bin/env node

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCli, extractExitMarkerFromArgv, writeExitMarkerSync } from "../src/cli.mjs";

// 启动期 env 快照：必须在下方 delete PKG_EXECPATH 之前抓，否则事后 diag
// 看到的永远是"已清理"状态，无法判断启动那一刻是干净的还是被污染的。
// 单纯诊断功能，任何失败必须静默 —— 绝不能阻塞进程启动。
// 详见 src/diag.mjs::collectReports 的对应收集逻辑。
captureStartupEnvSnapshot();

// pkg 在父进程 env 里挂的内部模式开关。bootstrap 完成后本进程不再需要它们；
// 如果保留，所有 spawn 出去的子进程都会继承——尤其是子进程本身也是 pkg 打包的
// 同款 exe 时（典型：自升级链 setup.exe → cmd → 新版 mitc-bluecode-env.exe），
// 子进程的 pkg bootstrap 会因为看到 PKG_EXECPATH=PKG_INVOKE_NODEJS 切到
// "Node 解释器"模式，把 argv[1] 当成 .js 脚本去 require，进而报
// "Cannot find module '<cwd>\\init'" 这种风牛马不相及的错。
delete process.env.PKG_EXECPATH;
delete process.env.PKG_LAUNCHER_PATH;

runCli(process.argv).catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
  // runCli 的 finally 应该已经写过 marker；这里兜底防 finally 自身因极端异常未执行
  // （Node throw 在 finally 块之前的同步阶段时，finally 会被跳过——理论上不会发生，
  // 但写一次成本可忽略，能避免 GUI 永久死等）。
  writeExitMarkerSync(extractExitMarkerFromArgv(process.argv), 1);
});

function captureStartupEnvSnapshot() {
  try {
    const home = process.env.USERPROFILE || os.homedir();
    if (!home) return;
    const dir = path.join(home, ".mitc-bluecode", "startup-env");
    fs.mkdirSync(dir, { recursive: true });

    // 文件名 ts：ISO 字符串里有冒号和点，Windows 文件名不接受冒号，先替换。
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const fileName = `startup-env-${process.pid}-${ts}.json`;
    const filePath = path.join(dir, fileName);

    const snapshot = {
      schemaVersion: 1,
      capturedAt: new Date().toISOString(),
      pid: process.pid,
      ppid: process.ppid,
      execPath: process.execPath,
      // 只抓"我们排查时关心的诊断维度"，避免把全部 env 落地磁盘（隐私 + 体积）。
      // diag 收集逻辑会在 system.txt 里另行 dump 当前进程的完整白名单 env，
      // 这里只关心 pkg bootstrap 这两个开关在启动那一刻的原始值。
      pkgEnv: {
        PKG_EXECPATH: process.env.PKG_EXECPATH ?? null,
        PKG_LAUNCHER_PATH: process.env.PKG_LAUNCHER_PATH ?? null,
      },
      argv: Array.isArray(process.argv) ? process.argv.slice(0, 16) : [],
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.versions?.node || null,
    };
    fs.writeFileSync(filePath, JSON.stringify(snapshot, null, 2) + "\n", "utf8");

    rotateStartupEnvDir(dir);
  } catch {
    // 诊断写盘任何失败都吞掉：这一步在 entry 最早期，任何 throw 都会阻塞所有用户启动。
  }
}

function rotateStartupEnvDir(dir) {
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const files = entries
      .filter((e) => e.isFile() && /^startup-env-.*\.json$/i.test(e.name))
      .map((e) => {
        const full = path.join(dir, e.name);
        let mtimeMs = 0;
        try {
          mtimeMs = fs.statSync(full).mtimeMs;
        } catch {
          // 单个 stat 失败给个 0，会被排到最旧，下面会被清理。
        }
        return { file: full, mtimeMs };
      });
    if (files.length <= 10) return;
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const item of files.slice(10)) {
      try {
        fs.unlinkSync(item.file);
      } catch {
        // 单个删除失败不阻断后续清理
      }
    }
  } catch {
    // readdir 失败完全静默；下次启动会再次尝试。
  }
}
