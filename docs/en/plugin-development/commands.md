# Commands

Commands are the most common plugin entry point. Register with `ctx.commands.register(defineCommand({ ... }))`; the runtime handles prefixes, parsing, authorization, cooldown, and `/help`.

## 1. Definition

```ts
import { defineCommand } from "@qqbot-kit/core";
import { z } from "zod";

export default defineCommand({
  name: "echo",
  aliases: ["say"],
  description: "Echo text",
  usage: "<text> [--times 3]",
  scope: "all",
  cooldown: 3000,
  args: z.object({
    text: z.string().min(1),
  }),
  options: z.object({
    times: z.coerce.number().int().min(1).max(5).default(1),
  }),
  authorize: (c) => c.message.kind === "c2c" || "Private chat only",
  async run(c) {
    for (let i = 0; i < c.options.times; i += 1) {
      await c.reply(c.args.text);
    }
  },
});
```

## 2. Fields

| Field | Type | Description |
|---|---|---|
| `name` | `string \| string[]` | Primary name(s) |
| `aliases` | `string[]` | Aliases |
| `description` | `string` | `/help` description |
| `usage` | `string` | Usage hint |
| `scope` | `c2c \| group \| guild \| dm \| all` | Allowed contexts |
| `hidden` | `boolean` | Hide from `/help` |
| `args` | zod object | Positional args |
| `options` | zod object | Options |
| `cooldown` | `number` | Cooldown in ms |
| `authorize` | function | Permission check |
| `run` | function | Handler |

### name and aliases

```ts
name: ["image", "bing"],
aliases: ["wallpaper"],
```

Leading `/` is stripped. Duplicate registration throws. Names are global across plugins.

### scope

| Value | Matches |
|---|---|
| `c2c` | Direct message |
| `group` | Group |
| `guild` | Channel |
| `dm` | Channel DM |
| `all` | Everything |

Mismatch replies: `This command only supports c2c.`

## 3. Positional arguments

```ts
args: z.object({
  city: z.string(),
  days: z.coerce.number().int().min(1).max(7).default(1),
}),
```

```text
/weather Beijing 3
```

Result: `{ city: "Beijing", days: 3 }`.

Rules:

- Mapped by `Object.keys(schema.shape)` order.
- Extra positional args are ignored.
- Missing args are `undefined` and fail validation.
- yargs uses `parse-numbers: false`; use `z.coerce.number()`.
- Validation failure replies `Invalid arguments: ...` and does not run.

### Optional

```ts
args: z.object({ name: z.string().optional() }),
```

### Variadic

Not supported as a single positional field. Omit `args` to receive `string[]`:

```ts
export default defineCommand({
  name: "say",
  async run(c) {
    await c.reply(c.args.join(" "));
  },
});
```

### Mixed positionals (recommended)

Use `positionals` for numbers, optional args, or variadic tails:

```ts
export default defineCommand({
  name: "mute",
  positionals: [
    { name: "member", description: "member openid" },
    { name: "minutes", type: "number", integer: true, min: 1 },
    { name: "reason", variadic: true, required: false },
  ],
  panel: { description: "Mute member", onlyAdmin: true, scopes: ["group"] },
  async run(c) {
    // c.args = { member, minutes, reason: string[] }
  },
});
```

- Supports `type: "string" | "number" | "boolean"`, `required`, `variadic`, `integer`, `min`, `max`.
- Missing/invalid args reply with usage, e.g. `用法：/mute <member> <minutes> [reason...]`.
- `panel` metadata is consumed by `app.syncPanels()` / `qqbot panel sync`.

## 4. Options

```ts
options: z.object({
  times: z.coerce.number().int().min(1).max(5).default(1),
  json: z.coerce.boolean().default(false),
}),
```

```text
/echo hello --times 3 --json
```

Result: `{ times: 3, json: true }`.

- `camel-case-expansion: false`.
- Boolean negation `--no-json` works.
- Numbers need `z.coerce.number()`.
- Without an `options` schema, `c.options` is `Record<string, unknown>`.
- Prefer single-word option names (`--times`) to avoid key mismatch.

## 5. Authorization

Return `true` to allow, a string to deny with that message:

```ts
authorize: (c) => {
  if (!owners.has(c.message.senderId)) return "Permission denied.";
  return true;
},
```

Async is supported. `authorize` runs after argument parsing and before cooldown.

## 6. Cooldown

```ts
cooldown: 5000,
```

- Milliseconds.
- Key: `command:senderId:targetId`.
- Process-local; reset on restart.
- Reply: `Too frequent, try again in N seconds.`

## 7. Return values

```ts
return "pong";
return { kind: "text", content: "pong" };
return { kind: "noop" };
await c.reply("pong");
```

`undefined` / `void` does not auto-reply.

## 8. Command context

| Field | Description |
|---|---|
| `c.bot` | Current bot |
| `c.group` | Group API (`info`, `members`, `mute`, `blacklistAdd`, ...) |
| `c.app` | App instance |
| `c.message` | Inbound message |
| `c.replyTarget` | Reply target |
| `c.scope` | `c2c` / `group` / `guild` / `dm` |
| `c.groupOpenid` | Group openid with replyTarget fallback |
| `c.senderId` | Sender openid |
| `c.isOwner` | Whether sender is in top-level `owners` |
| `c.isGroup` / `c.isC2C` | Scope shortcuts |
| `c.args` | Parsed positional args |
| `c.options` | Parsed options |
| `c.rawArgs` | Raw token array |
| `c.command` | Name, args, raw text |
| `c.state` | Shared middleware state |
| `c.logger` | Logger |
| `c.storage` | Bot-alias storage |
| `c.services` | Bot child container |
| `c.reply(content)` | Reply to this message |
| `c.send(content, target?)` | Send to a target |
| `c.stream()` | C2C stream |

### reply vs send

```ts
await c.reply("received");
await c.send("proactive", { scope: "c2c", targetId: "openid" });
```

`reply` maps by message kind:

- c2c / group: `bot.sendText(replyTarget, content)`
- guild: `bot.sendChannelMessage(channelId, content, { msgId })`
- dm: `bot.sendDmMessage(guildId, content, { msgId })`

### Message fields

```ts
c.message.kind;
c.message.senderId;
c.message.senderName;
c.message.content;
c.message.messageId;
c.message.groupOpenid;
c.message.channelId;
c.message.guildId;
c.message.attachments;
c.message.mentions;
c.message.replyTarget;
```

`c.message.raw` is not available in the sandbox.

## 9. /help

The runtime provides `/help` and `/help <command>`. `hidden: true` removes a command from the list.

`commands.unknownCommandReply` controls unknown-command behavior; default is no reply.

## 10. Prefixes

```ts
commands: { prefix: ["/", "!"] }
```

Default `/`. Multiple prefixes all work.

## 11. Errors

`run` throwing:

- Logs `command failed`.
- Replies `Command failed: <message>` by default.
- `catchErrors: false` suppresses the reply.

Catch expected errors for friendly messages.

## 12. Sandbox commands

Sandbox plugins can register commands. The host sends positional arguments and options to the child, and the child parses them with its own zod schema:

- With `args`, `c.args` is the parsed object.
- With `options`, `c.options` is the parsed object.
- Without `args`, `c.args` is a string array.
- Validation failures are returned as command errors.

```ts
ctx.commands.register(
  defineCommand({
    name: "sandbox-echo",
    args: z.object({ text: z.string().min(1) }),
    async run(c) {
      await c.reply(c.args.text);
    },
  }),
);
```

- `c.stream()` throws.
- `c.message.raw` is unavailable.
- `c.services` is unavailable.
- `c.storage` still works through IPC.

## 13. Multi-command example

```ts
import { defineCommand, definePlugin } from "@qqbot-kit/core";
import { z } from "zod";

export default definePlugin({
  name: "@acme/plugin-tools",
  apply(ctx) {
    ctx.commands.register(
      defineCommand({ name: "ping", description: "Latency", run: () => "pong" }),
    );

    ctx.commands.register(
      defineCommand({
        name: "echo",
        args: z.object({ text: z.string().min(1) }),
        run: (c) => c.args.text,
      }),
    );

    ctx.commands.register(
      defineCommand({
        name: "secret",
        authorize: (c) => c.message.senderId === "admin-openid" || "Permission denied.",
        run: () => "ok",
      }),
    );
  },
});
```

Next: [Events](./events.md).
