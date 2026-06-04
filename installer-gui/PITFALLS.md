# Installer 踩坑沉淀（GUI Pascal Script + 跨平台打包发布链路）

> 维护边界：本文档收录 installer 发布链路上已经踩实过的坑——既包括 `installer-gui/BluecodeEnv.iss` 这层 Inno Pascal Script，也包括从 git 仓库到 release zip 再到 Mac/Windows 终端用户的打包/分发环节。每条坑都有具体版本与现象关键词，便于在 `init-*.log` / GitHub issue / 用户反馈截图里反查。猜测性、未实测的风险点不写，避免文档变成猜想合集。

## 索引

- [#1: `Pos(SubStr, Str)` 对含中文 wide String 返回 CP_936 字节位置，与 `Copy/Delete` 的 wide-char 语义错位](#pitfall-1-possubstr-str-对含中文-wide-string-返回-cp_936-字节位置)
- [#2: `TStringList.SaveToFile` 默认按系统 ANSI 写出，跨进程消费时中文变 U+FFFD](#pitfall-2-tstringlistsavetofile-默认按系统-ansi-写出)
- [#3: Windows git `core.autocrlf=true` + 无 `.gitattributes` 把 Unix 脚本污染成 CRLF，Mac kernel 解析 shebang 失败](#pitfall-3-windows-git-coreautocrlftrue--无-gitattributes-把-unix-脚本污染成-crlf)

---

## Pitfall #1: `Pos(SubStr, Str)` 对含中文 wide String 返回 CP_936 字节位置

### 症状

GUI「导入本地已有 MCP servers」页上，含中文的 MCP 名字显示尾巴会粘上源 JSON 路径的前缀字符。多个真实样本：

| JSON 里真实 key | GUI 实际显示 | 多出来的字符 |
| --- | --- | --- |
| `cobra_我_mcp1`（1 个中文字） | `cobra_我_mcp1\t（mcp）` | 1 个 tab |
| `cobra用例mcp2`（2 个连续中文字） | `cobra用例mcp2C（mcp）` | tab + `C` |
| `cobra用例简化mcp`（4 个连续中文字） | `cobra用例简化mcpC:\（mcp）` | tab + `C:\` |

规律：**多出来的 ASCII 字符数 = 名字里连续非 ASCII 字符数**，多出来的内容恰好是源 JSON 绝对路径（`C:\Users\...\bluecode.json`）的前 N 个字符。

### 根因

Inno Pascal Script 在 Unicode iss 里，`Pos(SubStr, Str)` 对含 BMP 非 ASCII 字符（中日韩等）的 `String` 会按**系统 ANSI 代码页**（中文 Windows 上是 CP_936）做字节扫描后返回字节位置，而 `Copy/Delete` 是 wide-char 位置语义：

- 每个中文字在 CP_936 是 **2 字节**、在 UTF-16 是 **1 个 wide char**
- 每多一个 2-byte ANSI 字（典型中文）在命中位之前，`Pos` 返回值就比真实 wide-char 位置 **+1**
- `Copy(S, 1, Pos - 1)` / `Delete(S, 1, Pos)` 按 wide-char 算 → 多吞 N 个 wide char，其中后面 N 个就是下一字段的前 N 个字符

实测数据（来自 v1.4.3 真实安装日志，下文「历史案例」节）：

| 真实 wide 位置 | `Pos(#9, S)` 返回 | 偏差 | 名字中文字数 |
| --- | --- | --- | --- |
| 13 | 14 | +1 | 1 |
| 12 | 14 | +2 | 2 |
| 13 | 17 | +4 | 4 |

### 触发条件三件套

必须同时满足：

1. 目标串可能含 BMP 非 ASCII 字符（中日韩、希腊、俄文、emoji 中的 BMP 子集等）
2. 搜索内容是 ASCII 单字符或短 ASCII 子串
3. 返回的位置被用于 `Copy` / `Delete` / 切串运算

### 不会触发的场景（避免过度修复）

- `Pos(X, S) = 1`：前缀判定。命中位置 1 没有前导字符，CP_936 字节位 == wide-char 位，结论一致
- `Pos(X, S) > 0`：仅做存在性判断。即使返回字节位置错位，"找到 / 没找到"的二元结论不变
- 目标串结构上保证只含 ASCII（如 CLI 参数 `/CONFIGDIR=…`、stepId 如 `init.node`、npm 包名）：字节位 == wide-char 位，无影响

### 解决方案

在 `BluecodeEnv.iss` 里已加入两个 wide-char 安全的 helper，**任何在可能含中文的串上找位置并切串的场景必须用它们替代 `Pos`**：

```pascal
function FindWideChar(const Ch: Char; const S: String; StartPos: Integer): Integer;
function FindWideSubstr(const Sub, S: String; StartPos: Integer): Integer;
```

两者都按 wide-char 一字一字扫描，返回 wide-char 位置（1-indexed），未命中返回 0。可直接代入 `Copy(S, 1, P - 1)` / `Delete(S, 1, P)`。

定义位于 `PopField` 函数上方，紧挨函数顶部有详细 Pascal 内注释。

### 历史案例

- **v1.4.3 cobra MCP 显示与导入失败**：用户在 `~/.config/bluecode/bluecode.json` 配置了 `cobra用例简化mcp` 等 MCP，GUI 显示成 `cobra用例简化mcpC:\（mcp）`，且安装完成后该 MCP 在 `bluecode.json` 里查不到；root cause 是 `PopField` 的 `Pos(#9, Value)` 在含中文 entry 上返回 CP_936 字节位置，污染了 Name 字段，下游 `mergeBluecodeConfig` 按污染后的 key 在源 JSON 里 lookup miss 后被静默丢弃。同问题影响所有 Skill / Agent / Plugin 名含中文的导入场景，只是当时只观察到 MCP。
- **关键日志关键词**：`mcp.json name=cobra` 后接乱码字符、`action=skipped`、`reason="cannot parse source config"`

### 审计 checklist

加新代码或评审 PR 时按以下规则筛 `Pos(`：

```bash
# 全文找所有 Pos 调用
rg '\bPos\s*\(' installer-gui/BluecodeEnv.iss
```

对每条命中判定：

1. 返回值有没有被 **直接或间接** 用于 `Copy` / `Delete` / 数值运算？
   - **否**（只做 `= 1` 或 `> 0`）→ 安全，保留
   - **是** → 进入第 2 步
2. 目标串理论上有没有可能含 BMP 非 ASCII 字符？
   - **不可能**（CLI 参数 / npm 包名 / 自己写出的 ASCII-only JSON 等）→ 安全，建议在代码注释里写明"ASCII-only 串，Pos 安全"
   - **可能** → **必须改成 `FindWideChar` / `FindWideSubstr`**，并在代码注释里指向本文档 Pitfall #1

---

## Pitfall #2: `TStringList.SaveToFile` 默认按系统 ANSI 写出

### 症状

GUI 走完导入页生成 `mitc-bluecode-import-manifest.tsv`，CLI 端 `src/import-existing.mjs` 按 UTF-8 读这个 manifest 时，含中文的 MCP / Skill / Agent 名变成 `U+FFFD` 替换符。`collectConfigMcp` / `collectConfigAgent` 拿着 U+FFFD 的 key 去源 `bluecode.json` 里 lookup 必然 miss，对应条目被**静默丢弃**——没有任何报错，用户感知是「装完发现这个 MCP 没进 bluecode.json」。

### 根因

- Inno Pascal Script 的 `TStringList.SaveToFile(Path)` 默认按 `CP_ACP`（系统 ANSI 代码页）写出
- 中文 Windows 上 `CP_ACP = CP_936`，每个中文字写成 2 字节 GBK
- CLI 端 `fs.readFile(path, "utf8")` 按 UTF-8 解码 GBK 字节流，多字节序列对不上 UTF-8 规则 → 整段中文区被替换成 U+FFFD
- **额外坑**：BOM。`SaveStringsToUTF8File` 带 BOM 时，文件首行会带 `U+FEFF` 前缀，`String#trim()` 不剥它，下游对首行做 `=== "ENABLED"` 这类相等比对会假性失败（这是另一个独立的伪 bug 来源）

### 触发条件

凡是同时满足下面两条就一定踩：

1. 文件里有 BMP 非 ASCII 字符（中文 MCP 名、中文 skill tag、中文用户路径等）
2. 文件由 **Inno 安装器写出**、由 **Node / PowerShell / Python 等外部进程读取**（跨进程 = 跨编码解释器，必须显式约定 UTF-8）

### 不会触发的场景

- 文件只由 Inno 自己读回（`LoadStringFromFile` 也按 byte 读，再 `Utf8AnsiToString` 解 → 但只有 GUI 内部往返才闭环，跨进程不算）
- 文件内容结构上保证只有 ASCII（如纯路径白名单且确认无中文用户名）

### 解决方案

跨进程消费的文件统一用 `SaveStringsToUTF8FileWithoutBOM`（Inno Setup 自带，已在 `SaveImportManifest` 用上）：

```pascal
SetArrayLength(ManifestArr, Lines.Count);
for I := 0 to Lines.Count - 1 do
  ManifestArr[I] := Lines[I];
SaveStringsToUTF8FileWithoutBOM(ManifestPath, ManifestArr, False);
```

**严格用 `WithoutBOM` 版本**，不要用带 BOM 的 `SaveStringsToUTF8File`，原因见上方"额外坑"。

### 历史案例

- **v1.4.2 cobra MCP 导入静默失败**：与 Pitfall #1 同一次安装暴露。manifest 走 ANSI 写出后，CLI 把 `cobra用例简化mcp` 读成 U+FFFD 串，去源 JSON lookup miss，最终 `bluecode.json` 里没有这个 MCP；用户感知"装成功了但 MCP 不见了"。
- **关键日志关键词**：`init-*.log` 里能看到 `cobramcp` 这类乱码字符 + `action=skipped reason="cannot parse source config"`

### 审计 checklist

```bash
# 找所有可能的 SaveToFile 路径
rg 'SaveToFile\s*\(' installer-gui/BluecodeEnv.iss
rg '\.SaveToFile\b' installer-gui/
```

对每条命中判定：

1. 这个文件是不是要被 **Inno 之外的进程**（Node CLI、PowerShell 脚本、外部工具）读取？
   - **否**（只是 Inno 内部 round-trip 或人肉打开看一眼）→ 可以保留默认
   - **是** → **必须改成 `SaveStringsToUTF8FileWithoutBOM`**，并在代码注释里指向本文档 Pitfall #2
2. 该 helper 接受的是 `TArrayOfString`（不是 `TStringList`），需要先把 `TStringList` 转成数组，照搬 `SaveImportManifest` 的模板即可

---

## Pitfall #3: Windows git `core.autocrlf=true` + 无 `.gitattributes` 把 Unix 脚本污染成 CRLF

### 症状

Mac 用户拿到 `mitc-bluecode-mac-install-1.4.4.sh`，按文档 `sh mitc-bluecode-mac-install-1.4.4.sh` 启动，立刻报：

```
env: sh\r: No such file or directory
mitc-bluecode-mac-install-1.4.4.sh: line 2: $'\r': command not found
mitc-bluecode-mac-install-1.4.4.sh: line 3: : invalid option
```

bash/sh 把脚本里的 `\r\n` 当成行末 `\r` + 行首 `\n` 处理，导致：

1. 第一行 shebang `#!/usr/bin/env sh\r` 让 kernel 去找名叫 `sh\r` 的解释器 → `No such file or directory`
2. 每行结尾的 `\r` 变成参数 / 命令的一部分 → `$'\r': command not found`
3. 带 `set -o pipefail\r` 这种语句直接 `invalid option`

同一份 `.sh` 在 Windows 开发机 cat 看是"正常的"，只有跨平台跑才暴露。

### 根因

四个条件叠加的链式 bug：

1. **Windows git 默认 `core.autocrlf=true`**：checkout 时把仓库里的 LF 自动转 CRLF 写入工作区，add 时再 CRLF→LF 存回。理论上来回闭环没问题，但前提是"仓库里存的是 LF"。
2. **仓库没有 `.gitattributes`**：没有强约束哪些文件该用什么行尾，git 完全交给 `core.autocrlf` 自动判断，对 `.sh / .py / .sb / bin/*.mjs` 这种本该恒定 LF 的文件也按 Windows 习惯转 CRLF 到工作区。
3. **`pack-release.cmd` 直接 copy 工作区**：不做行尾后处理，工作区是 CRLF 就原样塞进 release zip。
4. **Mac kernel 严格按 POSIX 解析 shebang**：`#!/usr/bin/env sh\r` 里的 `\r` 属于解释器名的一部分，不会被忽略。

链路：Windows 开发机 checkout → 工作区 `.sh` 是 CRLF → `pack-release.cmd` 拷进 zip → Mac 用户解压 → `sh` 报错。

### 触发条件

必须同时满足：

1. 开发/打包机是 Windows，且 `core.autocrlf=true`（Windows git 安装时默认）
2. 仓库内有给 Unix 跑的脚本（`.sh / .sb / .py`，或 npm 全局 bin 的带 shebang `.mjs`）
3. 仓库根没有 `.gitattributes` 显式约束这些文件的 `eol`
4. 打包链路（`pack-release.cmd` / `release.ps1` / CI）直接拷贝工作区，不做行尾归一化
5. 产物分发给 Mac/Linux 用户使用

### 不会触发的场景

- 全员在 Mac/Linux 上 git clone：`core.autocrlf` 默认 `input`，checkout 不会引入 CRLF
- 仓库内只有 Windows 用的脚本（`.bat / .cmd / .ps1`），CRLF 反而是它们想要的
- 打包链路后处理过（如 `dos2unix`、`unix2dos`、`git archive`），但这只是补丁层防御，根因没修

### 解决方案

根治在仓库层面，**用 `.gitattributes` 把"哪些文件必须哪种行尾"声明清楚**，让 git 不再依赖 `core.autocrlf` 的全局策略猜测：

```gitattributes
# 默认让 git 自动判定文本/二进制
* text=auto

# Unix-only：强制 LF，CRLF 会让 Mac/Linux kernel/解释器报错
*.sh       text eol=lf
*.sb       text eol=lf
*.py       text eol=lf
bin/*.mjs  text eol=lf

# Windows-only：强制 CRLF，Inno Setup / cmd.exe / PowerShell 在 LF 下行为不一致
*.bat      text eol=crlf
*.cmd      text eol=crlf
*.ps1      text eol=crlf
*.iss      text eol=crlf

# 二进制白名单：禁止任何行尾转换
*.exe *.dll *.png *.jpg *.gif *.ico *.icns *.zip *.gz binary
```

写完后必须执行 `git add --renormalize .` 让 index 跟新规则一致并 commit。

### 隐藏陷阱：`git add --renormalize .` 会反向污染工作区

`git add --renormalize .` 不只动 index，它**会按新规则把工作区的内容也重写一遍**。当某些 Windows-only 文件（`.iss / .cmd / .ps1`）此前正好带 pending 改动、且工作区行尾恰好是"git 觉得需要 renormalize 的反方向"，就会被一并刷成 attribute 规则的反向行尾（在我们 case 里被刷成 LF），导致 Inno Setup 编译报奇怪错误。

应对：renormalize 后必须立刻审计磁盘行尾，对应该是 CRLF 但被刷成 LF 的文件做 in-place 回转：

```powershell
# 自审脚本：列出所有"应是 CRLF 但磁盘上只有 LF"的 Windows 文件
node -e "
const fs=require('fs');
const ps=require('child_process').execSync('git ls-files').toString().split('\n').filter(Boolean);
for(const p of ps){
  if(!/\.(iss|cmd|bat|ps1)$/.test(p)) continue;
  const buf=fs.readFileSync(p);
  let crlf=0,lf=0;
  for(let i=0;i<buf.length;i++){
    if(buf[i]===0x0d&&buf[i+1]===0x0a){crlf++;i++}
    else if(buf[i]===0x0a) lf++;
  }
  if(lf>0&&crlf===0) console.log('NEEDS_CRLF:',p);
}
"
```

### 历史案例

- **v1.4.4 mitc-bluecode-mac-install-1.4.4.sh 全员开不了**：用户在 Mac 上 `sh mitc-bluecode-mac-install-1.4.4.sh` 报 `env: sh\r: No such file or directory`。`git ls-files --eol scripts/mac_install.sh` 显示 `w/crlf attr=`（无任何 attribute），证实是 `core.autocrlf=true` 在 checkout 时把 LF 转成了 CRLF，pack-release 直接拷工作区把 CRLF 带进了 release zip。修复方式：新建 `.gitattributes` + `git add --renormalize .` + 手动审计被反向污染的 Windows 文件（修复时 `BluecodeEnv.iss / build.cmd / apply-preinstall-defaults.ps1` 三个文件被 renormalize 刷成 LF，需要 in-place 回转 CRLF）。
- **关键反馈关键词**：用户截图里出现 `sh\r: No such file or directory` / `$'\r': command not found` / `invalid option`

### 审计 checklist

加新打包流程 / 新跨平台脚本前必查：

1. **新增 Unix 脚本（`.sh / .sb / .py` 或带 shebang 的 `bin/*.mjs`）时**：确认 `.gitattributes` 里已有覆盖该路径的 `eol=lf` 规则，否则补一条
2. **新增 Windows-only 脚本时**：确认 `.gitattributes` 里已有 `eol=crlf` 规则，否则补一条
3. **release zip 出包后抽样验证**：

   ```powershell
   # 解压 release zip 后查关键 Unix 脚本是否还是 LF
   node -e "const buf=require('fs').readFileSync('mitc-bluecode-mac-install-X.Y.Z.sh');console.log('CRLF count:', (buf.toString().match(/\r\n/g)||[]).length);"
   # 期望输出: CRLF count: 0
   ```

4. **CI 接入后**：在 release 流水线里加一步 "检查 zip 内 `*.sh` 行尾"，CRLF count > 0 直接 fail

### 防御层（已被显式拒绝的方案）

曾考虑在 `pack-release.cmd` 里加 `dos2unix` 后处理作为防御层，但**项目决策不做**，原因：

- 单一真相源原则：`.gitattributes` 已经是行尾的权威声明，再加一层会让"为什么这个文件是 LF"出现两个矛盾的可能解释
- pack-release.cmd 是给人快速跑的脚本，每加一层后处理就多一个失败点
- 真要兜底应该是在 CI 里加 verify 步骤（见上方 checklist 第 4 条），而不是在打包里再做转换

记录这个决策是为了避免后人"看着 `.gitattributes` 还不够保险"重新提议加 dos2unix 时再走一遍同样的讨论。

---

## 追加新坑的格式

未来踩到新坑，请按下面的七段模板追加，保持本文档可扫描、可检索：

```
## Pitfall #N: <一句话标题>
### 症状
### 根因
### 触发条件
### 不会触发的场景
### 解决方案
### 历史案例
### 审计 checklist
```

要求：

- 必须有具体版本号 + 日志关键词，便于反查
- 不写未实际踩到的猜测性风险
- "解决方案"必须指向 `BluecodeEnv.iss` 里已存在的具体函数 / 既有 helper，不要写"考虑用 X"这种开放式建议
