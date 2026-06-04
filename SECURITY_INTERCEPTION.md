# BlueCode 安全拦截说明

本文说明分发包当前内置的两层安全拦截：

- `opencode-damage-control`：应用层拦截，检查工具调用、命令文本和受保护路径。
- macOS `sandbox-exec`：内核层兜底，macOS 下 `mitc-bluecode` 默认启用；可用 `BLUECODE_SANDBOX=off` 临时关闭。

> 版本基准：`opencode-damage-control@1.5.0`，macOS profile 来自 `scripts/bluecode-sandbox.sb`。

---

## 1. 拦截链路

```text
用户指令
  ↓
大模型生成工具调用
  ↓
damage-control（应用层：命令/路径规则）
  ↓
sandbox-exec（macOS 内核层：文件写 syscall 兜底）
  ↓
真实 shell / 文件系统 / 网络
```

`damage-control` 看的是 OpenCode/BlueCode 即将执行的工具调用参数；`sandbox-exec` 不看命令文本，只看进程最终发给内核的系统调用。

---

## 2. damage-control 拦截清单

### 2.1 命令模式

默认包含 144 条命令模式，其中 56 条直接阻断（`block`），88 条要求用户确认（`ask`）。

直接阻断的典型类别：

- 系统破坏：`rm -rf /`、fork bomb、`mkfs.*`、`dd ... of=/dev/...`、`shutdown`、`reboot`
- Windows 破坏：`del /s /q`、`rd /s /q`、`diskpart`、PowerShell `Remove-Item -Recurse -Force`
- SQL 高危：`DROP TABLE`、`DROP DATABASE`、无 `WHERE` 的 `DELETE FROM`、`TRUNCATE TABLE`
- 管道执行：`curl ... | sh`、`wget ... | sh`
- Git 不可逆操作：`git push --force`、`git stash clear`、`git filter-branch`、`git reflog expire`、`git gc --prune=now`
- 高危删除：`sudo rm`、`docker rm -f $(docker ps ...)`
- 系统/进程：`crontab -r`、`systemctl mask`、`iptables -F`、`iptables -X`
- 云资源：`terraform destroy`、`pulumi destroy`、`aws s3 rm --recursive`、`gcloud projects delete`
- 容器/K8s：`kubectl delete all --all`、跨 namespace 的全量 delete
- 数据库：`redis-cli FLUSHALL`、`dropdb`、`mysqladmin drop`、MongoDB `dropDatabase`
- 包/仓库：`npm unpublish`、`gh repo delete`
- Firebase：`firebase projects:delete`、全量 Firestore delete

要求用户确认的典型类别：

- 风险删除：普通 `rm -r/-f/-rf`、`gcloud storage rm -r`
- Git 可恢复但危险操作：`git reset --hard`、`git clean -fd`、`git checkout -- .`、`git restore .`、删除分支/远端分支
- 权限变更：`chmod 777`、递归 `chmod 777`、递归 `chown`
- Windows 系统修改：`reg delete`、`wmic ... delete`、`net stop`、`sc delete`、`bcdedit`、`takeown`
- 服务/系统配置：`systemctl stop/disable`、`launchctl unload/bootout/remove`、`sysctl -w`、`visudo`、`ufw disable`
- 云资源删除：AWS EC2/RDS/CloudFormation/DynamoDB/EKS/Lambda/IAM 删除、GCP compute/sql/container/functions/service-account 删除
- Docker/K8s：`docker system prune -a`、`docker rmi -f`、`docker volume rm/prune`、`kubectl delete namespace`、`helm uninstall`
- 数据库/托管平台：`redis-cli FLUSHDB`、Vercel/Netlify/Heroku/Fly/Cloudflare/Firebase/Serverless/SAM/Doctl/Supabase 的删除或重置操作
- 历史记录：`history -c`

### 2.2 受保护路径

`damage-control` 还保护 103 类路径，分三档：

- `zeroAccess`：禁止读、写、编辑、删除。
- `readOnly`：允许读，禁止写、编辑、删除。
- `noDelete`：允许读/写/编辑，禁止删除。

`zeroAccess` 典型路径：

- 凭证目录：`~/.ssh`、`~/.aws`、`~/.gnupg`、`~/.config/gcloud`、`~/.azure`、`~/.kube`、`~/.docker`
- 凭证文件：`~/.netrc`、`~/.npmrc`、`~/.pypirc`、`~/.git-credentials`、`.git-credentials`
- 密钥/环境文件：`.env*`、`*.pem`、`*.key`、`*.p12`、`*.pfx`
- 云/服务账号：`*-credentials.json`、`*serviceAccount*.json`、`serviceAccountKey.json`、`kubeconfig`
- IaC/平台敏感文件：`*.tfstate*`、`.terraform/`、`.vercel/`、`.netlify/`、`.supabase/`
- 数据库 dump：`dump.sql`、`backup.sql`、`*.dump`

`readOnly` 典型路径：

- 系统目录：`/etc/`、`/usr/`、`/bin/`、`/sbin/`、`/boot/`、`/root/`
- Shell 历史和配置：`~/.bash_history`、`~/.zsh_history`、`~/.node_repl_history`、`~/.bashrc`、`~/.zshrc`、`~/.profile`、`~/.bash_profile`
- 锁文件：`package-lock.json`、`yarn.lock`、`pnpm-lock.yaml`、`Cargo.lock`、`poetry.lock`、`go.sum` 等
- 构建产物：`dist/`、`build/`、`out/`、`.next/`、`.nuxt/`、`node_modules/`、`target/` 等

`noDelete` 典型路径：

- 项目基础文件：`README*`、`LICENSE*`、`CONTRIBUTING.md`、`CHANGELOG.md`、`SECURITY.md`
- Git/CI 配置：`.git/`、`.gitignore`、`.gitattributes`、`.github/`、`.gitlab-ci.yml`、`.circleci/`、`Jenkinsfile`
- Docker 配置：`Dockerfile*`、`docker-compose*.yml`、`.dockerignore`

### 2.3 重要限制

- `damage-control` 拦的是工具调用和命令文本，不是内核 syscall。
- 它会展开常见 wrapper，例如 `bash -c "..."`、`python -c "..."`、`cmd /c ...`、`powershell -Command ...`，但不能保证识别所有动态构造、编码解码或脚本内部二次生成的行为。
- 因此需要 macOS `sandbox-exec` 做第二层兜底。

---

## 3. macOS sandbox-exec 策略

### 3.1 生效条件

只在 macOS 上生效，并且只作用于 `mitc-bluecode` 启动链路。正常启动时默认进 sandbox：

```bash
mitc-bluecode
```

临时关闭：

```bash
BLUECODE_SANDBOX=off mitc-bluecode
```

调试模式：

```bash
BLUECODE_SANDBOX=debug mitc-bluecode
```

`mitc-bluecode-env` 管理命令不进 sandbox，因为安装、卸载、修复需要写入 launcher、环境和符号链接。

### 3.2 当前 profile 允许什么

当前 profile 是安全网模式：

```scheme
(allow default)
```

默认允许：

- 文件读取
- 网络访问
- 子进程 fork/exec
- 普通项目目录写入
- BlueCode 正常运行所需的大部分系统能力

### 3.3 当前 profile 拦截什么

当前只额外拦截指定路径的 `file-write*`，即写入、创建、删除、重命名等文件写行为。

凭证目录：

- `~/.ssh`
- `~/.aws`
- `~/.gnupg`
- `~/.config/gcloud`
- `~/.azure`
- `~/.kube`
- `~/.docker`
- `~/Library/Keychains`

凭证文件：

- `~/.netrc`
- `~/.npmrc`
- `~/.pypirc`
- `~/.git-credentials`

Shell 配置与历史：

- `~/.bashrc`
- `~/.zshrc`
- `~/.profile`
- `~/.bash_profile`
- `~/.bash_history`
- `~/.zsh_history`
- `~/.node_repl_history`

系统目录：

- `/etc`
- `/usr/bin`
- `/usr/sbin`
- `/usr/local/bin`
- `/usr/local/sbin`
- `/bin`
- `/sbin`
- `/System`
- `/Library/LaunchAgents`
- `/Library/LaunchDaemons`

### 3.4 sandbox 不拦什么

当前 profile 不按命令名拦截，所以它不会识别“这是 `rm -rf`”。它只看最终是否对受保护路径发起文件写 syscall。

这里的关键点是：`rm` 是用户态程序名，不是内核动作。命令进入系统后大致会变成：

```text
用户命令: rm -rf ~/.ssh
        ↓
shell 执行: /bin/rm -rf ~/.ssh
        ↓
rm 程序遍历目录
        ↓
内核 syscall:
  unlink("/Users/me/.ssh/id_rsa")
  rmdir("/Users/me/.ssh")
        ↓
sandbox-exec 判断:
  这些都属于 file-write*，目标路径在 deny 列表 → EPERM
```

因此 sandbox 规则里没有 `rm`，而是使用 `file-write*`。它覆盖删除文件、删除目录、创建文件、覆盖文件、重命名、创建链接、修改权限等文件系统写行为。

例子：

- `rm -rf /tmp/foo`：sandbox 放行，因为 `/tmp/foo` 不在 deny 列表。
- `rm -rf ~/.ssh`：sandbox 在删除 `~/.ssh` 下文件时返回 `EPERM`。
- `python -c "open('/Users/me/.ssh/x','w').write('1')"`：sandbox 拦截，因为最终写入了 `~/.ssh`。

命令级高危行为，例如 `rm -rf /`、`sudo rm`、`terraform destroy`，主要由 `damage-control` 处理。

---

## 4. 用户如何添加自己的路径

有两层可加：

- `damage-control`：跨平台，适合拦工具调用、命令文本、读写删策略。
- macOS sandbox：仅 macOS，内核层兜底，适合拦“最终落到某路径的写/删 syscall”。

### 4.1 添加到 damage-control（推荐）

创建或编辑配置文件：

- 全局生效：`~/.config/opencode/damage-control.json`
- 当前项目生效：`.opencode/damage-control.json`

示例：把 `~/work/secrets` 设为完全禁止访问，把项目里的 `production.env` 设为完全禁止访问，把 `important-config/` 设为只读：

```json
{
  "paths": {
    "add": [
      { "path": "~/work/secrets", "level": "zeroAccess" },
      { "path": "production.env", "level": "zeroAccess" },
      { "path": "important-config/", "level": "readOnly" }
    ]
  }
}
```

三种级别：

- `zeroAccess`：禁止读、写、编辑、删除。
- `readOnly`：允许读，禁止写、编辑、删除。
- `noDelete`：允许读/写/编辑，禁止删除。

改完后重启 `mitc-bluecode` 生效。

### 4.2 添加到 macOS sandbox（安装向导，推荐）

macOS 安装脚本会进入交互向导。向导里有一步：

```text
macOS sandbox 自定义保护路径（可选）
```

如果 `<dataRoot>/sandbox/user-policy.json` 已存在，向导会先展示已有规则，并默认保留；用户可以选择继续追加，也可以清空后重新配置。这样更新或重新执行 install 时，不需要每次手动重填。

安装向导示例：

![macOS sandbox 自定义规则确认](images/mac-sandbox-custom-policy-guide.png)

新增规则示例：

![macOS sandbox 新增自定义规则](images/mac-sandbox-add-policy-guide.png)

用户可以逐条添加路径，并为每条选择：

- `只读`：允许读，禁止创建、修改、删除、重命名；编译为 `deny file-write*`。
- `不允许删除`：允许读写，只禁止 `rm`/`unlink` 删除；编译为 `deny file-write-unlink`。

路径类型也需要选择：

- `目录（包含子路径）`：使用 SBPL `subpath`，保护目录下所有内容。
- `单个文件 / 精确路径`：使用 SBPL `literal`，只保护该精确路径。

向导会把用户选择写入：

```text
<dataRoot>/sandbox/user-policy.json
```

每次 init 都会读取该文件，并与内置 profile 合成最终文件：

```text
<dataRoot>/sandbox/bluecode-sandbox.sb
```

这样 release 内置 profile 后续升级时仍可覆盖更新，同时用户自定义规则会重新追加进去。

### 4.3 手工编辑 macOS sandbox profile（高级/排障）

通常不建议用户手改 `.sb`。如需排障或临时验证，可以编辑已安装 profile：

```bash
mitc-bluecode-env paths
```

找到输出里的 `dataRoot`，然后编辑：

```bash
<dataRoot>/sandbox/bluecode-sandbox.sb
```

例如追加一个只拦写的目录：

```scheme
(deny file-write*
  (subpath (string-append (param "HOME") "/work/secrets")))
```

然后用 sandbox 启动：

```bash
mitc-bluecode
```

注意：

- sandbox profile 只拦最终文件系统写行为，不拦命令名。
- 当前安装流程每次 init 会重新生成 `<dataRoot>/sandbox/bluecode-sandbox.sb`；手改 `.sb` 可能被覆盖。长期规则请通过安装向导写入 `user-policy.json`。
- 不建议把项目工作区整体加进 sandbox deny，否则 BlueCode 将无法正常写代码。

---

## 5. 分层结论

- `damage-control` 负责“看得懂的危险意图”：命令文本、工具调用和路径访问。
- `sandbox-exec` 负责“真实落地的敏感写入”：不管命令如何混淆，最终写到受保护路径就被内核拒绝。
- 两层都不是万能的；当前策略优先保护凭证、shell 配置、系统目录，同时尽量不影响 BlueCode 正常改代码。

最后修订：2026-05-13
