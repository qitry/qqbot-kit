# 插件上下文

`apply(ctx, config)` 的第一个参数是 `PluginContext`。它把运行时能力收窄后交给插件，避免插件直接操作内部对象。

## 1. 字段总览

| 字段 | 类型 | app scope | bot scope | 沙箱 |
|---|---|---|---|---|
| `ctx.app` | `unknown` | App 实例 | App 实例 | `{ cwd }` |
| `ctx.bot` | `QQBot \| undefined` | `undefined` | 当前 Bot | Bot 代理 |
| `ctx.group` | `GroupApi \| undefined` | `undefined` | 当前 Bot 的群管 API | 通过 `ctx.bot.group` 可用 |
| `ctx.container` | `Container` | 根容器 | Bot 子容器 | 抛错 |
| `ctx.logger` | `Logger` | 有 | 有 | IPC 代理 |
| `ctx.config` | `Record<string, unknown>` | 解析后的配置 | 解析后的配置 | 同左 |
| `ctx.commands` | `CommandRegistry` | 有 | 有 | 注册代理 |
| `ctx.middleware` | `MiddlewareRegistry` | 有 | 有 | 抛错 |
| `ctx.events` | `EventBus` | 有 | 有 | 订阅代理 |
| `ctx.storage` | `ScopedStorage` | 插件命名空间 | 插件命名空间 | IPC 代理 |
| `ctx.effect` | `(fn) => void` | 有 | 有 | 有 |
| `ctx.provide` | `(name, value) => void` | 有 | 有 | 抛错 |
| `ctx.resolve` | `(name) => Promise<T>` | 有 | 有 | 抛错 |

## 2. ctx.app

app scope 和 bot scope 都是 `App` 实例：

```ts
interface AppShape {
  bots?: Array<{ config?: { alias?: string }; bot: QQBot; ready: boolean }>;
  loadedPlugins?: Array<{ name: string; version?: string; enabled: boolean }>;
  commands?: { list(): Array<{ name: string | string[] }> };
}
```

示例：列出所有 Bot：

```ts
apply(ctx) {
  const app = ctx.app as AppShape;
  for (const runtime of app.bots ?? []) {
    ctx.logger.info("bot", { alias: runtime.config?.alias });
  }
}
```

注意：

- `ctx.app` 类型是 `unknown`，需要自行断言。
- 不要依赖未在文档中列出的内部字段。
- 沙箱中 `ctx.app` 只有 `{ cwd }`，不能遍历 Bot。

## 3. ctx.bot

只有 bot scope 插件有值：

```ts
export default definePlugin({
  name: "@acme/plugin-bot-info",
  apply(ctx) {
    if (!ctx.bot) return;
    ctx.commands.register(
      defineCommand({
        name: "bot-info",
        run: () => `account=${ctx.bot?.accountId ?? "-"}`,
      }),
    );
  },
});
```

Bot 级插件对每个启用的 Bot 各加载一次。如果项目有两个 Bot，`apply` 会执行两次，命令注册会冲突。需要多 Bot 时，给命令名加别名或在命令内根据 `c.message` 判断来源。

沙箱中的 `ctx.bot` 是代理，只暴露白名单方法：

```text
sendText / sendMarkdown / sendImage / sendFile / sendVoice / sendVideo
sendChannelMessage / sendDmMessage
recallMessage / sendTyping / acknowledgeInteraction
api.get / api.post / api.put / api.patch / api.delete / api.getToken
connectionState / ping
```

以下方法在沙箱中会抛错：

- `getCredentials`
- `openStream`
- `start`
- `stop`

## 4. ctx.container

DI 容器，支持 `token`、`register`、`value`、`has`、`resolve`：

```ts
import { token } from "@qqbot-kit/core";

interface Clock {
  now(): number;
}

const ClockToken = token<Clock>("clock");

apply(ctx) {
  ctx.container.value(ClockToken, { now: () => Date.now() });
  ctx.commands.register(
    defineCommand({
      name: "time",
      async run(c) {
        const clock = await c.services?.resolve(ClockToken);
        await c.reply(String(clock?.now() ?? Date.now()));
      },
    }),
  );
}
```

命令上下文里的 `c.services` 是当前 Bot 的子容器。

沙箱中 `ctx.container` 是一个 Proxy，任何访问都会抛错。

## 5. ctx.logger

带插件名的 logger：

```ts
ctx.logger.info("weather fetched", { city, ms });
ctx.logger.warn?.("cache miss", { key });
ctx.logger.error("fetch failed", { error: message });
ctx.logger.debug?.("payload", { body });
```

输出会自动带上 `plugin` 字段（宿主侧 child logger）：

```json
{"level":"info","msg":"weather fetched","plugin":"@acme/plugin-weather","city":"北京","ms":123}
```

沙箱中日志通过 IPC 转发，宿主加 `[sandbox:插件名]` 前缀。

注意：

- `warn` 和 `debug` 在类型上是可选的，调用时用 `?.`。
- 不要记录 AppSecret、access token、完整请求头。
- 生产环境建议 `logging.format: "json"`。

## 6. ctx.config

`ctx.config` 与 `apply` 的第二个参数相同，是合并并校验后的配置：

```ts
apply(ctx, config) {
  const interval = Number(config.intervalMs ?? 60_000);
  ctx.logger.info("config", { interval });
}
```

推荐直接使用 `config` 参数；`ctx.config` 适合在 `onReady` / `onStop` 中访问。

## 7. ctx.commands

命令注册表：

```ts
ctx.commands.register(defineCommand({ /* ... */ }));
ctx.commands.list();
ctx.commands.get("hello");
```

- `register` 返回 registry，可链式调用。
- 重复注册同名命令会抛错。
- 命令名会自动去掉前导 `/`。
- 命令注册是全局的，不区分 Bot。

详见[命令](./commands.md)。

## 8. ctx.middleware

注册消息中间件：

```ts
ctx.middleware.use(async (c, next) => {
  const start = Date.now();
  await next();
  ctx.logger.info("elapsed", { ms: Date.now() - start });
});
```

- 只有 app scope 插件在 `apply` 中注册的中间件会生效。
- 中间件按注册顺序执行，位于预设中间件之后、命令中间件之前。
- 沙箱中调用会抛错。

详见[中间件](./middleware.md)。

## 9. ctx.events

应用级事件总线：

```ts
const off = ctx.events.on("bot:message", async ({ bot, message }) => {
  ctx.logger.info("message", { bot: bot.accountId, content: message.content });
});

ctx.effect(off);
```

- `on` 返回取消订阅函数。
- `once` 只触发一次。
- `off` 手动取消。
- 事件处理器的错误会被捕获并写到 stderr，不会影响其他处理器。
- 沙箱只建议订阅 `bot:message`、`bot:interaction`、`bot:raw`。

详见[事件](./events.md)。

## 10. ctx.storage

插件命名空间存储：

```ts
const count = ((await ctx.storage.get<number>("count")) ?? 0) + 1;
await ctx.storage.set("count", count);
```

- 键会自动加 `plugin:<插件名>:` 前缀。
- `set` 支持 TTL（毫秒）。
- 文件驱动持久化到 `.qqbot/kv.json`。
- 沙箱通过 IPC 代理。

注意：命令上下文里的 `c.storage` 是按 Bot alias 的存储，不是插件命名空间。插件内请闭包捕获 `ctx.storage`：

```ts
apply(ctx) {
  ctx.commands.register(
    defineCommand({
      name: "count",
      async run(c) {
        const current = ((await ctx.storage.get<number>("count")) ?? 0) + 1;
        await ctx.storage.set("count", current);
        await c.reply(`第 ${current} 次`);
      },
    }),
  );
}
```

详见[存储](./storage.md)。

## 11. ctx.effect

注册清理函数：

```ts
const timer = setInterval(() => {}, 1000);
ctx.effect(() => clearInterval(timer));
```

- 可以返回 Promise。
- 逆序执行。
- 在 `onStop` 之后执行。

详见[生命周期](./lifecycle.md)。

## 12. ctx.provide / ctx.resolve

跨插件服务：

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

- `provide` 写入当前容器。
- `resolve` 从当前容器解析。
- 沙箱不支持。

详见[依赖注入与跨插件服务](./services.md)。

## 13. 上下文之外

插件还可以通过以下方式访问运行时：

- `ctx.app`：App 实例（进程内）。
- `ctx.container`：DI 容器。
- `CommandContext.services`：命令执行时的 Bot 子容器。
- `CommandContext.app`：App 实例。
- `CommandContext.bot`：当前 Bot。

不要在模块顶层缓存 `ctx` 之外的全局状态；插件可能被多个 Bot 加载多次。

下一章：[命令](./commands.md)。
