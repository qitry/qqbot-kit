# 事件

插件通过 `ctx.events` 订阅应用事件。事件适合处理非命令消息、原始网关事件、交互回调和自定义通知。

## 1. 订阅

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

`on` 返回取消订阅函数。推荐用 `ctx.effect` 自动清理。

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

## 2. 事件列表

| 事件 | payload | 说明 |
|---|---|---|
| `app:ready` | `{ app }` | 所有 Bot 就绪 |
| `app:stop` | `{ app }` | 应用停止 |
| `bot:ready` | `{ app, bot, config, data }` | Bot 首次连接 |
| `bot:resumed` | `{ app, bot, config, data }` | 断线重连恢复 |
| `bot:disconnected` | `{ app, bot, config, event }` | 连接断开 |
| `bot:error` | `{ app, bot, config, error }` | Bot 错误 |
| `bot:message` | `{ app, bot, config, message, ctx }` | 消息通过中间件链 |
| `bot:interaction` | `{ app, bot, config, event, ctx }` | 交互回调 |
| `bot:raw` | `{ app, bot, config, event }` | 原始网关事件 |
| `plugin:loaded` | `{ app, plugin }` | 插件加载完成 |

`app:error` 在类型中保留，但当前版本没有主动触发点，不要依赖它。

## 3. bot:message

```ts
ctx.events.on("bot:message", async ({ bot, message }) => {
  if (message.kind !== "group") return;
  if (message.content.includes("广告")) {
    await bot.recallMessage(message.replyTarget!, message.messageId);
  }
});
```

重要行为：

- `bot:message` 是中间件链的最后一环。
- 命令中间件匹配到命令后会 `stop`，因此**命令消息不会触发 `bot:message`**。
- 被其他中间件 `stop` 的消息也不会触发。
- 重复投递的消息会按 `messageId` 去重，只触发一次；交互与原始事件分别按 `eventId` 去重。
- 需要处理所有消息（包括命令）时，用 `bot:raw` 或自定义中间件。

`message` 是 `QQBotInboundMessage`，常用字段见[命令](./commands.md#8-命令上下文)。

`ctx` 是中间件上下文，包含 `state`、`stop`、`signal` 等。

## 4. bot:interaction

```ts
ctx.events.on("bot:interaction", async ({ bot, event, ctx }) => {
  const eventId = (ctx as { eventId?: string }).eventId;
  if (!eventId) return;
  await bot.acknowledgeInteraction(eventId, 0, { toast: "已收到" });
});
```

交互事件来自按钮、菜单等回调。`ctx` 中有 `eventId` 和 `replyTarget`，但类型是 `unknown`，需要断言。事件 payload 还提供 `interaction`（`parseInteraction(event)` 的结果），按 `c2c` / `group` / `guild` 区分并带 `groupOpenid`、`userOpenid`、`buttonData` 等字段。

处理完成后应尽快确认，避免平台超时。

## 5. bot:raw

```ts
ctx.events.on("bot:raw", async ({ event }) => {
  if (event.eventType === "GROUP_ADD_ROBOT") {
    // 机器人被加入群
  }
  if (event.eventType === "GROUP_DEL_ROBOT") {
    // 机器人被移出群
  }
});
```

`event` 是 `RawEventContext`：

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

适合处理 SDK 没有封装的事件，例如群成员变更、机器人入群、频道事件等。

注意：`bot:raw` 会收到所有原始事件，处理逻辑要快速，避免阻塞。

## 6. 自定义事件

`ctx.events` 是 `EventBus<AppEvents>`，可以 emit 自定义事件：

```ts
ctx.events.emit("weather:updated", { city: "北京", temp: 20 } as never);
```

但类型只包含内置事件。更推荐在插件内部直接调用函数，或用 DI 服务解耦。

## 7. 错误处理

`EventBus.emit` 会捕获每个处理器的错误，写到 stderr：

```text
[qqbot-kit] event handler failed for bot:message: Error: ...
```

一个处理器失败不会影响其他处理器。但错误不会自动回复用户，需要插件自己处理。

## 8. 多 Bot

事件总线是应用级的，所有 Bot 的事件都会进入同一个总线。用 `payload.bot` 或 `payload.config.alias` 区分：

```ts
ctx.events.on("bot:message", async ({ bot, config, message }) => {
  if (config.alias !== "main") return;
  // ...
});
```

bot scope 插件也会收到所有 Bot 的事件，不只当前 Bot。不要假设 `payload.bot === ctx.bot`。

## 9. 沙箱事件

沙箱插件支持订阅：

- `bot:message`
- `bot:interaction`
- `bot:raw`

payload 是宿主序列化后的数据：

```ts
ctx.events.on("bot:message", async ({ bot, message, replyTarget }) => {
  // message 是普通对象，不是完整 QQBotInboundMessage
  // bot 是代理，只能调用白名单方法
});
```

限制：

- `message.raw` 不包含。
- `ctx` 不包含。
- `app` 不包含。
- 事件处理器在子进程中执行，通过 IPC 发消息。
- 只建议订阅上述三种事件；其他事件的 payload 不保证完整。

## 10. 事件 vs 命令 vs 中间件

| 需求 | 选择 |
|---|---|
| 用户输入 `/cmd` 触发 | 命令 |
| 处理所有文本消息 | 中间件或 `bot:raw` |
| 处理非命令消息 | `bot:message` |
| 处理按钮/菜单回调 | `bot:interaction` |
| 处理平台原始事件 | `bot:raw` |
| 启动/停止通知 | `app:ready` / `app:stop` |
| 修改消息处理链 | 中间件 |

注意命令消息不会触发 `bot:message`。如果既要命令又要监听同一句话，使用 `bot:raw`。

## 11. 完整示例：入群欢迎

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
        "大家好，我是新来的机器人。发送 /help 查看命令。",
      );
    });
  },
});
```

群主动消息可能受平台权限限制，失败时记录日志即可。

下一章：[中间件](./middleware.md)。
