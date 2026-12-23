# Plugin Context

`apply(ctx, config)` receives a `PluginContext`. It exposes a narrow, documented surface instead of the internal runtime.

## 1. Field overview

| Field | Type | app scope | bot scope | Sandbox |
|---|---|---|---|---|
| `ctx.app` | `unknown` | App instance | App instance | `{ cwd }` |
| `ctx.bot` | `QQBot \| undefined` | `undefined` | Current bot | Bot proxy |
| `ctx.group` | `GroupApi \| undefined` | `undefined` | Current bot's group API | Available via `ctx.bot.group` |
| `ctx.container` | `Container` | Root container | Bot child container | Throws |
| `ctx.logger` | `Logger` | Yes | Yes | IPC proxy |
| `ctx.config` | `Record<string, unknown>` | Parsed config | Parsed config | Same |
| `ctx.commands` | `CommandRegistry` | Yes | Yes | Register proxy |
| `ctx.middleware` | `MiddlewareRegistry` | Yes | Yes | Throws |
| `ctx.events` | `EventBus` | Yes | Yes | Subscribe proxy |
| `ctx.storage` | `ScopedStorage` | Plugin namespace | Plugin namespace | IPC proxy |
| `ctx.effect` | `(fn) => void` | Yes | Yes | Yes |
| `ctx.provide` | `(name, value) => void` | Yes | Yes | Throws |
| `ctx.resolve` | `(name) => Promise<T>` | Yes | Yes | Throws |

## 2. ctx.app

Both scopes receive the `App` instance:

```ts
interface AppShape {
  bots?: Array<{ config?: { alias?: string }; bot: QQBot; ready: boolean }>;
  loadedPlugins?: Array<{ name: string; version?: string; enabled: boolean }>;
  commands?: { list(): Array<{ name: string | string[] }> };
}
```

```ts
apply(ctx) {
  const app = ctx.app as AppShape;
  for (const runtime of app.bots ?? []) {
    ctx.logger.info("bot", { alias: runtime.config?.alias });
  }
}
```

- The type is `unknown`; assert your own shape.
- Do not rely on undocumented internals.
- In the sandbox, `ctx.app` only contains `{ cwd }`.

## 3. ctx.bot

Only bot scope plugins receive a bot:

```ts
export default definePlugin({
  name: "@acme/plugin-bot-info",
  apply(ctx) {
    if (!ctx.bot) return;
    ctx.commands.register({
      name: "bot-info",
      run: () => `account=${ctx.bot?.accountId ?? "-"}`,
    });
  },
});
```

Bot scope plugins load once per enabled bot. With two bots, `apply` runs twice and command names collide. Add a suffix or inspect the message source.

Sandbox bot proxy methods:

```text
sendText / sendMarkdown / sendImage / sendFile / sendVoice / sendVideo
sendChannelMessage / sendDmMessage
recallMessage / sendTyping / acknowledgeInteraction
api.get / api.post / api.put / api.patch / api.delete / api.getToken
connectionState / ping
```

Throws in sandbox:

- `getCredentials`
- `openStream`
- `start`
- `stop`

## 4. ctx.container

DI container with `token`, `register`, `value`, `has`, `resolve`:

```ts
import { token } from "@qqbot-kit/core";

interface Clock { now(): number; }
const ClockToken = token<Clock>("clock");

apply(ctx) {
  ctx.container.value(ClockToken, { now: () => Date.now() });
  ctx.commands.register({
    name: "time",
    async run(c) {
      const clock = await c.services?.resolve(ClockToken);
      await c.reply(String(clock?.now() ?? Date.now()));
    },
  });
}
```

`CommandContext.services` is the current bot's child container.

In the sandbox, every access to `ctx.container` throws.

## 5. ctx.logger

Plugin-scoped logger:

```ts
ctx.logger.info("weather fetched", { city, ms });
ctx.logger.warn?.("cache miss", { key });
ctx.logger.error("fetch failed", { error: message });
ctx.logger.debug?.("payload", { body });
```

The host adds a `plugin` field. Sandbox logs are forwarded over IPC with a `[sandbox:name]` prefix.

- `warn` and `debug` are optional; use `?.`.
- Never log AppSecret, tokens, or full headers.
- Use `logging.format: "json"` in production.

## 6. ctx.config

Same object as the `config` parameter:

```ts
apply(ctx, config) {
  const interval = Number(config.intervalMs ?? 60_000);
}
```

Prefer the parameter in `apply`; `ctx.config` is useful in `onReady` / `onStop`.

## 7. ctx.commands

```ts
ctx.commands.register(defineCommand({ /* ... */ }));
ctx.commands.list();
ctx.commands.get("hello");
```

- `register` returns the registry.
- Duplicate names throw.
- Leading `/` is stripped.
- The registry is global across bots.

See [Commands](./commands.md).

## 8. ctx.middleware

```ts
ctx.middleware.use(async (c, next) => {
  const start = Date.now();
  await next();
  ctx.logger.info("elapsed", { ms: Date.now() - start });
});
```

- Only app scope plugins registering during `apply` take effect.
- Plugin middleware runs after presets and before the command middleware.
- Throws in sandbox.

See [Middleware](./middleware.md).

## 9. ctx.events

```ts
const off = ctx.events.on("bot:message", async ({ bot, message }) => {
  ctx.logger.info("message", { bot: bot.accountId, content: message.content });
});
ctx.effect(off);
```

- `on` returns an unsubscribe function.
- `once` fires once.
- `off` removes manually.
- Handler errors are caught and written to stderr.
- Sandbox: prefer `bot:message`, `bot:interaction`, `bot:raw`.

See [Events](./events.md).

## 10. ctx.storage

```ts
const count = ((await ctx.storage.get<number>("count")) ?? 0) + 1;
await ctx.storage.set("count", count);
```

- Keys are prefixed with `plugin:<name>:`.
- `set` accepts a TTL in milliseconds.
- File driver persists to `.qqbot/kv.json`.
- Sandbox uses an IPC proxy.

`CommandContext.storage` is scoped by bot alias, not by plugin. Capture `ctx.storage` in a closure:

```ts
apply(ctx) {
  ctx.commands.register({
    name: "count",
    async run(c) {
      const n = ((await ctx.storage.get<number>("count")) ?? 0) + 1;
      await ctx.storage.set("count", n);
      await c.reply(String(n));
    },
  });
}
```

See [Storage](./storage.md).

## 11. ctx.effect

```ts
const timer = setInterval(() => {}, 1000);
ctx.effect(() => clearInterval(timer));
```

- May return a Promise.
- Runs in reverse order.
- Runs after `onStop`.

See [Lifecycle](./lifecycle.md).

## 12. ctx.provide / ctx.resolve

```ts
// provider
apply(ctx) {
  ctx.provide("weather-service", {
    query: async (city: string) => ({ city, temp: 20 }),
  });
}

// consumer
async apply(ctx) {
  const weather = await ctx.resolve<WeatherService>("weather-service");
}
```

- `provide` writes to the current container.
- `resolve` reads from the current container.
- Not available in the sandbox.

See [Dependency injection and services](./services.md).

## 13. Outside the context

Plugins can also reach the runtime through:

- `ctx.app` (in-process).
- `ctx.container`.
- `CommandContext.services` (bot child container).
- `CommandContext.app`.
- `CommandContext.bot`.

Do not cache `ctx` in module-level globals; a plugin may be loaded multiple times for multiple bots.

Next: [Commands](./commands.md).
