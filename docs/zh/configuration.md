# 配置参考

本文是 qqbot-kit 的完整配置手册，覆盖配置加载、字段默认值、环境变量、凭证解析、中间件、插件、存储和日志。

## 1. 配置文件

运行时从当前目录向上查找以下文件，命中第一个即停止：

```text
qqbot.config.ts
qqbot.config.mts
qqbot.config.js
qqbot.config.mjs
qqbot.config.json
```

最多向上查找 20 层。项目根目录就是配置文件所在目录。

推荐使用 TypeScript：

```ts
import { defineConfig } from "@qqbot-kit/core";

export default defineConfig({
  bots: [{ alias: "main" }],
});
```

`defineConfig` 只是类型辅助，返回原对象。

### 环境变量文件

加载配置前，会从以下位置读取环境变量：

```text
<当前目录>/.env.local
<当前目录>/.env
<配置文件目录>/.env.local
<配置文件目录>/.env
```

使用 `dotenv`，`override: false`，即已存在的环境变量不会被覆盖。

## 2. 优先级

```text
命令行参数
  > 环境变量
  > 项目 .env.local / .env
  > 配置文件
  > 全局凭证库
  > 默认值
```

具体到凭证：

1. 配置里的 `bots[].appId` / `appSecret`。
2. 环境变量 `QQBOT_APP_ID` / `QQBOT_APP_SECRET`（或 `QQ_APP_ID` / `QQ_APP_SECRET`）。
3. 全局凭证库 `~/.config/qqbot/bots.json`。

CLI 的 `--bot` 会覆盖配置中的别名选择。

## 3. 顶层字段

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

| 字段 | 默认 | 说明 |
|---|---|---|
| `bots` | 必填 | 一个或多个 Bot |
| `middleware` | `preset: "standard"` | 中间件链 |
| `commands` | `/`、`src/commands` | 命令前缀与目录 |
| `plugins` | 空 | 插件条目与选项 |
| `storage` | `file`、`.qqbot` | 存储驱动 |
| `logging` | `info`、`pretty` | 日志 |
| `sandbox` | `false` | Bot 是否使用 QQ 沙箱环境 |
| `dataDir` | - | 预留数据目录字段 |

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

- 默认第一个 Bot 为 `default`，后续为 `bot-2`、`bot-3`。
- 设置 `QQBOT_BOT_ALIAS` 且配置没有显式 alias 时，会覆盖 `default`。
- 别名用于日志、凭证查找、`app.getBot(alias)`、`--bot` 参数。

### appId / appSecret

可以写在配置里，但生产环境更推荐环境变量或全局凭证库：

```ts
bots: [{
  alias: "main",
  appId: process.env.QQBOT_APP_ID,
  appSecret: process.env.QQBOT_APP_SECRET,
}],
```

两者都为空时会走凭证库。

### transport

当前只支持 `websocket`。设置为 `webhook` 会在启动时报错：

```text
Webhook 模式暂时不支持，请使用 WebSocket。
```

`webhook` 字段保留，但不会生效。

### intents

支持字符串数组或数字位掩码：

```ts
intents: ["GROUP_AND_C2C_EVENT", "PUBLIC_GUILD_MESSAGES", "INTERACTION"],
```

可用值：

| 名称 | 说明 |
|---|---|
| `GUILDS` | 频道基础事件 |
| `GUILD_MEMBERS` | 频道成员 |
| `GUILD_MESSAGES` | 私域频道消息 |
| `GUILD_MESSAGE_REACTIONS` | 频道消息表情 |
| `DIRECT_MESSAGE` | 频道私信 |
| `GROUP_AND_C2C_EVENT` | 群聊与单聊 |
| `INTERACTION` | 交互回调 |
| `MESSAGE_AUDIT` | 消息审核 |
| `FORUM_EVENT` | 论坛事件 |
| `AUDIO_ACTION` | 音频动作 |
| `PUBLIC_GUILD_MESSAGES` | 公域频道消息 |
| `FULL` | 全部 |

不传时使用 SDK 的 `FULL_INTENTS`。未知名称会报错并列出可用值。

### markdownSupport

默认 `false`。开启后才能发送 Markdown：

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

由官方 SDK 处理重连和 RESUME。

### accountId

SDK 的账号标识，默认取凭证别名或配置别名。会话持久化按此 ID 存储。

### sandbox

是否使用 QQ 开放平台的沙箱环境：

```ts
bots: [{
  alias: "test",
  sandbox: true,
}],
```

启用后 API base URL 切换到 `https://sandbox.api.sgroup.qq.com`。

注意：这里的 `sandbox` 是 QQ 平台环境，不是插件沙箱。插件沙箱在 `plugins.sandbox` 或插件清单里配置。

### enabled

```ts
bots: [
  { alias: "main" },
  { alias: "backup", enabled: false },
],
```

`enabled: false` 的 Bot 不会被创建。

### 多 Bot 示例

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

每个 Bot 有独立的 TokenManager、ApiClient、UploadCache 和 GatewayConnection。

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

| 预设 | 包含 |
|---|---|
| `minimal` | `errorHandler` |
| `standard` | 错误处理、自回声过滤、去重、内容清洗、@ 门禁、限流（可选）、并发控制、访问策略（可选） |
| `agent` | standard + 引用解析、历史缓冲、上下文组装、输入中提示 |

默认 `standard`。

### use

自定义中间件工厂：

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

工厂参数：

```ts
{
  bot: QQBot;
  app: unknown;
  logger: Logger;
  storage?: ScopedStorage;
}
```

插件中间件应使用 `ctx.middleware.use`，详见[插件开发](./plugin-development/middleware.md)。

### access

```ts
access: {
  c2c: { mode: "allowlist", allow: ["openid-1"] },
  group: { mode: "open", deny: ["group-openid-2"] },
  guild: { mode: "disabled" },
}
```

模式：

- `open`：允许所有。
- `allowlist`：只允许 `allow`。
- `disabled`：全部拒绝。

### rateLimit

```ts
rateLimit: {
  perSender: { max: 10, windowMs: 60_000 },
  perGroup: { max: 100, windowMs: 60_000 },
  global: { max: 500, windowMs: 60_000 },
}
```

不配置时不启用限流。

### mention

```ts
mention: {
  requireMentionInGroup: true,
  ignoreOtherMentions: false,
}
```

- `requireMentionInGroup`：群里是否需要 @ 机器人，默认 `true`。
- `ignoreOtherMentions`：是否忽略 @ 其他人的消息，默认 `false`。

需要监听群内全部消息时设为 `false`。

### concurrency

```ts
concurrency: {
  strategy: "queue",
  maxQueue: 20,
  maxProcessingMs: 30_000,
}
```

| 策略 | 行为 |
|---|---|
| `queue` | 排队 |
| `drop` | 丢弃新消息 |
| `abort` | 中止旧任务 |
| `merge` | 合并 |

## 6. commands

```ts
interface CommandsConfig {
  prefix?: string | string[];
  dir?: string;
  unknownCommandReply?: boolean | string;
}
```

### prefix

```ts
commands: {
  prefix: ["/", "!"],
}
```

默认 `/`。所有前缀都可以触发命令。

### dir

```ts
commands: {
  dir: "src/commands",
}
```

默认 `src/commands`。启动时递归加载 `.ts`、`.js`、`.mts`、`.mjs` 文件，跳过 `.d.ts`。

### unknownCommandReply

```ts
commands: {
  unknownCommandReply: true,
}
```

- `false`（默认）：未知命令不回复。
- `true`：回复帮助文本。
- 字符串：回复该文本。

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

### entries

```ts
plugins: {
  entries: [
    "@qqbot-kit/plugin-admin",
    "@qqbot-kit/plugin-health@latest",
    "./src/plugins/welcome.ts",
    { package: "file:../my-plugin", options: { greeting: "hi" } },
  ],
}
```

### options

```ts
plugins: {
  options: {
    "@qqbot-kit/plugin-admin": {
      owners: ["openid-1"],
    },
  },
}
```

### disabled

```ts
plugins: {
  disabled: ["@qqbot-kit/plugin-health"],
}
```

匹配包名或运行时名称。

### dir

自动发现本地插件的目录。当前版本以 `entries` 为主，`dir` 为预留字段。

### sandbox

强制指定插件在沙箱中运行：

```ts
plugins: {
  sandbox: ["@acme/untrusted-plugin"],
}
```

匹配包名或运行时名称。

### qqbot.plugins.json

项目根目录的 `qqbot.plugins.json` 会与配置合并：

```json
{
  "plugins": ["@qqbot-kit/plugin-health"],
  "disabled": [],
  "options": {
    "@qqbot-kit/plugin-health": {
      "port": 9090
    }
  }
}
```

合并规则：

```text
entries: config.entries + manifest.plugins
disabled: config.disabled + manifest.disabled
options: { ...config.options, ...manifest.options }
```

`options` 是浅合并，同名插件键整个对象被 manifest 覆盖。

详见[插件使用](./plugins.md)和[插件开发](./plugin-development/README.md)。

## 8. storage

```ts
interface StorageConfig {
  driver?: "memory" | "file";
  dir?: string;
  fileName?: string;
}
```

```ts
storage: {
  driver: "file",
  dir: ".qqbot",
  fileName: "kv.json",
}
```

| 字段 | 默认 | 说明 |
|---|---|---|
| `driver` | `file` | `file` 持久化，`memory` 进程内 |
| `dir` | `.qqbot` | 相对于项目根目录 |
| `fileName` | `kv.json` | 文件名 |

文件驱动是单进程的。多实例部署时，每个实例使用独立目录，或改用外部存储（当前未内置）。

会话持久化也使用同一个 KVStore，前缀为 `qqbot:session:`。

## 9. logging

```ts
interface LoggingConfig {
  level?: "debug" | "info" | "warn" | "error" | "silent";
  format?: "pretty" | "json";
  name?: string;
  redact?: string[];
}
```

```ts
logging: {
  level: "info",
  format: "json",
  name: "my-bot",
  redact: ["appSecret", "access_token"],
}
```

- 日志走 stderr，事件调试走 stdout。
- 默认会脱敏常见敏感字段。
- 生产建议 `json`，接入 journald、Docker logs 或 Loki。
- `--debug` 会输出更多请求细节。

## 10. sandbox 与 dataDir

### sandbox

```ts
sandbox: true,
```

等价于所有 Bot 默认使用 QQ 沙箱环境。单个 Bot 可以覆盖：

```ts
bots: [{
  alias: "prod",
  sandbox: false,
}],
```

### dataDir

预留字段，当前版本未用于存储路径。存储路径请使用 `storage.dir`。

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

- `proxy`：支持字符串或 `{ http, https, all, noProxy }`，未配置时读取 `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY` / `NO_PROXY`。WebSocket 与 HTTP API 共用同一代理；HTTP 请求遵守 `noProxy`。
- `owners`：`CommandContext.isOwner` 使用的发送者 openid 列表。
- `panels`：启动完成后按命令的 `panel` 元数据同步指令面板；`prune` 会删除没有命令的自有面板。

## 11. 环境变量

| 变量 | 说明 |
|---|---|
| `QQBOT_APP_ID` | AppID |
| `QQBOT_APP_SECRET` | AppSecret |
| `QQBOT_BOT_ALIAS` | 默认 Bot 别名 |
| `QQBOT_BOT` | 凭证解析时的别名（运行时） |
| `QQBOT_SANDBOX` | `true` 时使用 QQ 沙箱环境 |
| `QQ_APP_ID` | 兼容旧变量 |
| `QQ_APP_SECRET` | 兼容旧变量 |
| `QQBOT_SANDBOX_DEBUG` | `1` 时输出插件沙箱调试信息 |

`.env.example` 模板：

```bash
QQBOT_APP_ID=
QQBOT_APP_SECRET=
QQBOT_BOT_ALIAS=main
QQBOT_SANDBOX=false
```

不要把 `.env.local` 提交到仓库。

## 12. 配置插值

加载配置后，会对整个对象做环境变量插值：

```ts
plugins: {
  options: {
    "@acme/plugin-api": {
      baseUrl: "${ACME_API_BASE_URL:-https://api.example.com}",
    },
  },
},
```

语法：

```text
${VAR}
${VAR:-default}
```

未设置且没有默认值时替换为空字符串。

## 13. 凭证解析

`resolveCredentials` 的顺序：

1. 配置中同时有 `appId` 和 `appSecret`：直接使用。
2. 环境变量 `QQBOT_APP_ID` + `QQBOT_APP_SECRET`（或旧变量）：使用环境变量。
3. 全局凭证库 `~/.config/qqbot/bots.json`：
   - 使用 `alias` 或 `QQBOT_BOT` 或默认 Bot。
   - 找不到时报错。

凭证库权限：

- 目录 `0700`
- 文件 `0600`
- 写入使用临时文件 + rename
- 并发写入使用锁文件

## 14. 完整示例

### 开发环境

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
    entries: [
      "@qqbot-kit/plugin-admin",
      "@qqbot-kit/plugin-health",
    ],
    options: {
      "@qqbot-kit/plugin-admin": {
        owners: ["<your-openid>"],
      },
      "@qqbot-kit/plugin-health": {
        host: "127.0.0.1",
        port: 9090,
      },
    },
  },
  storage: { driver: "file", dir: ".qqbot" },
  logging: { level: "debug", format: "pretty" },
});
```

### 生产环境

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
    access: {
      c2c: { mode: "open" },
      group: { mode: "open" },
    },
  },
  commands: {
    prefix: "/",
    unknownCommandReply: false,
  },
  storage: { driver: "file", dir: ".qqbot" },
  logging: { level: "info", format: "json" },
});
```

### 多 Bot + 插件沙箱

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

## 15. 常见错误

| 错误 | 原因 | 处理 |
|---|---|---|
| `未找到 qqbot.config.*` | 不在项目目录 | `cd` 到项目根目录或 `--cwd` |
| `配置文件校验失败` | 字段类型/枚举错误 | 按 zod 路径修复 |
| `未知 intents` | 名称拼错 | 使用文档中的名称 |
| `Webhook 模式暂时不支持` | `transport: "webhook"` | 改为 `websocket` |
| `没有可用的机器人凭证` | 配置/环境变量/凭证库都为空 | `qqbot bot bind` 或设置环境变量 |
| `未找到机器人别名` | 别名不存在 | `qqbot bot list` |
| 配置修改不生效 | 未重启 | 重启 `pnpm dev` |
| 插件配置不生效 | options 键名不匹配 | 使用 `definePlugin({ name })` |

## 16. 检查清单

```text
[ ] qqbot.config.ts 在项目根目录
[ ] bots 至少有一个 enabled
[ ] intents 与开放平台订阅一致
[ ] transport 为 websocket
[ ] 凭证来自环境变量或凭证库
[ ] .env.local 未提交
[ ] 群消息门禁符合预期
[ ] 限流/并发符合业务
[ ] 插件 entries 与 options 键名一致
[ ] storage.dir 可写
[ ] logging.format 适合部署环境
[ ] 修改后已重启
```

相关文档：

- [使用指南](./usage.md)
- [部署指南](./deployment.md)
- [运行时 API](./runtime.md)
- [插件使用](./plugins.md)
- [CLI 参考](./cli.md)
