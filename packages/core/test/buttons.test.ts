import { describe, expect, it, vi } from "vitest";
import type { InlineKeyboard, InteractionEvent, QQBot } from "@tencent-connect/qqbot-nodejs";
import { buildKeyboard, confirm, decodeButtonData, encodeButtonData } from "../src/buttons.js";
import { parseInteraction } from "../src/interaction.js";

function fakeBot() {
  const handlers = new Map<string, Set<(...args: unknown[]) => unknown>>();
  const bot = {
    sendTextWithKeyboard: vi.fn(async (..._args: unknown[]) => ({ id: "sent", timestamp: "now" })),
    sendMarkdown: vi.fn(async (..._args: unknown[]) => ({ id: "sent", timestamp: "now" })),
    acknowledgeInteraction: vi.fn(async () => undefined),
    on: vi.fn((event: string, handler: (...args: unknown[]) => unknown) => {
      let set = handlers.get(event);
      if (!set) {
        set = new Set();
        handlers.set(event, set);
      }
      set.add(handler);
      return bot;
    }),
    off: vi.fn((event: string, handler: (...args: unknown[]) => unknown) => {
      handlers.get(event)?.delete(handler);
      return bot;
    }),
    emit(event: string, ...args: unknown[]) {
      for (const handler of handlers.get(event) ?? []) void handler(...args);
    },
  };
  return bot;
}

describe("buttons helpers", () => {
  it("builds semantic keyboard and round-trips callback data", () => {
    const keyboard = buildKeyboard([
      [
        { label: "同意", style: "success", data: encodeButtonData({ type: "ok" }) },
        { label: "拒绝", style: "danger", data: "raw" },
      ],
    ]);
    const rows = keyboard.content.rows;
    expect(rows[0]?.buttons[0]?.render_data.style).toBe(2);
    expect(rows[0]?.buttons[1]?.render_data.style).toBe(3);
    expect(rows[0]?.buttons[1]?.action.data).toBe("raw");
    const encoded = encodeButtonData({ type: "confirm", token: "t1", value: true });
    expect(decodeButtonData(encoded)).toEqual({ type: "confirm", token: "t1", value: true });
    expect(decodeButtonData("other")).toBeUndefined();
  });

  it("parses scene-discriminated interactions", () => {
    const group = parseInteraction({
      id: "i1",
      type: 11,
      group_openid: "g1",
      group_member_openid: "m1",
      version: 1,
      data: { resolved: { button_data: "x" } },
    } as InteractionEvent);
    expect(group.scope).toBe("group");
    expect(group.scope === "group" && group.groupOpenid).toBe("g1");
    expect(group.buttonData).toBe("x");

    const c2c = parseInteraction({
      id: "i2",
      type: 11,
      scene: "c2c",
      user_openid: "u1",
      version: 1,
      data: { resolved: {} },
    } as InteractionEvent);
    expect(c2c.scope).toBe("c2c");
  });

  it("waits for the matching confirm interaction", async () => {
    const bot = fakeBot();
    const target = { scope: "c2c" as const, targetId: "u1" };
    const pending = confirm(bot as unknown as QQBot, target, {
      content: "继续？",
      timeoutMs: 1000,
    });
    await vi.waitFor(() => expect(bot.sendTextWithKeyboard).toHaveBeenCalled());
    const keyboard = bot.sendTextWithKeyboard.mock.calls[0]?.[2] as InlineKeyboard;
    const data = keyboard.content.rows[0]!.buttons[0]!.action.data;
    bot.emit(
      "interaction",
      {},
      {
        id: "int-1",
        type: 11,
        scene: "c2c",
        user_openid: "u1",
        version: 1,
        data: { resolved: { button_data: data } },
      },
    );
    const result = await pending;
    expect(result.confirmed).toBe(true);
    expect(result.timedOut).toBe(false);
    expect(bot.acknowledgeInteraction).toHaveBeenCalledWith("int-1", 0, {});
  });

  it("times out when no interaction arrives", async () => {
    const bot = fakeBot();
    const result = await confirm(bot as unknown as QQBot, { scope: "c2c", targetId: "u1" }, {
      content: "继续？",
      timeoutMs: 10,
    });
    expect(result).toEqual({ confirmed: false, timedOut: true });
    expect(bot.off).toHaveBeenCalled();
  });
});
