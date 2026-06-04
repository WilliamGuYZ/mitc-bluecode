# Updating Pinned Plugin Versions

本文档面向 mitc 团队，描述如何把 `registry/managed-items.json` 中某个 pinned 插件的目标版本升级到新版本，让所有用户的 BlueCode 环境跟着对齐。

## 适用场景

`registry/managed-items.json` 中 `source.spec` 形如 `<pkg>@<version>`（如 `opencode-mem@2.11.12`）的项目即为 pinned 插件。pin 表达的是 mitc 团队的版本契约：**所有用户必须使用同一个版本**。

客户端 `mitc-bluecode env plugins status` 列出 `pinned-remote-newer` 状态时，只是 **信息提示**（远端 npm 有新版本），不是"应升级"信号——是否升 pin 完全由 mitc 团队决策。

不适用：

- floating 插件（`spec` 不带版本号或带 `@latest`）：每次 init/repair 自动追 latest，不需要 mitc 团队介入。
- 用户自己安装的非托管插件：不在本 SOP 范围。

## 完整链路

```
mitc 团队改源 → registry/managed-items.json
   ↓
bump 发行版本号 → package.json::version
   ↓
.\scripts\release.ps1 publish release
   ↓
@mitc/mitc-bluecode-install@<new-version> → https://npm.vmic.xyz/
   ↓
用户下次 launch → telemetry 返回 update.available=true
   ↓
弹 y/N（24h skip 内静默）
   ↓
用户 Y → setup.exe → 替换 {app}\registry\ → 内部跑 init → 装新 pin
用户 N → 写 skipped，24h 后再问 / 远端再发新版立即重问
```

## Step-by-step

### 1. 决策阶段

**1.1 选定新 pin 版本**

```powershell
# 查看远端可用版本
curl https://npm.vmic.xyz/<package> | jq '.["dist-tags"]'
# 或
npm view <package> --registry=https://npm.vmic.xyz/ versions
```

不一定选 latest。最佳实践：

- 内部先在自己机器上 `npm install <package>@<new-version>` 跑通；
- 用 BlueCode TUI 实际验证插件行为；
- 评估对其他插件、recipe schema、bluecode.json 配置项的影响。

**1.2 评估配套变更**

| 触发条件 | 配套动作 |
|---|---|
| 新版本插件的配置 schema 变了 | 同步改 `recipes/<plugin>.json` |
| 行为变更，但 schema 兼容 | 仅升 pin |
| Breaking change（用户必须重读文档） | 在 `installer-gui/USER-GUIDE.md` 增补说明 |
| 发行版本号选择 | pin 升级走 patch（`1.4.9 → 1.4.10`）；配套 schema/breaking 走 minor（`1.4.9 → 1.5.0`） |

### 2. 改源（仓库改动）

唯一真理源：`registry/managed-items.json`。

```diff
{
  "name": "opencode-mem",
  "kind": "plugin",
  ...
  "source": {
    "type": "npm",
    "package": "opencode-mem",
-   "spec": "opencode-mem@2.11.12",
+   "spec": "opencode-mem@2.14.3",
-   "version": "2.11.12"
+   "version": "2.14.3"
  },
  ...
}
```

`spec` 和 `version` 两个字段都要改。`spec` 是 installer 跑 `npm install` 的实际参数；`version` 用于 manifest / GUI 展示。

### 3. 本机验证

```powershell
node --test "src/*.test.mjs"
node bin/mitc-bluecode-env.mjs init --dry-run
node bin/mitc-bluecode-env.mjs plugins status
```

确认本机 init 没有报错；status 显示插件升到新版本且 status=`up-to-date` 或 `pinned-ok`。

### 4. 发布

```powershell
# 预演（不会真 publish）
.\scripts\release.ps1 publish release -DryRun

# 正式发布（自动 bump 版本号）
.\scripts\release.ps1 publish release -version 1.4.10
```

`-version 1.4.10` 会同步更新：

- `package.json`
- `package-lock.json`（顶层 + `packages[""]`）
- `installer-gui/BluecodeEnv.iss::MyAppVersion`

脚本会：

1. `npm run build:all` 打 GUI 安装器 + CLI exe + zip
2. `npm publish --registry=https://npm.vmic.xyz/` 推到公司 npm
3. 后端 `mitc-skillhub` 通过 telemetry 通道自动告知客户端有新版本

详情见 `scripts/release-guide.md`。

### 5. 客户端自动感知（由 launch 链路接管）

| 客户端状态 | 行为 |
|---|---|
| 下次 `mitc-bluecode launch` | telemetry 并行返回 `update.available=true, latestVersion="<new-version>"` |
| Windows + 交互终端 | 弹 `检测到 mitc-bluecode <new-version>，是否立即升级？[y/N]` |
| mac/Linux | 打一行 info 提示，不阻塞；需用户手动 `mitc-bluecode env upgrade` |
| 用户按 Y | 后台跑 setup.exe → 替换 `{app}\registry\` → 内部跑 `init` → installer 看到新 spec → `npm install <pkg>@<new-version>` → manifest 更新 |
| 用户按 N | 写 `state.autoUpgrade.skipped = { version: "<new-version>", until: now+24h }`；24h 内不再问，但远端再发新版立即重问 |
| 用户运行 `auto-upgrade off` | launch 不弹 prompt；用户必须主动跑 `mitc-bluecode env upgrade` 才能升级 |

### 6. 推某个用户"立刻升"（不等 launch）

让用户跑：

```powershell
mitc-bluecode env upgrade
```

立即同步检查 + 下载 + 应用（包括新 registry + 新 pin）。

### 7. 灰度回滚（万一新 pin 有问题）

不走"客户端降级"——npm registry 标准做法是 **前进式回滚**：

1. mitc 改 `registry/managed-items.json` 把 pin 改回旧版本；
2. bump 版本号到 `1.4.11`（继续向前，不能复用已发布的版本号）；
3. 重新 publish。

客户端下次 launch 自动拉 `1.4.11`，pin 回退到旧版。所有用户最终对齐 mitc 团队的最新决策，不会出现"灰度卡死"。

## 常见 FAQ

### Q: 不升发行版能单独升 registry 吗？

不能。registry 是发行版的一部分（打进 `@mitc/mitc-bluecode-install` 这个 npm 包）。升 registry = 发新发行版。这是有意为之的强一致设计——避免"客户端 CLI 代码与 registry schema 失配"。

### Q: 客户端 `plugins status` 显示 `pinned-remote-newer` 是不是说必须升 pin？

不是。这只表示"远端 npm 有新版本"，mitc 团队可能有意识地维持旧版（兼容性、稳定性、灰度策略）。

### Q: 升 pin 之后用户磁盘上旧版本目录会留下吗？

会。`packages/<pkg>@<old-version>/` 在升级后会变成孤儿目录占磁盘，installer 当前不主动清理。如需治理，单独排期一个 cleanup task：升级时检测 manifest 里旧 spec 不再引用的 packages 目录，安全清掉。

### Q: 升 pin 跟 floating 自动升的区别？

| 维度 | pinned 升 pin | floating 自动升 |
|---|---|---|
| 触发方式 | mitc 团队发新 registry | 客户端 launch 时探测远端 |
| 全局一致性 | 强一致（所有用户同版本） | 弱一致（用户随时被远端 latest 拉动） |
| 升级时机 | 用户跑 setup / `env upgrade` | 用户跑 init/repair 或 launch 时被提示 |
| 用户决策权 | 间接（通过升级发行版决定） | 直接（launch prompt 可 y/N） |

### Q: 怎么把某个原本 pinned 的插件改成 floating？

把 `spec` 从 `<pkg>@<version>` 改成 `<pkg>` 或 `<pkg>@latest`，删掉 `source.version` 字段。下次 release 后客户端的下次 init/repair 会按 latest 处理。**注意**：一旦改成 floating，就放弃了"全用户同版本"的契约，请确认这是有意为之。

## Rationale

- **单一真理源**：所有 pin 决策在 `registry/managed-items.json` 这一个文件，避免分布式版本配置漂移。
- **发行版 = registry 强耦合**：从分发链路上保证"装这个 CLI 的人，看到的就是这个 pin"，杜绝客户端缓存过期问题。
- **前进式回滚**：把"回退到旧版"也变成"前进到新版本（其内容是回退）"，让灰度模型对称。
