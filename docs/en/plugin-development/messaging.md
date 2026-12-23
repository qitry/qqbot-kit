# Messages and Media

Plugins send messages through `CommandContext` or `ctx.bot`. Text, Markdown, images, files, voice, video, channel messages, DMs, recall, typing, and interaction acknowledgements are supported.

## 1. Replying

```ts
run: async (c) => {
  await c.reply("received");
}
```

| Message kind | Actual call |
|---|---|
| c2c | `bot.sendText(replyTarget, content)` |
| group | `bot.sendText(replyTarget, content)` |
| guild | `bot.sendChannelMessage(channelId, content, { msgId })` |
| dm | `bot.sendDmMessage(guildId, content, { msgId })` |

The SDK derives `replyTarget` with the passive-reply `msgId` or `eventId`.

## 2. Sending to a target

```ts
await c.send("hello", { scope: "c2c", targetId: "openid" });
await c.send("hello", { scope: "group", targetId: "group_openid" });
```

Without a target, the current message's `replyTarget` is used.

Direct bot:

```ts
await ctx.bot?.sendText(
  { scope: "c2c", targetId: "openid" },
  "proactive",
);
```

Proactive messages are subject to platform quotas and user settings. Group proactive messages may return:

```text
40034105 proactive message denied
```

Passive replies (with `msgId`) usually work.

## 3. Text

```ts
await c.bot.sendText(target, "plain text");
```

## 4. Markdown

```ts
await c.bot.sendMarkdown(target, "# Title\n\nBody");
```

Enable it on the bot:

```ts
bots: [{
  alias: "main",
  markdownSupport: true,
}],
```

Group Markdown depends on platform permissions. Channel Markdown uses `sendChannelMessage`.

## 5. Images

```ts
await c.bot.sendImage(target, { url: "https://example.com/a.png" });
await c.bot.sendImage(target, { buffer: imageBuffer }, { content: "daily wallpaper" });
await c.bot.sendImage(target, { fileData: base64 });
```

| Source | Description | Sandbox |
|---|---|---|
| `{ url }` | Remote URL | Yes |
| `{ buffer }` | Buffer / Uint8Array | Yes |
| `{ fileData }` | base64 string | Yes |
| `{ localPath }` | Local file path | No |

Sandbox rejects `localPath`:

```text
sandbox: localPath is not allowed; use url or buffer
```

Read the file into a Buffer first:

```ts
import { readFile } from "node:fs/promises";

const buffer = await readFile("/path/to/image.png");
await c.bot.sendImage(target, { buffer });
```

The sandbox `--permission` allowlist only covers the plugin directory and project `node_modules`.

## 6. Files

```ts
await c.bot.sendFile(target, { url: "https://example.com/report.pdf" }, { content: "see attached" });
await c.bot.sendFile(target, { buffer: pdfBuffer });
```

Files larger than 5 MB are chunk-uploaded by the SDK.

## 7. Voice and video

```ts
await c.bot.sendVoice(target, { url: "https://example.com/a.mp3" });
await c.bot.sendVideo(target, { url: "https://example.com/a.mp4" });
```

Voice may require `ffmpeg`, `silk-wasm`, and `mpg123-decoder`.

## 8. Channels and DMs

```ts
await c.bot.sendChannelMessage("channel_id", "channel message");
await c.bot.sendChannelMessage("channel_id", "reply", { msgId: "msg_id" });

await c.bot.sendDmMessage("guild_id", "dm content");
```

Channel media upload is limited by the official API.

## 9. Recall

```ts
await c.bot.recallMessage(target, "message_id");
```

Requires recall permission and an eligible time window.

## 10. Typing

```ts
await c.bot.sendTyping(target, 30);
```

Duration is in seconds; support varies by context.

## 11. Interaction acknowledgement

```ts
await c.bot.acknowledgeInteraction(eventId, 0, { toast: "received" });
```

Call it before the platform timeout.

Buttons and confirmation flows have built-in helpers:

```ts
import { confirm, sendButtons } from "@qqbot-kit/core";

await sendButtons(c.bot, c.replyTarget!, "Choose", [
  [{ label: "Check in", style: "primary", data: "checkin" }],
], { markdown: true });

const result = await confirm(c.bot, c.replyTarget!, {
  content: "Continue?",
  markdown: true,
  timeoutMs: 30_000,
});
if (result.confirmed) { /* ... */ }
```

`confirm()` waits for the matching interaction, acknowledges it, and handles timeout and concurrent requests.

## 12. Raw API

```ts
await c.bot.api.post(`/v2/users/${openid}/messages`, {
  content: "hello",
  msg_type: 0,
});

await c.bot.api.get("/users/@me");
```

Methods:

```ts
api.get(path, query?)
api.post(path, body?)
api.put(path, body?)
api.patch(path, body?)
api.delete(path)
api.getToken()
```

## 13. Streaming

C2C only:

```ts
run: async (c) => {
  const stream = c.stream();
  await stream.update("first");
  await stream.update("second");
  await stream.complete();
}
```

- C2C only.
- Minimum 300 ms throttle.
- Not available in the sandbox.
- `ctx.bot.openStream` throws in the sandbox.

## 14. Reply targets

```ts
{ scope: "c2c", targetId: "openid" }
{ scope: "group", targetId: "group_openid" }
{ scope: "channel", targetId: "channel_id" }
{ scope: "dm", targetId: "guild_id" }
```

Passive replies add `msgId` or `eventId`.

## 15. Sandbox messaging

The sandbox bot proxy supports:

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

Not supported:

```text
send (generic)
openStream
getCredentials
start / stop
```

Media must be `url`, `buffer`, or `fileData`.

## 16. Errors

```ts
try {
  await c.bot.sendImage(target, { buffer });
} catch (error) {
  c.logger.error("send image failed", { error: String(error) });
  await c.reply("Failed to send the image. Try again later.");
}
```

| Error | Cause |
|---|---|
| `40034105` | Group proactive permission or user setting |
| `11253` | Invite-only API |
| File too large | Platform limit |
| Voice failure | Missing ffmpeg / silk |
| Channel media failure | Official API limitation |

## 17. Complete example: daily picture

```ts
import { definePlugin } from "@qqbot-kit/core";

export default definePlugin({
  name: "@acme/plugin-picture",
  apply(ctx) {
    ctx.commands.register({
      name: "picture",
      description: "Send a picture",
      async run(c) {
        if (!c.replyTarget) {
          await c.reply("This command only supports direct or group chat.");
          return;
        }
        const response = await fetch("https://picsum.photos/800/600");
        if (!response.ok) {
          await c.reply(`Download failed: HTTP ${response.status}`);
          return;
        }
        const buffer = Buffer.from(await response.arrayBuffer());
        await c.bot.sendImage(c.replyTarget, { buffer }, { content: "random picture" });
      },
    });
  },
});
```

Sandbox manifest:

```json
{
  "qqbot": {
    "sandbox": true,
    "network": ["picsum.photos"]
  }
}
```

Next: [Configuration](./configuration.md).
