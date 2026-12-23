# 发布 core 0.1.7 / plugin-ai 0.1.1

## 内容

- core：面板元素补充 `type: "command"`，修复 `qqbot panel sync` 业务码 30015。
- plugin-ai：支持 OpenAI 兼容 function calling / 工具调用，内置群信息、成员、黑名单及 owner 可用的禁言/解除禁言/踢人工具。

## 发布

```bash
node scripts/publish.mjs
```

脚本会跳过版本未变化的包，发布 core 0.1.7、plugin-ai 0.1.1。

---

# 发布 core 0.1.6 / cli 0.1.5 / plugin-ai 0.1.0

## 内容

- core：`bot.group` / `ctx.group` 群管 API、命令 `positionals` 与 usage 提示、`owners` / `isOwner`、交互事件场景判别类型、按钮与 `confirm()` helper、`app.syncPanels()`、API 错误可操作化、HTTP/WebSocket 代理。
- cli：`qqbot build` / `qqbot start` 链路修复与明确报错、`qqbot panel sync`、群管命令复用 `GroupApi`。
- 新增 `@qqbot-kit/plugin-ai`：OpenAI 兼容接口的私聊/群聊 AI 对话。
- 文档：配置/运行时/插件/插件开发文档更新，新增中英文《10 分钟搭一个 AI 群管机器人》教程。

## 发布

```bash
node scripts/publish.mjs
```

脚本会跳过版本未变化的包，发布 core 0.1.6、plugin-ai 0.1.0、cli 0.1.5。

---

# 发布 0.1.5（core）/ 0.1.4（cli、health）/ 0.1.1（lab-sandbox）

## 内容

- core：修复入站消息、交互与原始事件重复投递（按官方 ID 去重，10 分钟 / 5000 条）；优雅停止时清理网关 session；插件按 scope 跳过无关模块导入。
- core：合入沙箱安全加固（收紧豁免与读白名单、宿主侧能力限制、重定向域名复校验、子进程最小环境变量）。
- cli：`qqbot start` / `qqbot dev` 转发 SIGINT / SIGTERM / SIGHUP 并等待子进程优雅退出，避免孤儿进程重复收消息。
- cli：新增 `qqbot plugin verify` 校验锁文件版本与 integrity。
- plugin-health：移除 query token，Bearer 比较改为常量时间。
- plugin-lab-sandbox：同步沙箱裸模块标识符拦截验证。

## 发布

```bash
node scripts/publish.mjs
```

脚本会跳过已发布且版本未变化的包，发布 core 0.1.5、cli 0.1.4、plugin-health 0.1.4、plugin-lab-sandbox 0.1.1。

---

# 发布 core 0.1.4（hotfix）

## 内容

- 修复 npm 插件包使用 `exports` 且未导出 `./package.json` 时无法解析入口的问题。
- 修复沙箱模块黑名单可被裸标识符（`import "http"`、`require("child_process")`）绕过的问题；同时拦截 `process.getBuiltinModule`，并收紧 `@qqbot-kit/*` 框架白名单。

## 发布

```bash
node scripts/publish.mjs
```

脚本会跳过已发布的 0.1.3 包，只发布 core 0.1.4。

---

# 发布 0.1.3

## 前置

- npm 账号已登录，且拥有 `@qqbot-kit` 组织。
- 已执行 `pnpm install && pnpm build && pnpm test`。

## 方式一：交互式终端（推荐）

```bash
node scripts/publish.mjs
```

脚本按依赖顺序发布：

1. `@qqbot-kit/core`
2. `@qqbot-kit/testing`
3. `@qqbot-kit/plugin-admin`
4. `@qqbot-kit/plugin-health`
5. `@qqbot-kit/plugin-scheduler`
6. `@qqbot-kit/plugin-bing-image`
7. `@qqbot-kit/plugin-fun`（0.1.0，新增）
8. `@qqbot-kit/plugin-lab`（0.1.0，新增）
9. `@qqbot-kit/plugin-lab-sandbox`（0.1.0，新增）
10. `@qqbot-kit/cli`
11. `create-qqbot-kit`

如果 npm 要求 OTP，脚本会在终端中交互式询问。

## 方式二：传入 OTP

```bash
node scripts/publish.mjs --otp=123456
```

OTP 有效期很短，建议在交互式终端执行方式一。

## 方式三：手动逐包

```bash
pnpm --filter @qqbot-kit/core publish --access public --no-git-checks
pnpm --filter @qqbot-kit/testing publish --access public --no-git-checks
pnpm --filter @qqbot-kit/plugin-admin publish --access public --no-git-checks
pnpm --filter @qqbot-kit/plugin-health publish --access public --no-git-checks
pnpm --filter @qqbot-kit/plugin-scheduler publish --access public --no-git-checks
pnpm --filter @qqbot-kit/cli publish --access public --no-git-checks
pnpm --filter create-qqbot-kit publish --access public --no-git-checks
```

## 发布后验证

```bash
npm view @qqbot-kit/cli version
npm view @qqbot-kit/core version
pnpm dlx @qqbot-kit/cli --version
pnpm create qqbot-kit demo-bot --no-install --no-git
```
