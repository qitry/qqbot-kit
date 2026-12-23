# Configuration

This is the complete configuration reference for qqbot-kit: loading, defaults, environment variables, credentials, middleware, plugins, storage, and logging.

## 1. Config file

The runtime searches upward from the current directory for the first match:

```text
qqbot.config.ts
qqbot.config.mts
qqbot.config.js
qqbot.config.mjs
qqbot.config.json
```

It checks up to 20 parent directories. The config file directory is the project root.

```ts
import { defineConfig } from "@qqbot-kit/core";

export default defineConfig({
  bots: [{ alias: "main" }],
});
```

`defineConfig` is a type helper that returns the object unchanged.

### Environment files

Before loading the config, the runtime reads:

```text
<cwd>/.env.local
<cwd>/.env
<config dir>/.env.local
<config dir>/.env
```

It uses `dotenv` with `override: false`, so existing environment variables win.

## 2. Precedence

```text
CLI flags
  > environment variables
  > .env.local / .env
  > config file
  > global credential store
  > defaults
```

For credentials specifically:

1. `bots[].appId` / `appSecret` in config.
2. `QQBOT_APP_ID` / `QQBOT_APP_SECRET` (or legacy `QQ_APP_ID` / `QQ_APP_SECRET`).
3. `~/.config/qqbot/bots.json`.

CLI `--bot` overrides the alias selection.

## 3. Top-level fields

```ts
interface QQBotKitConfig {
  bots: BotConfig[] | BotConfig;
  middleware?: MiddlewareConfig;
  commands?: CommandsConfig;
  plugins?: PluginsConfig;
  storage?: StorageConfig;
  logging?: LoggingConfig;
  sandbox?: boolean;
  dataDir?: string;
}
```

| Field | Default | Description |
|---|---|---|
| `bots` | required | One or more bots |
| `middleware` | `preset: "standard"` | Middleware pipeline |
| `commands` | `/`, `src/commands` | Prefix and directory |
| `plugins` | empty | Plugin entries and options |
| `storage` | `file`, `.qqbot` | Storage driver |
| `logging` | `info`, `pretty` | Logging |
| `sandbox` | `false` | QQ sandbox environment for bots |
| `dataDir` | - | Reserved |

## 4. bots

```ts
interface BotConfig {
  alias?: string;
  appId?: string;
  appSecret?: string;
  transport?: "websocket" | "webhook";
  webhook?: { port?: number; path?: string };
  intents?: string[] | number;
  markdownSupport?: boolean;
  reconnect?: { maxAttempts?: number; delays?: number[] };
  accountId?: string;
  sandbox?: boolean;
  enabled?: boolean;
}
```

### alias

- The first bot defaults to `default`, then `bot-2`, `bot-3`.
- `QQBOT_BOT_ALIAS` overrides `default` when no explicit alias is set.
- Used in logs, credential lookup, `app.getBot(alias)`, and `--bot`.

### appId / appSecret

You can put them in config, but production should use environment variables or the credential store:

```ts
bots: [{
  alias: "main",
  appId: process.env.QQBOT_APP_ID,
  appSecret: process.env.QQBOT_APP_SECRET,
}],
```

If both are missing, the credential store is used.

### transport

Only `websocket` is supported. `webhook` fails at startup:

```text
Webhook mode is not supported yet. Use WebSocket.
```

### intents

```ts
intents: ["GROUP_AND_C2C_EVENT", "PUBLIC_GUILD_MESSAGES", "INTERACTION"],
```

| Name | Description |
|---|---|
| `GUILDS` | Guild basics |
| `GUILD_MEMBERS` | Guild members |
| `GUILD_MESSAGES` | Private guild messages |
| `GUILD_MESSAGE_REACTIONS` | Reactions |
| `DIRECT_MESSAGE` | Guild DMs |
| `GROUP_AND_C2C_EVENT` | Group and direct chat |
| `INTERACTION` | Interactions |
| `MESSAGE_AUDIT` | Message audit |
| `FORUM_EVENT` | Forum |
| `AUDIO_ACTION` | Audio |
| `PUBLIC_GUILD_MESSAGES` | Public guild messages |
| `FULL` | Everything |

Defaults to the SDK's `FULL_INTENTS`. Unknown names throw with the available list.

### markdownSupport

Default `false`. Enable to send Markdown:

```ts
bots: [{
  alias: "main",
  markdownSupport: true,
}],
```

### reconnect

```ts
reconnect: {
  maxAttempts: 10,
  delays: [1000, 2000, 5000, 10000],
}
```

Handled by the official SDK.

### accountId

SDK account identifier; defaults to the credential alias or config alias. Session persistence is keyed by it.

### sandbox

QQ sandbox environment, not plugin sandbox:

```ts
bots: [{
  alias: "test",
  sandbox: true,
}],
```

Switches the API base URL to `https://sandbox.api.sgroup.qq.com`.

### enabled

```ts
bots: [
  { alias: "main" },
  { alias: "backup", enabled: false },
],
```

Disabled bots are not created.

### Multiple bots

```ts
bots: [
  {
    alias: "main",
    appId: process.env.MAIN_APP_ID,
    appSecret: process.env.MAIN_APP_SECRET,
    intents: ["GROUP_AND_C2C_EVENT", "INTERACTION"],
  },
  {
    alias: "guild",
    appId: process.env.GUILD_APP_ID,
    appSecret: process.env.GUILD_APP_SECRET,
    intents: ["PUBLIC_GUILD_MESSAGES", "GUILD_MEMBERS"],
  },
],
```

Each bot has its own token manager, API client, upload cache, gateway connection, and bot-scope plugin instances.

## 5. middleware

```ts
interface MiddlewareConfig {
  preset?: "minimal" | "standard" | "agent";
  use?: MiddlewareFactory[];
  access?: {
    c2c?: AccessRule;
    group?: AccessRule;
    guild?: AccessRule;
  };
  rateLimit?: {
    perSender?: { max: number; windowMs: number };
    perGroup?: { max: number; windowMs: number };
    global?: { max: number; windowMs: number };
  };
  mention?: {
    requireMentionInGroup?: boolean;
    ignoreOtherMentions?: boolean;
  };
  concurrency?: {
    strategy?: "queue" | "drop" | "abort" | "merge";
    maxProcessingMs?: number;
    maxQueue?: number;
  };
}
```

### preset

| Preset | Includes |
|---|---|
| `minimal` | `errorHandler` |
| `standard` | error handling, self-echo filter, dedup, sanitizer, mention gate, optional rate limit, concurrency, optional access policy |
| `agent` | standard + quote reference, history buffer, envelope formatter, typing indicator |

Default `standard`.

### use

```ts
middleware: {
  use: [
    (runtime) => async (ctx, next) => {
      const start = Date.now();
      await next();
      runtime.logger.info("elapsed", { ms: Date.now() - start });
    },
  ],
}
```

Factory argument: `{ bot, app, logger, storage? }`.

Plugins should use `ctx.middleware.use`.

### access

```ts
access: {
  c2c: { mode: "allowlist", allow: ["openid-1"] },
  group: { mode: "open", deny: ["group-openid-2"] },
  guild: { mode: "disabled" },
}
```

Modes: `open`, `allowlist`, `disabled`.

### rateLimit

```ts
rateLimit: {
  perSender: { max: 10, windowMs: 60_000 },
  perGroup: { max: 100, windowMs: 60_000 },
  global: { max: 500, windowMs: 60_000 },
}
```

Disabled when omitted.

### mention

```ts
mention: {
  requireMentionInGroup: true,
  ignoreOtherMentions: false,
}
```

- `requireMentionInGroup`: default `true`.
- `ignoreOtherMentions`: default `false`.

Set `false` to receive all group messages.

### concurrency

```ts
concurrency: {
  strategy: "queue",
  maxQueue: 20,
  maxProcessingMs: 30_000,
}
```

`queue`, `drop`, `abort`, `merge`.

## 6. commands

```ts
interface CommandsConfig {
  prefix?: string | string[];
  dir?: string;
  unknownCommandReply?: boolean | string;
}
```

```ts
commands: {
  prefix: ["/", "!"],
  dir: "src/commands",
  unknownCommandReply: true,
}
```

- `prefix`: default `/`.
- `dir`: default `src/commands`; loads `.ts`, `.js`, `.mts`, `.mjs`, skips `.d.ts`.
- `unknownCommandReply`: `false` (default), `true` (help text), or a string.

## 7. plugins

```ts
interface PluginsConfig {
  entries?: PluginEntry[];
  options?: Record<string, Record<string, unknown>>;
  disabled?: string[];
  dir?: string;
  sandbox?: string[];
}
```

```ts
plugins: {
  entries: [
    "@qqbot-kit/plugin-admin",
    "@qqbot-kit/plugin-health@latest",
    "./src/plugins/welcome.ts",
    { package: "file:../my-plugin", options: { greeting: "hi" } },
  ],
  options: {
    "@qqbot-kit/plugin-admin": { owners: ["openid-1"] },
  },
  disabled: [],
  sandbox: ["@acme/untrusted-plugin"],
}
```

### qqbot.plugins.json

```json
{
  "plugins": ["@qqbot-kit/plugin-health"],
  "disabled": [],
  "options": {
    "@qqbot-kit/plugin-health": { "port": 9090 }
  }
}
```

Merge:

```text
entries: config.entries + manifest.plugins
disabled: config.disabled + manifest.disabled
options: { ...config.options, ...manifest.options }
```

`options` is a shallow merge; a manifest key replaces the whole plugin object.

See [Plugins](./plugins.md) and [Plugin development](./plugin-development/README.md).

## 8. storage

```ts
storage: {
  driver: "file",
  dir: ".qqbot",
  fileName: "kv.json",
}
```

| Field | Default | Description |
|---|---|---|
| `driver` | `file` | `file` or `memory` |
| `dir` | `.qqbot` | Relative to project root |
| `fileName` | `kv.json` | File name |

The file driver is single-process. Use separate directories per instance or an external store (not built in).

Session persistence uses the same KV store with the `qqbot:session:` prefix.

## 9. logging

```ts
logging: {
  level: "info",
  format: "json",
  name: "my-bot",
  redact: ["appSecret", "access_token"],
}
```

- Logs go to stderr; event debugging goes to stdout.
- Common secrets are redacted by default.
- Use `json` in production for journald/Docker/Loki.
- `--debug` adds request details; avoid in production.

## 10. sandbox and dataDir

```ts
sandbox: true,
```

Makes all bots use the QQ sandbox environment by default. Override per bot:

```ts
bots: [{
  alias: "prod",
  sandbox: false,
}],
```

`dataDir` is reserved and not used for storage yet. Use `storage.dir`.

## 10.5 proxy / owners / panels

```ts
export default defineConfig({
  owners: ["owner-openid"],
  proxy: {
    https: "http://127.0.0.1:7890",
    noProxy: "localhost,.internal.example",
  },
  panels: { autoSync: true, scopes: ["c2c", "group"] },
});
```

- `proxy`: string or `{ http, https, all, noProxy }`. Falls back to `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY` / `NO_PROXY`. WebSocket and HTTP API use the same proxy; HTTP requests honor `noProxy`.
- `owners`: sender openids used for `CommandContext.isOwner`.
- `panels`: sync command panels after startup using command `panel` metadata; `prune` removes managed panels that no longer have commands.

## 11. Environment variables

| Variable | Description |
|---|---|
| `QQBOT_APP_ID` | AppID |
| `QQBOT_APP_SECRET` | AppSecret |
| `QQBOT_BOT_ALIAS` | Default bot alias |
| `QQBOT_BOT` | Credential alias at runtime |
| `QQBOT_SANDBOX` | `true` for the QQ sandbox environment |
| `QQ_APP_ID` | Legacy |
| `QQ_APP_SECRET` | Legacy |
| `QQBOT_SANDBOX_DEBUG` | `1` for plugin sandbox debug logs |

`.env.example`:

```bash
QQBOT_APP_ID=
QQBOT_APP_SECRET=
QQBOT_BOT_ALIAS=main
QQBOT_SANDBOX=false
```

Never commit `.env.local`.

## 12. Interpolation

```ts
plugins: {
  options: {
    "@acme/plugin-api": {
      baseUrl: "${ACME_API_BASE_URL:-https://api.example.com}",
    },
  },
},
```

Supported:

```text
${VAR}
${VAR:-default}
```

Missing variables without defaults become empty strings.

## 13. Credential resolution

`resolveCredentials`:

1. Config with both `appId` and `appSecret`: use it.
2. `QQBOT_APP_ID` + `QQBOT_APP_SECRET` (or legacy): use env.
3. Global store `~/.config/qqbot/bots.json`:
   - alias, `QQBOT_BOT`, or default bot.
   - error if not found.

Store permissions:

- directory `0700`
- file `0600`
- atomic write with temp file + rename
- lock file for concurrent writes

## 14. Examples

### Development

```ts
import { defineConfig } from "@qqbot-kit/core";

export default defineConfig({
  bots: [{
    alias: "main",
    transport: "websocket",
    intents: ["GROUP_AND_C2C_EVENT", "INTERACTION"],
    markdownSupport: true,
  }],
  middleware: {
    preset: "standard",
    mention: { requireMentionInGroup: false },
    concurrency: { strategy: "queue", maxQueue: 20 },
  },
  commands: {
    prefix: "/",
    dir: "src/commands",
    unknownCommandReply: true,
  },
  plugins: {
    entries: ["@qqbot-kit/plugin-admin", "@qqbot-kit/plugin-health"],
    options: {
      "@qqbot-kit/plugin-admin": { owners: ["<your-openid>"] },
      "@qqbot-kit/plugin-health": { host: "127.0.0.1", port: 9090 },
    },
  },
  storage: { driver: "file", dir: ".qqbot" },
  logging: { level: "debug", format: "pretty" },
});
```

### Production

```ts
import { defineConfig } from "@qqbot-kit/core";

export default defineConfig({
  bots: [{
    alias: "main",
    intents: ["GROUP_AND_C2C_EVENT", "INTERACTION"],
    reconnect: { maxAttempts: 20 },
  }],
  middleware: {
    preset: "standard",
    mention: { requireMentionInGroup: true },
    rateLimit: {
      perSender: { max: 10, windowMs: 60_000 },
      global: { max: 500, windowMs: 60_000 },
    },
    concurrency: { strategy: "queue", maxQueue: 50, maxProcessingMs: 30_000 },
  },
  commands: { prefix: "/", unknownCommandReply: false },
  storage: { driver: "file", dir: ".qqbot" },
  logging: { level: "info", format: "json" },
});
```

### Multiple bots + sandbox

```ts
export default defineConfig({
  bots: [
    { alias: "main", intents: ["GROUP_AND_C2C_EVENT", "INTERACTION"] },
    { alias: "guild", intents: ["PUBLIC_GUILD_MESSAGES", "GUILD_MEMBERS"] },
  ],
  plugins: {
    entries: ["@qqbot-kit/plugin-bing-image"],
    sandbox: ["@qqbot-kit/plugin-bing-image"],
  },
});
```

## 15. Common errors

| Error | Cause | Fix |
|---|---|---|
| `Config file not found` | Wrong directory | `cd` to the project or `--cwd` |
| `Config validation failed` | Wrong type/enum | Follow the zod path |
| `Unknown intents` | Typo | Use a documented name |
| `Webhook mode is not supported` | `transport: "webhook"` | Use `websocket` |
| `No bot credentials` | Config/env/store empty | `qqbot bot bind` or set env |
| `Bot alias not found` | Alias missing | `qqbot bot list` |
| Config changes ignored | Not restarted | Restart `pnpm dev` |
| Plugin options ignored | Key mismatch | Use `definePlugin({ name })` |

## 16. Checklist

```text
[ ] qqbot.config.ts is in the project root
[ ] At least one enabled bot
[ ] intents match the platform subscription
[ ] transport is websocket
[ ] Credentials come from env or the store
[ ] .env.local is not committed
[ ] Group mention gate matches expectations
[ ] Rate limit and concurrency fit the workload
[ ] Plugin entries and options keys match
[ ] storage.dir is writable
[ ] logging.format suits the deployment
[ ] Restarted after changes
```

Related:

- [Usage](./usage.md)
- [Deployment](./deployment.md)
- [Runtime API](./runtime.md)
- [Plugins](./plugins.md)
- [CLI reference](./cli.md)
