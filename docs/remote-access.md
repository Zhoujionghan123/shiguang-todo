# 拾光待办远程访问指南

适用版本：0.3.0。本文说明如何让其他电脑、iPhone/iPad 通过 HTTP 或 HTTPS 连接独立服务端，适用于原生服务端和 Docker 部署。

服务端默认只监听 `127.0.0.1`，只接受本机连接。不修改配置时，行为与之前一致。

## 1. 选择访问方式

| 方式 | 适用场景 | 传输安全 |
| --- | --- | --- |
| 本机或 SSH 隧道 | 默认方式；单人使用、临时从外部访问服务器 | 本机回环或 SSH 加密 |
| 局域网 HTTP | 家庭或办公室内可信网络，多台设备共用 | **明文**，同网络设备可窃听账号密码和会话 |
| 服务端原生 HTTPS | 有可信证书，不想额外部署代理 | TLS 加密 |
| 反向代理 HTTPS | 公网域名、已有 nginx / Caddy，或需要统一证书管理 | TLS 由代理终止 |

公网访问必须使用 HTTPS。HTTP 只适合可信局域网；客户端在填写非本机的 `http://` 地址时会显示明文警告。

所有远程方式都依赖三项服务端设置：

| 设置 | 原生 `server-config.json` | 环境变量 / Docker | 作用 |
| --- | --- | --- | --- |
| 监听地址 | `network.host` | `LISTEN_HOST`（Docker 用 `APP_BIND` 控制宿主机端口） | 服务在哪个网卡接受连接 |
| 允许地址 | `network.allowedHosts` | `ALLOWED_HOSTS`，逗号分隔 | 客户端地址栏中使用的域名或 IP，防止 DNS 重绑定 |
| 可信代理 | `network.trustProxy` | `TRUST_PROXY` | 仅在反向代理之后设置，读取代理转发的协议、域名和客户端 IP |
| 证书 | `network.tls.certFile` / `keyFile` | `TLS_CERT_FILE` / `TLS_KEY_FILE` | 启用服务端原生 HTTPS |

规则：

- `allowedHosts` 只填域名或 IP，不含 `http://`、端口和路径，例如 `todo.example.com`、`192.168.1.20`、`fd00::20`。最多 32 项。`127.0.0.1`、`localhost` 和 `::1` 始终允许。
- 监听非本机地址时必须填写 `allowedHosts`，否则服务端拒绝启动。
- 客户端使用的每个域名或 IP 都要列入，否则请求返回 403「不允许的访问地址」。
- 写操作还会校验浏览器的 `Origin` 与访问地址一致，不需要也不支持额外配置跨域来源。
- 会话 Cookie 在 HTTPS 下自动带 `Secure` 标记；HTTP 下不带，以便局域网可用。
- 修改配置后需要重启服务端。

## 2. 原生服务端：局域网 HTTP

1. 在服务器上查看局域网 IP（PowerShell：`ipconfig`，Linux：`ip -4 addr`），本例为 `192.168.1.20`。建议在路由器中为服务器设置固定 IP。
2. 编辑服务端目录中的 `server-config.json`，保留原有 `mysql` 和 `port`，加入或修改 `network`：

   ```json
   {
     "mysql": { "...": "保持原有数据库配置" },
     "port": 3001,
     "network": {
       "host": "0.0.0.0",
       "allowedHosts": ["192.168.1.20"],
       "trustProxy": false,
       "tls": null
     }
   }
   ```

   `host` 可以是 `0.0.0.0`（所有 IPv4 网卡）、`::`（IPv6 与 IPv4），或具体网卡 IP（如 `192.168.1.20`，只在该网卡监听）。只连一个网络时推荐填写具体 IP。

   `配置MySQL.cmd` 只维护数据库和服务端口，会原样保留已有 `network` 设置。

3. 重启服务端（`一键部署拾光服务.cmd` 或 `启动拾光服务.cmd`）。启动日志应显示：

   ```text
   拾光待办服务已启动：http://127.0.0.1:3001（监听 0.0.0.0:3001）
     远程客户端可连接：http://192.168.1.20:3001
     当前为 HTTP 明文传输，仅建议在可信局域网使用；公网请配置 HTTPS。
   ```

4. 放行防火墙。Windows 首次监听时可能弹出 Defender 防火墙提示，只勾选「专用网络」。也可在**管理员** PowerShell 中手动添加仅限专用网络的规则：

   ```powershell
   New-NetFirewallRule -DisplayName "拾光待办 3001" -Direction Inbound -Protocol TCP -LocalPort 3001 -Profile Private -Action Allow
   ```

   不要在公用网络配置文件中放行，也不要在路由器上把 3001 端口转发到公网。项目脚本不会自动修改防火墙。

5. 在另一台设备上验证：浏览器打开 `http://192.168.1.20:3001/api/health`，应返回 `{"ok":true,"service":"shiguang-todo","apiVersion":1}`。

## 3. 原生服务端：HTTPS

### 证书要求

- 证书必须被客户端系统信任，并且证书的 SAN（主题备用名称）包含客户端使用的域名或 IP。
- 客户端不提供「忽略证书错误」选项，证书不受信任时会拒绝连接。
- 有域名时推荐使用公共 CA 证书（如 Let's Encrypt）。纯局域网 IP 可使用自建 CA，再在每台客户端安装并信任该 CA 根证书。
- 证书文件使用 PEM 格式；`certFile` 应包含完整证书链（服务器证书在前，中间证书在后），`keyFile` 为未加密的私钥。

私钥只应被运行服务端的账户读取，不要提交 Git、放入服务端分发目录或通过聊天发送。

### 配置

```json
"network": {
  "host": "0.0.0.0",
  "allowedHosts": ["todo.example.com"],
  "trustProxy": false,
  "tls": {
    "certFile": "C:/shiguang-certs/fullchain.pem",
    "keyFile": "C:/shiguang-certs/privkey.pem"
  }
}
```

- 使用绝对路径；Windows 路径在 JSON 中写作 `/` 或 `\\`。
- 证书无法读取时服务端会提示「无法读取 TLS 证书或私钥」并退出，不会降级为 HTTP。
- 启用后同一端口只提供 HTTPS，原来的 `http://` 地址不再可用，需要同步修改客户端地址。
- 证书续期后重启服务端才会加载新证书。

域名需在 DNS 或客户端 hosts 中解析到服务器 IP。客户端地址填写 `https://todo.example.com:3001`。

### 自签名证书（仅用于测试）

以下命令在 Git Bash 或 Linux 中生成一年有效的测试证书，SAN 需改为实际域名和 IP：

```bash
mkdir -p ~/shiguang-certs && cd ~/shiguang-certs
umask 077
openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
  -keyout privkey.pem -out fullchain.pem -subj "/CN=todo.example.com" \
  -addext "subjectAltName=DNS:todo.example.com,IP:192.168.1.20"
```

自签名证书需要在每台客户端导入为受信任证书（Windows：「受信任的根证书颁发机构」；macOS：钥匙串设为始终信任；iPhone/iPad：安装描述文件后，在「设置 > 通用 > 关于本机 > 证书信任设置」中开启完全信任）。不要把测试证书长期用于公网。

## 4. 反向代理 HTTPS

服务端保持只监听本机，由同一台服务器上的 nginx 或 Caddy 提供 HTTPS 并转发到 `http://127.0.0.1:3001`：

```json
"network": {
  "host": "127.0.0.1",
  "allowedHosts": ["todo.example.com"],
  "trustProxy": "loopback",
  "tls": null
}
```

`trustProxy` 可填 `loopback`（本机代理）、`uniquelocal`（10/8、172.16/12、192.168/16、fc00::/7 私有网段）、具体 IP、CIDR，或用逗号分隔的组合。只填写真正的代理地址：被信任的来源可以伪造客户端 IP 与协议。直接连接（无代理）时必须保持 `false`。

代理需要原样转发 `Host`，并设置 `X-Forwarded-Proto` 与 `X-Forwarded-For`。

nginx 示例：

```nginx
server {
    listen 443 ssl;
    server_name todo.example.com;
    ssl_certificate     /etc/letsencrypt/live/todo.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/todo.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-Host $http_host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

使用 `$http_host` 而不是 `$host`：后者会去掉非 443 端口，导致写操作因来源不一致返回 403。

Caddy 示例（自动申请和续期证书，默认转发所需请求头）：

```caddyfile
todo.example.com {
    reverse_proxy 127.0.0.1:3001
}
```

客户端地址填写 `https://todo.example.com`（代理的地址，不是 3001 端口）。未设置 `trustProxy` 时，服务端会把所有用户视为同一个代理 IP，登录频率限制会互相影响，且 Cookie 不带 `Secure` 标记。

## 5. Docker 部署的远程访问

Docker 中应用始终在容器内监听，由宿主机端口映射决定是否对外开放。相关配置写在 `.env.docker`：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `APP_BIND` | `127.0.0.1` | 宿主机发布端口的地址；`0.0.0.0` 表示所有网卡 |
| `APP_PORT` | `3001` | 宿主机端口 |
| `ALLOWED_HOSTS` | 空 | 客户端使用的域名或 IP，逗号分隔 |
| `TRUST_PROXY` | `false` | 宿主机反向代理时填 `uniquelocal` |
| `TLS_CERT_DIR` | 空 | 叠加 `compose.https.yaml` 时的证书目录 |

修改 `.env.docker` 后重建容器使其生效：

```bash
docker compose --env-file .env.docker up -d --wait
```

容器日志中的地址使用容器内端口 3001；客户端应使用宿主机的 `APP_PORT` 或代理地址。

### 局域网 HTTP

```dotenv
APP_BIND=0.0.0.0
ALLOWED_HOSTS=192.168.1.20
TRUST_PROXY=false
```

客户端地址为 `http://192.168.1.20:3001`（端口为 `APP_PORT`）。也可将 `APP_BIND` 设为服务器的具体局域网 IP，只在该网卡发布。

Docker 发布的端口可能绕过部分 Linux 主机防火墙（如 ufw）规则，开放前确认服务器所在网络可信，并在云服务器安全组中限制来源。

### 容器原生 HTTPS

在服务器准备证书目录，文件名必须为 `fullchain.pem` 和 `privkey.pem`。容器以 `node` 用户（UID 1000）运行，私钥需对该 UID 可读：

```bash
sudo mkdir -p /opt/shiguang-certs
sudo cp fullchain.pem privkey.pem /opt/shiguang-certs/
sudo chown 1000:1000 /opt/shiguang-certs/privkey.pem
sudo chmod 600 /opt/shiguang-certs/privkey.pem
```

`.env.docker`：

```dotenv
APP_BIND=0.0.0.0
ALLOWED_HOSTS=todo.example.com
TRUST_PROXY=false
TLS_CERT_DIR=/opt/shiguang-certs
```

启动时叠加 HTTPS 配置，后续所有 `docker compose` 命令都要带上这两个 `-f`：

```bash
docker compose --env-file .env.docker -f compose.yaml -f compose.https.yaml config --quiet
docker compose --env-file .env.docker -f compose.yaml -f compose.https.yaml up -d --build --wait
curl --fail https://todo.example.com:3001/api/health
```

证书目录以只读方式挂载；容器健康检查自动改用 HTTPS。续期证书后执行 `docker compose ... restart app`。

### 宿主机反向代理

保持应用端口只发布在宿主机回环地址，由 nginx / Caddy 转发到 `127.0.0.1:${APP_PORT}`：

```dotenv
APP_BIND=127.0.0.1
ALLOWED_HOSTS=todo.example.com
TRUST_PROXY=uniquelocal
```

代理请求经 Docker 网桥进入容器，来源是网桥网关的私有地址，因此使用 `uniquelocal`。这种组合下 `APP_BIND` 必须保持 `127.0.0.1`，否则局域网设备可直连并伪造代理请求头。nginx / Caddy 配置与第 4 节相同。

MySQL 在任何方式下都不发布端口，也不应为远程访问开放 3306。

## 6. 客户端连接

### 桌面客户端

1. 在登录页、窗口或托盘菜单中打开「服务器设置」。
2. 填写完整地址，例如 `http://192.168.1.20:3001`、`https://todo.example.com:3001` 或 `https://todo.example.com`。
3. 点击「测试并连接」。客户端会校验健康接口，成功后保存地址。

不同服务器地址的登录状态相互隔离，切换地址后需在新服务器登录。

### iPhone / iPad 与其他浏览器

在 Safari 中打开同一地址即可使用响应式网页，可通过「分享 > 添加到主屏幕」放到桌面。设备须与服务器处于同一局域网，或能访问 HTTPS 域名。

### 连接问题

| 客户端提示 | 原因与处理 |
| --- | --- |
| 无法连接服务器，请确认服务已启动… | 服务未运行、监听地址仍为 `127.0.0.1`、端口错误或防火墙阻止；先在服务器访问健康接口，再从客户端设备访问 |
| 服务端拒绝了此访问地址 / 403「不允许的访问地址」 | 地址栏中的域名或 IP 不在 `allowedHosts` / `ALLOWED_HOSTS`；补充后重启服务端 |
| 证书不受信任 | 证书过期、域名或 IP 与 SAN 不符、自签名证书未导入；修正证书，不要关闭校验 |
| HTTPS 握手失败 | 用 `https://` 连接了 HTTP 服务，或代理 TLS 配置错误；确认服务端是否已启用 HTTPS |
| 域名无法解析 | 检查 DNS 记录或客户端 hosts |
| 网页写操作返回 403「请求来源不被允许」 | 代理改写了 `Host` 或去掉了端口；nginx 使用 `proxy_set_header Host $http_host` |
| 服务端启动报「必须在 network.allowedHosts…中填写」 | 监听了非本机地址但未填写允许地址 |

## 7. 安全建议

- 公网只使用 HTTPS，并优先通过反向代理配合自动续期证书。
- 只开放应用端口，不开放 MySQL 端口；云服务器安全组按需限制来源 IP。
- 仅为实际使用的域名或 IP 配置 `allowedHosts`，不要为方便填写大量地址。
- 注册无邀请码限制，暴露到公网后任何人都能注册账号；如不需要，请只在局域网或通过 VPN、SSH 隧道使用。
- 定期备份数据库，并保持服务端版本更新。

返回 [项目 README](../README.md) · [Docker 部署指南](docker-deployment.md)
