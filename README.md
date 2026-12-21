# 拾光待办 1.8.0

拾光是一个可以自己部署的待办工具。你可以在电脑上排好本周的任务，出门后用微信小程序勾选完成。和同事一起做的事放在共享空间，个人清单只有自己能看。

**[下载 Windows 64 位免安装版](https://github.com/Zhoujionghan123/shiguang-todo/releases/download/v1.8.0/shiguang-1.8.0-windows-x64.zip)** · [版本说明和 SHA-256 校验文件](https://github.com/Zhoujionghan123/shiguang-todo/releases/tag/v1.8.0)

## 第一次使用

1. 把 ZIP 完整解压到一个文件夹，双击「拾光待办.exe」。保留旁边的 resources 和其他文件。
2. 在登录页打开「服务器设置」，填写管理员提供的 HTTPS 地址。默认地址 `http://127.0.0.1:3001` 只适用于服务端也运行在这台电脑的情况。
3. 登录已有账号或注册。想在手机上看到同一份清单，请确认两端连接的是同一个服务端。

客户端不含数据库。还没有服务端？按 [Docker 部署指南](docs/docker-deployment.md) 安装，或直接在 Windows 上[从源码运行](#从源码运行)。如果电脑不能安装应用，也可以用浏览器打开服务地址。

![待办首页，左侧切换分组，中间录入任务，右侧查看完成进度和月历](docs/images/home-180.jpg)

## 安排今天的工作

在快捷栏输入「明天 交设计稿」，回车就能保存。要设置提醒、起止日期或重复周期，点击任务标题。

「今日聚焦」从今天到期的任务中选出最多三件，优先显示标为重要的事项，再看优先级。逾期任务单列，不计入今天的完成率。没做完的事可以移到明天、下周一或自选日期。

![今日聚焦中的优先事项和改期按钮](docs/images/today-180.jpg)

重复任务完成后才会生成下一次。每月 31 日的任务，遇到短月会落在月底，之后仍按 31 日安排。改期默认只影响本次。下次任务已被编辑、完成或订阅提醒时，系统会阻止撤销，避免丢失修改。

| 按日期看安排 | 按重要程度和紧急程度分类 |
| --- | --- |
| ![日历视图](docs/images/calendar-180.jpg) | ![四象限](docs/images/quadrants-180.jpg) |

以上截图取自 1.8.0 的示例账号。主窗口显示的界面由所连接的服务端提供。如果更新客户端后仍看到旧界面，请检查服务端版本。

## 和同事共用清单

在待办页打开「共享空间」，小程序从「我的」进入。创建者生成一次性邀请码，24 小时内有效。生成新码会让旧码失效。

成员都能添加任务和评论。创建者可以重新指派任务，负责人或创建者可以标记完成。只想看自己的任务时，勾选「只看指派给我」。空间打开时每 5 秒同步一次。成员退出或被移除后，负责的任务会变为未指派，已有评论保留。

## 用自己的模型整理待办

- 在网页、桌面主窗口和微信小程序待办页打开「AI 助手」。语音识别后可返回快捷输入，打开助手整理转写文字。只在点击「发送并生成」后将预览文字、日期和功能指令发给所选服务商。普通待办不依赖 AI。
- 「智能录入」和「任务拆解」生成最多 12 条个人待办，可改标题、日期、移除后整批确认。日期可空，具体时刻保留在标题，不会自动开启提醒。「今日计划」和「工作总结」按需带入最多 25 条未完成或已完成的个人记录，预览可编辑，结果可复制，不会自动改期。团队数据不会自动带入。
- 管理员先备份数据库，更新服务端让它自动建表。生成独立的 32 字节随机主密钥（例如运行 `openssl rand -hex 32`），通过进程环境变量 `AI_MASTER_KEY` 注入，使用 Compose 时可写在本机未提交的 `.env.docker`，重新创建应用容器。主密钥需安全备份，多实例必须一致，丢失后每位用户需要重新配置。未配置或格式错误时助手关闭。
- 只在可信服务器、HTTPS 或本机环境使用。填写兼容 Chat Completions 的 HTTPS Base URL（例如 `https://api.openai.com/v1`）、模型名和个人 API Key，点击「测试连接并保存」。测试发送短句，服务商可能计费。服务端使用 Bearer 鉴权和非流式调用，仅支持公网 IPv4 域名、默认 HTTPS 端口，不跟随重定向。暂不支持本机 Ollama、私网地址或仅支持 Responses 的模型。
- 每账号保存一份配置。密钥使用 AES-256-GCM 加密，调用时由服务端解密，配置读取接口不回传密钥。换模型需重新输入密钥，失败保留原配置。可在「模型设置」中删除。确认前请核对模型输出。

## 其他客户端

### 安装 Chrome 工具栏扩展

1. 先更新拾光服务端至 1.8.0。打开 `chrome://extensions`，开启开发者模式，选择「加载已解压的扩展程序」，选中本仓库的 `chrome-extension/`。使用 ZIP 包时先解压，再选包含 `manifest.json` 的目录。
2. 在扩展菜单中固定「拾光待办 · 随手记」。输入自己的 HTTPS 服务根地址、拾光账号和密码，确认浏览器的站点授权。本机测试可用 `http://127.0.0.1:3001`。远程 HTTP 地址不受支持。
3. 每次打开可看今日及逾期待办。键入标题后按 Enter 快速添加，也可切换明天或无日期。点击列表中的任务可标记完成。「打开拾光」使用网页独立登录状态。
4. 在普通网页点击扩展，再点「＋ 当前网页」，核对标题和链接后点「添加」。链接只保留协议、域名、端口和路径，写入待办备注。查询参数和锚点会被移除，部分网页的具体位置可能因此丢失。

扩展不常驻读取网页或浏览历史。登录凭证保存在 Chrome 会话存储中，浏览器重启后可能需要重新登录。服务地址保存在本机，不保存密码。不要将敏感页面的标题或路径发送到不可信的服务。升级源码后在扩展管理页点「重新加载」。商店发布使用不同扩展 ID 时，需同步更新服务端允许的来源。

运行 `npm run test:chrome` 可在独立的 Chromium 测试配置中验证扩展。需可用的测试 MySQL 和 Playwright Chromium，可通过 `CHROME_BIN` 指定 Chrome for Testing。测试副本预先允许回环地址，实际安装仍需手动确认站点权限。

### 微信小程序本机配置

1. 复制根目录的 `miniprogram.local.example.json` 为 `miniprogram.local.json`。填写小程序 AppID 和实际 HTTPS 服务地址，地址末尾不加斜杠。AppSecret 仅配置在服务端。
2. 在项目根目录运行 `npm run mini:prepare`，将生成的 `release/1.8.0/miniprogram/` 导入微信开发者工具。源码变更后重新运行命令。请勿直接编辑生成目录。
3. 若微信提示 WechatSI 无权限（80082），运行 `npm run mini:prepare -- --without-voice`，导入 `release/1.8.0/miniprogram-text/`。此包不声明麦克风权限，不包含语音插件，仍可使用系统键盘听写。开通插件后按第 2 步生成完整版。
4. 按[移动端指南](docs/mobile-and-miniprogram.md)配置 request 合法域名、WechatSI 插件和订阅提醒，再用真机验证登录、连续录入、断网重试和语音授权。

本机配置与生成目录均由 Git 忽略。调试加载速度时，开发者工具控制台中的「待办加载耗时」分别记录身份校验、数据加载与下一次渲染回调的毫秒数，不记录任务内容。

更多配置见[移动端与小程序指南](docs/mobile-and-miniprogram.md)和[远程访问指南](docs/remote-access.md)。

## 从源码运行

前置条件：**Windows、Node.js 22+、已安装且运行的 MySQL**（推荐 MySQL 8.x）。数据库账号需拥有目标业务库的建库、建表及增删改查权限；建议使用独立业务账号。部署脚本不会安装 MySQL、授予权限、改动防火墙或配置开机自启。

在项目目录打开 PowerShell：

```powershell
npm ci
npm run build
.\配置MySQL.cmd
.\一键部署拾光服务.cmd
```

按提示维护 MySQL 地址、端口、库名、用户名和密码，密码输入隐藏。配置保存到本机 `server-config.json`。一键部署会检查运行环境、初始化数据库并启动服务，请保持服务窗口开启；在**另一个终端**运行客户端：

```powershell
npm run desktop
```

默认服务地址为 `http://127.0.0.1:3001`，客户端登录页、窗口或托盘中的「服务器设置」可修改连接地址。首次使用在登录页注册账号，没有预设账号密码。浏览器也可访问服务地址。

## macOS 客户端构建（待真机验收）

在 Mac 的项目源码目录中安装 Node.js 22+，再运行：

```bash
npm ci
npm run pack:mac:arm64  # Apple Silicon
# Intel Mac 使用 npm run pack:mac:x64
# 同时构建两种架构使用 npm run pack:mac
```

输出位于 `release/1.8.0/`，文件名含 `macOS arm64` 或 `macOS x64`，每种架构生成 DMG 和 ZIP。打包脚本拒绝在 Windows/Linux 上执行，不复用 Windows 的 Electron 二进制。图标由已有 SVG 转换为 ICNS。

客户端保留服务器设置、独立登录状态、桌面挂件和关闭询问，并补齐 macOS 应用菜单及 `⌘` 快捷键。它不会启动后端或携带数据库配置；可连接 Mac 本机服务端，或按远程访问指南连接其他服务器。

目前仅完成源码、构建参数和图标转换检查，尚未在 Mac 构建或安装验证；不包含 Apple Developer 签名、公证或 App Store 分发。

## Docker 部署（1.8.0）

首次部署请先阅读 [Docker 完整部署文档](docs/docker-deployment.md)，确认源码包含匹配的 `package-lock.json`。默认只在宿主机本机发布端口，远程服务器可通过 SSH 隧道连接；需要直接访问时按 [远程访问指南](docs/remote-access.md#5-docker-部署的远程访问) 配置，不要开放数据库端口。

安装 Docker Engine 28+ 或最新版 Docker Desktop，并使用 Docker Compose v2.20+；Windows 的 Docker Desktop 需启用 Linux 容器。无需在宿主机安装 Node.js 或 MySQL。

```powershell
Copy-Item .env.docker.example .env.docker
# 编辑 .env.docker，填写两个不同的强密码
docker compose --env-file .env.docker up -d --build --wait
```

首次构建生成本地镜像 `shiguang-todo:1.8.0`，启动 MySQL 8.4 和服务端；MySQL 就绪后自动幂等建表。浏览器和桌面客户端连接 `http://127.0.0.1:3001`。若原生服务已占用 3001，将 `APP_PORT` 改为其他空闲端口，并同步修改客户端地址。

- `.env.docker` 独立于原生 `.env` / `server-config.json`；数据库密码必须填写，否则 Compose 拒绝启动。密码包含 `$`、`#` 或空格时使用单引号包裹，配置文件不要提交或分享。
- 数据保存在 `mysql_data` 命名卷，与本机 MySQL 完全独立，不会自动迁移既有待办。普通停止和重建镜像保留数据；不要删除数据库卷，升级前先备份。MySQL 只在空卷初始化账号，后续修改配置文件不会修改库内密码，需同步维护数据库账号。
- 容器内通过专用入口监听容器接口，宿主机默认只发布 `127.0.0.1` 端口；MySQL 不发布端口，服务端以非 root 用户运行。`APP_BIND`、`ALLOWED_HOSTS`、`TRUST_PROXY` 和 `compose.https.yaml` 用于局域网、HTTPS 或反向代理访问。
- 查看状态和日志：`docker compose --env-file .env.docker ps` / `docker compose --env-file .env.docker logs --tail=100 app`。停止：`docker compose --env-file .env.docker down`。
- 独立初始化：`docker compose --env-file .env.docker exec app node server/init-db.js`；数据库连接配置仍支持 `DB_HOST`、`DB_PORT`、`DB_DATABASE`、`DB_USER`、`DB_PASSWORD`，可自行用于外置 MySQL。

## 配置与数据库维护

配置示例见 [server-config.example.json](server-config.example.json)，可通过 `配置MySQL.cmd` 重新维护，或手动复制模板为 `server-config.json` 并编辑。修改后需自行重启服务。

- 配置优先级：`server-config.json` > 系统环境变量 > `.env` > 默认值；存在 JSON 配置时以整个 JSON 为准。
- 环境变量：`DB_HOST`、`DB_PORT`、`DB_DATABASE`、`DB_USER`、`DB_PASSWORD`、`PORT`；远程访问另有 `LISTEN_HOST`、`ALLOWED_HOSTS`、`TRUST_PROXY`、`TLS_CERT_FILE`、`TLS_KEY_FILE`。
- `server-config.json` 的 `network` 项控制监听地址、允许地址、可信代理和 HTTPS 证书，默认只监听本机，详见 [远程访问指南](docs/remote-access.md)。
- 单独初始化：运行 `初始化数据库.cmd` 或 `npm run init:db`；只创建缺失的业务库和表，不删除已有用户或待办，允许重复执行。表结构见 [server/schema.sql](server/schema.sql)。
- 配置文件含明文数据库密码，请勿分享或提交。仓库与服务端分发包均排除真实配置；修改库名意味着连接另一业务库，不会自动迁移旧数据。

## 开发、打包与测试

| 命令 | 用途 |
| --- | --- |
| `npm run desktop:dev` | 同时启动开发服务、Vite 与 Electron；开发 API 固定使用本机 3001 端口 |
| `npm start` | 独立运行服务端，默认只监听 `127.0.0.1`，远程访问按 `network` 配置 |
| `npm run pack:win` | 构建 Windows 客户端 ZIP，输出到 `release/1.8.0/` |
| `npm run pack:server` | 将已构建页面、后端和运行依赖打包到 `release/1.8.0/server/` |
| `npm run pack:mac` | 在 Mac 上构建 Intel 与 Apple Silicon 客户端 DMG / ZIP |
| `npm run android:debug` | 构建网页并同步到 Android 工程，生成调试 APK；`android:release` 生成未签名的 release 包 |
| `npm run ios:open` | 在 Mac 上同步 iOS 工程并打开 Xcode |
| `npm run cap:sync` | 构建网页并同步到 Android 与 iOS 工程 |
| `npm test` | 配置、初始化、MySQL 接口、用户隔离及四象限测试，需可用的测试数据库 |
| `npm run test:ui` | Playwright 界面回归，需本机 Chrome；可用 `SHIGUANG_UI_URL` 指向已有开发预览 |
| `node tests/mobile-smoke.mjs` | 先执行 `npm run build`；Chrome 触控尺寸回归，使用构建页面、独立本机服务和临时账号 |
| `node tests/mobile-smoke.mjs --webkit` | WebKit 引擎回归，先运行 `npx playwright install webkit` |

图标源文件为 `public/icon.png.base64`，构建和开发启动时自动生成 `public/icon.png`。

服务端打包前需已有 `dist/`（执行 `npm run build`）；打包脚本拒绝覆盖已有服务端目录，请先妥善保留旧目录和配置。分发服务端包含运行依赖与已构建页面，解压后可直接使用一键部署，无需再次安装 npm 依赖。客户端 ZIP 必须完整解压，不能单独移动 EXE。生成目录、数据库配置和测试产物不提交到 Git。

测试会创建并清理专属测试记录，请使用独立测试数据库，不要直接在生产数据上执行测试。更多桌面与部署验收脚本位于 `tests/`。

## 安全与许可

账号密码使用 SHA-256 预处理与 bcrypt 哈希，会话令牌通过 HttpOnly Cookie 保存，有效期 7 天，HTTPS 下自动启用 Secure。App、小程序和 Chrome 扩展改用 Bearer 令牌，响应中不写 Cookie；跨域只允许 App 内置来源和指定的 Chrome 扩展来源，且不携带凭据。数据库只保存令牌哈希；微信登录只记录 openid，AppSecret 仅保存在服务端配置中。后端校验数据归属、访问地址、请求来源与输入。**公网访问只使用 HTTPS，不要开放数据库端口，也不要关闭访问地址校验。**

本项目使用 [Apache License 2.0](LICENSE)。第三方依赖保留各自许可证；欢迎提交问题反馈与改进。
