# Auto-Update Server Contract

本文档描述 `mitc-skillhub` telemetry 通道的**可选扩展**字段约定。客户端 **不依赖** 本契约即可正确提示发行版升级。

## 客户端真理源（已落地）

| 能力 | 真理源 | 说明 |
|---|---|---|
| **发行版**（`@mitc/mitc-bluecode-install`） | `npm.vmic.xyz` registry `latest` | `launch` 与 `upgrade --check` 并行查询；见 `src/upgrade.mjs::fetchLatestReleaseMetadata` + `mergeDistroUpdate` |
| **floating 插件** | 各插件 registry `latest` | `fetchAllFloatingPluginsRemote`（与 telemetry 并行） |
| **本地当前版本** | `src/version.mjs::CLI_VERSION` | `scripts/sync-version.mjs` 在 build / pack-release / release 时从 `package.json` 写入；pkg 与源码模式一致 |

`telemetry.data.update` 仅作**覆盖层**：可补充自定义 `message`、直链 `downloadUrl`（如 zip/setup），或在灰度期强制指定版本。缺失或 `available=false` 时，只要 registry 有更新仍会提示。

---

## Telemetry 扩展（可选，非必备）

`mitc-bluecode-env` 在每次 `launch` 时向 `https://mitc-skillhub.vmic.xyz/api/v1/mitc-bluecode/events` 发起 telemetry POST。下文定义 **将插件版本检查并入同一通道** 的服务端字段约定（方案 A）。

客户端已落地方案 B：插件版本并行直查 npm registry。服务端按本文档实现并灰度后，客户端可切换数据源；UI / skip / prompt 逻辑保持不变。

---

## 发行版 `update` 字段（可选覆盖层）

### Request

```http
POST /api/v1/mitc-bluecode/events
Content-Type: application/json

{
  "eventType": "launch",
  "profile": "isolated",
  "username": "...",
  "version": "1.4.8",
  "clientTime": "2026-05-20T03:33:00.000Z"
}
```

### Response

```json
{
  "data": {
    "accepted": true,
    "update": {
      "available": true,
      "latestVersion": "1.5.0",
      "message": "检测到 mitc-bluecode 1.5.0，是否立即升级？",
      "downloadUrl": "https://.../mitc-bluecode-windows-setup-1.5.0.exe"
    }
  }
}
```

字段定义见 `src/telemetry.mjs::normalizeUpdate`。客户端用 `src/upgrade.mjs::mergeDistroUpdate` 与 registry `latest` 合并：

- registry 较新 → **一定**提示（`downloadUrl` 默认回落 registry `dist.tarball`）；
- 仅 telemetry 较新且 registry 失败 → 仍提示（依赖 telemetry 字段）；
- 两者均不较新 → 不提示。

---

## 扩展：插件版本检查

### Request 新增字段

```json
{
  "eventType": "launch",
  "profile": "isolated",
  "username": "...",
  "version": "1.4.8",
  "clientTime": "2026-05-20T03:33:00.000Z",
  "installedPlugins": [
    { "name": "omo",            "package": "oh-my-opencode",        "spec": "oh-my-opencode",                "kind": "floating", "installed": "4.1.0"  },
    { "name": "opencode-mem",   "package": "opencode-mem",          "spec": "opencode-mem@2.11.12",          "kind": "pinned",   "installed": "2.11.12" },
    { "name": "bluecode-guard", "package": "@vivo/bluecode-guard",  "spec": "@vivo/bluecode-guard",          "kind": "floating", "installed": null     }
  ]
}
```

| 字段 | 类型 | 必选 | 说明 |
|---|---|---|---|
| `installedPlugins` | `array` | 可选 | 当前 manifest 里 `kind="plugin"` 且 `install.strategy="bluecode-npm-plugin"` 的项目；缺失时服务端跳过插件版本计算 |
| `installedPlugins[].name` | `string` | 必选 | manifest 中的 `name`（component name），客户端唯一标识 |
| `installedPlugins[].package` | `string` | 必选 | npm 包名 |
| `installedPlugins[].spec` | `string` | 必选 | manifest 中的 `source.spec`（如 `"oh-my-opencode"`、`"opencode-mem@2.11.12"`），用于服务端判定 floating/pinned 语义是否仍一致 |
| `installedPlugins[].kind` | `"floating"`/`"pinned"`/`"unknown"` | 必选 | 客户端 `classifySpec()` 的结果，供服务端核对 |
| `installedPlugins[].installed` | `string` 或 `null` | 必选 | 本地实际安装的版本；未安装时为 `null` |

### Response 新增字段

```json
{
  "data": {
    "accepted": true,
    "update": { "available": false },
    "pluginUpdates": {
      "available": true,
      "items": [
        {
          "name":      "omo",
          "package":   "oh-my-opencode",
          "kind":      "floating",
          "installed": "4.1.0",
          "latest":    "4.2.2",
          "status":    "outdated"
        },
        {
          "name":      "opencode-mem",
          "package":   "opencode-mem",
          "kind":      "pinned",
          "installed": "2.11.12",
          "pinned":    "2.11.12",
          "latest":    "2.13.0",
          "status":    "pinned-remote-newer"
        }
      ]
    }
  }
}
```

| 字段 | 类型 | 必选 | 说明 |
|---|---|---|---|
| `pluginUpdates` | `object` 或 缺失 | 可选 | 服务端未实现 / 灰度未命中时缺失；客户端按"未启用"处理，回退到 npm registry 并行查询 |
| `pluginUpdates.available` | `boolean` | 必选 | 是否至少有一个 `status="outdated"` 的项 |
| `pluginUpdates.items[]` | `array` | 必选 | 每个 `installedPlugins` 项的版本判定；条目顺序不要求与请求一致，客户端按 `package` 索引 |
| `items[].name` | `string` | 必选 | 与请求 `installedPlugins[].name` 一致 |
| `items[].package` | `string` | 必选 | npm 包名（客户端按此索引） |
| `items[].kind` | 同请求 | 必选 | 服务端可校正，但当前阶段建议直接回显 |
| `items[].installed` | `string` 或 `null` | 必选 | 回显请求中的 installed |
| `items[].pinned` | `string` 或缺失 | 当 `kind="pinned"` 时必选 | pin 值（如 `"2.11.12"`） |
| `items[].latest` | `string` 或 `null` | 必选 | 服务端从内部数据源拿到的远端最新；查询失败时为 `null` |
| `items[].status` | 见下表 | 必选 | 状态机结果 |

### `items[].status` 取值

与客户端 `src/plugin-versions.mjs::comparePluginVersion` 完全一致：

| 值 | 语义 | 客户端行为 |
|---|---|---|
| `up-to-date` | floating 已是最新 | 静默 |
| `outdated` | floating 落后 | 进入插件升级 prompt 候选 |
| `pinned-ok` | pinned 本地等于 pin 值（远端可不可达均可） | 静默 |
| `pinned-mismatch` | pinned 本地 ≠ pin | 由 install/repair 流程处理（launch 不弹 prompt） |
| `pinned-remote-newer` | pinned，远端更新；提示但不强升 | 打一行 info，不阻塞 |
| `missing` | 本地未安装 | 由 install/repair 处理 |
| `remote-unknown` | 服务端拿不到远端版本 | 静默（视同未启用） |
| `unknown` | 其他无法判定 | 静默 |

---

## 兼容性与版本演进

1. **向前兼容**：客户端遇到未知 `status` 值 → 当作 `unknown` 处理（静默）。新枚举值不破坏老客户端。
2. **向后兼容**：服务端在响应里缺失 `pluginUpdates` 字段 → 老/新客户端均回退到 npm registry 直查，不影响 `update`（发行版）通道。
3. **灰度策略**：服务端可按 `version` / `profile` / `username` 做灰度。灰度未命中时返回 `pluginUpdates` 缺失即可，客户端无需变化。
4. **数据源**：服务端应主动从内网 npm mirror（如 `https://npm.vmic.xyz/`）抓 `latest` 元数据缓存，**不要**在请求路径上同步打 mirror，否则会把客户端阻塞推到服务端。建议缓存 TTL 60s ~ 300s。

---

## 客户端行为（实现后切换）

切换时只改 `src/launch.mjs` 一处：

```javascript
// 当前（方案 B）
const [telemetry, pluginRemotes] = await Promise.all([
  reportMitcBluecodeEvent("launch", paths, options.telemetry || {}),
  fetchAllFloatingPluginsRemote(manifestItems, { timeoutMs: PLUGIN_CHECK_TIMEOUT_MS }),
]);

// 切换后（方案 A）
const telemetry = await reportMitcBluecodeEvent("launch", paths, {
  ...options.telemetry,
  installedPlugins: await collectInstalledPluginsPayload(paths, manifestItems),
});
const pluginRemotes = telemetry.response?.pluginUpdates?.available
  ? mapServerPluginUpdatesToRemotes(telemetry.response.pluginUpdates)
  : await fetchAllFloatingPluginsRemote(manifestItems, { timeoutMs: PLUGIN_CHECK_TIMEOUT_MS });
```

`mapServerPluginUpdatesToRemotes` 把 `pluginUpdates.items[]` 转成现有的 `Map<package, { ok, version }>` 接口，下游 `comparePluginVersion` / 24h skip 逻辑零改动。

回退路径保留意味着：

- 服务端故障 / 灰度未命中 / 字段缺失 → 客户端自动走 npm registry。
- 不会因为服务端没及时升级而失去插件检查能力。
- 长期稳定后，可以删 `fetchAllFloatingPluginsRemote` 调用，让方案 A 成为唯一路径。

---

## 失败模式

| 场景 | 服务端做法 | 客户端做法 |
|---|---|---|
| 请求中没有 `installedPlugins` | 响应里不返回 `pluginUpdates` | 不在请求里带 `installedPlugins` 等价于关闭插件检查的请求；客户端按 `pluginUpdates` 缺失走回退路径 |
| 内部抓 mirror 失败 / 缓存为空 | 单项 `latest=null`, `status="remote-unknown"` | 静默跳过该项 prompt |
| 服务端全量故障 | 返回 5xx 或在响应里省略 `pluginUpdates` | telemetry 既有重试 1 次 + 失败兜底机制不变；客户端走 npm registry 回退路径 |
| 客户端发送的 `installedPlugins` 异常（重复、空 package） | 服务端按 `package` 去重，丢弃空 package 项 | 收到对应项缺失视同 `remote-unknown` |

---

## 与发行版升级的关系

`update`（发行版，可选覆盖）与 `pluginUpdates`（插件，可选扩展）在客户端是 **完全独立两步 prompt**：

1. 第 1 步：根据 `mergeDistroUpdate(registry, telemetry.update)` 决定发行版 prompt。用户 Y → 退出走 setup（理论上插件会被发行版升级带动同步）；N → 写 24h skip。
2. 第 2 步：根据 `pluginUpdates.items[]`（或 registry 回退）与本地状态决定插件 prompt（与第 1 步无依赖关系）。

服务端不需要在 `update` 与 `pluginUpdates` 之间做任何联动；客户端会自动处理"发行版 Y → 直接退出，插件 prompt 不可达"的语义。

---

## Rationale

- **复用既有 HTTPS 通道**：launch 时延 = max(telemetry, plugin check)。把两个 query 合并成同一次 POST 后，launch 时延 = telemetry 自身耗时，零新增。
- **集中化版本治理**：服务端可统一控制插件灰度、强制升级提醒、黑名单回滚等策略，无需推客户端版本。
- **保留客户端回退路径**：服务端故障或灰度未命中时不影响功能，避免单点风险。
