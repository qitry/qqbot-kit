# 命令

命令是插件最常用的入口。插件通过 `ctx.commands.register(defineCommand({ ... }))` 注册，运行时自动处理前缀、参数解析、权限、冷却和 `/help`。

## 1. 定义

```ts
import { defineCommand } from "@qqbot-kit/core";
import { z } from "zod";

export default defineCommand({
  name: "echo",
  aliases: ["say"],
  description: "复读文本",
  usage: "<text> [--times 3]",
  scope: "all",
  cooldown: 3000,
  args: z.object({
    text: z.string().min(1),
  }),
  options: z.object({
    times: z.coerce.number().int().min(1).max(5).default(1),
  }),
  authorize: (c) => c.message.kind === "c2c" || "仅支持私聊",
  async run(c) {
    for (let i = 0; i < c.options.times; i += 1) {
      await c.reply(c.args.text);
    }
  },
});
```

## 2. 字段

| 字段 | 类型 | 说明 |
|---|---|---|
| `name` | `string \| string[]` | 主命令名，可传多个 |
| `aliases` | `string[]` | 别名 |
| `description` | `string` | `/help` 中的描述 |
| `usage` | `string` | 用法提示 |
| `scope` | `c2c \| group \| guild \| dm \| all` | 适用场景 |
| `hidden` | `boolean` | 是否在 `/help` 中隐藏 |
| `args` | zod object | 位置参数 schema |
| `options` | zod object | 选项 schema |
| `cooldown` | `number` | 冷却毫秒 |
| `authorize` | 函数 | 权限检查 |
| `run` | 函数 | 执行体 |

### name 与 aliases

```ts
name: ["image", "bing"],
aliases: ["壁纸", "每日壁纸"],
```

运行时会把所有名字注册到同一个命令。前导 `/` 会自动去掉：

```ts
name: "/ping" // 等价于 "ping"
```

重复注册会抛错：

```text
命令重复注册：ping
```

跨插件也会冲突，命名时加前缀可以降低风险。

### scope

| 值 | 匹配的 `message.kind` |
|---|---|
| `c2c` | 单聊 |
| `group` | 群聊 |
| `guild` | 频道 |
| `dm` | 频道私信 |
| `all` | 全部 |

不匹配时回复：

```text
该命令仅支持 c2c 场景。
```

## 3. 位置参数

`args` 是 zod object，字段顺序决定位置：

```ts
args: z.object({
  city: z.string(),
  days: z.coerce.number().int().min(1).max(7).default(1),
}),
```

```text
/weather 北京 3
```

解析结果：

```ts
{ city: "北京", days: 3 }
```

规则：

- 按 `Object.keys(schema.shape)` 的顺序映射。
- 多余的位置参数会被忽略。
- 缺失的参数为 `undefined`，由 zod 校验报错。
- yargs 配置了 `parse-numbers: false`，所有位置参数最初都是字符串；数字要用 `z.coerce.number()`。
- 校验失败会回复 `参数错误：...`，命令不会执行。

### 可选参数

```ts
args: z.object({
  name: z.string().optional(),
}),
```

```text
/hello
/hello 小明
```

### 变长参数

当前不支持 `z.array()` 作为单个位置参数。需要变长输入时，使用 `args` 为字符串数组的模式（不传 `args`），或把剩余文本作为一个字符串参数处理：

```ts
// 不传 args 时，c.args 是 string[]
export default defineCommand({
  name: "say",
  async run(c) {
    await c.reply(c.args.join(" "));
  },
});
```

### 混合位置参数（推荐）

需要数字、可选参数或变长尾巴时，用 `positionals`：

```ts
export default defineCommand({
  name: "mute",
  positionals: [
    { name: "member", description: "成员 openid" },
    { name: "minutes", type: "number", integer: true, min: 1 },
    { name: "reason", variadic: true, required: false },
  ],
  panel: { description: "禁言成员", onlyAdmin: true, scopes: ["group"] },
  async run(c) {
    // c.args = { member, minutes, reason: string[] }
  },
});
```

- 支持 `type: "string" | "number" | "boolean"`、`required`、`variadic`、`integer`、`min`、`max`。
- 缺参或类型错误会自动回复用法，例如 `用法：/mute <member> <minutes> [reason...]`。
- `panel` 元数据供 `app.syncPanels()` / `qqbot panel sync` 使用。

## 4. 选项

`options` 也是 zod object：

```ts
options: z.object({
  times: z.coerce.number().int().min(1).max(5).default(1),
  json: z.coerce.boolean().default(false),
}),
```

```text
/echo hello --times 3 --json
```

解析结果：

```ts
{ times: 3, json: true }
```

规则：

- yargs 解析，`camel-case-expansion: false`。
- 布尔选项支持 `--json` 和 `--no-json`。
- 数字需要 `z.coerce.number()`。
- 没有 `options` schema 时，`c.options` 是 `Record<string, unknown>`。
- 选项名建议使用单段小写（`--times`），避免 `--dry-run` 与 zod 字段名不一致。

### 默认值

zod 的 `.default()` 会在解析时填充：

```ts
options: z.object({
  times: z.coerce.number().default(1),
}),
```

## 5. 权限

`authorize` 返回 `true` 表示允许，返回字符串表示拒绝并作为回复：

```ts
authorize: (c) => {
  const owners = new Set(["user-openid-1"]);
  if (!owners.has(c.message.senderId)) return "无权限执行此命令。";
  return true;
},
```

可以是异步：

```ts
authorize: async (c) => {
  const allowed = await checkPermission(c.message.senderId);
  return allowed || "无权限。";
},
```

注意：

- `authorize` 在参数校验之后、冷却检查之前执行。
- 返回 `false` 时回复默认文案 `无权限执行此命令。`
- 不要在 `authorize` 里做耗时操作。

## 6. 冷却

```ts
cooldown: 5000, // 5 秒
```

- 单位毫秒。
- key 为 `命令名:senderId:targetId`。
- 冷却状态在进程内，重启后清空。
- 冷却期间回复：`操作过于频繁，请 N 秒后再试。`
- 冷却在 `authorize` 之后检查。

## 7. 返回值

`run` 可以返回：

```ts
// 字符串：自动回复
return "pong";

// 文本结果
return { kind: "text", content: "pong" };

// 不回复
return { kind: "noop" };

// 已经手动回复
await c.reply("pong");
```

返回 `undefined` 或 `void` 不会自动回复。

## 8. 命令上下文

`run(c)` 的 `c` 是 `CommandContext`：

| 字段 | 说明 |
|---|---|
| `c.bot` | 当前 Bot |
| `c.group` | 群管 API（`info`、`members`、`mute`、`blacklistAdd` 等） |
| `c.app` | App 实例 |
| `c.message` | 入站消息 |
| `c.replyTarget` | 回复目标 |
| `c.scope` | `c2c` / `group` / `guild` / `dm` |
| `c.groupOpenid` | 群消息的群 openid（带 replyTarget 兜底） |
| `c.senderId` | 发送者 openid |
| `c.isOwner` | 是否在顶层 `owners` 中 |
| `c.isGroup` / `c.isC2C` | 场景便捷判断 |
| `c.args` | 位置参数解析结果 |
| `c.options` | 选项解析结果 |
| `c.rawArgs` | 原始 token 数组 |
| `c.command` | 命令名、参数、原始文本 |
| `c.state` | 中间件共享状态 |
| `c.logger` | 日志 |
| `c.storage` | 当前 Bot alias 的存储 |
| `c.services` | 当前 Bot 的子容器 |
| `c.reply(content)` | 回复当前消息 |
| `c.send(content, target?)` | 发送到指定目标 |
| `c.stream()` | 打开 C2C 流式消息 |

### reply 与 send

```ts
await c.reply("收到");
await c.send("主动消息", { scope: "c2c", targetId: "openid" });
```

`reply` 的行为：

- c2c / group：`bot.sendText(message.replyTarget, content)`
- guild：`bot.sendChannelMessage(channelId, content, { msgId })`
- dm：`bot.sendDmMessage(guildId, content, { msgId })`

`send` 不传 target 时使用 `message.replyTarget`。

### 消息对象

`c.message` 的常用字段：

```ts
c.message.kind;          // c2c | group | guild | dm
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

`c.message.raw` 在沙箱中不可用。

## 9. /help

运行时自动提供：

```text
/help
/help echo
```

`/help` 列出所有未隐藏命令；`/help <命令>` 显示描述、别名、参数和选项。

如果配置了：

```ts
commands: {
  unknownCommandReply: true,
}
```

未知命令会回复帮助文本。默认不回复。

## 10. 命令前缀

```ts
commands: {
  prefix: ["/", "!"],
}
```

默认 `/`。多个前缀都可以触发。

## 11. 错误处理

`run` 抛错时：

- 记录日志 `command failed`。
- 默认回复：`命令执行失败：<message>`。
- 如果 `catchErrors` 为 false（内部选项），不回复。

建议在命令内捕获预期错误，给用户更友好的提示：

```ts
async run(c) {
  try {
    const data = await fetchWeather(c.args.city);
    await c.reply(format(data));
  } catch (error) {
    c.logger.error("weather failed", { error: String(error) });
    await c.reply("天气服务暂时不可用，请稍后再试。");
  }
}
```

## 12. 沙箱中的命令

沙箱插件可以注册命令。宿主把位置参数和选项传给子进程，子进程用自己的 zod schema 解析：

- 声明了 `args` 时，`c.args` 是解析后的对象。
- 声明了 `options` 时，`c.options` 是解析后的对象。
- 未声明 `args` 时，`c.args` 是字符串数组。
- 校验失败会作为命令错误返回。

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

- `c.stream()` 在沙箱中抛错。
- `c.message.raw` 不可用。
- `c.services` 不可用。
- `c.storage` 是代理，仍可用。

## 13. 多命令插件示例

```ts
import { defineCommand, definePlugin } from "@qqbot-kit/core";
import { z } from "zod";

export default definePlugin({
  name: "@acme/plugin-tools",
  apply(ctx) {
    ctx.commands.register(
      defineCommand({
        name: "ping",
        description: "延迟测试",
        run: () => "pong",
      }),
    );

    ctx.commands.register(
      defineCommand({
        name: "echo",
        description: "复读",
        args: z.object({ text: z.string().min(1) }),
        run: (c) => c.args.text,
      }),
    );

    ctx.commands.register(
      defineCommand({
        name: "secret",
        description: "仅管理员",
        authorize: (c) => c.message.senderId === "admin-openid" || "无权限。",
        run: () => "ok",
      }),
    );
  },
});
```

下一章：[事件](./events.md)。
