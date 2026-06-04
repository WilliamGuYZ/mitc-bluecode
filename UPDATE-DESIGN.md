# `mitc-bluecode env upgrade` 设计稿

> 状态：已按当前基线实施。本文记录分发包自更新边界，避免与 BlueCode 本体升级混淆。

## 命令边界

`mitc-bluecode upgrade` 仍然转发给 BlueCode 本体，等价于在托管环境中执行 `bluecode upgrade`。

`mitc-bluecode env upgrade` 是 mitc-bluecode 分发包自更新命令，等价于兼容入口：

```text
mitc-bluecode-env upgrade
```

两条升级链路不能互相调用：

- BlueCode 本体升级由 BlueCode 自己的 npm / updater 逻辑负责。
- mitc-bluecode 分发包升级只更新安装器、管理 CLI、registry、payloads、recipes 与 launcher。

## 更新源

当前分发包发布为公司 npm 包：

```text
@mitc/mitc-bluecode-install
```

默认 registry：

```text
https://npm.vmic.xyz/
```

程序侧不要抓取 npm 网页详情页 `https://npm.vmic.xyz/detail/...`。自更新通过 npm CLI 获取机器可消费的包：

```text
npm pack @mitc/mitc-bluecode-install@latest --registry=https://npm.vmic.xyz/ --silent
```

## 命令形态

```text
mitc-bluecode env upgrade [options]

Options:
  --check              只查询最新版本，不下载、不应用
  --yes                跳过交互确认
  --force              当前版本不低于最新版本时仍强制重装
  --no-apply           下载并解包，但不执行安装器 / init
  --keep-download      保留临时目录用于排障
  --dry-run            只打印计划，不下载、不写盘
  --npm-registry <url> 覆盖默认 npm registry
```

`--registry` 保留给 managed-items registry 文件，不用于 npm 源，避免与现有 CLI 参数语义冲突。

## 执行流程

1. 读取当前 `package.json.version`。
2. `--check` 时执行 `npm view @mitc/mitc-bluecode-install@latest version` 并输出当前 / 最新版本。
3. 非 `--check` 时执行 `npm pack` 下载 release `.tgz` 到 `<dataRoot>/updates/`。
4. 解包 `.tgz`，读取包内 `package.json.version`。
5. 当前版本已是最新且未传 `--force` 时退出，不应用。
6. Windows：定位 `mitc-bluecode-windows-setup-<version>.exe`，detached 启动安装器，然后当前进程退出，避免 `mitc-bluecode-env.exe` 自锁。
7. macOS / Linux：复制包内 `cli/` 到 `<dataRoot>/install/<version>/cli`，再用新 CLI 执行 `init --skip-environment-persist` 重写 launcher。

## 风险控制

- 不使用 `npm install -g`，避免污染用户全局或托管 npm-global。
- Windows 不同步等待安装器完成，避免当前 exe 被 Restart Manager 终止时误判失败。
- `env` 是 `mitc-bluecode` 的保留一级参数；若 BlueCode 本体未来也有 `bluecode env`，用户需直接运行 `bluecode env`。
- `mitc-bluecode env upgrade` 失败时，用户仍可按 USER-GUIDE 手动下载新分发包并重装。
