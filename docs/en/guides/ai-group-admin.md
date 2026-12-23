# Build an AI Group Admin Bot in 10 Minutes

This tutorial builds a bot with private chat, group @ AI chat, group management commands, command panels, and production deployment.

## 1. Install and bind

```bash
pnpm add -g @qqbot-kit/cli@latest
qqbot bot bind --alias main
qqbot create ai-bot --template basic --bot main
cd ai-bot
qqbot project link main
pnpm install
```

## 2. Add AI chat

```bash
qqbot plugin add @qqbot-kit/plugin-ai --yes
```

Configure `qqbot.config.ts`:

```ts
import { defineConfig } from "@qqbot-kit/core";

export default defineConfig({
  bots: [{ alias: "main", intents: ["GROUP_AND_C2C_EVENT", "INTERACTION"] }],
  owners: ["your-openid"],
  middleware: { preset: "standard" },
  plugins: {
    entries: ["@qqbot-kit/plugin-ai"],
    options: {
      "@qqbot-kit/plugin-ai": {
        baseURL: "https://api.openai.com/v1",
        apiKey: "${OPENAI_API_KEY}",
        model: "gpt-4o-mini",
        systemPrompt: "You are a concise group chat assistant.",
        maxHistory: 20,
      },
    },
  },
});
```

Put `OPENAI_API_KEY` in `.env.local`. Group chats only answer @ mentions by default; private chats answer directly. `/ai reset` clears the conversation context.

## 3. Write a group admin command

`src/commands/mute.ts`:

```ts
import { defineCommand } from "@qqbot-kit/core";

export default defineCommand({
  name: "mute",
  description: "Mute a group member",
  scope: "group",
  positionals: [
    { name: "member", description: "member openid" },
    { name: "minutes", type: "number", integer: true, min: 1 },
  ],
  panel: { description: "Mute group member", onlyAdmin: true, scopes: ["group"] },
  authorize: (c) => (c.isOwner ? true : "Owners only."),
  async run(c) {
    const args = c.args as { member: string; minutes: number };
    const until = new Date(Date.now() + args.minutes * 60_000);
    await c.group.mute(c.groupOpenid!, args.member, until);
    return `Muted ${args.member} for ${args.minutes} minutes.`;
  },
});
```

## 4. Buttons and command panels

Use `confirm()` for confirmation flows:

```ts
import { confirm } from "@qqbot-kit/core";

const result = await confirm(bot, message.replyTarget!, {
  content: "Clear this conversation?",
  markdown: true,
  timeoutMs: 30_000,
});
```

Sync command panels:

```bash
qqbot panel sync --scope c2c,group
```

Or enable `panels: { autoSync: true }` to sync after startup.

## 5. Proxy and production start

When a proxy is required:

```bash
export HTTPS_PROXY=http://127.0.0.1:7890
export NO_PROXY=localhost
```

Or configure it:

```ts
proxy: { https: "http://127.0.0.1:7890" },
```

Build and start:

```bash
qqbot build
qqbot start
```

Stop with SIGTERM/SIGINT so the CLI forwards the signal to the child and waits for a graceful exit. Do not kill the parent and leave an orphan child behind.

## 6. Next

- [Configuration](../configuration.md)
- [Plugins](../plugins.md)
- [Deployment](../deployment.md)
- [Runtime API](../runtime.md)
