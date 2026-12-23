# 运行时 API

`@qqbot-kit/core` 是对官方 `@tencent-connect/qqbot-nodejs` 的薄封装，提供配置加载、DI 容器、应用生命周期、插件、命令、中间件、事件、存储和多 Bot。

本文按“创建应用 → 生命周期 → 各子系统”的顺序说明，每个 API 都给出签名和示例。

## 1. 创建应用

### createAppFromConfig

从 `qqbot.config.*` 加载配置并创建应用：

```ts
import { createAppFromConfig } from "@qqbot-kit/core";

const { app, loaded } = await createAppFromConfig();

console.log(loaded.path); // 配置文件路径
console.log(loaded.root); // 项目根目录

process.once("SIGINT", () => void app.stop());
process.once("SIGTERM", () => void app.stop());

await app.start();
await app.wait();
```

签名：

```ts
function createAppFromConfig(options?: {
  cwd?: string;
  path?: string;
  logger?: Logger;
}): Promise<{ app: App; loaded: LoadedConfig }>;
```

`loaded`：

```ts
interface LoadedConfig {
  config: QQBotKitConfig;
  path?: string;
  root: string;
}
```

### createApp

直接传入配置：

```ts
import { createApp, defineConfig } from "@qqbot-kit/core";

const app = await createApp({
  config: defineConfig({
    bots: [{ alias: "main" }],
    logging: { level: "debug" },
  }),
  cwd: process.cwd(),
});
```

签名：

```ts
function createApp(options: AppOptions): Promise<App>;

interface AppOptions {
  config: QQBotKitConfig;
  cwd?: string;
  logger?: Logger;
  services?: Array<{ name: string; value: unknown }>;
}
```

`createApp` 内部会调用 `app.init()`。

### 手动初始化

需要更细粒度控制时：

```ts
import { App } from "@qqbot-kit/core";

const app = new App({ config, cwd: process.cwd() });
await app.init();
await app.start();
```

## 2. App 实例

```ts
class App {
  readonly config: QQBotKitConfig;
  readonly cwd: string;
  readonly logger: Logger;
  readonly container: Container;
  readonly events: EventBus<AppEvents>;
  readonly commands: CommandRegistry;
  readonly storage: StorageService;
  readonly middleware: MiddlewareRegistry;
  readonly bots: BotRuntime[];
  readonly plugins: PluginManager;
  readonly loadedPlugins: LoadedPlugin[];

  init(): Promise<this>;
  start(options?: { timeoutMs?: number; waitForReady?: boolean }): Promise<this>;
  wait(): Promise<void>;
  stop(): Promise<void>;
  use(middleware: Middleware): this;
  command(definition: CommandDefinition): this;
  getBot(alias?: string): BotRuntime | undefined;
}
```

### BotRuntime

```ts
interface BotRuntime {
  config: ResolvedBotConfig;
  bot: QQBot;
  container: Container;
  plugins: PluginManager;
  ready: boolean;
}
```

`ResolvedBotConfig` 在 `BotConfig` 基础上保证：

```ts
{
  alias: string;
  appId: string;
  appSecret: string;
  sandbox: boolean;
}
```

### 示例：遍历 Bot

```ts
for (const runtime of app.bots) {
  console.log(runtime.config.alias, runtime.bot.connectionState, runtime.ready);
}
```

### 示例：按别名取 Bot

```ts
const runtime = app.getBot("main");
if (runtime) {
  await runtime.bot.sendText(
    { scope: "c2c", targetId: "openid" },
    "hello",
  );
}
```

不传 alias 返回第一个 Bot。

## 3. 生命周期

### init

```text
加载 app scope 插件
  -> 触发 plugin:loaded
  -> 加载 src/commands
  -> 规范化 Bot 配置
  -> 解析凭证
  -> 创建 QQBot 实例
  -> 应用中间件
  -> 绑定事件
  -> 加载 bot scope 插件
```

`init` 不连接网关。

### start

```ts
await app.start({
  timeoutMs: 30_000,
  waitForReady: true,
});
```

行为：

1. 启动所有 Bot 的 WebSocket 连接。
2. 默认等待所有 Bot READY，超时 30 秒。
3. 调用 app scope 插件的 `onReady`。
4. 调用每个 Bot 的 bot scope 插件的 `onReady`。
5. 触发 `app:ready`。

`waitForReady: false` 时立即返回，适合不需要等待连接的脚本。

超时错误：

```text
等待机器人连接超时（30000ms）。请检查凭证、网络、IP 白名单与 intents 权限。
```

### wait

```ts
await app.wait();
```

阻塞到所有 Bot 停止。内部是 `Promise.allSettled(stopPromises)`。

### stop

```ts
await app.stop();
```

顺序：

1. 停止所有 Bot，并清理已保存的网关 session。
2. 停止每个 Bot 的 bot scope 插件（逆序）。
3. 停止 app scope 插件（逆序）。
4. 刷新存储。
5. 触发 `app:stop`。

`onStop` 和 `ctx.effect` 的错误会被记录，不会阻止其他清理。

### 信号处理

```ts
process.once("SIGINT", () => void app.stop());
process.once("SIGTERM", () => void app.stop());
```

`app.wait()` 会在 `stop()` 后返回。

`qqbot start` 和 `qqbot dev` 会把 SIGINT / SIGTERM / SIGHUP 转发给子进程，并等待子进程优雅退出。不要直接 kill CLI 父进程后留下孤儿子进程：多个进程同时连接同一个 Bot 会收到重复事件。

### 入站去重

运行时按消息 ID、交互 eventId、原始事件 eventId 对入站事件去重（默认 10 分钟、最多 5000 条），重复事件在进入命令和插件前丢弃。QQ 网关仍是至少一次投递，写操作仍需按[最佳实践](./plugin-development/best-practices.md)做幂等。

### 群管、按钮与面板

- `bot.group` / `ctx.group`：`info`、`botState`、`members`、`member`、`removeMembers`、`kick`、`joinRequests`、`approveJoin`、`blacklist`、`blacklistAdd`、`blacklistRemove`、`muteList`、`mute`、`unmute` 及入群策略接口。
- `CommandContext` 额外提供 `scope`、`groupOpenid`、`senderId`、`isOwner`、`isGroup`、`isC2C`。
- `parseInteraction(event)` 返回按 `c2c` / `group` / `guild` 区分的判别联合类型；`bot:interaction` 事件也包含 `interaction` 字段。
- `sendButtons()` / `confirm()` / `buildKeyboard()` 用于 Markdown 按钮和确认流程。
- `app.syncPanels()` 按命令的 `panel` 元数据同步指令面板；命令支持 `positionals` 声明混合位置参数并自动生成 usage。
- `classifyApiError()` 把接口错误映射为 `WhitelistRequiredError`、`PermissionDeniedError`、`RateLimitError` 等带提示的错误。

## 4. DI 容器

### token

```ts
import { token } from "@qqbot-kit/core";

const ClockToken = token<Clock>("clock");
```

token 是 `{ id: string | symbol }`，类型信息只在编译期存在。

### register

```ts
container.register(ClockToken, () => ({ now: () => Date.now() }), "singleton");
```

工厂可以返回 Promise：

```ts
container.register(DbToken, async () => {
  const connection = await connect();
  return connection;
}, "singleton");
```

### value

```ts
container.value(ClockToken, { now: () => Date.now() });
```

直接注册一个已存在的值。

### resolve

```ts
const clock = await container.resolve(ClockToken);
```

未注册时抛错：

```text
Service not registered: clock
```

### has

```ts
if (container.has(ClockToken)) {
  // ...
}
```

会检查父容器。

### createScope

```ts
const botContainer = container.createScope();
```

子容器可以解析父容器的服务，父容器看不到子容器。

### 生命周期

| 生命周期 | 行为 |
|---|---|
| `singleton` | 容器内只创建一次 |
| `transient` | 每次 resolve 都创建 |
| `scoped` | 当前容器作用域内只创建一次 |

### 核心服务

```ts
import { CORE_SERVICES } from "@qqbot-kit/core";

CORE_SERVICES.app;       // qqbot.app
CORE_SERVICES.logger;    // qqbot.logger
CORE_SERVICES.config;    // qqbot.config
CORE_SERVICES.events;    // qqbot.events
CORE_SERVICES.commands;  // qqbot.commands
CORE_SERVICES.storage;   // qqbot.storage
CORE_SERVICES.container; // qqbot.container
```

也可以按字符串解析：

```ts
const logger = await ctx.resolve("logger");
```

### 额外服务

```ts
const app = await createApp({
  config,
  services: [
    { name: "clock", value: { now: () => Date.now() } },
  ],
});
```

## 5. 命令

### CommandRegistry

```ts
import { CommandRegistry } from "@qqbot-kit/core";

const registry = new CommandRegistry();
registry.register(command);
registry.get("ping");
registry.list();
registry.helpText("/");
registry.commandHelp("ping", "/");
```

`register` 会：

- 合并 `name` 和 `aliases`。
- 去掉前导 `/`。
- 检查重复。

### defineCommand

```ts
import { defineCommand } from "@qqbot-kit/core";
import { z } from "zod";

export default defineCommand({
  name: ["echo", "say"],
  aliases: ["repeat"],
  description: "复读",
  usage: "<text>",
  scope: "all",
  cooldown: 3000,
  args: z.object({ text: z.string().min(1) }),
  options: z.object({ times: z.coerce.number().default(1) }),
  authorize: (ctx) => true,
  async run(ctx) {
    for (let i = 0; i < ctx.options.times; i += 1) {
      await ctx.reply(ctx.args.text);
    }
  },
});
```

字段详见[插件开发：命令](./plugin-development/commands.md)。

### 命令执行流程

```text
匹配前缀
  -> /help 特殊处理
  -> 查找命令
  -> scope 检查
  -> yargs 解析
  -> zod 参数/选项校验
  -> authorize
  -> cooldown
  -> ctx.stop("command")
  -> run
  -> 返回值自动回复
```

### 命令上下文

```ts
interface CommandContext<Args, Options> {
  bot: QQBot;
  app?: unknown;
  message: QQBotInboundMessage;
  replyTarget?: ReplyTarget;
  args: Args;
  options: Options;
  rawArgs: string[];
  command: ParsedCommand;
  state: Record<string, unknown>;
  logger: Logger;
  storage?: ScopedStorage;
  services?: Container;
  reply(content: string): Promise<MessageResponse | void>;
  send(content: string, target?: ReplyTarget): Promise<MessageResponse>;
  stream(): ReturnType<QQBot["openStream"]>;
}
```

### 返回值

```ts
return "pong";
return { kind: "text", content: "pong" };
return { kind: "noop" };
return;
```

### 命令文件自动加载

`src/commands/**/*.ts` 中默认导出的命令会被注册：

```ts
export default defineCommand({ ... });
```

也支持导出数组：

```ts
export default [
  defineCommand({ name: "a", run: () => "a" }),
  defineCommand({ name: "b", run: () => "b" }),
];
```

### 手动注册

```ts
app.command(defineCommand({ name: "ping", run: () => "pong" }));
```

## 6. 中间件

### MiddlewareRegistry

```ts
app.middleware.use(async (ctx, next) => {
  await next();
});

app.middleware.list();
```

### 中间件签名

```ts
type Middleware = (
  ctx: MiddlewareContext,
  next: () => Promise<void>,
) => Promise<void>;
```

`MiddlewareContext`：

```ts
{
  bot: QQBot;
  message: QQBotInboundMessage;
  replyTarget?: ReplyTarget;
  state: Record<string, unknown>;
  log: Logger;
  stop(reason?: string): void;
  signal: AbortSignal;
  receivedAt: number;
  stopped: boolean;
  stopReason?: string;
  abort(): void;
  aborted: boolean;
}
```

### 预设

```ts
middleware: {
  preset: "standard",
  mention: { requireMentionInGroup: true },
  concurrency: { strategy: "queue", maxQueue: 20 },
}
```

详见[配置参考](./configuration.md#5-middleware)。

### app.use

```ts
app.use(async (ctx, next) => {
  const start = Date.now();
  await next();
  app.logger.info("elapsed", { ms: Date.now() - start });
});
```

`app.use` 会加入注册表，并对已经创建的 Bot 立即应用。

### 中间件顺序

```text
预设中间件
  -> app.middleware 注册的中间件
  -> 命令中间件
  -> message 事件
```

## 7. 事件

### AppEvents

```ts
interface AppEvents {
  "app:ready": { app: App };
  "app:stop": { app: App };
  "bot:ready": { app: App; bot: QQBot; config: ResolvedBotConfig; data: unknown };
  "bot:resumed": { app: App; bot: QQBot; config: ResolvedBotConfig; data: unknown };
  "bot:disconnected": { app: App; bot: QQBot; config: ResolvedBotConfig; event: unknown };
  "bot:error": { app: App; bot: QQBot; config: ResolvedBotConfig; error: Error };
  "bot:message": {
    app: App;
    bot: QQBot;
    config: ResolvedBotConfig;
    message: QQBotInboundMessage;
    ctx: MiddlewareContext;
  };
  "bot:interaction": { app: App; bot: QQBot; config: ResolvedBotConfig; event: InteractionEvent; ctx: unknown };
  "bot:raw": { app: App; bot: QQBot; config: ResolvedBotConfig; event: RawEventContext };
  "plugin:loaded": { app: App; plugin: LoadedPlugin };
}
```

### 订阅

```ts
const off = app.events.on("bot:message", async ({ bot, message }) => {
  app.logger.info("message", { bot: bot.accountId, content: message.content });
});

off();
```

### once / off / emit

```ts
app.events.once("app:ready", () => {});
app.events.off("bot:message", handler);
await app.events.emit("plugin:loaded", { app, plugin });
```

`EventBus.emit` 会捕获处理器错误并写到 stderr。

### 命令消息

命令中间件会 `stop`，所以命令消息不会触发 `bot:message`。需要所有消息时用 `bot:raw`。

### 原始事件

```ts
app.events.on("bot:raw", async ({ event }) => {
  console.log(event.eventType, event.data);
});
```

## 8. 存储

### StorageService

```ts
interface StorageService {
  readonly store: KVStore;
  scope(name: string): ScopedStorage;
  sessionPersistence(accountId: string): ReturnType<typeof kvSessionPersistence>;
  flush(): Promise<void>;
}
```

### ScopedStorage

```ts
interface ScopedStorage {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, ttlMs?: number): Promise<void>;
  delete(key: string): Promise<boolean>;
  has(key: string): Promise<boolean>;
  keys(prefix?: string): Promise<string[]>;
}
```

### 示例

```ts
const storage = app.storage.scope("my-feature");
await storage.set("key", { hello: "world" }, 60_000);
const value = await storage.get<{ hello: string }>("key");
await storage.delete("key");
```

### 驱动

```ts
storage: {
  driver: "file",
  dir: ".qqbot",
  fileName: "kv.json",
}
```

- `file`：持久化，单进程。
- `memory`：测试用。

### 会话持久化

```ts
const persistence = app.storage.sessionPersistence("main");
```

运行时已经自动接入官方 SDK。

## 9. 多 Bot

### 配置

```ts
bots: [
  { alias: "main", intents: ["GROUP_AND_C2C_EVENT"] },
  { alias: "guild", intents: ["PUBLIC_GUILD_MESSAGES"] },
],
```

### 独立资源

每个 Bot 有：

- TokenManager
- ApiClient
- UploadCache
- GatewayConnection
- Bot 子容器
- 独立插件实例（bot scope）

### 获取 Bot

```ts
const main = app.getBot("main");
const first = app.getBot();
```

### 事件区分

```ts
app.events.on("bot:message", async ({ config, message }) => {
  if (config.alias !== "main") return;
});
```

### Bot 级插件

```json
{
  "qqbot": {
    "scope": "bot"
  }
}
```

每个 Bot 加载一次，`ctx.bot` 是当前 Bot。

## 10. 测试

### 命令测试

```ts
import { CommandRegistry } from "@qqbot-kit/core";
import { runCommand } from "@qqbot-kit/testing";

const registry = new CommandRegistry();
registry.register(command);

const { replies } = await runCommand(registry, "/echo hello");
expect(replies[0]?.content).toBe("hello");
```

### Mock

```ts
import { createMockBot, createMessage, createEventFactory, MockApi } from "@qqbot-kit/testing";

const bot = createMockBot();
const message = createMessage({ content: "/ping" });
const factory = createEventFactory();
const api = new MockApi();
```

### 应用测试

`createApp` 会尝试加载真实凭证。测试时建议直接测试命令/插件，或注入 `services` 和 mock Bot。

## 11. 沙箱

插件可以声明沙箱：

```json
{
  "qqbot": {
    "sandbox": true,
    "network": ["api.example.com"]
  }
}
```

详见[插件开发：沙箱](./plugin-development/sandbox.md)。

## 12. 错误处理

### 启动错误

- 配置校验失败。
- 凭证缺失。
- Webhook 不支持。
- 插件加载失败。
- 等待 READY 超时。

### 运行时错误

- Bot 错误触发 `bot:error`。
- 命令错误记录日志并回复。
- 事件处理器错误写 stderr。
- 插件清理错误记录日志。

### 建议

```ts
app.events.on("bot:error", ({ bot, error }) => {
  app.logger.error("bot error", { bot: bot.accountId, error: error.message });
});
```

## 13. 完整入口示例

```ts
import { createAppFromConfig } from "@qqbot-kit/core";

const { app } = await createAppFromConfig();

app.events.on("bot:ready", ({ bot, config }) => {
  app.logger.info("bot ready", { alias: config.alias, account: bot.accountId });
});

app.events.on("bot:error", ({ bot, error }) => {
  app.logger.error("bot error", { account: bot.accountId, error: error.message });
});

process.once("SIGINT", () => void app.stop());
process.once("SIGTERM", () => void app.stop());

await app.start();
await app.wait();
```

## 14. 相关文档

- [配置参考](./configuration.md)
- [插件使用](./plugins.md)
- [插件开发](./plugin-development/README.md)
- [测试](./plugin-development/testing.md)
- [部署指南](./deployment.md)
