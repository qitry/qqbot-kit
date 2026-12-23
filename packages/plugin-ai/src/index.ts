import {
  defineCommand,
  definePlugin,
  type CommandContext,
  type PluginContext,
  type QQBot,
  type QQBotInboundMessage,
} from "@qqbot-kit/core";
import { z } from "zod";

export const TOOL_NAMES = [
  "group_info",
  "group_members",
  "group_blacklist",
  "mute_member",
  "unmute_member",
  "kick_member",
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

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
  tools: z.array(z.enum(TOOL_NAMES)).default([]),
  maxToolRounds: z.number().int().min(0).max(10).default(4),
});

export type AiPluginConfig = z.infer<typeof configSchema>;

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  type?: string;
  function: {
    name: string;
    arguments: string;
  };
}

interface ApiMessage {
  role: string;
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface AiToolContext {
  bot: QQBot;
  message: QQBotInboundMessage;
  groupOpenid?: string;
  senderId: string;
  isOwner: boolean;
  config: AiPluginConfig;
}

export interface AiTool extends ToolDefinition {
  execute(args: Record<string, unknown>, context: AiToolContext): Promise<unknown>;
}

function requireGroup(context: AiToolContext): string {
  if (!context.groupOpenid) throw new Error("该工具只能在群聊中使用");
  return context.groupOpenid;
}

function requireOwner(context: AiToolContext): void {
  if (!context.isOwner) throw new Error("该工具仅管理员（owners）可用");
}

function stringArg(args: Record<string, unknown>, name: string): string {
  const value = args[name];
  if (typeof value !== "string" || !value.trim()) throw new Error(`缺少参数 ${name}`);
  return value.trim();
}

export const builtinTools: Record<ToolName, AiTool> = {
  group_info: {
    name: "group_info",
    description: "获取当前群的基本信息",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    async execute(_args, context) {
      return context.bot.group.info(requireGroup(context));
    },
  },
  group_members: {
    name: "group_members",
    description: "获取当前群的成员列表",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    async execute(_args, context) {
      const members = await context.bot.group.members(requireGroup(context));
      return members.slice(0, 100);
    },
  },
  group_blacklist: {
    name: "group_blacklist",
    description: "查询当前群的黑名单",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    async execute(_args, context) {
      return context.bot.group.blacklist(requireGroup(context));
    },
  },
  mute_member: {
    name: "mute_member",
    description: "禁言群成员（仅管理员可用）",
    parameters: {
      type: "object",
      properties: {
        member_openid: { type: "string", description: "成员 openid" },
        minutes: { type: "integer", minimum: 1, description: "禁言分钟数" },
      },
      required: ["member_openid", "minutes"],
      additionalProperties: false,
    },
    async execute(args, context) {
      requireOwner(context);
      const groupOpenid = requireGroup(context);
      const member = stringArg(args, "member_openid");
      const minutes = Number(args.minutes);
      if (!Number.isFinite(minutes) || minutes <= 0) throw new Error("minutes 必须是正整数");
      return context.bot.group.mute(groupOpenid, member, new Date(Date.now() + minutes * 60_000));
    },
  },
  unmute_member: {
    name: "unmute_member",
    description: "解除群成员禁言（仅管理员可用）",
    parameters: {
      type: "object",
      properties: { member_openid: { type: "string", description: "成员 openid" } },
      required: ["member_openid"],
      additionalProperties: false,
    },
    async execute(args, context) {
      requireOwner(context);
      return context.bot.group.unmute(requireGroup(context), stringArg(args, "member_openid"));
    },
  },
  kick_member: {
    name: "kick_member",
    description: "移除群成员（仅管理员可用）",
    parameters: {
      type: "object",
      properties: { member_openid: { type: "string", description: "成员 openid" } },
      required: ["member_openid"],
      additionalProperties: false,
    },
    async execute(args, context) {
      requireOwner(context);
      return context.bot.group.kick(requireGroup(context), stringArg(args, "member_openid"));
    },
  },
};

export interface ChatCompletionConfig {
  baseURL: string;
  apiKey: string;
  model: string;
  maxTokens: number;
  temperature?: number;
  timeoutMs: number;
}

async function requestChat(
  config: ChatCompletionConfig,
  messages: ApiMessage[],
  tools: ToolDefinition[] = [],
): Promise<ApiMessage> {
  const url = `${config.baseURL.replace(/\/+$/, "")}/chat/completions`;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
  const body: Record<string, unknown> = {
    model: config.model,
    messages,
    max_tokens: config.maxTokens,
  };
  if (config.temperature !== undefined) body.temperature = config.temperature;
  if (tools.length > 0) {
    body.tools = tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }));
  }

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
    choices?: Array<{ message?: ApiMessage }>;
  };
  const message = data.choices?.[0]?.message;
  if (!message) throw new Error("AI 接口未返回内容");
  return message;
}

export async function chatCompletion(
  config: ChatCompletionConfig,
  messages: ChatMessage[],
): Promise<string> {
  const message = await requestChat(config, messages);
  const content = message.content?.trim();
  if (!content) throw new Error("AI 接口未返回内容");
  return content;
}

export interface ChatWithToolsResult {
  content: string;
  rounds: number;
}

export async function chatCompletionWithTools(
  config: ChatCompletionConfig & { maxToolRounds?: number },
  messages: ChatMessage[],
  tools: ToolDefinition[],
  execute: (name: string, args: Record<string, unknown>) => Promise<unknown>,
): Promise<ChatWithToolsResult> {
  const working: ApiMessage[] = messages.map((message) => ({ ...message }));
  const maxRounds = config.maxToolRounds ?? 4;

  for (let round = 0; round <= maxRounds; round += 1) {
    const message = await requestChat(config, working, tools);
    if (!message.tool_calls?.length) {
      const content = message.content?.trim();
      if (!content) throw new Error("AI 接口未返回内容");
      return { content, rounds: round };
    }
    if (round === maxRounds) throw new Error("AI 工具调用轮次过多");
    working.push({
      role: "assistant",
      content: message.content ?? null,
      tool_calls: message.tool_calls,
    });
    for (const call of message.tool_calls) {
      let result: unknown;
      try {
        const rawArgs = call.function.arguments?.trim();
        const args = rawArgs ? (JSON.parse(rawArgs) as Record<string, unknown>) : {};
        result = await execute(call.function.name, args ?? {});
      } catch (error) {
        result = { error: error instanceof Error ? error.message : String(error) };
      }
      working.push({
        role: "tool",
        tool_call_id: call.id,
        name: call.function.name,
        content: JSON.stringify(result ?? null),
      });
    }
  }
  throw new Error("AI 工具调用轮次过多");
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
    const appOwners = (ctx.app as { config?: { owners?: string[] } } | undefined)?.config?.owners ?? [];
    const owners = new Set(appOwners);
    const tools = config.tools.map((name) => builtinTools[name]).filter(Boolean);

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
      const toolContext: AiToolContext = {
        bot,
        message,
        groupOpenid:
          message.kind === "group"
            ? (message.groupOpenid ?? (target.scope === "group" ? target.targetId : undefined))
            : undefined,
        senderId: message.senderId,
        isOwner: owners.has(message.senderId),
        config,
      };

      try {
        const reply =
          tools.length > 0
            ? (
                await chatCompletionWithTools(
                  { ...config, maxToolRounds: config.maxToolRounds },
                  messages,
                  tools,
                  async (name, args) => {
                    const tool = builtinTools[name as ToolName];
                    if (!tool) throw new Error(`未知工具：${name}`);
                    return tool.execute(args, toolContext);
                  },
                )
              ).content
            : await chatCompletion(config, messages);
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
            return `模型：${config.model}\n上下文条数：${history.length}/${config.maxHistory}\n工具：${config.tools.join(", ") || "无"}`;
          }
          return "用法：/ai reset | /ai status";
        },
      }),
    );
  },
});
