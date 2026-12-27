# design.md

DSH Web Gateway 为 DeepSeek Harness Desktop 和 Web 用户提供浏览器入口，以访问现有宿主的工作区和会话。

本文档只记录可核对的系统约定与实现入口，不规定实现路径。

| 范围 | 设计 | 实现入口 |
| --- | --- | --- |
| 系统目标 | 目标：从本地监听和 Cloudflare Tunnel 访问同一 DSH 宿主；边界：不启动第二个宿主，不复制工作区或会话；验收：分别通过两个入口打开同一宿主，浏览器显示同一工作区和会话。 | [README](README.md)、[宿主入口](src/host/index.js) |
| 功能边界 | 目标：两个入口可独立启停，也可通过 DSH 插件开关一并停用；边界：停用插件不停止宿主、不改写入口开关，旧配置显式暂停时仍保持关闭；验收：`npm test` 覆盖入口独立启停、旧配置暂停和卸载后的监听器关闭。 | [宿主入口](src/host/index.js)、[运行测试](tests/runtime.test.js) |
| 配置与构建 | 目标：安装后默认只开放需认证的 `127.0.0.1:18430` 入口；边界：拒绝通配绑定，配置只保存凭据引用，DSH 运行时须满足包清单声明的兼容范围；验收：`npm run check` 与版本准入测试通过，且在隔离 profile 以默认配置冷启动时仅本地网关入口监听、匿名访问返回 `401`。 | [配置](src/host/config.js)、[包清单](package.json)、[版本测试](tests/compatibility.test.js) |
| 认证与代理 | 目标：为获准访问者提供 owner 权限以及 HTTP、流式响应和 WebSocket 访问；边界：默认未设密码时拒绝访问，不信任浏览器传入的宿主身份，不改变宿主原生登录，关闭 Basic Auth 后不再阻止可达入口的访问者获得 owner 权限；验收：`npm test` 覆盖认证撤销、身份隔离、流式转发和 WebSocket 双向转发。 | [认证](src/host/auth.js)、[代理](src/host/proxy.js)、[访问测试](tests/access.test.js) |
| Cloudflare Tunnel | 目标：提供临时地址和固定域名、管理连接器，并区分连接器在线和公开路由已验证；边界：源站只绑定回环，连接未注册或源站未关闭时不分别报告已连接或已停止，路由验证不携带凭据、不代替登录、不修改 Cloudflare 配置；验收：`npm test` 覆盖连接就绪、失败和关闭，以及探针仅接受当前固定域名入口的标记。 | [Tunnel](src/host/cloudflare.js)、[连接器](src/host/managed-cloudflared.js)、[路由验证](src/route-check.js)、[访问测试](tests/access.test.js)、[运行测试](tests/runtime.test.js) |
| 设置与目录选择 | 目标：用户可从插件详情设置入口、复制访问地址并在远程浏览器选择宿主目录；边界：设置页只在插件详情提供，管理接口仅允许 owner 使用，设置状态和分享地址不暴露凭据，Desktop 保留原生选择器；验收：`npm test` 覆盖引导注册、凭据元数据与两个入口的目录浏览，且在真实设置页修改并展开本地监听后显示新端口。 | [设置面板](src/client/panel.js)、[目录浏览](src/host/directory-browser.js)、[界面测试](tests/client.test.js)、[运行测试](tests/runtime.test.js) |
| 发布 | 目标：以无前导零的 `YYYY.M.D` 发布可安装的 npm 包；边界：同一日期只发布一个正式版本，标签、包清单与锁文件须一致，检查未通过不发布；验收：发布工作流拒绝无效日期和不一致的标签，并在上传 npm 前完成构建、测试和打包安装检查。 | [发布工作流](.github/workflows/publish.yml)、[版本校验](scripts/check-release-version.mjs) |
