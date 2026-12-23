import { describe, expect, it } from "vitest";
import type { MiddlewareContext, QQBotInboundMessage } from "@tencent-connect/qqbot-nodejs";
import { App } from "../src/app.js";
import { noopLogger } from "../src/logger.js";

function fakeMessage(id: string): QQBotInboundMessage {
  return {
    rawEventType: "GROUP_AT_MESSAGE_CREATE",
    kind: "group",
    senderId: "user-1",
    author: { id: "user-1" },
    content: "hello",
    messageId: id,
    timestamp: "2026-01-01T00:00:00+08:00",
    groupOpenid: "group-1",
    replyTarget: { scope: "group", targetId: "group-1", msgId: id },
    raw: {} as never,
  };
}

function fakeContext(message: QQBotInboundMessage): MiddlewareContext {
  return {
    bot: {} as never,
    message,
    replyTarget: message.replyTarget!,
    state: {},
    log: noopLogger,
    stop: () => undefined,
    signal: new AbortController().signal,
    receivedAt: Date.now(),
  } as unknown as MiddlewareContext;
}

describe("app inbound dedupe", () => {
  it("forwards duplicate message, interaction and raw events only once", async () => {
    const app = new App({
      config: {
        bots: [{ alias: "main", appId: "app-id", appSecret: "app-secret" }],
        storage: { driver: "memory" },
        middleware: { preset: "minimal" },
      },
      logger: noopLogger,
    });
    await app.init();
    const runtime = app.getBot("main")!;

    const messages: string[] = [];
    const interactions: string[] = [];
    const raws: string[] = [];
    app.events.on("bot:message", ({ message }) => {
      messages.push(message.messageId);
    });
    app.events.on("bot:interaction", ({ ctx }) => {
      interactions.push((ctx as { eventId?: string }).eventId ?? "");
    });
    app.events.on("bot:raw", ({ event }) => {
      raws.push(event.eventId ?? "");
    });

    const emit = (event: string, ...args: unknown[]) =>
      (runtime.bot as unknown as { emit: (name: string, ...values: unknown[]) => Promise<void> }).emit(event, ...args);

    const message = fakeMessage("msg-1");
    await emit("message", fakeContext(message), message);
    await emit("message", fakeContext(message), message);

    await emit("interaction", { eventId: "int-1" }, { id: "int-1" });
    await emit("interaction", { eventId: "int-1" }, { id: "int-1" });

    const rawEvent = { eventType: "GROUP_ADD_ROBOT", data: {}, eventId: "evt-1" };
    await emit("rawEvent", rawEvent);
    await emit("rawEvent", rawEvent);

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(messages).toEqual(["msg-1"]);
    expect(interactions).toEqual(["int-1"]);
    expect(raws).toEqual(["evt-1"]);
    await app.stop();
  });
});
