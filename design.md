| 设计项 | 当前设计 |
| --- | --- |
| 安装与兼容 | `dsh-web-gateway@0.3.1`，面向 DSH Desktop 和 Web `0.3.0-rc.1` 和 `0.3.0-rc.2`，要求 Node ≥24.9。Cordis 装载 `web-gateway`，界面入口为「设置 → Web Gateway」。 |
| 功能开关 | 本地监听、Basic Auth、Cloudflare Tunnel 独立配置。插件总开关关闭时停止两个入口。 |
| 本地监听 | 默认开启，监听 `127.0.0.1:18430`。支持具体 IPv4 或 IPv6 地址及 1–65535 端口，使用 HTTP。 |
| Basic Auth | 默认开启，两个入口共用账号和密码。默认账号为 `admin`，密码通过 `DSH_WEB_GATEWAY_PASSWORD` 引用读取。开启但未设密码时拒绝访问。 |
| 免登录访问 | 关闭 Basic Auth 后，已启用的入口无需登录即可访问。经插件入口连接的访问者拥有完整 DSH 权限。 |
| 旧版认证配置 | 旧 Native 配置在认证开关开启时拒绝访问。可在设置中开启 Basic Auth 并设置密码来迁移。 |
| 宿主身份 | 插件通过自己的认证 provider 将请求映射为宿主 owner Peer。代理移除浏览器 Cookie、Authorization 和外部私有身份头，过滤宿主登录路径中的 Token 参数。 |
| 认证变更 | 修改认证设置或密码会断开两个插件入口上的现有连接。宿主自身登录独立。 |
| Cloudflare Tunnel | 默认关闭。独立回环源站转发到同一 DSH 宿主，关闭本地监听后仍可运行。 |
| 临时地址 | Quick Tunnel 自动分配回环端口和公网地址。获取公开地址且连接器注册成功后显示已连接。 |
| 固定域名 | 配置公开域名和隧道令牌，在 Cloudflare 将流量指向插件源站，默认 `http://127.0.0.1:18431`。令牌引用为 `DSH_WEB_GATEWAY_CF_TOKEN`。 |
| 连接器管理 | 设置页支持安装、更新和卸载 `cloudflared`。从官方发布下载并校验 SHA-256，托管版本优先，也可在配置中指定可执行文件。 |
| Tunnel 生命周期 | 默认启动超时 30 秒。配置变化可取消启动，进程异常退出时显示错误并提供重试。 |
| 代理 | 校验入口的 Host 和 Origin，转发 HTTP、流式响应及 WebSocket。上游地址由当前宿主 WebServer 提供。 |
| 浏览器界面 | 网关运行 DSH Web 客户端，沿用浏览器账号、快捷键、附件上传和文件预览下载。工作区与会话由同一宿主管理。 |
| 客户端模块 | 网关沿用宿主的客户端模块。Desktop 网关保留右侧浏览器标签，并在网页中使用 iframe。 |
| 工作区目录 | 网关复用 DSH 网页目录选择器，列出或创建宿主机目录。Desktop 保留系统选择器。 |
| 设置页 | 顺序为本地监听、Basic Auth、Cloudflare Tunnel。三项共用开关、状态点和折叠行。展开后编辑参数，输入在失焦或按 Enter 时保存。 |
| 状态与访问地址 | 设置页每 1.5 秒读取状态，显示连接器版本和操作进度。访问地址可打开、复制或扫码，链接与二维码只含入口地址。 |
| 配置与管理接口 | 设置通过 configForms 按修订号写入，密码和隧道令牌由 Credentials 保存。状态、重试和连接器管理使用宿主的 owner Fetch 路由。 |
| 构建与交付 | Host 使用 ESM，Client 打包为宿主模块并复用 DSH UI Primitives。`prepare` 构建客户端入口，Git 安装需在 profile 中允许构建。CI 检查构建、测试和打包。 |
