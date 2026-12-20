# design.md

DSH Web Gateway 为 DSH Desktop 和 Web 用户提供浏览器入口，用于访问现有宿主的工作区和会话。

本文档只记录可核对的系统约定与实现入口，不规定实现路径。

| 范围 | 设计 | 实现入口 |
| --- | --- | --- |
| 系统目标 | 目标：用户可从本地监听或 Cloudflare Tunnel 使用 DSH Web 客户端；边界：不创建独立宿主或复制工作区与会话；验收：在同一宿主启用两个入口后，分别打开两处地址可看到同一工作区和会话。 | [README](README.md)、[宿主入口](src/host/index.js) |
| 功能边界 | 目标：独立控制两个入口并支持一次关闭两者；边界：关闭网关不停止 DSH 宿主，关闭单个入口不应停止另一入口；验收：`npm test` 中入口独立启停测试通过。 | [宿主入口](src/host/index.js)、[运行测试](tests/runtime.test.js) |
| 配置与构建 | 目标：提供默认开启回环监听及认证、关闭 Tunnel 的可安装插件；边界：仅支持 DSH 0.3.0-rc.4，不接受通配绑定，插件配置不保存密码和令牌原文；验收：默认配置只在 `127.0.0.1:18430` 开放网关入口，绑定地址设为 `0.0.0.0` 时被拒绝，且 `npm run check` 通过。 | [配置](src/host/config.js)、[包清单](package.json)、[构建入口](build-client.js) |
| 认证与代理 | 目标：为获准访问者提供宿主 owner 权限以及 HTTP、流式响应和 WebSocket 访问；边界：不采信浏览器传入的宿主身份，不改变宿主自身登录，关闭认证后不再阻止可达入口的访问者取得 owner 权限；验收：`npm test` 中认证撤销、身份隔离、流式转发和 WebSocket 测试通过。 | [认证](src/host/auth.js)、[代理](src/host/proxy.js)、[访问测试](tests/access.test.js) |
| Cloudflare Tunnel | 目标：提供临时地址和固定域名两种公网入口并支持管理托管连接器；边界：源站仅监听回环地址，连接尚未注册时不报告已连接，源站关闭前不报告已停止；验收：`npm test` 中就绪、超时、取消与进程退出测试通过，固定域名部署后可通过该域名打开网关。 | [宿主入口](src/host/index.js)、[Tunnel](src/host/cloudflare.js)、[连接器](src/host/managed-cloudflared.js)、[访问测试](tests/access.test.js) |
| 设置与目录选择 | 目标：用户可修改配置、查看入口状态、复制访问地址并在网页中选择宿主机目录；边界：管理接口仅允许 owner 访问，链接和二维码不携带凭据，Desktop 原生界面保留系统目录选择器；验收：在设置页修改监听端口后，状态与复制地址显示新端口，且 `npm test` 中两个入口的目录浏览测试通过。 | [设置面板](src/client/panel.js)、[管理接口](src/host/index.js)、[目录浏览](src/host/directory-browser.js)、[运行测试](tests/runtime.test.js) |
