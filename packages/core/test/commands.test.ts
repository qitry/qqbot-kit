import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { QQBot, QQBotInboundMessage } from "@tencent-connect/qqbot-nodejs";
import { CommandRegistry, createCommandMiddleware, defineCommand } from "../src/commands.js";
import { noopLogger } from "../src/logger.js";

function fakeBot() {
  return {
    sendText: vi.fn(async () => ({ id: "sent", timestamp: "now" })),
    sendChannelMessage: vi.fn(async () => ({ id: "sent", timestamp: "now" })),
    sendDmMessage: vi.fn(async () => ({ id: "sent", timestamp: "now" })),
    openStream: vi.fn(() => ({ update: vi.fn(), complete: vi.fn(), cancel: vi.fn() })),
  } as unknown as QQBot;
}

function fakeMessage(content: string): QQBotInboundMessage {
  return {
    rawEventType: "C2C_MESSAGE_CREATE",
    kind: "c2c",
    senderId: "user-1",
    senderName: "Tester",
    author: { id: "user-1", name: "Tester" },
    content,
    messageId: "msg-1",
    timestamp: "2026-01-01T00:00:00+08:00",
    replyTarget: { scope: "c2c", targetId: "user-1", msgId: "msg-1" },
    raw: {} as never,
  };
}

function fakeContext(bot: QQBot, message: QQBotInboundMessage) {
  return {
    bot,
    message,
    replyTarget: message.replyTarget,
    state: {},
    log: noopLogger,
    stop: vi.fn(),
    signal: new AbortController().signal,
    receivedAt: Date.now(),
    stopped: false,
    stopReason: undefined,
    abort: vi.fn(),
    aborted: false,
  } as never;
}

describe("command middleware", () => {
  it("dispatches a command with typed positional args", async () => {
    const registry = new CommandRegistry();
    registry.register(
      defineCommand({
        name: "echo",
        args: z.object({ text: z.string() }),
        async run(ctx) {
          await ctx.reply(ctx.args.text);
        },
      }),
    );
    const bot = fakeBot();
    const middleware = createCommandMiddleware(registry, { bot, logger: noopLogger, prefixes: ["/"] });
    const message = fakeMessage("/echo hello");
    const ctx = fakeContext(bot, message);
    const next = vi.fn();

    await middleware(ctx, next);

    expect(bot.sendText).toHaveBeenCalledWith({ scope: "c2c", targetId: "user-1", msgId: "msg-1" }, "hello");
    expect(ctx.stop).toHaveBeenCalledWith("command");
    expect(next).not.toHaveBeenCalled();
  });

  it("passes through unknown commands by default", async () => {
    const registry = new CommandRegistry();
    const bot = fakeBot();
    const middleware = createCommandMiddleware(registry, { bot, logger: noopLogger });
    const ctx = fakeContext(bot, fakeMessage("/nope"));
    const next = vi.fn();

    await middleware(ctx, next);

    expect(next).toHaveBeenCalledOnce();
    expect(bot.sendText).not.toHaveBeenCalled();
  });

  it("serves /help", async () => {
    const registry = new CommandRegistry();
    registry.register(defineCommand({ name: "ping", description: "健康检查", run: () => "pong" }));
    const bot = fakeBot();
    const middleware = createCommandMiddleware(registry, { bot, logger: noopLogger });
    const ctx = fakeContext(bot, fakeMessage("/help"));

    await middleware(ctx, vi.fn());

    expect(bot.sendText).toHaveBeenCalledOnce();
    expect((bot.sendText.mock.calls[0] as unknown[])[1]).toContain("/ping");
  });

  it("reports argument errors", async () => {
    const registry = new CommandRegistry();
    registry.register(
      defineCommand({
        name: "echo",
        args: z.object({ text: z.string().min(1) }),
        async run(ctx) {
          await ctx.reply(ctx.args.text);
        },
      }),
    );
    const bot = fakeBot();
    const middleware = createCommandMiddleware(registry, { bot, logger: noopLogger });
    const ctx = fakeContext(bot, fakeMessage("/echo"));

    await middleware(ctx, vi.fn());

    expect(bot.sendText).toHaveBeenCalledOnce();
    expect((bot.sendText.mock.calls[0] as unknown[])[1]).toContain("参数错误");
  });

  it("parses mixed positionals and replies with usage on errors", async () => {
    const registry = new CommandRegistry();
    registry.register(
      defineCommand({
        name: "mute",
        positionals: [
          { name: "member", description: "成员 openid" },
          { name: "minutes", type: "number", integer: true, min: 1 },
        ],
        async run(ctx) {
          await ctx.reply(`${(ctx.args as { member: string }).member}:${(ctx.args as { minutes: number }).minutes}`);
        },
      }),
    );
    const bot = fakeBot();
    const middleware = createCommandMiddleware(registry, { bot, logger: noopLogger });
    await middleware(fakeContext(bot, fakeMessage("/mute u1 10")), vi.fn());
    expect(bot.sendText).toHaveBeenLastCalledWith(
      { scope: "c2c", targetId: "user-1", msgId: "msg-1" },
      "u1:10",
    );

    await middleware(fakeContext(bot, fakeMessage("/mute u1")), vi.fn());
    const calls = (bot.sendText as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    const errorReply = calls.at(-1)?.[1] as string;
    expect(errorReply).toContain("参数错误");
    expect(errorReply).toContain("用法：/mute <member> <minutes>");
  });

  it("exposes scope, groupOpenid, owner and group api on command context", async () => {
    const registry = new CommandRegistry();
    let seen: Record<string, unknown> = {};
    registry.register(
      defineCommand({
        name: "ctx",
        async run(ctx) {
          seen = {
            scope: ctx.scope,
            groupOpenid: ctx.groupOpenid,
            isOwner: ctx.isOwner,
            isGroup: ctx.isGroup,
            group: typeof ctx.group.info,
          };
          await ctx.reply("ok");
        },
      }),
    );
    const bot = fakeBot();
    const middleware = createCommandMiddleware(registry, { bot, logger: noopLogger, owners: ["user-1"] });
    const message: QQBotInboundMessage = {
      ...fakeMessage("/ctx"),
      kind: "group",
      groupOpenid: undefined,
      replyTarget: { scope: "group", targetId: "group-9", msgId: "msg-1" },
      raw: {} as never,
    };
    await middleware(fakeContext(bot, message), vi.fn());
    expect(seen).toEqual({
      scope: "group",
      groupOpenid: "group-9",
      isOwner: true,
      isGroup: true,
      group: "function",
    });
  });
});
