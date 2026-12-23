# Runtime API

`@qqbot-kit/core` is a thin framework over `@tencent-connect/qqbot-nodejs`: config loading, DI, lifecycle, plugins, commands, middleware, events, storage, and multi-bot.

## 1. Creating an app

### createAppFromConfig

```ts
import { createAppFromConfig } from "@qqbot-kit/core";

const { app, loaded } = await createAppFromConfig();

console.log(loaded.path);
console.log(loaded.root);

process.once("SIGINT", () => void app.stop());
process.once("SIGTERM", () => void app.stop());

await app.start();
await app.wait();
```

```ts
function createAppFromConfig(options?: {
  cwd?: string;
  path?: string;
  logger?: Logger;
}): Promise<{ app: App; loaded: LoadedConfig }>;

interface LoadedConfig {
  config: QQBotKitConfig;
  path?: string;
  root: string;
}
```

### createApp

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

```ts
interface AppOptions {
  config: QQBotKitConfig;
  cwd?: string;
  logger?: Logger;
  services?: Array<{ name: string; value: unknown }>;
}
```

`createApp` calls `app.init()`.

### Manual init

```ts
import { App } from "@qqbot-kit/core";

const app = new App({ config, cwd: process.cwd() });
await app.init();
await app.start();
```

## 2. App instance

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

`ResolvedBotConfig` guarantees `alias`, `appId`, `appSecret`, and `sandbox`.

### Examples

```ts
for (const runtime of app.bots) {
  console.log(runtime.config.alias, runtime.bot.connectionState, runtime.ready);
}
```

```ts
const runtime = app.getBot("main");
if (runtime) {
  await runtime.bot.sendText({ scope: "c2c", targetId: "openid" }, "hello");
}
```

`getBot()` without an alias returns the first bot.

## 3. Lifecycle

### init

```text
load app scope plugins
  -> emit plugin:loaded
  -> load src/commands
  -> normalize bot config
  -> resolve credentials
  -> create QQBot instances
  -> apply middleware
  -> wire events
  -> load bot scope plugins
```

No gateway connection yet.

### start

```ts
await app.start({ timeoutMs: 30_000, waitForReady: true });
```

1. Start all bot WebSocket connections.
2. Wait for all bots to be READY (30s default).
3. Call app scope `onReady`.
4. Call each bot's bot scope `onReady`.
5. Emit `app:ready`.

Timeout:

```text
Timed out waiting for bots (30000ms). Check credentials, network, IP allowlist, and intents.
```

### wait

```ts
await app.wait();
```

Blocks until all bots stop.

### stop

```ts
await app.stop();
```

Order:

1. Stop bots and clear persisted gateway sessions.
2. Stop bot scope plugins in reverse.
3. Stop app scope plugins in reverse.
4. Flush storage.
5. Emit `app:stop`.

Errors are logged and do not block other cleanup.

### Signals

```ts
process.once("SIGINT", () => void app.stop());
process.once("SIGTERM", () => void app.stop());
```

`qqbot start` and `qqbot dev` forward SIGINT / SIGTERM / SIGHUP to the child process and wait for a graceful exit. Do not kill the CLI parent and leave an orphan child behind: multiple processes connected to the same bot receive duplicate events.

### Inbound deduplication

The runtime deduplicates inbound events by message ID, interaction eventId, and raw event eventId (10 minutes, up to 5000 entries) before commands and plugins run. The QQ gateway is still at-least-once, so keep side effects idempotent as described in [Best Practices](./plugin-development/best-practices.md).

### Group API, buttons and panels

- `bot.group` / `ctx.group`: `info`, `botState`, `members`, `member`, `removeMembers`, `kick`, `joinRequests`, `approveJoin`, `blacklist`, `blacklistAdd`, `blacklistRemove`, `muteList`, `mute`, `unmute`, and join-strategy methods.
- `CommandContext` also exposes `scope`, `groupOpenid`, `senderId`, `isOwner`, `isGroup`, `isC2C`.
- `parseInteraction(event)` returns a scene-discriminated union (`c2c` / `group` / `guild`); `bot:interaction` payloads also include `interaction`.
- `sendButtons()` / `confirm()` / `buildKeyboard()` build Markdown button messages and confirmation flows.
- `app.syncPanels()` syncs command panels from command `panel` metadata; commands can declare mixed `positionals` with generated usage.
- `classifyApiError()` maps API failures to `WhitelistRequiredError`, `PermissionDeniedError`, `RateLimitError`, and other errors with hints.

## 4. DI container

```ts
import { token } from "@qqbot-kit/core";

const ClockToken = token<Clock>("clock");
```

### register

```ts
container.register(ClockToken, () => ({ now: () => Date.now() }), "singleton");
```

Async factories:

```ts
container.register(DbToken, async () => connect(), "singleton");
```

### value

```ts
container.value(ClockToken, { now: () => Date.now() });
```

### resolve

```ts
const clock = await container.resolve(ClockToken);
```

Missing:

```text
Service not registered: clock
```

### has

```ts
if (container.has(ClockToken)) {
  // ...
}
```

Checks parents.

### createScope

```ts
const botContainer = container.createScope();
```

Children resolve parent services; parents cannot resolve child services.

### Lifetimes

| Lifetime | Behavior |
|---|---|
| `singleton` | One instance per container |
| `transient` | New per resolve |
| `scoped` | One per scope |

### Core services

```ts
import { CORE_SERVICES } from "@qqbot-kit/core";

CORE_SERVICES.app;
CORE_SERVICES.logger;
CORE_SERVICES.config;
CORE_SERVICES.events;
CORE_SERVICES.commands;
CORE_SERVICES.storage;
CORE_SERVICES.container;
```

String names also work:

```ts
const logger = await ctx.resolve("logger");
```

### Extra services

```ts
const app = await createApp({
  config,
  services: [{ name: "clock", value: { now: () => Date.now() } }],
});
```

## 5. Commands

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

`register` merges names and aliases, strips leading `/`, and rejects duplicates.

### defineCommand

```ts
import { defineCommand } from "@qqbot-kit/core";
import { z } from "zod";

export default defineCommand({
  name: ["echo", "say"],
  aliases: ["repeat"],
  description: "Echo",
  usage: "<text>",
  scope: "all",
  cooldown: 3000,
  args: z.object({ text: z.string().min(1) }),
  options: z.object({ times: z.coerce.number().default(1) }),
  authorize: () => true,
  async run(ctx) {
    for (let i = 0; i < ctx.options.times; i += 1) {
      await ctx.reply(ctx.args.text);
    }
  },
});
```

See [Commands](./plugin-development/commands.md).

### Execution flow

```text
match prefix
  -> /help special case
  -> find command
  -> scope check
  -> yargs parse
  -> zod args/options validation
  -> authorize
  -> cooldown
  -> ctx.stop("command")
  -> run
  -> auto-reply on string/text result
```

### CommandContext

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

### Return values

```ts
return "pong";
return { kind: "text", content: "pong" };
return { kind: "noop" };
return;
```

### Auto-loading

Default exports under `src/commands/**/*.ts` are registered. Arrays are supported.

```ts
export default defineCommand({ ... });
```

### Manual registration

```ts
app.command(defineCommand({ name: "ping", run: () => "pong" }));
```

## 6. Middleware

### Registry

```ts
app.middleware.use(async (ctx, next) => {
  await next();
});

app.middleware.list();
```

### Signature

```ts
type Middleware = (
  ctx: MiddlewareContext,
  next: () => Promise<void>,
) => Promise<void>;
```

`MiddlewareContext`: `bot`, `message`, `replyTarget`, `state`, `log`, `stop`, `signal`, `receivedAt`, `stopped`, `stopReason`, `abort`, `aborted`.

### Presets

```ts
middleware: {
  preset: "standard",
  mention: { requireMentionInGroup: true },
  concurrency: { strategy: "queue", maxQueue: 20 },
}
```

### app.use

```ts
app.use(async (ctx, next) => {
  const start = Date.now();
  await next();
  app.logger.info("elapsed", { ms: Date.now() - start });
});
```

Adds to the registry and applies to existing bots.

### Order

```text
preset middleware
  -> app.middleware
  -> command middleware
  -> message event
```

## 7. Events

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

### Subscribe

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

Handler errors are caught and written to stderr.

### Command messages

Command messages do not emit `bot:message`; the command middleware stops the chain. Use `bot:raw` for every message.

## 8. Storage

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

### Example

```ts
const storage = app.storage.scope("my-feature");
await storage.set("key", { hello: "world" }, 60_000);
const value = await storage.get<{ hello: string }>("key");
await storage.delete("key");
```

### Drivers

- `file`: persistent, single process.
- `memory`: tests.

Session persistence is wired through the official SDK.

## 9. Multiple bots

```ts
bots: [
  { alias: "main", intents: ["GROUP_AND_C2C_EVENT"] },
  { alias: "guild", intents: ["PUBLIC_GUILD_MESSAGES"] },
],
```

Each bot has its own token manager, API client, upload cache, gateway connection, child container, and bot-scope plugin instances.

### Access

```ts
const main = app.getBot("main");
const first = app.getBot();
```

### Event routing

```ts
app.events.on("bot:message", async ({ config, message }) => {
  if (config.alias !== "main") return;
});
```

## 10. Testing

```ts
import { CommandRegistry } from "@qqbot-kit/core";
import { runCommand } from "@qqbot-kit/testing";

const registry = new CommandRegistry();
registry.register(command);

const { replies } = await runCommand(registry, "/echo hello");
expect(replies[0]?.content).toBe("hello");
```

Mocks:

```ts
import { createMockBot, createMessage, createEventFactory, MockApi } from "@qqbot-kit/testing";
```

`createApp` tries to load real credentials. Prefer testing commands/plugins directly, or inject mocks.

## 11. Sandbox

```json
{
  "qqbot": {
    "sandbox": true,
    "network": ["api.example.com"]
  }
}
```

See [Sandbox](./plugin-development/sandbox.md).

## 12. Errors

Startup errors:

- Config validation.
- Missing credentials.
- Webhook unsupported.
- Plugin load failure.
- READY timeout.

Runtime errors:

- `bot:error`.
- Command errors are logged and replied.
- Event handler errors go to stderr.
- Cleanup errors are logged.

```ts
app.events.on("bot:error", ({ bot, error }) => {
  app.logger.error("bot error", { bot: bot.accountId, error: error.message });
});
```

## 13. Complete entry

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

## 14. Related

- [Configuration](./configuration.md)
- [Plugins](./plugins.md)
- [Plugin development](./plugin-development/README.md)
- [Testing](./plugin-development/testing.md)
- [Deployment](./deployment.md)
