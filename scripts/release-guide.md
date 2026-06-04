# release.ps1 使用说明

## 高频命令（只记这三条）

```powershell
.\scripts\release.ps1 pack exe
.\scripts\release.ps1 pack release
.\scripts\release.ps1 publish release
```

- `pack exe`：构建 `dist` 下双 exe（`mitc-bluecode-env.exe` + `bluecode-setup-<version>.exe`）
- `pack release`：完整构建发布包（等价 `npm run build:all`）
- `publish release`：发布到公司 npm registry；如果 release 目录不存在，会先自动执行完整打包

> 日常可以直接执行 `publish release`。需要单独检查产物时，再先跑 `pack release`。

## 冗余脚本清理说明

为避免误用，以下历史脚本已移除（能力已并入 `release.ps1`）：

- `scripts/upload-package.ps1`
- `scripts/_to-utf8-bom.ps1`

## 作用

`scripts/release.ps1` 用于一键完成 `@mitc/mitc-bluecode-install` 的发布流程：

1. 读取 `package.json.version`
2. `publish release` 检查 release 目录；缺失时自动执行 `npm run build:all`
3. 验证 release 目录中的 npm `package.json`
4. 执行 `npm whoami --registry=https://npm.vmic.xyz/` 检查登录
5. 执行 `npm publish --registry=https://npm.vmic.xyz/`

## 前置条件

- 当前仓库为 `bluecode-launch`
- 本机可访问公司 npm registry：`https://npm.vmic.xyz/`
- 已执行过 `npm login --registry=https://npm.vmic.xyz/`
- 打包阶段本机需能正常执行 `npm run build:all`
- 打包阶段本机需能通过 PowerShell 下载 `https://github.com/obra/superpowers/archive/refs/heads/main.zip`；该 zip 会作为 payload 打进 exe / release 包，最终用户安装阶段不再访问 GitHub 获取 `superpowers`

## npm 登录准备

```powershell
npm login --registry=https://npm.vmic.xyz/
```

## 版本与 tag 规则

- npm package 版本来自 `package.json.version`
- 发布包名固定为 `@mitc/mitc-bluecode-install`
- 用户通过 `npm pack @mitc/mitc-bluecode-install@latest --registry=https://npm.vmic.xyz/ --silent` 获取安装包

## 常用补充

### 指定版本号

```powershell
.\scripts\release.ps1 pack exe -version 1.2.3
.\scripts\release.ps1 pack release -version 1.2.3
.\scripts\release.ps1 publish release -version 1.2.3
```

`-version` 会同步更新以下文件中的版本号：

- `package.json`
- `package-lock.json`（顶层 + `packages[""]`）
- `installer-gui/BluecodeEnv.iss` 的 `MyAppVersion`

默认不传 `-version` 时，读取 `package.json.version`。

### 配置本次 release 的预装插件范围

```powershell
.\scripts\release.ps1 pack release
```

默认读取 `config/release-preinstall.json`：

```json
{
  "preinstallPlugins": [
    {
      "name": "superpowers",
      "mode": "default"
    },
    {
      "name": "oh-my-opencode",
      "mode": "not-default",
      "risk": "经评测，该插件对 token 消耗巨大，请谨慎选择"
    }
  ]
}
```

语义：

- `mode: "default"`：进入本次 release 预装范围，GUI 默认勾选，CLI 默认安装。
- `mode: "not-default"`：进入本次 release 预装范围，GUI 展示但默认不勾选，CLI registry 中保留但不默认安装。
- 未列出的 plugin：从本次 release 预装范围排除，GUI 不展示，release CLI registry 也不包含。
- `risk`：在 GUI 组件选择页显示红色提示，CLI `components` 命令也会输出。

命令行可以临时覆盖配置文件：

```powershell
.\scripts\release.ps1 pack release -PreinstallPlugins "superpowers,omo,bluecode-guard"
.\scripts\release.ps1 publish release -PreinstallPlugins "superpowers,omo,bluecode-guard"
```

覆盖规则：

- 传 `"all"`：所有插件进入范围且默认预装。
- 传 CSV：只有列出的插件进入范围且默认预装。
- 命令行覆盖会忽略配置文件中的 `mode` 和 `risk`。
- 插件名可使用 registry 中的 plugin `component` / `name` / npm package 名；拼错会直接失败。

构建脚本会生成 `build/registry/managed-items.json`、`build/preinstall-defaults.iss` 和 `build/preinstall-defaults.json`。这些都是构建快照，不是人工输入配置；源码 registry 不会被永久改写。GUI、Windows exe、release zip 内的 CLI 都使用同一份构建期 overlay。

### DryRun（发布前预演）

```powershell
.\scripts\release.ps1 publish release -DryRun
```

只打印将执行的动作，不会实际执行 `npm publish`。

## 帮助入口

```powershell
.\scripts\release.ps1 -h
.\scripts\release.ps1 -Help
```

## 成功后会输出的结果

- `Package`：`@mitc/mitc-bluecode-install@<version>`
- `Registry`：`https://npm.vmic.xyz/`
- `Command`：用户侧 npm pack 命令

## npm 包信息来源

- author / license / homepage 来自发布包根目录的 `package.json`
- license 采用 `SEE LICENSE IN LICENSE`，具体说明随包放在 `LICENSE`
- 用户说明源文件为 `installer-gui/USER-GUIDE.md`，release 包内发布为根目录 `README.md`，供 npm 页面展示

## 常见失败点

### `Build completed but release directory was not found`

说明 `publish release` 已经自动触发打包，但 `npm run build:all` 没有产出目标 release 目录。优先检查打包日志和 `scripts\pack-release.cmd`。

### `npm publish failed`

常见原因：

- 未登录公司 npm registry
- 当前版本已发布过
- 网络或 registry 权限异常

## 建议发布顺序

```powershell
.\scripts\release.ps1 pack release
.\scripts\release.ps1 publish release -DryRun
.\scripts\release.ps1 publish release
```

也可以直接：

```powershell
.\scripts\release.ps1 publish release -version 1.2.3
```
