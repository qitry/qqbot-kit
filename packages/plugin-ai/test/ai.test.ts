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
let requests: Array<{ model: string; messages: Array<{ role: string; content: string }> }>;

beforeEach(async () => {
  requests = [];
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const parsed = JSON.parse(body) as { model: string; messages: Array<{ role: string; content: string }> };
      requests.push(parsed);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: `reply-${requests.length}` } }] }));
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
