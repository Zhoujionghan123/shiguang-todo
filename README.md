# 拾光待办 · Shiguang Todo

一款围绕「要事第一」设计的多端待办工具。支持个人账号、任务分组、优先级、重要性、截止日期、四象限、日历与甘特图，以及可置顶的桌面挂件、快捷录入和系统托盘。

当前版本：**0.7.1**。Windows 客户端可用，macOS 已提供 Intel / Apple Silicon 构建入口，尚待真机验收。网页支持 iPhone / iPad 响应式布局。新增 Android / iOS App 工程（Capacitor）和微信小程序，均连接 HTTPS 服务端，尚未在真机上验收。服务端可在本机或 Docker 中运行，默认只接受本机连接，可按需开启局域网 HTTP 或 HTTPS 远程访问。

## 0.7.1 成员与动态

打开共享空间后每 5 秒同步，展示最新站内动态与任务评论。创建者可移除成员，成员可退出。确认后原任务取消指派，已有邀请码失效。评论对空间所有成员可见。没有系统推送。

## 0.7.0 轻量团队协作

1. 网页和桌面主窗口在待办列表上方打开「共享空间」，微信小程序从「设置」进入。输入空间名称并创建，或粘贴邀请码加入。
2. 创建者生成一次性邀请码，24 小时后过期，生成新码立即替换旧码。请通过可信渠道单独发送。所有成员可以查看该空间的全部任务和成员昵称、编号，个人任务不会自动共享。
3. 成员可添加任务并指定同空间负责人，创建者可重新指派。负责人和创建者可完成或恢复任务，未指派任务全员可操作。「只看指派给我」按当前空间筛选。
4. 重新打开或点击「刷新共享空间」获取其他成员的更新。首版暂不提供移除成员、退出、删除空间或实时推送，建议先用小范围测试空间试用。
5. 部署前备份数据库，先升级服务端，启动时自动创建 teams、team_members 和 team_items 三张表，再更新客户端和小程序。个人清单继续使用原数据表。

### 后续计划

V0.7.1 优先完善成员管理、评论与通知。V0.8.0 计划增加可选的 OpenAI 兼容接口，由用户配置 Base URL、模型和个人 API Key，拾光服务端调用。默认关闭，个人密钥与团队隔离，发送前展示数据范围，任务写入前需确认。当前版本不收集模型密钥。

## 0.6.0 重复待办与今日计划

- 在网页、桌面主窗口或微信小程序的待办详情中选择每天、周一至周五、每周、每月或每隔 1–365 天。截止日为首次执行日，可选结束日（含当天）、预览接下来三次、暂停或跳过本次。暂停后需先恢复或取消重复才能完成。
- 每周按首次日期的星期重复，每月按原日期重复，例如 1 月 31 日 → 2 月末 → 3 月 31 日。改期默认只移动本次，需调整周期时在详情选择「以后按本次日期重复」。其他内容随下一次继承。重复周期按创建时的时区偏移计算，跨夏令时不自动校正。
- 完成后保留历史，只生成一条后续待办，跳过早于今天的积压日期。开始日与提醒一起平移。微信订阅为单次授权，跳过或新生成后需重新订阅。撤销会回收未修改的下一次，若已修改、完成或订阅，服务端将拒绝撤销以保护数据。
- 进入「今日聚焦」（小程序「今日」），按重要标记、优先级、新建顺序自动选出最多三件今日要事，完成后自动补位。逾期另列，不计入今日完成率。可移至明天、下周一或自选日期。桌面挂件今日视图同步优先排序。
- 升级前先备份数据库，先更新服务端再更新客户端。服务端首次启动自动给 tasks 增加 repeat_rule、repeat_parent 和 repeat_edited 列，需要 ALTER 权限。旧客户端仍可完成重复任务，生成逻辑在服务端。微信开发者工具请重新导入本版本生成目录，真机检查提醒授权后再发布。
- 日期算法维护在 `server/recurrence.js`，修改后运行 `node scripts/sync-recurrence.mjs` 更新小程序副本，`npm test` 会检查两者是否一致。

## 0.5.1 同步和提醒体验

- 桌面端、微信小程序和 Chrome 展示最近同步时间，今日完成度以今天截止的任务为准。后台刷新失败保留上次列表。
- 挂件移至工作区边缘 10 像素以内会自动吸附，锁定后不吸附。桌面窗口可提示客户端和服务页面版本不一致。
- Chrome 弹窗内完成待办后可在 6 秒内撤销。小程序重新打开未来提醒的详情时查询本次微信订阅状态，已订阅不代表已经送达。

## 0.5.0 独立桌面月历与 Chrome 扩展

| 独立月历 | Chrome 工具栏 |
| --- | --- |
| <img src="docs/images/calendar-standalone.png" alt="月历独立窗口" width="290"> | <img src="docs/images/chrome-popup.png" alt="浏览器今日清单" width="300"> |

**桌面端**可以同时显示完整窗口、待办挂件和独立月历。点击主窗口顶部的日历图标，或从托盘菜单选择「独立月历」。命令行启动可使用 `npm run desktop -- --calendar`。

- 点击挂件标题栏的「挂件外观」，可以设置 40% 到 100% 的不透明度、切换极简模式、锁定位置和大小。月历默认使用极简模式。两个挂件分别保存这些设置以及窗口位置、大小和置顶状态。
- 极简模式收起工具栏、快捷输入和页脚。按 Ctrl+N（Mac 使用 ⌘N）调出输入框，或选中日期后点「添加安排」。再次打开外观设置可恢复完整界面。
- 其他窗口仍在显示时，关闭按钮只隐藏当前窗口。关闭最后一个可见窗口时应用托盘或退出偏好。重启时优先打开上次使用的窗口，其他挂件可通过托盘重新打开。
- 升级时需同时更新客户端和提供网页的拾光服务端。只安装新客户端、继续连接旧版页面时，新增的挂件入口和外观面板可能不可用。

### 安装 Chrome 工具栏扩展

1. 更新拾光服务端至 0.5.0。打开 `chrome://extensions`，开启开发者模式，选择「加载已解压的扩展程序」，选中本仓库的 `chrome-extension/`。使用 ZIP 包时先解压，再选包含 `manifest.json` 的目录。
2. 在扩展菜单中固定「拾光待办 · 随手记」。输入自己的 HTTPS 服务根地址、拾光账号和密码，确认浏览器的站点授权。本机测试可用 `http://127.0.0.1:3001`。远程 HTTP 地址不受支持。
3. 每次打开可看今日及逾期待办。键入标题后按 Enter 快速添加，也可切换明天或无日期。点击列表中的任务可标记完成。「打开拾光」使用网页独立登录状态。
4. 在普通网页点击扩展，再点「＋ 当前网页」，核对标题和链接后点「添加」。链接只保留协议、域名、端口和路径，写入待办备注。查询参数和锚点会被移除，部分网页的具体位置可能因此丢失。

扩展不常驻读取网页或浏览历史。登录凭证保存在 Chrome 会话存储中，浏览器重启后可能需要重新登录。服务地址保存在本机，不保存密码。不要将敏感页面的标题或路径发送到不可信的服务。升级源码后在扩展管理页点「重新加载」。商店发布使用不同扩展 ID 时，需同步更新服务端允许的来源。

运行 `npm run test:chrome` 可在独立的 Chromium 测试配置中验证扩展。需可用的测试 MySQL 和 Playwright Chromium，可通过 `CHROME_BIN` 指定 Chrome for Testing。测试副本预先允许回环地址，实际安装仍需手动确认站点权限。

## 0.4.0 微信小程序

| 入口 | 使用方法 |
| --- | --- |
| 待办首页 | 先看今天剩余和逾期数量。点完成后，6 秒内可在当前页面撤销最近一次完成。 |
| 快捷添加 | 输入「明天下午三点提醒我开会」「下周一早上九点半去机场」或「半小时后取快递」，查看输入框下的日期和时间预览。 |
| 语音 | 进入语音页后按住说话，松开结束，上滑取消。也可点按开始和结束。识别后检查文字，再确认添加。 |
| 微信提醒 | 识别的时间按本地时区保存。点「去详情开启」并允许一次性订阅，才能收到微信通知。 |
| 我的 → 离线查看 | 默认关闭。开启后，冷启动可先显示本机只读快照。联网并同步成功后恢复编辑。 |

离线查看会在本机保存最近一次同步的任务标题、分组、日期、提醒和状态，不保存备注和录音。快照 7 天后失效，关闭开关、退出登录、撤回同意或切换服务器时清除。共用设备请保持关闭。升级后请阅读更新的隐私政策，涉及微信授权的操作需要重新确认。

## 0.3.1 稳定性更新

- **微信小程序**支持连续添加。上一条保存返回时会保留正在编辑的内容。发送失败后可在当前页重新提交，重试沿用原日期与分组。失败记录仅保存在本次页面会话中，退出前请确认保存成功。
- **弱网与同步**。登录后可通过一次请求读取同步版本、任务和分组。再次进入时先显示内存中的数据，刷新失败保留清单并提供重试。首次启动仍需联网登录，尚不支持离线写入队列。
- **日历与语音**。小程序切月时同步选中日期，录入区显示目标日期。首页分开统计今日待办和逾期事项。语音识别后可直接确认添加，也可返回编辑。「明天开会」能设置截止日期，从 0.4.0 起，支持识别常见时间表达，微信通知仍需在详情中授权。
- **桌面挂件**。选「日历视图」可查看月历和选中日期的任务。快捷录入默认使用选中日期。Electron 主进程统一调度提醒，单独启动挂件也可触发，退出应用后停止。
- **登录同意**。用户须亲自勾选协议。关闭提示框不会代为同意。

建议先备份数据库，再升级服务端、重新构建桌面客户端和小程序。新版服务启动时自动创建 `task_submissions` 表，按用户和请求编号识别重复提交。旧版服务仍可读取清单，但没有重试去重能力。更新源码不会自动更新已安装的客户端或已上线的小程序。

### 微信小程序本机配置

1. 复制根目录的 `miniprogram.local.example.json` 为 `miniprogram.local.json`。填写小程序 AppID 和实际 HTTPS 服务地址，地址末尾不加斜杠。AppSecret 仅配置在服务端。
2. 在项目根目录运行 `npm run mini:prepare`，将生成的 `release/0.7.1/miniprogram/` 导入微信开发者工具。源码变更后重新运行命令。请勿直接编辑生成目录。
3. 按[移动端指南](docs/mobile-and-miniprogram.md)配置 request 合法域名、WechatSI 插件和订阅提醒，再用真机验证登录、连续录入、断网重试和语音授权。

本机配置与生成目录均由 Git 忽略。调试加载速度时，开发者工具控制台中的「待办加载耗时」分别记录身份校验、数据加载与下一次渲染回调的毫秒数，不记录任务内容。

## 部署指南

- [Docker 完整部署文档](docs/docker-deployment.md)：服务器或本机 Docker 部署，包含源码准备、密码配置、启动验证、SSH 隧道连接、备份恢复、更新和排障。
- [远程访问指南](docs/remote-access.md)：让其他电脑、iPhone/iPad 通过局域网 HTTP、服务端原生 HTTPS 或 nginx / Caddy 反向代理连接，原生与 Docker 部署均适用。
- [移动端与微信小程序指南](docs/mobile-and-miniprogram.md)：服务端微信登录配置、小程序导入与合法域名、Android APK 构建和 iOS Xcode 工程。

默认只能在服务器本机或通过 SSH 隧道访问。直接通过 IP 或域名访问时，需要在服务端配置允许的地址；公网必须使用 HTTPS。GitHub 源码若缺少 `package-lock.json`，请按文档上传完整本地源码后再构建。

## 产品截图

以下截图使用演示账号和示例任务。

### 我的待办

按分组、截止日期和优先级整理任务，查看今日安排、重要事项和完成进度。

![我的待办主界面](docs/images/dashboard.png)

## 特色功能

### 四象限：区分重要与紧急

结合重要性、优先级和截止日期自动归类。高优先级或未来两天内到期（含逾期）的未完成任务视为紧急。

![四象限任务视图](docs/images/quadrants.png)

### 日历与甘特图

日历按截止日期查看每日安排；甘特图展示任务的起止日期，支持双周和月度视图。

<details>
<summary>查看日历和甘特图截图</summary>

**日历视图**

![日历视图](docs/images/calendar.png)

**甘特图**

![甘特图](docs/images/gantt.png)

</details>

### 桌面挂件：置顶、缩小与多视图

挂件可置顶、拖动和调整大小，支持待办清单、今日聚焦、四象限、日历、甘特图和完成记录，与主窗口共用数据。置顶选择独立保存，在显示、恢复和失焦时重新应用原生窗口层级，不通过定时抢焦点保持置顶。

置顶不能覆盖 UAC 安全桌面或独占全屏应用；多个置顶软件同时争抢层级时，不保证永久压过对方。macOS 挂件开启置顶时还会设置跨桌面与全屏空间显示，实际效果需在 Mac 上验收。

<table>
  <tr>
    <th>置顶待办清单</th>
    <th>挂件四象限</th>
    <th>月历与当日安排</th>
  </tr>
  <tr>
    <td><img src="docs/images/widget-list.png" alt="置顶桌面挂件的待办清单" width="300"></td>
    <td><img src="docs/images/widget-quadrants.png" alt="桌面挂件的四象限视图" width="300"></td>
    <td><img src="docs/images/widget-calendar-031.png" alt="桌面挂件日历和选中日期的任务" width="280"></td>
  </tr>
</table>

### 快捷录入：一句话设置日期

输入「明天 提交产品方案」后按 Enter 保存，自动识别截止日期；也可直接设置重要性和优先级。桌面客户端支持 `Ctrl+Shift+Space` 唤出挂件录入。App、支持语音识别的浏览器和微信小程序可用语音填入待办内容，确认后再添加。

![挂件快捷录入与日期、重要性、优先级设置](docs/images/quick-entry.png)

### 多端同步与提醒

Web、Android / iOS App、微信小程序以及桌面客户端连接同一个服务端、登录同一个拾光账号时，前台每 5 秒检查数据版本，修改任务时间、内容或分组后，其他端会自动更新。截止日期按日期保存，提醒时间以 UTC 保存、按设备时区显示。

App 使用系统本地通知；网页需开启通知权限并保持页面运行，桌面客户端需保持运行。小程序通过微信一次性订阅消息提醒，需要配置模板并由用户授权。后台未运行的 App 不能接收其他端的时间变更，重新打开后会同步并重排提醒。

### 客户端连接独立服务端

客户端不启动数据库或后端，可在登录页、窗口或托盘中打开服务器设置。地址支持 `http://` 与 `https://`，可填写本机、局域网 IP 或域名；对非本机地址使用 HTTP 时会提示明文传输风险。HTTPS 证书必须受系统信任，客户端不提供跳过证书校验的选项。登录页会显示当前连接的服务器地址。关闭客户端不会停止独立服务。

远程连接需要先在服务端开启，见 [远程访问指南](docs/remote-access.md)。

<details>
<summary>查看服务器设置截图</summary>

<img src="docs/images/server-settings.png" alt="桌面客户端的服务器地址设置" width="560">

</details>

## 架构与项目结构

```text
src/                         React + TypeScript 界面与多视图
server/                      Express API、MySQL、账号与会话
  config.js                  用户配置加载与校验
  schema.sql                 用户、分组、任务、会话表结构
  init-db.js                 幂等数据库初始化入口
electron/                    Electron 客户端、挂件、托盘、连接设置
android/ / ios/              Capacitor 生成的 Android 与 iOS 原生工程
capacitor.config.json        App 标识、名称与网页资源目录
miniprogram/                 原生微信小程序（页面、请求与任务逻辑）
scripts/                     Windows 部署、服务端打包与 Android 构建脚本
Dockerfile / compose.yaml    Docker 镜像与 MySQL 容器部署
compose.https.yaml           Docker 容器原生 HTTPS 叠加配置
.env.docker.example          Docker 专用配置模板（密码留空）
tests/                       接口、UI、桌面及部署回归测试
public/                      图标等静态资源
docs/                        Docker、远程访问、移动端文档与截图
server-config.example.json   不含真实密码的配置模板
```

服务端常驻运行并提供页面和 API，数据保存在 MySQL。客户端只连接服务端，不启动数据库或后端，不携带数据库密码；关闭客户端不会停止独立服务。不同服务器地址的登录状态相互隔离。

## 快速开始：源码运行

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

输出位于 `release/0.7.1/`，文件名含 `macOS arm64` 或 `macOS x64`，每种架构生成 DMG 和 ZIP。打包脚本拒绝在 Windows/Linux 上执行，不复用 Windows 的 Electron 二进制。图标由已有 SVG 转换为 ICNS。

客户端保留服务器设置、独立登录状态、桌面挂件和关闭询问，并补齐 macOS 应用菜单及 `⌘` 快捷键。它不会启动后端或携带数据库配置；可连接 Mac 本机服务端，或按远程访问指南连接其他服务器。

目前仅完成源码、构建参数和图标转换检查，尚未在 Mac 构建或安装验证；不包含 Apple Developer 签名、公证或 App Store 分发。

## iPhone / iPad 网页布局

手机使用胶囊式列表筛选和底部六视图导航，支持分组筛选与管理、快捷录入、提醒时间、完整任务详情和完成记录；平板保留较宽的多列布局。触控输入字号不小于 16px，常用按钮提供较大的点击区域，弹窗按可视空间调整并可内部滚动。

手机日历以日期与任务数量展示月份，点击日期后查看当天任务；甘特图提供一周视图，时间轴只在局部横向滚动。页面保留 Safari 安全区和缩放能力，不要求安装原生 App。

服务端开启局域网或 HTTPS 访问后，iPhone/iPad 在 Safari 中打开同一服务器地址即可使用，见 [远程访问指南](docs/remote-access.md#iphone--ipad-与其他浏览器)。响应式布局已通过触控尺寸自动化回归，尚未在真机上验收。

## Android / iOS App 与微信小程序

Android 和 iOS App 用 Capacitor 打包同一套网页界面，首次打开填写服务器 HTTPS 地址即可登录。微信小程序为原生实现，提供待办列表、今日、四象限、日历、已完成、分组管理和任务编辑；首次用账号密码登录或注册时可顺带绑定当前微信，之后打开小程序自动登录。三者都只连接服务端，不保存数据库配置，账号与数据和桌面端互通。

```powershell
npm run android:debug   # 需要 Node.js 24+、JDK 21 和 Android SDK 37，输出调试 APK
npm run ios:open        # 仅在 Mac 上执行，同步工程后用 Xcode 构建
```

小程序按上方「微信小程序本机配置」生成导入目录，并设置 request 合法域名。微信登录需要在服务端配置小程序 AppID 和 AppSecret，AppSecret 只保存在服务器上。详细步骤与已知限制见 [移动端与微信小程序指南](docs/mobile-and-miniprogram.md)。

目前 Android APK 已能在 Windows 上构建，但尚未在模拟器或真机上运行；iOS 工程尚未在 Mac 上构建；小程序已通过逻辑测试和真实服务端联调，尚未在微信开发者工具中运行。App 图标仍为默认资源，小程序暂不提供甘特图。

## Docker 部署（0.7.1）

首次部署请先阅读 [Docker 完整部署文档](docs/docker-deployment.md)，确认源码包含匹配的 `package-lock.json`。默认只在宿主机本机发布端口，远程服务器可通过 SSH 隧道连接；需要直接访问时按 [远程访问指南](docs/remote-access.md#5-docker-部署的远程访问) 配置，不要开放数据库端口。

安装 Docker Engine 28+ 或最新版 Docker Desktop，并使用 Docker Compose v2.20+；Windows 的 Docker Desktop 需启用 Linux 容器。无需在宿主机安装 Node.js 或 MySQL。

```powershell
Copy-Item .env.docker.example .env.docker
# 编辑 .env.docker，填写两个不同的强密码
docker compose --env-file .env.docker up -d --build --wait
```

首次构建生成本地镜像 `shiguang-todo:0.7.1`，启动 MySQL 8.4 和服务端；MySQL 就绪后自动幂等建表。浏览器和桌面客户端连接 `http://127.0.0.1:3001`。若原生服务已占用 3001，将 `APP_PORT` 改为其他空闲端口，并同步修改客户端地址。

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
| `npm run pack:win` | 构建 Windows 客户端 ZIP，输出到 `release/0.7.1/` |
| `npm run pack:server` | 将已构建页面、后端和运行依赖打包到 `release/0.7.1/server/` |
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
