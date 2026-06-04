# mitc-bluecode-launch

`mitc-bluecode-launch` 是 Bluecode 集成分发环境的源码仓，负责构建和发布面向 Windows 的 Bluecode 托管安装方案。

这个仓库不分发 Bluecode 本体，也不接管 Bluecode 的官方升级链路。Bluecode 仍通过公司既有 npm 方式安装和升级；本仓库负责的是外围集成能力：隔离运行环境、预装插件和 skill、提供 GUI 安装器、生成发布包，以及维护回滚/卸载/发布自动化。

## 仓库职责

- 提供 `mitc-bluecode-env` CLI，用于初始化、诊断、回滚、卸载托管环境
- 维护 Bluecode / OpenCode 兼容层，解决配置路径与插件发现问题
- 管理预装插件与 skill 的 registry / recipe 定义
- 构建 Windows GUI 安装器和最终分发压缩包
- 提供 GitLab Release 与下载入口更新脚本

默认预装插件包括 `superpowers`、`oh-my-opencode`、`opencode-mem`、`opencode-agent-memory`、`opencode-damage-control`、`bluecode-guard`；默认预装 Skills 包括 `bluecode-plugin-installation`、`mitc-skillhub`、`hyhub-flow-cli`。

## 目录结构

- `bin/`：CLI 入口
- `src/`：初始化、诊断、迁移、运行时、回滚、卸载等核心逻辑
- `recipes/`：预装插件与 skill 的安装配方
- `registry/`：托管项注册表
- `payloads/`：release 构建期拉取并内置的第三方归档资源，例如 `superpowers-main.zip`
- `installer-gui/`：Inno Setup GUI 安装器及相关文档
- `scripts/`：构建与发布脚本（统一入口为 `release.ps1`）
- `docs/`：架构、验证、升级边界等设计文档
- `.validation/`：本地验证辅助脚本

## 本地开发

前置要求：

- Windows
- Node.js 20+
- 可用的 `npm`

安装依赖：

```powershell
npm install
```

常用命令：

```powershell
npm run doctor
npm run init:dry-run
npm run build:exe
npm run build:setup
npm run build:zip
npm run build:all
```

## 构建产物

- `dist/mitc-bluecode-env.exe`：CLI 可执行文件
- `installer-gui/Output/`：Inno Setup 输出目录
- `release/mitc-bluecode-install-<version>.zip`：最终分发压缩包

说明：

- `dist/`、`installer-gui/Output/`、`release/` 都属于构建产物，不进入版本库
- 分发给最终用户的是发布包，而不是源码仓内容

## 路径边界

`mitc-bluecode` 只接管扩展安装和运行所必需的路径，包括插件声明、Skills、commands、plugin package cache、`config`、分发包 runtime，以及后续扩展安装路径。

`mitc-bluecode debug paths` 中以下路径应指向用户选择的非 C 盘受控目录：

```text
config  <非C盘>\mitc-bluecode\.config\bluecode
cache   <非C盘>\mitc-bluecode\.bluecode-env\cache\xdg\bluecode
bin     <非C盘>\mitc-bluecode\.bluecode-env\cache\xdg\bluecode\bin
```

以下 BlueCode 用户态路径不会被强行迁移：

```text
home   C:\Users\<user>
data   C:\Users\<user>\.local\share\bluecode
log    C:\Users\<user>\.local\share\bluecode\log
state  C:\Users\<user>\.local\state\bluecode
```

这是为了保留 BlueCode 历史 session、状态和本地记录的连续性。看到这些路径仍在用户目录下不是安装失败，也不是路径隔离未闭环。

## 发布流程

发布脚本位于 `scripts/release.ps1`，使用说明见 `scripts/release-guide.md`。

高频命令（推荐）：

```powershell
.\scripts\release.ps1 pack exe
.\scripts\release.ps1 pack release
.\scripts\release.ps1 publish release
```

说明：

- `pack exe`：构建 `dist\mitc-bluecode-env.exe` + `dist\bluecode-setup-<version>.exe`
- `pack release`：完整构建发布包（`npm run build:all`）
- `publish release`：只发布远端（复用已打好的 zip）

`pack exe` / `pack release` 会先执行 `scripts\ensure-payloads.ps1`，将 `superpowers-main.zip` 从 GitHub 拉到本地并打进 exe / release 包。最终用户安装阶段不再依赖 GitHub 下载 `superpowers`。

预装插件范围默认读取 `config/release-preinstall.json`。该配置决定本次 release 中哪些插件进入本地预装范围、是否默认勾选，以及是否在 GUI/CLI 中展示风险提示。未列入配置的插件不会出现在本次 release 的 GUI 选择页和 CLI registry 中。

如需临时覆盖配置文件，可传：

```powershell
.\scripts\release.ps1 pack release -PreinstallPlugins "superpowers,omo,bluecode-guard"
```

该参数优先级高于配置文件；列出的插件都会进入范围并默认勾选。构建产物中的 `build/preinstall-defaults.json` 只是快照，不是输入配置；源码 `registry/managed-items.json` 不会被永久改写。

`publish release` 会串起以下动作：

1. 读取 `package.json.version`
2. 执行 `npm run build:all`
3. 创建 GitLab tag
4. 上传 zip 到 GitLab Generic Package Registry
5. 创建 GitLab Release
6. 更新 `mitc-bluecode-install` 仓的 README 下载入口

## 相关仓库

- `mitc-bluecode-launch`：当前源码与构建仓
- `mitc-bluecode-install`：对外下载入口与发布展示仓

## 参考文档

- `docs/architecture.md`
- `docs/validation.md`
- `docs/upgrade-boundary.md`
- `scripts/release-guide.md`
