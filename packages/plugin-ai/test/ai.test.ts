import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import {
  CommandRegistry,
  EventBus,
  createStorage,
  noopLogger,
  type PluginContext,
  type QQBot,
  type QQBotInboundMessage,
} from "@qqbot-kit/core";
import plugin, { chatCompletion, configSchema } from "../src/index.js";

let server: Server;
let baseURL: string;
let requests: Array<{ model: string; messages: Array<{ role: string; content: string; tool_call_id?: string }>; tools?: unknown[] }>;
let responder: (index: number, body: { messages: unknown[] }) => unknown;

beforeEach(async () => {
  requests = [];
  responder = (index) => ({ choices: [{ message: { content: `reply-${index}` } }] });
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const parsed = JSON.parse(body) as {
        model: string;
        messages: Array<{ role: string; content: string; tool_call_id?: string }>;
        tools?: unknown[];
      };
      requests.push(parsed);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(responder(requests.length, parsed)));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  baseURL = `http://127.0.0.1:${address.port}/v1`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function makeContext() {
  const events = new EventBus();
  const commands = new CommandRegistry();
  const storage = createStorage({ driver: "memory" }).scope("plugin-ai");
  const ctx = {
    app: {},
    bot: undefined,
    container: {},
    logger: noopLogger,
    config: {},
    commands,
    middleware: { use: vi.fn(), list: () => [] },
    events,
    storage,
    effect: vi.fn(),
    provide: vi.fn(),
    resolve: vi.fn(),
  } as unknown as PluginContext;
  return { ctx, events, commands, storage };
}

function message(content: string, overrides: Partial<QQBotInboundMessage> = {}): QQBotInboundMessage {
  return {
    rawEventType: "GROUP_AT_MESSAGE_CREATE",
    kind: "group",
    senderId: "u1",
    author: { id: "u1" },
    content,
    messageId: "m1",
    timestamp: "2026-01-01T00:00:00+08:00",
    groupOpenid: "g1",
    replyTarget: { scope: "group", targetId: "g1", msgId: "m1" },
    raw: {} as never,
    ...overrides,
  };
}

describe("plugin-ai", () => {
  it("calls an OpenAI-compatible endpoint and keeps conversation history", async () => {
    const { ctx, events } = makeContext();
    const config = configSchema.parse({ baseURL, model: "test-model" });
    plugin.apply(ctx, config);
    const bot = { sendText: vi.fn(async () => ({ id: "sent", timestamp: "now" })) } as unknown as QQBot;

    await events.emit("bot:message", { bot, message: message("你好") });
    await events.emit("bot:message", { bot, message: message("再说一次") });

    expect(requests).toHaveLength(2);
    expect(requests[0]?.model).toBe("test-model");
    expect(requests[1]?.messages.map((item) => item.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(bot.sendText).toHaveBeenCalledTimes(2);
  });

  it("ignores non-mention group messages when requireMention is true", async () => {
    const { ctx, events } = makeContext();
    plugin.apply(ctx, configSchema.parse({ baseURL }));
    const bot = { sendText: vi.fn() } as unknown as QQBot;
    await events.emit("bot:message", {
      bot,
      message: message("hi", { rawEventType: "GROUP_MESSAGE_CREATE" }),
    });
    expect(bot.sendText).not.toHaveBeenCalled();
  });

  it("registers /ai reset and status commands", async () => {
    const { ctx, commands } = makeContext();
    plugin.apply(ctx, configSchema.parse({ baseURL }));
    expect(commands.get("ai")).toBeDefined();
  });

  it("executes built-in tools through function calling and returns the final reply", async () => {
    const { ctx, events } = makeContext();
    ctx.app = { config: { owners: ["u1"] } } as never;
    plugin.apply(ctx, configSchema.parse({ baseURL, tools: ["group_info"] }));
    const groupInfo = vi.fn(async () => ({ group_name: "测试群", member_count: 3 }));
    const bot = {
      sendText: vi.fn(async () => ({ id: "sent", timestamp: "now" })),
      group: { info: groupInfo },
    } as unknown as QQBot;
    responder = (index) => {
      if (index === 1) {
        return {
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [{ id: "call-1", type: "function", function: { name: "group_info", arguments: "{}" } }],
              },
            },
          ],
        };
      }
      return { choices: [{ message: { role: "assistant", content: "这个群叫测试群。" } }] };
    };

    await events.emit("bot:message", { bot, message: message("这个群叫什么") });

    expect(groupInfo).toHaveBeenCalledWith("g1");
    expect(requests[0]?.tools).toHaveLength(1);
    expect(requests[1]?.messages.some((item) => item.role === "tool" && item.tool_call_id === "call-1")).toBe(true);
    expect(bot.sendText).toHaveBeenCalledWith(
      { scope: "group", targetId: "g1", msgId: "m1" },
      "这个群叫测试群。",
    );
  });

  it("rejects owner-only tools for non-owners", async () => {
    const { ctx, events } = makeContext();
    plugin.apply(ctx, configSchema.parse({ baseURL, tools: ["mute_member"] }));
    const mute = vi.fn();
    const bot = {
      sendText: vi.fn(async () => ({ id: "sent", timestamp: "now" })),
      group: { mute },
    } as unknown as QQBot;
    responder = (index) => {
      if (index === 1) {
        return {
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "call-1",
                    type: "function",
                    function: {
                      name: "mute_member",
                      arguments: JSON.stringify({ member_openid: "m2", minutes: 5 }),
                    },
                  },
                ],
              },
            },
          ],
        };
      }
      return { choices: [{ message: { role: "assistant", content: "无权限。" } }] };
    };
    await events.emit("bot:message", { bot, message: message("禁言他") });
    expect(mute).not.toHaveBeenCalled();
    const toolMessage = requests[1]?.messages.find((item) => item.role === "tool");
    expect(toolMessage?.content).toContain("仅管理员");
  });

  it("reports HTTP errors from the AI endpoint", async () => {
    await expect(
      chatCompletion(
        { baseURL, apiKey: "", model: "m", maxTokens: 10, timeoutMs: 1000 },
        [{ role: "user", content: "x" }],
      ),
    ).resolves.toBe("reply-1");
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await expect(
      chatCompletion(
        { baseURL, apiKey: "", model: "m", maxTokens: 10, timeoutMs: 500 },
        [{ role: "user", content: "x" }],
      ),
    ).rejects.toThrow(/AI 请求失败/);
  });
});
