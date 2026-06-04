# BlueCode 集成环境 - CLI 安装

`cli/` 是给 macOS/Linux、CI、agent 用户准备的同源命令行版本。Windows 普通用户仍推荐双击 zip 根目录的 `bluecode-setup-x.y.z.exe`。

## 前置条件

- macOS / Linux / Windows
- Node.js 20+，且 `node`、`npm` 都在 `PATH` 中
- 网络可访问 `npm.vmic.xyz`、`mitc-skillhub.vmic.xyz` 以及插件来源站点

`cli/` 已带 `node_modules/`，通常不需要再执行 `npm install`。如果目录缺失，再在 `cli/` 下执行 `npm install --omit=dev`。

## macOS / Linux 快速安装

```bash
cd cli

node bin/mitc-bluecode-env.mjs init \
  --data-root "$HOME/mitc-bluecode/.bluecode-env" \
  --config-dir "$HOME/mitc-bluecode/.config/bluecode" \
  --persist-shell-profile

source "$HOME/mitc-bluecode/.bluecode-env/mitc-bluecode-env.sh"
mitc-bluecode --help
```

`init` 会生成：

```text
<dataRoot>/
├── bin/mitc-bluecode          # 启动 BlueCode TUI
├── bin/mitc-bluecode-env      # 管理 CLI（doctor / paths / env / uninstall / rollback）
├── mitc-bluecode-env.sh       # 当前 shell 可 source 的环境变量
├── manifest.json
└── reports/
```

加上 `--persist-shell-profile` 后，新开的 bash/zsh 终端会自动可用。当前终端仍需执行一次：

```bash
source "$HOME/mitc-bluecode/.bluecode-env/mitc-bluecode-env.sh"
```

## 常用命令

激活后（已 source 或在新终端中）直接使用 `mitc-bluecode-env`：

```bash
mitc-bluecode-env doctor
mitc-bluecode-env paths
mitc-bluecode-env env
mitc-bluecode-env rollback --confirm
mitc-bluecode-env uninstall --confirm --purge-data
```

未激活时也可直接调用源码入口（与上面等价）：

```bash
node bin/mitc-bluecode-env.mjs doctor
node bin/mitc-bluecode-env.mjs uninstall --confirm --purge-data
```

`doctor` / `rollback` / `uninstall` 会自动读取安装索引；索引不存在时会扫描常见 manifest 位置。

## 说明

- CLI 不自带 Node/npm；缺少 `npm` 会直接失败并提示安装标准 Node.js。
- Windows CLI 安装会按需补齐用户级 `HOME`：未设置时写为 `%USERPROFILE%`，已存在时保留不覆盖；当前 `mitc-bluecode` 启动进程也会临时补齐，便于跨平台插件读取。
- macOS/Linux 无法由 Node 子进程反向修改当前 shell；当前终端需要 `source` 一次，`--persist-shell-profile` 只影响新终端。
- macOS/Linux 暂不自动运行 Windows `bluecode-setup-*.exe` 升级包；看到升级提示后，重新下载新版 zip 并替换 `cli/` 即可。

## macOS 默认硬化：sandbox-exec 安全网

只在 macOS 生效。`mitc-bluecode` 默认把 BlueCode TUI 包在系统内置 `sandbox-exec` 里，内核层禁止写入凭证目录、shell rc、系统目录——即便 `opencode-damage-control` 没加载或被绕过，秘密文件也写不掉。

**仅对 `mitc-bluecode` 生效**，`mitc-bluecode-env` 管理命令永远不进沙盒（因为它要写 `/usr/local/bin` 符号链接、`~/.zshrc` 等）。

环境变量开关：

| 取值 | 行为 |
| --- | --- |
| 未设置 / `BLUECODE_SANDBOX=on`（**默认**） | 进沙盒；profile 来自 `<dataRoot>/sandbox/bluecode-sandbox.sb` |
| `BLUECODE_SANDBOX=off` | 临时不进沙盒，用于排障或绕过误拦 |
| `BLUECODE_SANDBOX=debug` | 进沙盒，且在 stderr 提示一行 `log stream` 命令，便于另开终端实时看 Sandbox deny 日志 |

正常启动：

```bash
mitc-bluecode
```

排查（profile 误拦了什么）：

```bash
# 终端 A
log stream --predicate 'sender == "Sandbox"' --info

# 终端 B
BLUECODE_SANDBOX=debug mitc-bluecode
```

profile 由 `init` 时从 `cli/scripts/bluecode-sandbox.sb` 复制到 `<dataRoot>/sandbox/bluecode-sandbox.sb`，每次 `init` 都会覆盖到最新；要自定义规则可以直接编辑这个副本（用 `BLUECODE_SANDBOX=off` 临时禁用以回滚）。

**安全网默认拦的写**（兜底，与 damage-control 互补）：

- 凭证：`~/.ssh`、`~/.aws`、`~/.gnupg`、`~/.config/gcloud`、`~/.azure`、`~/.kube`、`~/.docker`、`~/Library/Keychains`、`.netrc/.npmrc/.pypirc/.git-credentials`
- shell rc / history：`.bashrc/.zshrc/.profile/.bash_profile/.bash_history/.zsh_history/.node_repl_history`
- 系统目录：`/etc`、`/usr/{bin,sbin}`、`/usr/local/{bin,sbin}`、`/bin`、`/sbin`、`/System`、`/Library/Launch{Agents,Daemons}`

读访问、网络、子进程 fork/exec 全部放行——目的是让 BlueCode 正常工作，仅对**破坏性写**加 OS 层兜底。需要更严格的策略可以自行编辑 profile（SBPL 语法），但 Apple 把它标记为 deprecated，参考资料以 `man sandbox-exec` 与 `/System/Library/Sandbox/Profiles/*.sb` 为准。

