# 消息与媒体

插件通过 `CommandContext` 或 `ctx.bot` 发送消息。文本、Markdown、图片、文件、语音、视频、频道消息、频道私信、撤回、输入中、交互确认都可用。

## 1. 回复当前消息

```ts
run: async (c) => {
  await c.reply("收到");
}
```

`c.reply` 根据消息类型选择发送方式：

| 消息类型 | 实际调用 |
|---|---|
| c2c | `bot.sendText(replyTarget, content)` |
| group | `bot.sendText(replyTarget, content)` |
| guild | `bot.sendChannelMessage(channelId, content, { msgId })` |
| dm | `bot.sendDmMessage(guildId, content, { msgId })` |

`replyTarget` 由 SDK 根据入站消息生成，包含被动回复所需的 `msgId` 或 `eventId`。

## 2. 发送到指定目标

```ts
await c.send("hello", { scope: "c2c", targetId: "openid" });
await c.send("hello", { scope: "group", targetId: "group_openid" });
```

不传 target 时使用当前消息的 `replyTarget`。

直接使用 Bot：

```ts
await ctx.bot?.sendText(
  { scope: "c2c", targetId: "openid" },
  "主动消息",
);
```

主动消息受平台额度和用户设置限制。群主动消息可能返回：

```text
40034105 主动消息失败, 无权限
```

被动回复（带 `msgId`）通常不受此限制。

## 3. 文本

```ts
await c.bot.sendText(target, "纯文本");
```

## 4. Markdown

```ts
await c.bot.sendMarkdown(target, "# 标题\n\n内容");
```

需要 Bot 配置开启：

```ts
bots: [{
  alias: "main",
  markdownSupport: true,
}],
```

群聊 Markdown 支持情况取决于平台权限。频道消息的 Markdown 走 `sendChannelMessage`。

## 5. 图片

```ts
await c.bot.sendImage(target, { url: "https://example.com/a.png" });
await c.bot.sendImage(target, { buffer: imageBuffer }, { content: "今日壁纸" });
await c.bot.sendImage(target, { fileData: base64 });
```

媒体来源：

| 形式 | 说明 | 沙箱 |
|---|---|---|
| `{ url }` | 远程 URL | 可用 |
| `{ buffer }` | Buffer / Uint8Array | 可用 |
| `{ fileData }` | base64 字符串 | 可用 |
| `{ localPath }` | 本地文件路径 | 不可用 |

沙箱中 `localPath` 会抛错：

```text
sandbox: localPath is not allowed; use url or buffer
```

需要发送本地文件时，先在插件内读取为 Buffer：

```ts
import { readFile } from "node:fs/promises";

const buffer = await readFile("/path/to/image.png");
await c.bot.sendImage(target, { buffer });
```

沙箱的 `--permission` 只允许读取插件目录和项目 `node_modules`，不能读取任意路径。

## 6. 文件

```ts
await c.bot.sendFile(target, { url: "https://example.com/report.pdf" }, { content: "请查收" });
await c.bot.sendFile(target, { buffer: pdfBuffer });
```

大于 5 MB 的文件由官方 SDK 自动分片上传。

## 7. 语音与视频

```ts
await c.bot.sendVoice(target, { url: "https://example.com/a.mp3" });
await c.bot.sendVideo(target, { url: "https://example.com/a.mp4" });
```

语音可能需要 `ffmpeg`、`silk-wasm`、`mpg123-decoder`。发送失败时先检查这些依赖。

## 8. 频道与频道私信

```ts
await c.bot.sendChannelMessage("channel_id", "频道消息");
await c.bot.sendChannelMessage("channel_id", "被动回复", { msgId: "msg_id" });

await c.bot.sendDmMessage("guild_id", "私信内容");
```

频道富媒体上传受官方接口限制，当前版本以字段透传为主。

## 9. 撤回

```ts
await c.bot.recallMessage(target, "message_id");
```

需要机器人有撤回权限，且消息在可撤回时间窗口内。

## 10. 输入中

```ts
await c.bot.sendTyping(target, 30);
```

`duration` 单位秒。仅部分场景支持。

## 11. 交互确认

```ts
await c.bot.acknowledgeInteraction(eventId, 0, { toast: "已收到" });
```

`code` 为 0 表示成功。需要在平台超时前调用。

按钮和确认流程可以直接用 core 的 helper：

```ts
import { confirm, sendButtons } from "@qqbot-kit/core";

await sendButtons(c.bot, c.replyTarget!, "请选择", [
  [{ label: "签到", style: "primary", data: "checkin" }],
], { markdown: true });

const result = await confirm(c.bot, c.replyTarget!, {
  content: "确定继续吗？",
  markdown: true,
  timeoutMs: 30_000,
});
if (result.confirmed) { /* ... */ }
```

`confirm()` 会等待匹配的交互事件、自动 ack、处理超时和并发请求。

## 12. 原始 API

需要发送 SDK 未封装的消息类型时，用 `bot.api`：

```ts
await c.bot.api.post(`/v2/users/${openid}/messages`, {
  content: "hello",
  msg_type: 0,
});

await c.bot.api.get("/users/@me");
```

`api` 方法：

```ts
api.get(path, query?)
api.post(path, body?)
api.put(path, body?)
api.patch(path, body?)
api.delete(path)
api.getToken()
```

## 13. 流式消息

仅 C2C：

```ts
run: async (c) => {
  const stream = c.stream();
  await stream.update("第一段");
  await stream.update("第二段");
  await stream.complete();
}
```

限制：

- 仅 C2C。
- 节流最小 300ms。
- 沙箱不支持。
- `ctx.bot.openStream` 在沙箱中抛错。

## 14. 主动消息目标

`ReplyTarget`：

```ts
{ scope: "c2c", targetId: "openid" }
{ scope: "group", targetId: "group_openid" }
{ scope: "channel", targetId: "channel_id" }
{ scope: "dm", targetId: "guild_id" }
```

被动回复时附加：

```ts
{ scope: "c2c", targetId: "openid", msgId: "message_id" }
{ scope: "group", targetId: "group_openid", msgId: "message_id" }
{ scope: "channel", targetId: "channel_id", msgId: "message_id" }
```

`eventId` 用于交互事件回复。

## 15. 沙箱中的消息

沙箱 `ctx.bot` 是代理，支持：

```text
sendText
sendMarkdown
sendImage
sendFile
sendVoice
sendVideo
sendChannelMessage
sendDmMessage
recallMessage
sendTyping
acknowledgeInteraction
api.get / post / put / patch / delete / getToken
```

不支持：

```text
send（通用消息）
openStream
getCredentials
start / stop
```

媒体来源必须是 `url`、`buffer` 或 `fileData`。

## 16. 错误处理

```ts
try {
  await c.bot.sendImage(target, { buffer });
} catch (error) {
  c.logger.error("send image failed", { error: String(error) });
  await c.reply("图片发送失败，请稍后再试。");
}
```

常见错误：

| 错误 | 原因 |
|---|---|
| `40034105 主动消息失败, 无权限` | 群主动消息权限或用户设置 |
| `11253` | 接口需要内邀白名单 |
| 文件过大 | 平台大小限制 |
| 语音失败 | 缺少 ffmpeg / silk 依赖 |
| 频道媒体失败 | 官方接口限制 |

## 17. 完整示例：发送每日图片

```ts
import { definePlugin } from "@qqbot-kit/core";

export default definePlugin({
  name: "@acme/plugin-picture",
  apply(ctx) {
    ctx.commands.register({
      name: "picture",
      description: "发送一张图片",
      async run(c) {
        if (!c.replyTarget) {
          await c.reply("该命令仅支持单聊或群聊。");
          return;
        }
        const response = await fetch("https://picsum.photos/800/600");
        if (!response.ok) {
          await c.reply(`下载失败：HTTP ${response.status}`);
          return;
        }
        const buffer = Buffer.from(await response.arrayBuffer());
        await c.bot.sendImage(c.replyTarget, { buffer }, { content: "随机图片" });
      },
    });
  },
});
```

沙箱插件需要把域名加入 `qqbot.network`：

```json
{
  "qqbot": {
    "sandbox": true,
    "network": ["picsum.photos"]
  }
}
```

下一章：[配置](./configuration.md)。
