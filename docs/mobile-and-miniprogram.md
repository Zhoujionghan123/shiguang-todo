# 拾光待办移动端与微信小程序指南

拾光待办提供三种移动端：

| 客户端 | 实现方式 | 源码目录 | 当前状态 |
| --- | --- | --- | --- |
| Android App | Capacitor 打包现有 React 界面 | `android/` | 可在 Windows 构建调试 APK，尚未在真机或模拟器上验收 |
| iOS App（iPhone / iPad） | Capacitor 打包现有 React 界面 | `ios/` | 已生成 Xcode 工程，需在 Mac 上构建，尚未验证 |
| 微信小程序 | 原生小程序，支持微信一键登录 | `miniprogram/` | 已通过 Node 逻辑、真实服务端联调和静态检查，尚未在微信开发者工具或真机运行 |

三种客户端都只连接拾光待办服务端，不携带数据库配置，账号和数据与桌面端、网页端互通。

## 1. 服务端准备

移动端按公网访问设计，服务端必须满足以下条件：

1. **使用 HTTPS**，证书受手机系统信任。App 和小程序都不能连接 HTTP 地址，也不接受自签名证书。可使用服务端原生 HTTPS 或 nginx / Caddy 反向代理，见 [远程访问指南](remote-access.md#3-原生服务端https)。
2. **在允许地址中加入域名**。将域名写入 `server-config.json` 的 `network.allowedHosts`，Docker 部署则写入 `.env.docker` 的 `ALLOWED_HOSTS`。使用反向代理时同时按指南配置 `trustProxy` / `TRUST_PROXY`。
3. **服务端版本包含移动端接口**。在手机浏览器中打开 `https://你的域名/api/health`，返回内容应包含 `"service":"shiguang-todo"`。

### 移动端鉴权方式

浏览器和桌面端继续使用 HttpOnly Cookie。App 与小程序使用令牌：

- 请求头带 `X-Shiguang-Auth: token` 时，登录、注册和微信登录只在响应中返回令牌，不写入 Cookie。之后的请求通过 `Authorization: Bearer <令牌>` 鉴权，不会回退到 Cookie。
- 令牌有效期与 Cookie 会话相同，均为 7 天。数据库只保存令牌哈希，退出登录后令牌立即失效。
- 跨域只对 Capacitor 内置来源 `capacitor://localhost`（iOS）和 `https://localhost`（Android）开放，仅限 `/api/`，不允许携带凭据，并且必须使用令牌方式。其他网页来源仍被拒绝。
- 小程序的 `wx.request` 不支持 PATCH，因此令牌请求可以用 `POST` 加 `X-HTTP-Method-Override: PATCH` 或 `DELETE` 代替。此方式只对令牌请求有效，其他值返回 400。

## 2. 微信小程序

### 2.1 服务端配置微信登录

微信一键登录需要小程序的 AppID 和 AppSecret，在[微信公众平台](https://mp.weixin.qq.com/)的「开发管理 → 开发设置」中查看。**AppSecret 只能保存在服务器本机**，不要写入小程序代码、提交到 Git 或发给他人。

原生部署时编辑 `server-config.json`：

```json
"wechat": {
  "appId": "wx 开头的 18 位 AppID",
  "appSecret": "32 位 AppSecret"
}
```

Docker 部署时编辑 `.env.docker`：

```ini
WECHAT_APP_ID=wx 开头的 18 位 AppID
WECHAT_APP_SECRET=32 位 AppSecret
```

修改后重启服务端，启动日志会显示微信登录已启用。两项都留空时不启用微信登录，小程序仍可使用邮箱密码登录，微信按钮会提示服务端尚未配置。格式错误时服务端拒绝启动。一键部署脚本重新维护 MySQL 配置时，会原样保留已有的 `wechat` 和 `network` 配置。

### 2.2 配置并运行小程序

1. 安装[微信开发者工具](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)，选择「导入项目」，目录选择仓库中的 `miniprogram/`。
2. 将 `miniprogram/project.config.json` 中的 `appid` 改为你的 AppID。仓库中的 `touristappid` 只是占位值，无法使用微信登录。
3. 将 `miniprogram/config.js` 中的 `API_BASE` 改为服务端地址，例如 `https://todo.example.com`。只填写协议、域名和可选端口，末尾不要加 `/`。保留示例地址时，小程序会提示先完成配置。
4. 在微信公众平台「开发管理 → 开发设置 → 服务器域名」中，将同一地址加入 **request 合法域名**。微信要求该域名使用 HTTPS 并已完成 ICP 备案，使用非 443 端口时也要一并配置。
5. 在开发者工具中编译预览。调试阶段可在详情中暂时关闭域名校验，正式上传前必须重新开启。

### 2.3 登录与绑定

- **首次登录时绑定**：第一次用邮箱和密码登录或注册时，表单下方的「绑定当前微信，下次打开自动登录」默认勾选，登录成功即完成绑定，不需要再输一次密码。取消勾选则只登录、不绑定。
- **免登**：绑定后再打开小程序，会在后台调用微信登录直接进入待办，不显示登录页。登录过期时也会这样自动续期。登录页的「微信一键登录」按钮效果相同。
- **退出登录**：在「我的」页主动退出后，本机暂停自动登录，避免退出后又被自动登录。下次用密码或微信一键登录成功后恢复。
- **更换绑定**：一个微信只能绑定一个拾光账号，一个账号也只绑定一个微信。用密码登录并勾选绑定时，账号会改绑到当前微信，原来绑定的微信随之解除。如果当前微信已绑定其他账号，本次不会改动绑定，登录照常完成，并会提示原因；需要先在原账号中解除绑定。
- **在「我的」页绑定或解绑**：登录后未绑定时，可在「我的」页绑定当前微信，需再次输入密码确认；也可以随时解除绑定。
- 绑定授权由服务端签发，10 分钟内有效，只能使用一次。
- 服务端只保存微信的 openid，不保存 `session_key`，也不获取头像、昵称或手机号。

### 2.4 小程序功能范围

- **待办**：查看全部、今日、四象限、日历和已完成视图，下拉刷新，并显示今日剩余数量和完成进度。
- **快捷录入**：在今日视图中，新任务默认今天到期；在日历视图中，默认使用所选日期。支持在标题前输入「今天」「明天」「后天」设置截止日期，与桌面端一致。
- **任务编辑**：可编辑标题、备注、分组、优先级、开始和截止日期、重要性和完成状态，也可删除任务。
- **分组**：可新建、修改颜色和名称、删除分组，也可点击分组筛选待办。
- **我的**：显示账号信息和微信绑定状态，可退出登录，并显示当前服务器地址。

小程序暂不提供甘特图和桌面挂件，需要这些功能时请使用桌面端或网页。

## 3. Android App

### 3.1 构建环境

| 工具 | 版本 |
| --- | --- |
| Node.js | 24 或更高（Capacitor 9 要求） |
| JDK | 21 |
| Android SDK | Platform 37、Build-Tools 37 |

设置以下环境变量，路径改为实际安装位置：

```powershell
$env:JAVA_HOME = 'D:\Android\jdk-21'
$env:ANDROID_HOME = 'D:\Android\sdk'
# 可选：将 Gradle 缓存放到空间充足的磁盘
$env:GRADLE_USER_HOME = 'D:\Android\gradle-home'
```

首次构建时，Gradle 会下载 Gradle 9.8.2 和 Android 依赖。网络受限时，可从可信镜像下载 `gradle-9.8.2-all.zip`，并按官方 `.sha256` 校验后放入 Gradle 缓存。

### 3.2 构建调试 APK

```powershell
npm ci
npm run android:debug
```

脚本依次检查 Node.js 版本和环境变量，然后构建网页、同步到 Android 工程，最后执行 Gradle 构建。安装包输出位置：

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

将 APK 传到手机安装，需要在系统中允许安装未知来源应用。也可以执行 `npx cap open android`，在 Android Studio 中运行到模拟器或真机。

仓库里没有放应用图标、启动图和 `gradle-wrapper.jar`，它们与 Capacitor 模板完全相同。`npm run android:debug`、`npm run cap:sync` 和 `npm run ios:open` 会从 `node_modules/@capacitor/cli` 自动补齐这些文件。新克隆的仓库如果要直接用 Android Studio 或 Xcode 打开，请先执行一次 `npm run cap:sync`。更换图标时，直接替换对应的 PNG 即可，脚本不会覆盖已有文件。

项目路径包含中文时，Android Gradle 插件默认会拒绝构建。`android/gradle.properties` 中已设置 `android.overridePathCheck=true` 处理这一问题。

### 3.3 正式版

`npm run android:release` 可以生成 release 构建，但仓库没有配置签名，生成的 APK 未签名，不能直接安装或上架。正式发布前，需要自行创建签名密钥，并在 `android/app/build.gradle` 中配置 `signingConfigs`。密钥文件和密码不要提交到 Git。

## 4. iOS App（iPhone / iPad）

iOS 工程只能在 macOS 上构建，需要 Node.js 24+ 和 Xcode。Capacitor 9 使用 Swift Package Manager 管理依赖，不需要安装 CocoaPods。

```bash
npm ci
npm run ios:open
```

该命令会构建网页、同步到 `ios/` 工程，然后打开 Xcode。在 Xcode 中选择 `App` 目标：

1. 在「Signing & Capabilities」中选择自己的开发团队。如果 Bundle Identifier `com.shiguang.todo` 已被占用，请改为自己的标识。
2. 选择模拟器或连接的 iPhone / iPad 运行。

在真机上运行需要 Apple 开发者账号。分发到 TestFlight 或 App Store 需要付费开发者计划，以及签名、隐私说明和审核材料，本项目不包含这些内容。

只想在 iPhone / iPad 上使用时，无需安装 App，用 Safari 打开服务器地址即可，见 [远程访问指南](remote-access.md#iphone--ipad-与其他浏览器)。

## 5. App 使用说明

首次打开 App 时，先填写服务器地址，例如 `todo.example.com` 或 `https://todo.example.com:8443`。App 会检查该地址是否为拾光待办服务端，确认后进入登录页，之后可以在登录页修改服务器地址。

- 只支持 HTTPS。地址中只填写协议、域名和端口，不要包含路径。
- 更换服务器地址会清除当前登录状态。
- 登录令牌保存在 App 的本地存储中，退出登录后清除。

App 使用与网页相同的手机布局，包括六视图导航、快捷录入、任务详情和完成记录。桌面挂件、托盘和全局快捷键只在桌面客户端中提供。

## 6. 已知限制

- Android APK 只在 Windows 上完成了构建，尚未在模拟器或真机上运行。iOS 工程尚未在 Mac 上构建。
- 小程序尚未在微信开发者工具或真机上运行。目前的验证包括：Node 环境下的页面逻辑测试、基于真实服务端的登录、绑定、增删改查联调，以及页面结构和事件绑定的静态检查。
- App 图标和启动图使用 Capacitor 默认资源，正式发布前需要替换。
- 不支持离线使用和推送通知，所有数据实时读写服务端。
- 小程序不提供甘特图和桌面挂件。

## 7. 排障

| 现象 | 处理 |
| --- | --- |
| App 提示「无法连接该服务器」 | 在手机浏览器中打开 `https://域名/api/health`，确认能访问且证书有效；同时检查 `allowedHosts` 是否包含该域名 |
| App 提示「该地址不是拾光待办服务端」 | 地址指向了其他网站、反向代理没有转发 `/api/`，或域名不在 `allowedHosts` 中（服务端返回 403） |
| 小程序提示配置 request 合法域名 | 检查微信公众平台中的域名配置、HTTPS 证书和 ICP 备案，确认 `config.js` 中的地址与配置一致 |
| 微信登录提示服务端尚未配置 | 服务端没有配置 AppID 和 AppSecret，或修改配置后没有重启 |
| 微信登录提示凭证无效 | `project.config.json` 中的 AppID 与服务端配置不一致，或 AppSecret 已重置 |
| 请求返回 403 | 访问地址不在允许列表中，或反向代理配置不正确，见 [远程访问指南](remote-access.md#连接问题) |
| Android 构建提示 Node.js 版本过低 | Capacitor 9 需要 Node.js 24+，切换版本后重新执行 |
