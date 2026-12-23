# 更新日志

## v0.1.7 - 2026-12-23

### 修复

- core：面板元素补充 `type: "command"`，修复 `qqbot panel sync` 返回业务码 30015。

### 新增

- plugin-ai：支持 OpenAI 兼容 function calling / 工具调用，内置 `group_info`、`group_members`、`group_blacklist` 及仅 owner 可用的 `mute_member`、`unmute_member`、`kick_member`。

### 发布

- `@qqbot-kit/core@0.1.7`
- `@qqbot-kit/plugin-ai@0.1.1`

## v0.1.6 - 2026-12-23

### 新增

- core：`bot.group` / `ctx.group` 群管 API，覆盖群信息、成员、入群审批、禁言、黑名单、踢人和入群策略；CLI 群管命令复用同一封装。
- core：`CommandContext` 增加 `scope`、`groupOpenid`、`senderId`、`isOwner`、`isGroup`、`isC2C`；顶层配置新增 `owners`。
- core：`parseInteraction()` 与按 `c2c` / `group` / `guild` 区分的交互类型，`bot:interaction` 事件增加 `interaction` 字段。
- core：`buildKeyboard()`、`sendButtons()`、`encodeButtonData()` / `decodeButtonData()` 和带超时/并发关联的 `confirm()`。
- core：`app.syncPanels()` 与命令 `panel` 元数据；CLI 新增 `qqbot panel sync`，支持 `panels.autoSync`。
- core：命令 `positionals` 声明，支持固定/可选/变长参数、数字与布尔转换、usage 自动生成和错误提示。
- core：HTTP/WebSocket 代理支持（`proxy` 配置及 `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY` / `NO_PROXY`）。
- core：`classifyApiError()` / `toActionableApiError()` 及 `WhitelistRequiredError`、`PermissionDeniedError`、`RateLimitError`。
- 新包：`@qqbot-kit/plugin-ai`，支持 OpenAI 兼容接口、上下文存储与 TTL、群聊 @ 触发、`/ai reset`、`/ai status`。

### 修复

- cli：修复 `qqbot build` / `qqbot start` 链路；缺失 tsconfig 或 `dist` 产物时给出可操作错误，补全构建与启动解析测试。
- cli：群管命令统一使用 core 的 `GroupApi`，错误提示更明确。

### 文档

- 更新中英文配置、运行时、插件与插件开发文档。
- 新增中英文实战教程《10 分钟搭一个 AI 群管机器人》。

### 发布

- `@qqbot-kit/core@0.1.6`
- `@qqbot-kit/cli@0.1.5`
- `@qqbot-kit/plugin-ai@0.1.0`

## v0.1.5 - 2026-12-23

### 修复

- core：按官方消息 ID、交互 eventId、原始事件 eventId 对入站事件去重（默认 10 分钟、最多 5000 条）。
- core：优雅停止时清理持久化网关 session；插件按 scope 跳过无关模块导入。
- cli：`qqbot start` / `qqbot dev` 转发 SIGINT / SIGTERM / SIGHUP 并等待子进程优雅退出，避免孤儿进程重复收消息。

### 安全

- 合入 PR #2：收紧沙箱豁免与读白名单、宿主侧强制能力限制、重定向域名复校验、子进程最小环境变量、锁文件 integrity 校验与 health token 加固。
- cli：新增 `qqbot plugin verify`。

### 发布

- `@qqbot-kit/core@0.1.5`
- `@qqbot-kit/cli@0.1.4`
- `@qqbot-kit/plugin-health@0.1.4`
- `@qqbot-kit/plugin-lab-sandbox@0.1.1`

## v0.1.4 - 2026-12-07

### 修复

- core：修复 npm 插件包使用 `exports` 且未导出 `./package.json` 时的入口解析。
- core：修复沙箱模块黑名单可被裸标识符绕过，拦截 `process.getBuiltinModule`。

### 发布

- `@qqbot-kit/core@0.1.4`

## v0.1.3 - 2026-12-07

### 新增

- 发布完整插件生态：`plugin-admin`、`plugin-health`、`plugin-scheduler`、`plugin-bing-image`、`plugin-fun`、`plugin-lab`、`plugin-lab-sandbox`、`create-qqbot-kit`。

### 发布

- `@qqbot-kit/core@0.1.3`
- `@qqbot-kit/cli@0.1.3`
- 其余包 `0.1.3` / 插件 `0.1.0`
