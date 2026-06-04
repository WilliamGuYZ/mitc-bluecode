# BlueCode 集成环境 GUI 安装包

把 `dist/mitc-bluecode-env.exe`（无 GUI 的引导器）包装成单 exe 安装向导。最终产物：`dist/bluecode-setup-<version>.exe`。

## 前置依赖

1. 已经在仓库根目录跑过：
  ```
   npm install
   npm run build:exe
  ```
   产物：`dist/mitc-bluecode-env.exe`。
2. 本机已安装 Inno Setup 6（`ISCC.exe`）。下载：[https://jrsoftware.org/isdl.php](https://jrsoftware.org/isdl.php)，默认安装路径即可。

## 构建

```
installer-gui\build.cmd
```

成功后会在 `dist/` 下出现 `bluecode-setup-<version>.exe`，可直接双击运行或分发。

## 安装向导流程

1. 欢迎页 → 协议（占位） → 选择安装目录（默认 `%ProgramFiles%\BluecodeEnv`，per-user 模式可自动改写）。
2. 选择组件：
  - 必选：BlueCode 核心环境（runtime + path-shim）
  - 推荐：5 个插件 + 3 个 skill，可单独取消
3. 安装阶段：调用 `mitc-bluecode-env.exe init` 真实下载/装包/写注册表/装 path-shim。
4. 完成页：可启动 `mitc-bluecode-env.exe doctor` 自检。

## 卸载

推荐 **GUI**：重新运行安装包进入 Hub 选「完全卸载」，或 **Windows「应用和功能」** 卸载「BlueCode 集成环境」。推荐 **CLI**：`mitc-bluecode-env.exe uninstall --confirm --purge-data`。上述路径最终都会调用同一套卸载逻辑：

- 删 manifest 记录的 plugin / skill
- 清 `bluecode.json` 中由我们写入的 plugin 数组项（保留用户手工加的）
- 删 path-shim（仅在签名匹配时）
- 清注册表 `HKCU\Environment` 中由我们写入的 4 个变量 + Path 中的 managed 条目
- 清整个 dataRoot（runtimes、cache、manifest、state）

## 已知限制

- 网络要求：安装阶段需要可达 `nodejs.org`、`oven-sh`、`npm.vmic.xyz`、`mitc-skillhub.vmic.xyz`、`registry.npmmirror.com`。`superpowers` 已在 release 构建阶段内置为 payload，最终用户安装阶段不再依赖 `github.com`。
- 不支持静默安装中断后重入（用户需先卸载再重装）。
- 暂未代码签名（Windows SmartScreen 可能会提示，公司证书后续单独流程）。

## 改 .iss / 打包链路 之前必读

[`PITFALLS.md`](./PITFALLS.md) 记录了 installer 发布链路上**已经踩实过的坑**，按"改什么"对照看：

- 改 `BluecodeEnv.iss` GUI 逻辑、加新字段、新增跨进程文件 → 看 Pitfall #1（`Pos` 返回字节位置）、#2（`TStringList.SaveToFile` 默认 ANSI）
- 改打包链路 `pack-release.cmd` / `release.ps1`、新增跨平台脚本、调整 `.gitattributes` → 看 Pitfall #3（CRLF 污染 Mac shebang）

每条坑都附了审计 checklist 和"不会触发的场景"，避免过度修复也避免漏防。

