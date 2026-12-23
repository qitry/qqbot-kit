# @qqbot-kit/plugin-ai

OpenAI 兼容接口的私聊/群聊 AI 对话插件。

```ts
plugins: {
  entries: ["@qqbot-kit/plugin-ai"],
  options: {
    "@qqbot-kit/plugin-ai": {
      baseURL: "https://api.openai.com/v1",
      apiKey: "${OPENAI_API_KEY}",
      model: "gpt-4o-mini",
      systemPrompt: "你是一个友好的群聊助手。",
      maxHistory: 20,
      contextScope: "group",
    },
  },
}
```

- 私聊直接回复；群聊默认只处理 @ 消息（`requireMention: true`）。
- 上下文保存在 `ctx.storage`，按群或按用户隔离，可通过 `contextScope` 切换。
- 提供 `/ai reset` 清空当前会话上下文、`/ai status` 查看模型、上下文条数和工具。
- `apiKey` 支持通过环境变量插值，不要写进仓库。

## 工具调用

配置 `tools` 开启 OpenAI 兼容的 function calling：

```ts
{
  tools: ["group_info", "group_members", "group_blacklist"],
  maxToolRounds: 4,
}
```

内置工具：

- `group_info`：群基本信息
- `group_members`：群成员列表（最多返回 100 个）
- `group_blacklist`：群黑名单
- `mute_member` / `unmute_member` / `kick_member`：仅顶层 `owners` 中的发送者可用

工具执行结果会回传给模型继续生成最终回复；工具报错会作为 `{ error }` 返回给模型，不会中断对话。
