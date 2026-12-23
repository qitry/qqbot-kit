# Events

Plugins subscribe to application events through `ctx.events`. Events are the right tool for non-command messages, raw gateway events, interaction callbacks, and startup/stop notifications.

## 1. Subscribe

```ts
apply(ctx) {
  const off = ctx.events.on("bot:message", async ({ bot, message }) => {
    ctx.logger.info("message", {
      bot: bot.accountId,
      kind: message.kind,
      content: message.content,
    });
  });

  ctx.effect(off);
}
```

`on` returns an unsubscribe function. Use `ctx.effect` for cleanup.

### once

```ts
ctx.events.once("bot:ready", ({ bot }) => {
  ctx.logger.info("first ready", { bot: bot.accountId });
});
```

### off

```ts
const handler = async () => {};
ctx.events.on("bot:message", handler);
ctx.events.off("bot:message", handler);
```

## 2. Event list

| Event | Payload | Description |
|---|---|---|
| `app:ready` | `{ app }` | All bots ready |
| `app:stop` | `{ app }` | App stopping |
| `bot:ready` | `{ app, bot, config, data }` | Bot connected |
| `bot:resumed` | `{ app, bot, config, data }` | Reconnected and resumed |
| `bot:disconnected` | `{ app, bot, config, event }` | Disconnected |
| `bot:error` | `{ app, bot, config, error }` | Bot error |
| `bot:message` | `{ app, bot, config, message, ctx }` | Message passed the middleware chain |
| `bot:interaction` | `{ app, bot, config, event, ctx }` | Interaction callback |
| `bot:raw` | `{ app, bot, config, event }` | Raw gateway event |
| `plugin:loaded` | `{ app, plugin }` | Plugin loaded |

`app:error` exists in the type but is not emitted in the current version.

## 3. bot:message

```ts
ctx.events.on("bot:message", async ({ bot, message }) => {
  if (message.kind !== "group") return;
  if (message.content.includes("spam")) {
    await bot.recallMessage(message.replyTarget!, message.messageId);
  }
});
```

Important:

- `bot:message` is the final downstream of the middleware chain.
- The command middleware calls `stop` after matching a command, so **command messages do not emit `bot:message`**.
- Messages stopped by other middleware also do not emit.
- Duplicate deliveries are deduplicated by `messageId`, so each message fires once; interactions and raw events are deduplicated by `eventId`.
- Use `bot:raw` or custom middleware if you need every message.

## 4. bot:interaction

```ts
ctx.events.on("bot:interaction", async ({ bot, event, ctx }) => {
  const eventId = (ctx as { eventId?: string }).eventId;
  if (!eventId) return;
  await bot.acknowledgeInteraction(eventId, 0, { toast: "received" });
});
```

Interaction events come from buttons and menus. `ctx` contains `eventId` and `replyTarget`, but is typed `unknown`. The event payload also includes `interaction` (the result of `parseInteraction(event)`), discriminated by `c2c` / `group` / `guild` with `groupOpenid`, `userOpenid`, `buttonData`, and similar fields.

Acknowledge quickly to avoid platform timeouts.

## 5. bot:raw

```ts
ctx.events.on("bot:raw", async ({ event }) => {
  if (event.eventType === "GROUP_ADD_ROBOT") {
    // bot added to a group
  }
  if (event.eventType === "GROUP_DEL_ROBOT") {
    // bot removed from a group
  }
});
```

`RawEventContext`:

```ts
interface RawEventContext {
  bot: QQBot;
  eventType: string;
  data: unknown;
  eventId?: string;
  state: Record<string, unknown>;
  receivedAt: number;
}
```

Use it for events the SDK does not wrap. Keep handlers fast; every raw event passes through.

## 6. Custom events

`ctx.events` is an `EventBus<AppEvents>` and can emit custom events:

```ts
ctx.events.emit("weather:updated", { city: "Beijing", temp: 20 } as never);
```

Types only include built-in events. Prefer direct calls or DI services for internal communication.

## 7. Error handling

`EventBus.emit` catches each handler's error and writes to stderr:

```text
[qqbot-kit] event handler failed for bot:message: Error: ...
```

One failing handler does not affect others, and the error is not replied to the user.

## 8. Multiple bots

The event bus is application-wide. Every bot's events go through the same bus. Distinguish with `payload.bot` or `payload.config.alias`:

```ts
ctx.events.on("bot:message", async ({ config, message }) => {
  if (config.alias !== "main") return;
});
```

Bot scope plugins also receive all bots' events. Do not assume `payload.bot === ctx.bot`.

## 9. Sandbox events

Sandbox plugins can subscribe to:

- `bot:message`
- `bot:interaction`
- `bot:raw`

Payloads are serialized:

```ts
ctx.events.on("bot:message", async ({ bot, message, replyTarget }) => {
  // message is a plain object, not the full QQBotInboundMessage
  // bot is a proxy with allowlisted methods
});
```

Limitations:

- No `message.raw`.
- No `ctx`.
- No `app`.
- Handlers run in the child process and send messages over IPC.
- Only the three events above are recommended.

## 10. Events vs commands vs middleware

| Need | Use |
|---|---|
| `/cmd` input | Command |
| All text messages | Middleware or `bot:raw` |
| Non-command messages | `bot:message` |
| Button/menu callbacks | `bot:interaction` |
| Raw platform events | `bot:raw` |
| Startup/stop notifications | `app:ready` / `app:stop` |
| Modify the pipeline | Middleware |

Command messages do not emit `bot:message`. Use `bot:raw` if you need both.

## 11. Complete example: welcome on join

```ts
import { definePlugin } from "@qqbot-kit/core";

export default definePlugin({
  name: "@acme/plugin-welcome",
  apply(ctx) {
    ctx.events.on("bot:raw", async ({ bot, event }) => {
      if (event.eventType !== "GROUP_ADD_ROBOT") return;
      const data = event.data as { group_openid?: string };
      if (!data.group_openid) return;
      await bot.sendText(
        { scope: "group", targetId: data.group_openid },
        "Hello, I am the new bot. Send /help for commands.",
      );
    });
  },
});
```

Group proactive messages may be restricted by the platform; log failures.

Next: [Middleware](./middleware.md).
