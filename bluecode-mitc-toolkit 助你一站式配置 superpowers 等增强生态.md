# bluecode-mitc-toolkit 助你一站式配置 superpowers 等增强生态

:::tip 致谢
该集成方案由 **软件品质部互联网测试中心** 提供，感谢王俊杰、朱锦鹏等对 Bluecode 生态建设的贡献。
:::

---

## 导读

BlueCode 集成环境（mitc-bluecode）提供开箱即用的 BlueCode 配置，包含预装的插件、Skills、命令和统一的路径管理，让团队成员快速拥有一致的高效开发体验。

### 支持的插件

集成环境预装以下插件，可按需选择：

| 插件 | 版本 | 说明 |
| --- | --- | --- |
| `opencode-dcp` | latest | 上下文裁剪插件，token 节省明显 |
| `opencode-mem` | 2.11.12 | 可视化记忆插件 |
| `opencode-mitc-guard` | latest | 危险指令识别和拦截插件 |
| `superpowers` | main | 工程实践增强（⚠️ 增强类插件，按需选择） |
| `oh-my-opencode` | latest | Agent 编排增强插件（⚠️ 会显著增加 token 消耗，谨慎启用） |

### 支持的 Skills

| Skill | 版本 | 说明 |
| --- | --- | --- |
| `bluecode-plugin-installation` | v1.2.0 | Opencode 社区插件安装配置助手 |

#### 预装 Skill 说明

`bluecode-plugin-installation` 可以帮你快速安装配置任意 Opencode 社区插件。无论是 `superpowers`、`oh-my-opencode`，还是其他社区插件，都可以通过该 Skill 自动完成 npm 安装、配置写入与 BlueCode 环境适配，减少手动查文档、配路径、处理兼容问题的成本。

### 历史数据无缝迁移

安装集成环境时，会自动识别并保留用户本地的历史配置：

- **Skills**：已有的自定义 Skills 无缝保留
- **Plugins**：已安装的插件配置自动迁移
- **MCP**：MCP 服务器配置不受影响
- **会话记录**：历史会话、状态和本地记录保持连续

> 安装后使用 `mitc-bluecode debug paths` 会看到两类路径，这是预期设计 —— 既保证新环境的统一管理，又保留用户历史数据的连续性。

### 持续更新

我们持续集成更多好用的插件和工具，提升团队开发效率。如有插件推荐或需求，欢迎提交给 BlueCode 团队。

---

## 安装方式

### 方式一：一键安装（推荐）

通过 npm 全局安装工具包，然后启动安装引导，全程可视化 GUI 操作，适配团队统一环境配置。

#### 第一步：安装工具包

执行全局安装命令，指定公司私有 npm 源，为环境安装核心依赖：

```bash
npm install -g @bluecode-x/bluecode-mitc-toolkit --registry=https://npm.vmic.xyz
```

安装成功标准日志示例：

```text
changed 28 packages in 17s
2 packages are looking for funding
  run `npm fund` for details
```

#### 第二步：验证 CLI 工具安装结果

安装完成后，可通过版本校验命令验证工具是否安装成功、环境是否适配：

```bash
mitc-bluecode env --version
```

安装成功输出示例：

```text
mitc-bluecode-env 0.0.18
node: 22.19.0
platform: darwin-x64
exec: /Users/xxx/.nvm/versions/node/v22.19.0/bin/node
```

#### 第三步：启动安装引导

```bash
mitc-bluecode
```

执行命令后自动进入 GUI 安装向导，按页面提示逐步完成安装配置即可。

#### 安装模式

安装向导提供两种安装模式，系统会根据设备自动匹配默认模式，可手动切换：

| 模式 | 说明 | Windows 默认 | macOS 默认 |
| --- | --- | --- | --- |
| **isolated**（隔离路径模式） | configDir / dataRoot 默认推到非 C 盘的 `<Drive>\mitc-bluecode\`，由 mitc 全程托管；C 盘禁令启用 | ✅ | ❌ |
| **default**（默认路径模式） | 与 BlueCode 官方路径一致：configDir = `~/.config/bluecode`、dataRoot = `~/.bluecode-env`，环境变量走 first-write-wins（已有值不覆盖） | ❌ | ✅ |
> 切换模式说明：若设备已安装某一模式，重新选择另一模式时，安装器会自动询问是否卸载现有安装，确认后即可切换。

#### 向导核心配置细节

GUI 安装向导支持自定义配置插件、工具，全程自动通过公司私有 npm 源拉取依赖：

**1. 预装 Plugins（可选）**

可按需选择插件版本，常用可选插件：

- `opencode-dcp (latest)`
- `opencode-mem (2.11.12)`
- `opencode-mitc-guard (latest)`
- `superpowers (main)`（⚠️ 风险提示：会显著增加 token 消耗，谨慎启用）
- `oh-my-opencode (latest)`（⚠️ 增强类插件，按需选择）

**2. 预装 Skills（可选）**

推荐默认选择 `bluecode-plugin-installation [推荐] · Opencode 社区插件安装配置助手 · v1.2.0`。该 Skill 可以帮你快速安装配置任意 Opencode 社区插件，后续新增插件时无需手动处理 npm 安装、配置写入和环境适配。

**3. 自动环境配置**

安装向导会自动写入 Shell 配置文件（`~/.bashrc` 或 `~/.zshrc`），无需手动配置环境变量，新开终端即可正常使用命令。

**4. 核心安装进度环节**

- `package 3/8 Updating package manifest`：自动更新 BlueCode 包清单，适配当前环境
- `compat 4/8 Preparing OpenCode compatibility layer`：处理插件依赖兼容层，规避版本冲突
- `runtime 5/8 Ensuring runtime dependencies (node, bun, bluecode)`：校验 Node、运行时依赖完整性

### 方式二：无 npm 环境时的备用安装

如果本地没有 npm/Node.js 环境，可通过以下方式安装：

#### Windows

下载并运行 GUI 安装包：

- **下载链接**：[bluecode-mitc-toolkit-gui-win-0.0.22.exe](https://pan.vivo.xyz/share/LLYlJf2)
- 双击下载的 `.exe` 文件，按提示完成安装即可

#### macOS

下载并运行引导脚本：

- **下载链接**：[bluecode-mitc-toolkit-bootstrap-mac.sh](https://pan.vivo.xyz/share/D6J2zU4)
- 下载后通过终端执行（请勿双击运行，会导致终端闪退）：
  ```bash
  sh bluecode-mitc-toolkit-bootstrap-mac.sh
  ```

---

## 启动

安装完成后，打开新终端运行：

```bash
mitc-bluecode
```

即可直接进入 BlueCode。

---

## 卸载

如需卸载 MITC 集成环境，可执行以下命令：

```bash
mitc-bluecode env uninstall --confirm --purge-data --purge-runtimes
```

参数说明：

- `--purge-data`：删除整个 MITC `dataRoot`。
- `--purge-runtimes`：删除托管 runtime，如 node / bun / npm-global 等。
- 该命令不会卸载 BlueCode 本体，这是 BlueCode 自己的生命周期。
- 默认路径模式下不会主动删除 `~/.config/bluecode` 和 `~/.cache/bluecode`，因为这些被视为 BlueCode 原生目录，可能包含用户自己的配置、插件、Skills。

---

## 路径边界

安装后使用 `mitc-bluecode debug paths` 会看到两类路径，这是预期设计。

### isolated 模式下的路径

分发包接管以下路径，用于插件、Skills、命令、配置和运行时缓存：

```text
config  <非C盘>\mitc-bluecode\.config\bluecode
cache   <非C盘>\mitc-bluecode\.bluecode-env\cache\xdg\bluecode
bin     <非C盘>\mitc-bluecode\.bluecode-env\cache\xdg\bluecode\bin
```

### 不会被接管的用户态路径

无论哪种模式，以下 BlueCode 用户态路径不会被强行接管，保留在默认位置：

```text
home   C:\Users\<user>
data   C:\Users\<user>\.local\share\bluecode
log    C:\Users\<user>\.local\share\bluecode\log
state  C:\Users\<user>\.local\state\bluecode
```

> **重要**：后续安装扩展时，已安装分发包的机器应统一使用 `mitc-bluecode` 命令，不要裸跑 `bluecode` 写配置，以免配置写到非分发包管理的路径。

---