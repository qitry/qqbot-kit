# 10 分钟搭一个 AI 群管机器人

这篇教程从零搭一个同时支持私聊、群聊 @ 对话、群管命令、指令面板和生产部署的机器人。

## 1. 安装与绑定

```bash
pnpm add -g @qqbot-kit/cli@latest
qqbot bot bind --alias main
qqbot create ai-bot --template basic --bot main
cd ai-bot
qqbot project link main
pnpm install
```

## 2. 接入 AI 对话

```bash
qqbot plugin add @qqbot-kit/plugin-ai --yes
```

在 `qqbot.config.ts` 中配置：

```ts
import { defineConfig } from "@qqbot-kit/core";

export default defineConfig({
  bots: [{ alias: "main", intents: ["GROUP_AND_C2C_EVENT", "INTERACTION"] }],
  owners: ["你的-openid"],
  middleware: { preset: "standard" },
  plugins: {
    entries: ["@qqbot-kit/plugin-ai"],
    options: {
      "@qqbot-kit/plugin-ai": {
        baseURL: "https://api.openai.com/v1",
        apiKey: "${OPENAI_API_KEY}",
        model: "gpt-4o-mini",
        systemPrompt: "你是一个简洁的群聊助手。",
        maxHistory: 20,
      },
    },
  },
});
```

把 `OPENAI_API_KEY` 写入 `.env.local`。群聊默认只处理 @ 消息，私聊直接回复；`/ai reset` 清空上下文。

## 3. 写一个群管命令

`src/commands/mute.ts`：

```ts
import { defineCommand } from "@qqbot-kit/core";
import { z } from "zod";

export default defineCommand({
  name: "mute",
  description: "禁言群成员",
  scope: "group",
  positionals: [
    { name: "member", description: "成员 openid" },
    { name: "minutes", type: "number", integer: true, min: 1 },
  ],
  panel: { description: "群成员禁言", onlyAdmin: true, scopes: ["group"] },
  authorize: (c) => (c.isOwner ? true : "仅管理员可用。"),
  async run(c) {
    const args = c.args as { member: string; minutes: number };
    const until = new Date(Date.now() + args.minutes * 60_000);
    await c.group.mute(c.groupOpenid!, args.member, until);
    return `已禁言 ${args.member} ${args.minutes} 分钟。`;
  },
});
```

## 4. 按钮确认与指令面板

确认操作可以用 `confirm()`：

```ts
import { confirm } from "@qqbot-kit/core";

const result = await confirm(bot, message.replyTarget!, {
  content: "确定要清空当前会话吗？",
  markdown: true,
  timeoutMs: 30_000,
});
```

同步命令面板：

```bash
qqbot panel sync --scope c2c,group
```

也可以配置 `panels: { autoSync: true }` 在启动后自动同步。

## 5. 代理与生产启动

需要代理时：

```bash
export HTTPS_PROXY=http://127.0.0.1:7890
export NO_PROXY=localhost
```

或写进配置：

```ts
proxy: { https: "http://127.0.0.1:7890" },
```

构建并启动：

```bash
qqbot build
qqbot start
```

用 SIGTERM/SIGINT 停止进程，CLI 会把信号转发给子进程并等待优雅退出。不要直接 kill 父进程后留下孤儿子进程。

## 6. 下一步

- [配置参考](../configuration.md)
- [插件使用](../plugins.md)
- [部署指南](../deployment.md)
- [运行时 API](../runtime.md)
