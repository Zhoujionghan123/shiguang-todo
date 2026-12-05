# 拾光待办 Docker 部署指南

适用版本：0.3.0。本文以 Linux 服务器为主，补充 Windows 本机部署步骤。

> 默认配置只在服务器本机发布应用端口，电脑通过 SSH 隧道访问。需要局域网 HTTP、HTTPS 或反向代理直接访问时，按 [远程访问指南](remote-access.md) 配置 `APP_BIND`、`ALLOWED_HOSTS`、`TRUST_PROXY` 或 HTTPS 叠加文件。任何情况下都不要开放 3306 端口，也不要关闭 Host 与来源校验。
>
> 截至 2026-12-04，GitHub main 缺少 Docker 构建必需的 `package-lock.json`。在锁文件补齐前，请使用下文的完整本地源码上传方案，不要直接克隆后构建。本指南已核对项目配置，但尚未完成真实 Docker 引擎上的部署验收。

## 1. 部署方式与准备条件

部署后包含两个服务：

| 服务 | 用途 | 数据与端口 |
| --- | --- | --- |
| `app` | 网页与 API，本地构建镜像 `shiguang-todo:0.3.0` | 默认宿主机 `127.0.0.1:3001`，可按需改为局域网或 HTTPS |
| `mysql` | MySQL 8.4 数据库 | `mysql_data` 命名卷，不发布宿主机端口 |

电脑访问服务器的路径：

```text
浏览器 / 桌面客户端 → 电脑 127.0.0.1:3002 → SSH 加密隧道
→ 服务器 127.0.0.1:3001 → app → mysql
```

准备条件：

- 已安装并运行 Docker Engine 28+，Docker Compose v2.20+；Windows 可使用支持 Linux 容器的 Docker Desktop。
- 建议至少 2 核 CPU、4 GB 内存及 10 GB 可用磁盘，另为数据、镜像和备份留空间。这是起步建议，不是经过压测的最低配置。
- 当前账户有 Docker 操作权限。Docker 权限接近宿主机管理员权限，不要为了部署随意放宽权限。
- 首次构建能访问 Node、MySQL 基础镜像及 npm 依赖源；宿主机不需要另装 Node.js 或 MySQL。
- 远程服务器已提供 SSH 登录，电脑具备 SSH 客户端；只使用已有的 SSH 访问规则。

在服务器检查：

```bash
docker --version
docker compose version
docker info
```

若未安装 Docker，先按服务器发行版安装 Docker Engine 和 Compose 插件。不要在不了解影响时运行来源不明的一键安装脚本，或停止已有业务容器。

## 2. 获取完整源码

### 方案 A：上传本机源码（当前推荐）

在 Windows 电脑的 Git Bash 中操作，将 `SERVER_USER` 和 `SERVER_HOST` 替换为实际 SSH 用户及服务器地址：

```bash
cd /f/待办日历
tar --exclude='.env' --exclude='.env.docker' --exclude='server-config.json' \
    --exclude='mysql.env' --exclude='node_modules' --exclude='.git' \
    --exclude='release' --exclude='dist' \
    -czf shiguang-todo-source.tgz \
    package.json package-lock.json index.html tsconfig.json vite.config.ts \
    Dockerfile compose.yaml compose.https.yaml .dockerignore .env.docker.example \
    README.md LICENSE server-config.example.json \
    启动拾光服务.cmd 一键部署拾光服务.cmd 配置MySQL.cmd 初始化数据库.cmd \
    src public docs server scripts
```

该命令只选择构建所需文件，并排除已知的真实环境配置；`.env.docker.example` 是密码为空的模板，需要保留。若源码子目录中另有私密文件，也应先排除。

上传前检查归档内容，确认没有真实密码文件、数据库导出或其他私密资料：

```bash
tar -tzf shiguang-todo-source.tgz
scp shiguang-todo-source.tgz SERVER_USER@SERVER_HOST:~/
```

在服务器建立新目录并解压：

```bash
mkdir ~/shiguang-todo
tar -xzf ~/shiguang-todo-source.tgz -C ~/shiguang-todo
cd ~/shiguang-todo
```

若目录已存在，先检查是否为正在运行的部署，不要覆盖配置或将新源码直接解压到旧业务目录。使用一个新的空目录准备源码，但不要同时启动同名 Compose 项目。

### 方案 B：从 GitHub 获取

仅在仓库已包含完整、匹配的依赖锁文件时使用：

```bash
git clone https://github.com/Zhoujionghan123/shiguang-todo.git
cd shiguang-todo
```

两种方案都必须检查关键构建文件：

```bash
for file in Dockerfile compose.yaml .dockerignore .env.docker.example \
    package.json package-lock.json scripts/pack-server.mjs \
    scripts/prepare-icon.mjs public/icon.png.base64 server/schema.sql; do
  test -f "$file" || { printf '缺少构建文件：%s\n' "$file"; exit 1; }
done
```

不要通过删除 Dockerfile 中的锁文件引用，或临时重新生成一个未经验证的锁文件来跳过检查。镜像由源码在服务器上构建，不是可直接从公共镜像仓库拉取的预构建产品镜像。

## 3. 配置数据库密码

首次部署，在服务器源码根目录执行：

```bash
umask 077
test ! -e .env.docker && cp .env.docker.example .env.docker
chmod 600 .env.docker
openssl rand -hex 24
openssl rand -hex 24
vi .env.docker
```

将两次生成的不同随机密码分别保存到配置中，并放入安全的密码管理工具。下列值仅作占位示例，不能直接使用：

```dotenv
APP_PORT=3001
MYSQL_DATABASE=shiguang_todo
MYSQL_ROOT_PASSWORD='替换为第一个随机强密码'
MYSQL_PASSWORD='替换为第二个随机强密码'
```

文件中其余的 `APP_BIND`、`ALLOWED_HOSTS`、`TRUST_PROXY`、`TLS_CERT_DIR` 用于远程访问，首次部署保持默认即可。

| 配置项 | 含义 |
| --- | --- |
| `APP_PORT` | 宿主机应用端口；3001 已占用时可改为 3003 等空闲端口 |
| `MYSQL_DATABASE` | 业务库名，建议保留 `shiguang_todo` |
| `MYSQL_ROOT_PASSWORD` | 数据库管理员密码，仅用于数据库管理与备份 |
| `MYSQL_PASSWORD` | 固定业务用户 `shiguang` 的密码，供 app 连接数据库 |

- 密码不能为空，且两个密码应不同。推荐使用上面的十六进制随机密码；其他密码含 `$`、`#` 或空格时使用单引号包裹，避免 Compose 插值。
- `.env.docker` 独立于原生 `.env` 和 `server-config.json`，不要把真实配置加入 Git、归档或发到聊天中。
- 配置内的 MySQL 密码不是网页登录密码。网页账号需要自行注册。
- MySQL 只在空数据卷初始化账号。部署后仅修改配置文件不会修改库内密码，会导致连接失败；改密需要同步维护数据库账号和应用配置。
- 修改库名不会迁移旧数据；首次部署时确定库名，后续尽量保持不变。

## 4. 构建与启动

在源码根目录执行：

```bash
docker compose --env-file .env.docker config --quiet
docker compose --env-file .env.docker up -d --build --wait --wait-timeout 300
```

不要把不带 `--quiet` 的完整 Compose 配置或 `docker inspect` 输出发给他人，它们可能含明文密码。

首次启动会拉取基础镜像、安装构建依赖、构建网页与服务端，再启动 MySQL；数据库健康后 app 自动创建缺失的业务表。耗时取决于网络和机器资源。`-d` 表示后台运行，关闭 SSH 终端不会停止容器。

启动超时不代表数据丢失。先检查状态和日志，再在服务就绪后重试 `up -d --wait`，不要删卷重新初始化。

## 5. 验证部署

在服务器执行：

```bash
docker compose --env-file .env.docker ps
docker compose --env-file .env.docker logs --tail=100 app
docker compose --env-file .env.docker logs --tail=100 mysql
curl --fail http://127.0.0.1:3001/api/health
```

正常情况下两个服务均处于运行且健康状态，健康接口返回：

```json
{"ok":true,"service":"shiguang-todo","apiVersion":1}
```

如果修改了 `APP_PORT`，相应替换 curl 中的端口。健康检查只验证服务可用，还应通过下一节实际注册、登录、新增任务、完成任务并重新登录确认数据保存。

部署数据位于 Docker 命名卷，默认卷名为 `shiguang-todo_mysql_data`。已有 Windows 原生 MySQL 用户和任务不会自动复制到该数据库。

## 6. 电脑连接服务器

在电脑终端执行，并保持终端开启：

```bash
ssh -N -L 127.0.0.1:3002:127.0.0.1:3001 \
    -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 \
    -o ServerAliveCountMax=3 SERVER_USER@SERVER_HOST
```

- 左边 `3002` 是电脑本机端口，避免与电脑已有 3001 服务冲突。
- 右边 `3001` 是服务器的 `APP_PORT`；若配置为 3003，这里也改为 3003。
- 隧道只绑定电脑回环地址，不共享给局域网其他设备。
- SSH 首次连接时核验服务器指纹，不要盲目接受变化后的主机密钥。不要把 SSH 密码或私钥写进命令。
- SSH 服务使用非默认端口时，在命令中添加 `-p 实际端口`。

连接成功后：

1. 浏览器打开 `http://127.0.0.1:3002`，首次使用注册账号。
2. 桌面客户端打开窗口或托盘中的「服务器设置」，填写同一地址。
3. 使用新服务器上的账号登录，测试任务创建和保存。

此处 `127.0.0.1` 指电脑本机，由 SSH 转发到服务器，不能直接替换成服务器 IP。服务器地址不同，客户端登录状态相互隔离。

SSH 断开后电脑暂时无法访问，服务器和数据库仍运行；重新执行隧道命令即可。

### 不使用 SSH 隧道直接连接

多台电脑或 iPhone/iPad 需要直接访问时，在 `.env.docker` 中设置远程访问变量后重新执行 `up -d --wait`：

| 场景 | `.env.docker` 关键配置 | 客户端地址 |
| --- | --- | --- |
| 可信局域网 HTTP | `APP_BIND=0.0.0.0`、`ALLOWED_HOSTS=192.168.1.20` | `http://192.168.1.20:3001` |
| 容器原生 HTTPS | 同上并设置 `TLS_CERT_DIR`，启动时叠加 `-f compose.yaml -f compose.https.yaml` | `https://todo.example.com:3001` |
| 宿主机 nginx / Caddy | `APP_BIND=127.0.0.1`、`ALLOWED_HOSTS=todo.example.com`、`TRUST_PROXY=uniquelocal` | `https://todo.example.com` |

证书要求、权限、代理配置和排障见 [远程访问指南](remote-access.md#5-docker-部署的远程访问)。HTTP 为明文传输，只用于可信局域网；公网使用 HTTPS。

## 7. Windows 本机 Docker 部署

Docker Desktop 使用 Linux 容器，复制完整源码后在项目根目录 PowerShell 执行：

```powershell
if (!(Test-Path .env.docker)) { Copy-Item .env.docker.example .env.docker }
notepad .env.docker
docker compose --env-file .env.docker config --quiet
docker compose --env-file .env.docker up -d --build --wait --wait-timeout 300
docker compose --env-file .env.docker ps
```

填入两个不同强密码，并用 Windows 文件权限保护配置。浏览器或客户端直接连接 `http://127.0.0.1:3001`，不需要 SSH 隧道。后续 Linux 备份命令应在服务器 Bash 或具备相关命令的 Git Bash 中使用，不能原样粘贴到 PowerShell。

## 8. 日常管理

以下命令在部署目录执行，并始终使用同一 `.env.docker` 和 Compose 项目：

```bash
# 查看服务状态和资源使用
docker compose --env-file .env.docker ps
docker compose --env-file .env.docker stats --no-stream

# 查看实时应用日志，Ctrl+C 仅退出日志查看
docker compose --env-file .env.docker logs -f --tail=100 app

# 重启应用，不重启数据库
docker compose --env-file .env.docker restart app

# 停止全部服务，保留数据库卷
docker compose --env-file .env.docker down

# 再次启动
docker compose --env-file .env.docker up -d --wait --wait-timeout 300
```

`restart: unless-stopped` 允许 Docker 守护进程恢复后重启未被手动停止的容器；宿主机需正常启动 Docker，本文不自动配置系统服务或开机自启。

**不要执行 `docker compose down -v`、`docker volume rm` 或包含卷删除的清理命令。** 命名卷不是备份，服务器磁盘损坏或误删卷仍会造成数据丢失。

## 9. 数据备份与恢复

### 备份

以下为 Linux Bash 命令，在部署目录执行；备份放在源码目录之外，并使用严格权限：

```bash
umask 077
BACKUP_DIR="$HOME/shiguang-backups"
mkdir -p "$BACKUP_DIR"
BACKUP_FILE="$BACKUP_DIR/shiguang-$(date +%F-%H%M%S).sql"
if docker compose --env-file .env.docker exec -T mysql sh -c \
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysqldump -u root --single-transaction --no-tablespaces --set-gtid-purged=OFF --default-character-set=utf8mb4 --routines --events "$MYSQL_DATABASE"' \
  > "$BACKUP_FILE"; then
  test -s "$BACKUP_FILE" && printf '备份已保存：%s\n' "$BACKUP_FILE"
else
  printf '备份失败，不能将该文件用于恢复：%s\n' "$BACKUP_FILE" >&2
fi
```

命令从数据库容器内部读取密码，不把密码写到电脑终端历史中。检查退出状态和文件非空，再安全地保留一份异机备份。SQL 包含用户信息、密码哈希、会话和任务，不要提交 Git 或公开分享；`.env.docker` 也需单独安全备份。

备份需要周期执行，升级前尤其要备份。文件非空不等于一定可恢复，应定期在独立测试环境演练恢复；演练时使用不同 Compose 项目名及本机端口，不能连接现有业务卷。

### 恢复

**恢复可能覆盖目标库现有用户和任务。先备份目标库并确认目标服务器、数据库及备份文件；不要直接在业务库上试验。** 下列操作只恢复业务数据，不恢复 MySQL 用户密码；目标 `.env.docker` 必须与目标数据卷的账号一致，库名应与备份来源一致。

在部署目录，将路径替换为选定的有效备份：

```bash
BACKUP_FILE="$HOME/shiguang-backups/选定的备份.sql"
test -s "$BACKUP_FILE" || { printf '备份不存在或为空\n'; exit 1; }
docker compose --env-file .env.docker stop app
docker compose --env-file .env.docker up -d --wait --wait-timeout 300 mysql
docker compose --env-file .env.docker exec -T mysql sh -c \
  'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -u root --default-character-set=utf8mb4 "$MYSQL_DATABASE"' \
  < "$BACKUP_FILE"
```

只有导入无错误且退出码为 0 后，才继续启动应用：

```bash
docker compose --env-file .env.docker up -d --wait --wait-timeout 300 app
curl --fail http://127.0.0.1:3001/api/health
```

登录检查用户、分组和任务数量。导入失败时保留 app 停止状态，排查版本、库名及 SQL 文件，不要在不完整数据上继续写入。

## 10. 更新与回退

1. 按上一节备份数据和配置，并保存当前源码版本及应用镜像。
2. 若部署目录来自 Git，先检查是否有本机改动，再更新：

   ```bash
   git status --short
   git rev-parse HEAD
   docker image tag shiguang-todo:0.3.0 shiguang-todo:before-update-$(date +%F-%H%M%S)
   git pull --ff-only
   ```

   有未提交改动或出现分支分歧时先处理，不要使用强制重置。通过上传源码部署时，在新空目录准备完整源码，保留旧目录；将原配置安全复制到新目录，并保持项目名和数据库卷不变，不要同时启动两个部署。

3. 再次检查锁文件和配置，重建应用：

   ```bash
   docker compose --env-file .env.docker config --quiet
   docker compose --env-file .env.docker up -d --build --wait --wait-timeout 300 app
   ```

4. 验证健康接口、登录及任务读写。重建不删除数据库卷，不要在更新时重新生成密码。

回退前停止 app，在保留配置和数据库卷的前提下，使用保存的旧源码在独立目录重新构建，或使用升级前保留的应用镜像。若新版本改过数据库结构，旧应用可能不兼容，需要按该版本迁移说明处理；只有确认需要时，才恢复升级前的数据库备份。恢复会丢失备份之后新增的数据。

当前初始化只创建缺失的库和表，不是通用数据库升级迁移工具。不要自行将 MySQL 8.4 数据卷交给旧版本 MySQL，也不要为回退而删除数据卷。

## 11. 常见问题

| 现象 | 检查与处理 |
| --- | --- |
| `package-lock.json` 缺失或 COPY 失败 | 源码不完整；使用方案 A，或等待仓库补齐匹配锁文件 |
| `npm ci` 报锁文件不一致 | 使用同一源码版本的 `package.json` 与锁文件，不要临时删除锁文件 |
| `docker: command not found` / 无法连接 daemon | 检查 Docker 安装、运行状态、当前 context 与账户权限 |
| 基础镜像或依赖下载失败 | 检查网络、磁盘空间和可信的镜像源；不要关闭 TLS 校验 |
| `MYSQL_PASSWORD` / `MYSQL_ROOT_PASSWORD` 未设置 | 检查 `.env.docker` 的变量名、密码非空及 `--env-file` 参数 |
| 3001 端口已占用 | 修改 `APP_PORT` 为其他空闲端口，同时修改 curl、客户端地址或 SSH 隧道目标端口 |
| mysql / app unhealthy | 先查看状态与相应日志，检查磁盘、初始化时间、库名及密码；不要删卷重试 |
| 修改密码后 app 连接失败 | 原卷仍使用旧库内密码；恢复正确配置或同步维护数据库账号，不能仅修改环境文件 |
| 浏览器连接被拒绝 | 先在服务器检查健康接口，再检查 SSH 隧道、电脑本机端口与地址 |
| 403「不允许的访问地址」 | 客户端使用的 IP 或域名不在 `ALLOWED_HOSTS`；补充后重新 `up -d`，或改用 `127.0.0.1` 与 SSH 隧道 |
| 客户端提示证书不受信任 / HTTPS 握手失败 | 见 [远程访问指南](remote-access.md#连接问题)；不要关闭证书校验 |
| 429 请求过于频繁 | 按 `Retry-After` 等待；注册和登录有频率限制，不要为部署验证反复注册 |
| 新部署没有原来的任务 | Docker 使用独立数据库，原生 MySQL 数据未自动迁移；确认连接目标，不要误认为数据被删除 |

提供排障信息时只提供脱敏后的错误、服务状态和必要日志。不要发送 `.env.docker`、`server-config.json`、完整环境变量、SQL 备份或 SSH 私钥。

## 12. 公网与移动设备访问

默认配置只将 app 发布到宿主机回环地址，数据库端口不对外开放。服务端校验 Host 与请求来源，HTTPS 下会话 Cookie 自动带 `Secure` 标记。

- 只把 `APP_BIND` 改为 `0.0.0.0` 而不填写 `ALLOWED_HOSTS`，远程请求会被拒绝（403）；这是防 DNS 重绑定的保护，不要绕过。
- 公网访问使用 HTTPS（容器原生或反向代理），并在云服务器安全组中只开放应用或代理端口。
- 注册不需要邀请码，暴露到公网后任何人都能注册账号；不需要时只在局域网、VPN 或 SSH 隧道中使用。
- iPhone/iPad 在 Safari 打开同一地址即可使用响应式网页；自签名证书需在设备上安装并开启完全信任。

完整说明见 [远程访问指南](remote-access.md)。本指南的远程访问配置已通过自动化测试，尚未在真实 Docker 引擎和公网环境中完成验收。

返回 [项目 README](../README.md)。
