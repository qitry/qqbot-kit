# qqbot-kit 项目上下文

## 定位

QQ 官方机器人第三方开发框架与 CLI。CLI 与运行时均使用 Node.js + TypeScript + pnpm。

## 目录

- `packages/core` — `@qqbot-kit/core`，配置、DI、生命周期、插件、命令、中间件、存储。
- `packages/cli` — `@qqbot-kit/cli`，命令 `qqbot`。
- `packages/testing` — `@qqbot-kit/testing`，测试工具。
- `packages/plugin-admin` — 管理员命令。
- `packages/plugin-health` — 健康检查与指标。
- `packages/plugin-scheduler` — cron 定时消息。
- `packages/plugin-bing-image` — `/image` 每日 Bing 壁纸。
- `packages/plugin-fun` — 娱乐工具箱（npm 公开插件）。
- `packages/plugin-lab` — 插件能力实验室（npm 公开插件）。
- `packages/plugin-lab-sandbox` — 沙箱能力实验室（npm 公开插件）。
- `packages/plugin-ai` — OpenAI 兼容接口的 AI 对话插件（npm 公开插件）。
- `packages/create` — `create-qqbot-kit`。
- `templates/` — 脚手架模板。
- `docs/` — 中英双语文档：`docs/zh/`、`docs/en/`；插件开发拆分为 `docs/zh/plugin-development/` 与 `docs/en/plugin-development/`（各 17 篇）；`docs/api-coverage.json` 为机器可读覆盖矩阵。
- `examples/basic/` — 干净的示例项目。
- `scripts/` — 开发与 E2E 脚本。

## 关键决策

- 基于 `@tencent-connect/qqbot-nodejs`，不重造协议层。
- 扫码绑定默认使用 CLI 内置实现；`@tencent-connect/qqbot-connector` 仅作为可选适配器，不打包。
- 官方没有创建机器人 API，CLI 只提供“打开官方创建页 + 扫码绑定/手动填写凭证”。
- 插件以 npm 包名作为标识，支持本地文件/目录；参考 OpenCode 与 DeepSeek Harness 的插件模型。
- 不做 TUI；所有命令支持 `--json`，事件调试支持 NDJSON。
- 插件默认是进程内可信代码；不可信插件可声明 `qqbot.sandbox` 或加入 `plugins.sandbox`，使用锁文件、integrity、安装确认降低风险。
- 凭证绝不写入仓库；全局凭证库位于 `~/.config/qqbot/`，文件权限 0600。
- 项目配置加载时自动读取 `.env.local` / `.env`。

## 已实现

- CLI：bot、create/init、templates、project、dev/start/build/test/lint、msg、media、interaction、menu、panel、group、guild、user、api、listen、plugin、config、doctor、open、completion、update、inspect。
- CLI 管理：bot export/import（AES-256-GCM）、project upgrade/graph/eject、project add deploy docker/systemd、config edit。
- 运行时：配置、DI、生命周期、插件加载、命令自动加载、中间件预设、文件/内存存储、会话持久化、多 Bot。
- 插件：npm 包/本地目录、启停、配置校验、依赖排序、`apply(ctx)`、`ctx.effect`、`onReady`/`onStop`、`qqbot.lock.json`、`plugin search`、安装确认。
- 运行时增强：`bot.group` / `ctx.group` 群管 API、命令 `positionals` 与 usage 自动提示、`owners` / `isOwner`、场景判别交互类型、`sendButtons` / `confirm`、`app.syncPanels()`、`classifyApiError` 可操作错误、HTTP/WebSocket 代理（`proxy` / 环境变量）。
- 插件沙箱：独立子进程 + Node permission model + IPC；文件读取白名单、禁止子进程/Worker/addon、ESM hook + CJS `Module._load` 拦截常见网络模块（含裸标识符），并拦截 `process.getBuiltinModule`、`fetch` 域名白名单、256MB 堆限制。
- 官方插件：admin、health（可选 Bearer token）、scheduler（支持 `qqbot scheduler` CLI 管理任务）、bing-image（`/image` 每日 Bing 壁纸，沙箱 + Bing 域名白名单）、ai（OpenAI 兼容接口的私聊/群聊对话）。
- 官方测试/娱乐插件：fun（`/fun`、`/dice`、`/coin`、`/choose`、`/roll`、`/rps`、`/8ball`、`/fortune`、`/rate`、`/ship`、`/joke`、`/quote`、`/trivia`、`/guess`）、lab（命令/事件/中间件/存储/DI/生命周期/媒体）、lab-sandbox（沙箱命令/存储/fetch/边界）。均已公开到 npm。
- 模板：basic、agent、minimal、js、plugin；webhook 模板保留在仓库但明确不支持，CLI/运行时直接报错。
- 测试：core 39 项、CLI 17 项、testing 2 项、bing-image 4 项、fun 18 项、lab 5 项、plugin-ai 4 项、示例 1 项，共 90 项。

## 文档

- 使用、CLI、配置、运行时、插件使用、沙箱、部署、API 覆盖均有中英双语详细手册。
- 插件开发按功能拆分为 17 篇：总览、快速开始、清单、生命周期、上下文、命令、事件、中间件、存储、服务、消息、配置、沙箱、测试、发布、最佳实践、排错。
- 文档链接使用相对路径；新增文档后运行链接检查。

## 命令

- `pnpm build` — 构建全部包。
- `pnpm test` — 运行测试。
- `pnpm cli --help` — 本地运行 CLI。
- `pnpm docs:check` — 检查中英双语文档的相对链接与代码块配对。
- `pnpm e2e:sandbox` — 使用 `~/.openqq/.env` 的沙箱凭证做只读验证（不打印密钥）。

## 当前版本

`core 0.1.6`，CLI `0.1.5`，health `0.1.4`，lab-sandbox `0.1.1`，ai `0.1.0`，其余包 `0.1.3`（fun / lab `0.1.0`）。发布使用 `node scripts/publish.mjs`，需要 npm OTP。

## 已知边界

- 群信息、群成员、群黑名单等接口可能需要内邀白名单。
- 富媒体上传仅支持单聊/群聊；频道消息按官方字段透传。
- Webhook 模式暂时不支持，CLI/运行时都会直接报错；请使用 WebSocket。
- 沙箱是进程级最佳努力隔离：文件读取白名单、禁止子进程/Worker/addon，ESM hook + CJS `Module._load` 拦截常见网络模块（含裸标识符），并拦截 `process.getBuiltinModule`，`fetch` 走域名白名单代理；仍无法防御自带原生二进制/WASM 网络实现的插件。沙箱不支持中间件、跨插件服务、流式消息和 `localPath` 媒体。
- 沙箱命令的 zod `args`/`options` 在子进程执行；未声明 `args` 时 `c.args` 是字符串数组。
- 沙箱 allowlist 已覆盖 pnpm store 的依赖路径（`.../links/@qqbot-kit/core/<ver>/<hash>/node_modules`），修复 npm 安装场景下 `jiti` 读取被拒的问题；已包含在 0.1.3 / 0.1.4。
