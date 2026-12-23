import {
  defineCommand,
  definePlugin,
  type CommandContext,
  type PluginContext,
  type QQBot,
  type QQBotInboundMessage,
} from "@qqbot-kit/core";
import { z } from "zod";

export const configSchema = z.object({
  baseURL: z.string().url().default("https://api.openai.com/v1"),
  apiKey: z.string().default(""),
  model: z.string().default("gpt-4o-mini"),
  systemPrompt: z.string().default("你是一个友好、简洁的 QQ 群聊助手。"),
  maxHistory: z.number().int().positive().default(20),
  contextTtlMs: z.number().int().positive().default(24 * 60 * 60 * 1000),
  maxTokens: z.number().int().positive().default(1024),
  temperature: z.number().min(0).max(2).optional(),
  timeoutMs: z.number().int().positive().default(30_000),
  requireMention: z.boolean().default(true),
  contextScope: z.enum(["group", "user"]).default("group"),
});

export type AiPluginConfig = z.infer<typeof configSchema>;

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export async function chatCompletion(
  config: Pick<AiPluginConfig, "baseURL" | "apiKey" | "model" | "maxTokens" | "temperature" | "timeoutMs">,
  messages: ChatMessage[],
): Promise<string> {
  const url = `${config.baseURL.replace(/\/+$/, "")}/chat/completions`;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
  const body: Record<string, unknown> = {
    model: config.model,
    messages,
    max_tokens: config.maxTokens,
  };
  if (config.temperature !== undefined) body.temperature = config.temperature;

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch (error) {
    throw new Error(`AI 请求失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`AI 接口返回 HTTP ${response.status}${detail ? `：${detail.slice(0, 200)}` : ""}`);
  }
  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error("AI 接口未返回内容");
  return content;
}

function stripMention(content: string): string {
  return content.replace(/<@!?[^>]+>/g, "").trim();
}

function historyKey(
  config: AiPluginConfig,
  message: {
    kind: QQBotInboundMessage["kind"];
    senderId: string;
    groupOpenid?: string;
    replyTarget?: QQBotInboundMessage["replyTarget"];
  },
): string {
  if (message.kind === "group") {
    const groupOpenid = message.groupOpenid ?? message.replyTarget?.targetId ?? "unknown";
    if (config.contextScope === "user") return `group:${groupOpenid}:${message.senderId}`;
    return `group:${groupOpenid}`;
  }
  return `c2c:${message.senderId}`;
}

async function loadHistory(ctx: PluginContext, key: string): Promise<ChatMessage[]> {
  const history = await ctx.storage.get<ChatMessage[]>(`history:${key}`);
  return Array.isArray(history) ? history : [];
}

async function saveHistory(ctx: PluginContext, config: AiPluginConfig, key: string, history: ChatMessage[]): Promise<void> {
  const trimmed = history.slice(-config.maxHistory);
  await ctx.storage.set(`history:${key}`, trimmed, config.contextTtlMs);
}

function shouldHandle(config: AiPluginConfig, message: QQBotInboundMessage): boolean {
  if (message.senderIsBot) return false;
  if (message.kind !== "c2c" && message.kind !== "group") return false;
  if (message.kind === "group" && config.requireMention && message.rawEventType !== "GROUP_AT_MESSAGE_CREATE") {
    return false;
  }
  return true;
}

function replyInChunks(bot: QQBot, target: NonNullable<QQBotInboundMessage["replyTarget"]>, content: string): Promise<void> {
  const chunks: string[] = [];
  for (let i = 0; i < content.length; i += 1500) chunks.push(content.slice(i, i + 1500));
  return (async () => {
    for (const chunk of chunks) await bot.sendText(target, chunk);
  })();
}

export default definePlugin({
  name: "@qqbot-kit/plugin-ai",
  configSchema,
  apply(ctx, rawConfig) {
    const config = configSchema.parse(rawConfig);

    ctx.events.on("bot:message", async ({ bot, message }: { bot: QQBot; message: QQBotInboundMessage }) => {
      if (!shouldHandle(config, message) || !message.replyTarget) return;
      const target = message.replyTarget;
      const text = stripMention(message.content);
      if (!text) return;

      const key = historyKey(config, message);
      const history = await loadHistory(ctx, key);
      const messages: ChatMessage[] = [
        ...(config.systemPrompt ? [{ role: "system" as const, content: config.systemPrompt }] : []),
        ...history,
        { role: "user", content: text },
      ];

      try {
        const reply = await chatCompletion(config, messages);
        await replyInChunks(bot, target, reply);
        history.push({ role: "user", content: text }, { role: "assistant", content: reply });
        await saveHistory(ctx, config, key, history);
      } catch (error) {
        ctx.logger.error("ai chat failed", {
          error: error instanceof Error ? error.message : String(error),
        });
        await bot.sendText(target, "AI 暂时不可用，请稍后再试。").catch(() => undefined);
      }
    });

    const commandKey = (c: CommandContext): string =>
      historyKey(config, {
        kind: c.scope === "group" ? "group" : "c2c",
        senderId: c.senderId,
        groupOpenid: c.groupOpenid,
        replyTarget: c.replyTarget,
      });

    ctx.commands.register(
      defineCommand({
        name: "ai",
        description: "AI 对话管理（reset / status）",
        positionals: [
          { name: "action", required: false, description: "reset 或 status" },
          { name: "rest", variadic: true, required: false },
        ],
        async run(c) {
          const args = c.args as { action?: string; rest?: string[] };
          const action = args.action?.toLowerCase();
          if (action === "reset") {
            await c.storage?.delete(`history:${commandKey(c)}`);
            return "已清空当前会话的 AI 上下文。";
          }
          if (action === "status") {
            const history = await loadHistory(ctx, commandKey(c));
            return `模型：${config.model}\n上下文条数：${history.length}/${config.maxHistory}`;
          }
          return "用法：/ai reset | /ai status";
        },
      }),
    );
  },
});
