# mitc-bluecode 环境安装引导

> 本文只保留最常用操作：Windows/macOS 的安装、启动、卸载、更新。 

> 预装广受好评并通过我们平台的 plugins / skills，未来会持续更新。

> 安全拦截策略详情见 release 包根目录的 `SECURITY_INTERCEPTION.md`。

---

## Windows

### 安装

从公司 npm 源下载 `@mitc/mitc-bluecode-install` 的 `.tgz` 安装包后，解压并运行 Windows 安装器：

```bash
mkdir mitc-bluecode-install
tar -xzf mitc-mitc-bluecode-install-<version>.tgz -C mitc-bluecode-install --strip-components=1
cd mitc-bluecode-install
.\mitc-bluecode-windows-setup-<version>.exe
# 或直接手动解压后，双击exe安装程序
```

在安装向导（Hub）中选择“安装 / 修复”。Hub 页底部还会让你选**安装模式**：

- `isolated`（隔离路径模式，Windows 默认）：`configDir` / `dataRoot` 默认推到非 C 盘的 `<Drive>\mitc-bluecode\`，由 mitc 全程托管；C 盘禁令对该模式启用。
- `default`（默认路径模式，与 BlueCode 官方路径一致）：`configDir = %USERPROFILE%\.config\bluecode`、`dataRoot = %USERPROFILE%\.bluecode-env`，cache 借用 BlueCode 默认 `%USERPROFILE%\.cache\bluecode`；环境变量走 first-write-wins（已有值不覆盖）；C 盘禁令在该模式下放开。

切换模式时会被检测到：若你已装一种模式又选了另一种，安装器会弹窗询问"是否自动卸载现有安装然后继续"，同意即一键串联完成。

### 启动

打开新终端，运行 `mitc-bluecode`。

### 卸载

GUI 方式（推荐）：重新打开安装器，在 Hub 里选择“完全卸载”。  
CLI 方式：运行 `<安装目录>\mitc-bluecode-env.exe uninstall --confirm --purge-data`。

> 卸载范围按当前安装模式而定：
> - `isolated`：恢复用户级环境变量、删除 `dataRoot`、清理 `configDir` 中由 mitc 写入的内容、移除安装索引。
> - `default`：仅恢复用户级环境变量、删除 `~/.bluecode-env`、移除安装索引；**不动** `~/.config/bluecode` 与 `~/.cache/bluecode`，剩余清理交给 BlueCode 官方流程。

### 更新

重新下载最新 `.tgz` 安装包，解压后运行 Windows 安装器：

```bash
mkdir mitc-bluecode-install
tar -xzf mitc-mitc-bluecode-install-<version>.tgz -C mitc-bluecode-install --strip-components=1
cd mitc-bluecode-install
.\mitc-bluecode-windows-setup-<version>.exe
```

在 Hub 里选择“安装 / 修复”（幂等更新）。

---

## macOS

### 安装

从公司 npm 源下载 `@mitc/mitc-bluecode-install` 的 `.tgz` 安装包后，解压并运行 macOS 安装脚本：

```bash
mkdir mitc-bluecode-install
tar -xzf mitc-mitc-bluecode-install-<version>.tgz -C mitc-bluecode-install --strip-components=1
cd mitc-bluecode-install
chmod +x ./mitc-bluecode-mac-install-<version>.sh
./mitc-bluecode-mac-install-<version>.sh
```

随后会进入交互式 CLI 向导，第一步会让你选择**安装模式**（与 Windows 同义）：macOS / Linux 平台默认 `default` 模式（与 BlueCode 官方路径一致），少量历史用户白名单仍走 `isolated`。也可通过环境变量 `MITC_BLUECODE_PROFILE=default|isolated` 在非交互运行时显式覆盖。

### 启动

默认启动（macOS 下自动进入 sandbox）：

```bash
mitc-bluecode
```

临时关闭 sandbox：

```bash
BLUECODE_SANDBOX=off mitc-bluecode
```

调试模式（会提示查看 Sandbox deny 日志）：

```bash
BLUECODE_SANDBOX=debug mitc-bluecode
```

### 卸载

```bash
mitc-bluecode-env uninstall --confirm --purge-data
```

> 卸载范围同样按当前模式分支：`isolated` 走完整清理；`default` 仅恢复用户级环境变量、删除 `~/.bluecode-env` 与安装索引，`~/.config/bluecode` / `~/.cache/bluecode` 留给 BlueCode 官方流程接管。

### 更新

重新下载最新 `.tgz` 安装包，解压后运行 macOS 安装脚本：

```bash
mkdir mitc-bluecode-install
tar -xzf mitc-mitc-bluecode-install-<version>.tgz -C mitc-bluecode-install --strip-components=1
cd mitc-bluecode-install
chmod +x ./mitc-bluecode-mac-install-<version>.sh
./mitc-bluecode-mac-install-<version>.sh
```
