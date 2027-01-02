# design.md

DSH Web Gateway 为 DeepSeek Harness Desktop 和 Web 用户提供浏览器访问入口，复用现有宿主的工作区与会话。

本文档只记录可核对的系统约定与实现入口，不规定实现路径。

| 范围 | 设计 | 实现入口 |
| --- | --- | --- |
| 系统目标 | 目标：通过本地监听和 Cloudflare Tunnel 访问同一 DSH 宿主；边界：不启动第二个宿主，不复制工作区或会话；验收：分别通过两个入口打开同一宿主时，浏览器显示同一工作区与会话。 | [README](README.md)、[宿主入口](src/host/index.js) |
| 功能边界 | 目标：本地监听与 Tunnel 入口可独立启停，也可随 DSH 插件开关一并停用；边界：停用或卸载插件不停止宿主、不改写入口开关，旧配置显式暂停时保持关闭；验收：`npm test` 覆盖入口独立启停、旧配置暂停及卸载后监听器关闭。 | [宿主入口](src/host/index.js)、[运行测试](tests/runtime.test.js) |
| 配置与构建 | 目标：安装后默认仅开放需认证的 `127.0.0.1:18430` 入口并兼容 DSH `0.4.x`（`>=0.4.0-rc.1 <0.5.0-0`）；边界：拒绝通配绑定，配置只保存凭据引用，拒绝低于 `0.4.0-rc.1` 或 `0.5+` 的 DSH 运行时；验收：`npm run check`、`tests/compatibility.test.js` 通过，且在隔离 profile 以默认配置冷启动时仅本地入口监听、匿名访问返回 `401`。 | [配置](src/host/config.js)、[包清单](package.json)、[版本测试](tests/compatibility.test.js) |
| 认证与代理 | 目标：为获准访问者提供 owner 权限以及 HTTP、流式响应和 WebSocket 访问；边界：默认未设密码时拒绝访问，不信任浏览器传入的宿主身份，不改变宿主原生登录，关闭 Basic Auth 后可达入口访问者直接获得 owner 权限；验收：`npm test` 覆盖认证撤销、身份隔离、流式转发与 WebSocket 双向转发。 | [认证](src/host/auth.js)、[代理](src/host/proxy.js)、[访问测试](tests/access.test.js) |
| Cloudflare Tunnel | 目标：提供临时地址与固定域名、托管连接器安装卸载，并区分连接器在线与公开路由已验证；边界：源站仅绑定回环，连接未注册或源站未关闭时不报告已连接或已停止，路由验证不携带凭据、不代替登录、不修改 Cloudflare 配置；验收：`npm test` 覆盖连接就绪、失败、关闭及探针仅接受当前固定域名标记。 | [Tunnel](src/host/cloudflare.js)、[连接器](src/host/managed-cloudflared.js)、[路由验证](src/route-check.js)、[访问测试](tests/access.test.js)、[运行测试](tests/runtime.test.js) |
| 设置与目录选择 | 目标：在插件详情页配置入口、复制访问地址，并在远程浏览器中浏览与创建宿主目录；边界：设置页仅在插件详情提供，管理接口仅允许 owner 调用，状态与分享地址不暴露凭据，Desktop 保留原生目录选择器；验收：`npm test` 覆盖引导注册、凭据元数据与双入口目录浏览，且在设置页修改端口后生效。 | [设置面板](src/client/panel.js)、[目录浏览](src/host/directory-browser.js)、[界面测试](tests/client.test.js)、[运行测试](tests/runtime.test.js) |
| 发布 | 目标：以无前导零的单调递增日期版本 `YYYY.M.D` 发布可安装的 npm 包；边界：同一日期仅发布一个正式版本，标签、包清单与锁文件版本号须一致，任一检查未通过不发布；验收：`node scripts/check-release-version.mjs` 与发布工作流在上传 npm 前完成版本校验、构建、测试及打包安装检查。 | [发布工作流](.github/workflows/publish.yml)、[版本校验](scripts/check-release-version.mjs) |
