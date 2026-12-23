import { describe, expect, it, vi } from "vitest";
import type { MiddlewareContext, QQBotInboundMessage } from "@tencent-connect/qqbot-nodejs";
import { InboundDeduper } from "../src/dedupe.js";
import { noopLogger } from "../src/logger.js";
import { createDedupeMiddleware } from "../src/middleware.js";

describe("InboundDeduper", () => {
  it("drops duplicates within ttl and accepts again after expiry", () => {
    let now = 1_000;
    const dedupe = new InboundDeduper({ ttlMs: 100, now: () => now });
    expect(dedupe.accept("a")).toBe(true);
    expect(dedupe.accept("a")).toBe(false);
    now += 101;
    expect(dedupe.accept("a")).toBe(true);
  });

  it("evicts the oldest keys beyond maxSize", () => {
    const dedupe = new InboundDeduper({ maxSize: 2, ttlMs: 60_000 });
    expect(dedupe.accept("a")).toBe(true);
    expect(dedupe.accept("b")).toBe(true);
    expect(dedupe.accept("c")).toBe(true);
    expect(dedupe.size).toBe(2);
    expect(dedupe.accept("a")).toBe(true);
  });

  it("drops duplicate messages in middleware before downstream runs", async () => {
    const dedupe = new InboundDeduper();
    const middleware = createDedupeMiddleware(dedupe, noopLogger);
    const makeContext = () => {
      const ctx = {
        message: {
          messageId: "msg-1",
          replyTarget: { scope: "group", targetId: "g1", msgId: "msg-1" },
        } as QQBotInboundMessage,
        state: {} as Record<string, unknown>,
        stopped: false,
        stopReason: undefined as string | undefined,
        stop(reason: string) {
          ctx.stopped = true;
          ctx.stopReason = reason;
        },
      };
      return ctx as unknown as MiddlewareContext & {
        stopped: boolean;
        stopReason?: string;
        state: Record<string, unknown>;
      };
    };

    const next = vi.fn(async () => undefined);
    const first = makeContext();
    await middleware(first, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(first.state.__qqbotDeduped).toBe(true);

    const second = makeContext();
    await middleware(second, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(second.stopped).toBe(true);
    expect(second.stopReason).toBe("deduplication");
  });
});
