# BlueCode Environment Bootstrapper Architecture

## Purpose

This package does not distribute or upgrade the BlueCode binary. BlueCode remains installed and upgraded through the official company npm/BlueCode flow. This package only prepares the local environment that BlueCode reads at runtime.

## Components

The unified entrypoint is `mitc-bluecode-env <subcommand>`. Subcommands:

`mitc-bluecode-env init`:

- Creates official BlueCode configuration directories.
- Creates the user-selected managed data root.
- Merges managed npm plugins into `~/.config/bluecode/bluecode.json`.
- Installs skill packages and copies discoverable `SKILL.md` directories into `~/.config/bluecode/skills`.
- Writes a managed manifest under the data root.
- Imports compatible OpenCode plugin and command files without writing to the user's real `~/.opencode` directory.
- Captures a `pre-install-snapshot.json` of HKCU env on first install so `rollback` / `uninstall` can restore the original state.

`mitc-bluecode-env migrate`:

- Inspects existing BlueCode and OpenCode directories.
- Backs up `bluecode.json` before changes.
- Writes a migration report.
- Does not overwrite user-owned files by default.

`mitc-bluecode-env doctor`:

- Checks `bluecode`, `bun`, and `npm` availability.
- Checks official config, plugin, skill, and manifest paths.
- Checks managed npm plugin configuration.
- Checks whether managed skills are visible in the official skill directory.

`mitc-bluecode-env rollback`:

- Restores HKCU env vars from `pre-install-snapshot.json`.
- Removes the `mitc-bluecode` PATH shim.
- **Keeps** `<dataRoot>` data so a later `init` can re-enable the takeover.

`mitc-bluecode-env uninstall`:

- Everything `rollback` does, plus deletes the manifest and (with `--purge-data`) the entire `<dataRoot>`.
- Bound to the GUI installer's "Uninstall" action.

## Directory Model

Official BlueCode entrypoint:

```text
~/.config/bluecode/
  bluecode.json
  plugin/
  command/
  skills/
  package.json
```

Managed data root, configurable with `--data-root` or `BLUECODE_ENV_HOME`:

```text
<data-root>/
  manifest.json
  state.json
  plugins/
  skills/
  commands/
  compat/opencode/
  cache/npm/
  cache/downloads/
  migration-backup/
  reports/
```

## Manifest Contract

`manifest.json` records the managed registry snapshot that produced the environment:

```json
{
  "schemaVersion": 1,
  "managedBy": "@vivo/bluecode-launch",
  "configPath": "C:\\Users\\user\\.config\\bluecode\\bluecode.json",
  "dataRoot": "D:\\BluecodeHome",
  "items": []
}
```

The manifest is the boundary between BlueCode-managed environment content and user-owned configuration. Future upgrades should repair missing managed items, but should not overwrite unknown or user-modified content without explicit confirmation.

## OpenCode Compatibility Policy

The first choice is structural conversion:

- OpenCode plugin files are copied into BlueCode `plugin/`.
- OpenCode command files are copied into BlueCode `command/`.
- Skills are copied into BlueCode `skills/`.

Only plugins proven to hard-code `~/.opencode` should use a stronger compatibility mechanism such as a junction, symlink, or wrapper-injected environment variable. That decision must be made per plugin after audit.

## 安装模式（Install Profiles）

> v1.3.x 起 mitc-bluecode 提供两种安装模式（profile）。两种模式在路径策略、环境变量持久化策略、卸载策略上有明确差异，但走同一份 manifest / install index 协议。

### 模式概览

| 维度 | `isolated`（隔离路径模式） | `default`（默认路径模式） |
| --- | --- | --- |
| `configDir` | 用户/GUI 显式指定（默认推非 C 盘的 `<Drive>\mitc-bluecode\.config\bluecode\`） | 锚定 `~/.config/bluecode`（BlueCode 原生位置）|
| `dataRoot` | 用户/GUI 显式指定（默认推非 C 盘的 `<Drive>\mitc-bluecode\.bluecode-env\`） | 锚定 `~/.bluecode-env` |
| `xdgCacheHome` | `<dataRoot>/cache/xdg`（mitc 私有） | `~/.cache`（BlueCode 默认 cache 根）|
| `bluecodeCacheDir` | `<dataRoot>/cache/xdg/bluecode/` | `~/.cache/bluecode/`（BlueCode 默认） |
| 5 个用户级环境变量 | 强制无条件写入指向隔离路径 | first-write-wins（已有值不覆盖，与 HOME 现行策略一致） |
| C 盘禁令 | 启用：`configDir`/`dataRoot`/`{app}` 必须在非 C 盘 | 放开：`%USERPROFILE%` 在 C 盘是模式语义本身的诉求 |
| 卸载策略 | 按 manifest 精细回收 plugin/skill/runtime + 清环境变量 + 删 dataRoot | 极简：仅恢复环境变量 + 删 dataRoot + 删 install index；`configDir` 与 `~/.cache/bluecode` 由 BlueCode 自身接管 |
| 平台默认 | Windows 默认；mac/Linux 工号白名单命中时也是默认 | macOS / Linux 默认 |
| 适用场景 | 多用户共享主机 / 严格隔离审计需求 / 需要 mitc 完整托管 | 单人开发机 / 与已有 BlueCode 配置共存 / 期望卸载后 BlueCode 仍可独立工作 |

### 默认 profile 决策

`getDefaultProfile()` 按下列优先级返回默认值（无显式 `--profile` 时使用）：

1. `MITC_BLUECODE_PROFILE` 环境变量（值为 `isolated` / `default` 时强制 override；其他值忽略）
2. 平台默认：Windows → `isolated`；macOS / Linux → `default`
3. **mac / Linux 工号白名单**：`username ∈ ISOLATED_USER_ALLOWLIST` 时，强制回到 `isolated`（即便平台默认是 default）

工号白名单维护点：`src/paths.mjs` 顶部 `ISOLATED_USER_ALLOWLIST` 常量。

### 路径解析策略（`getDefaultPaths`）

按 profile 分流，避免 stale 环境变量污染：

- `default` profile：`profileDefaults` 主导。**不读** `BLUECODE_CONFIG_DIR` / `BLUECODE_ENV_HOME` / `XDG_CACHE_HOME` 等环境变量，**不读** install index 的 `dataRoot`/`configDir`——这些通常源自之前的 isolated 安装，对 default 是 stale 值，会污染 `bluecodeCacheDir`。用户若想让 default profile 落到自定义路径，必须显式传 `--config-dir` / `--data-root`。
- `isolated` profile：沿用 v1.2.x 现有路径解析链路（命令行 > 环境变量 > install index detected > 平台 fallback），对老用户透明。

### profile 检测与 legacy-inference

`readInstallIndex(homeDir)` 读 `~/.mitc-bluecode-install.json`：

- 新版本 install index 写入 `profile` 字段（`isolated` / `default`），直接读出。
- v1.2.x 之前写出的 install index 没有 `profile` 字段 → **legacy-inference 推断为 `isolated`**（v1.2.x 之前只有这一种模式）。
- index 文件不存在但磁盘上有 `manifest.json` 残留（极老用户）→ `scanInstallCandidates` 同样把 `profile` 推断为 `isolated`。

GUI 端 `BluecodeEnv.iss` 的 `ReadInstallIndexProfile` 与 `DetectInstallation` 复用同一份判定逻辑（含 legacy-inference），确保 GUI 与 CLI 对老用户的判定不矛盾。

### 跨模式自动引导

无论从 CLI 还是 GUI 进入 install 流程，当请求的 profile 与已装 profile 不一致时：

- **CLI 非 interactive**：直接抛错并提示用户先手动 `mitc-bluecode-env uninstall --confirm`，避免静默改用户磁盘。
- **CLI interactive (`init --interactive` / `install`)**：打印冲突详情后用 `inquirer.confirm` 询问"是否自动卸载现有安装然后继续"。同意则自动跑 `runUninstall(existingPaths, { confirm: true })`，再继续 init；拒绝则抛错。
- **GUI**：在 Hub 页 `NextButtonClick` 中弹 `MsgBox` 询问；同意则就地调 `ExecUninstallAction()` 跑完整卸载流程（含 `mitc-bluecode-env.exe uninstall` 内部按 profile 走对分支、ARP 清理、InstalledDir 清理），卸载后让流程自然进入 install 分支重装。

### Manifest / install index 兼容契约

- `manifest.json` 与 `~/.mitc-bluecode-install.json` 都新增 `profile` 字段（`isolated` / `default`）。
- `profile` 字段缺失时由 `paths.mjs` 与 `BluecodeEnv.iss` 一致地按 legacy-inference 推断为 `isolated`，不破坏 v1.2.x 老用户的升级路径。
- `buildManifest(registry, paths, recipes)` 直接读 `paths.profile` 写入；`writeInstallIndex(paths, options)` 同理。

### default profile 卸载边界

`runDefaultProfileUninstall(paths)` 只做 4 件事：

1. 按 snapshot 恢复用户级环境变量（5 个 `XDG_*` / `BLUECODE_*` / `OPENCODE_*`），含 `Path` 中的 mitc 条目剥离。
2. 删 `mitc-bluecode.cmd` / `mitc-bluecode.ps1` path-shim（mitc 自己装的入口）。
3. 删 `dataRoot`（`~/.bluecode-env`，default 模式下完全是 mitc 私有目录）。
4. 删 `~/.mitc-bluecode-install.json`（让下次 detect 看不到残留）。

**不动**：`~/.config/bluecode/`（BlueCode 原生 configDir，含 `bluecode.json`、`plugin/`、`skills/`、会话历史等），不动 `~/.cache/bluecode/`，不清 `bluecode.json` 中由 mitc 写入的 plugin 条目。卸载后 BlueCode 仍可独立工作，由 BlueCode 自身管理这些路径。
