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
- 提供 `/ai reset` 清空当前会话上下文、`/ai status` 查看模型和上下文条数。
- `apiKey` 支持通过环境变量插值，不要写进仓库。
