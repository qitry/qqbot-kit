import { describe, expect, it, vi } from "vitest";
import type { QQBot } from "@tencent-connect/qqbot-nodejs";
import { defineCommand, type CommandDefinition } from "../src/commands.js";
import { PanelSyncer } from "../src/panels.js";
import { createStorage } from "../src/storage.js";

function fakeBot(api: Record<string, ReturnType<typeof vi.fn>>) {
  return { accountId: "bot-1", api } as unknown as QQBot;
}

describe("PanelSyncer", () => {
  it("creates, skips unchanged, updates and prunes managed panels", async () => {
    const api = {
      get: vi.fn(async (..._args: unknown[]): Promise<Record<string, unknown>> => ({ records: [], is_end: true })),
      post: vi.fn(async () => ({ panel_id: "p-1" })),
      put: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    };
    let commands: CommandDefinition<any, any>[] = [
      defineCommand({
        name: "mute",
        description: "禁言",
        panel: { description: "群成员禁言", onlyAdmin: true, scopes: ["group"] },
        run: () => "ok",
      }),
    ];
    const syncer = new PanelSyncer({
      commands: { list: () => commands },
      storage: createStorage({ driver: "memory" }).scope("panels"),
    });
    const bot = fakeBot(api);

    const created = await syncer.syncBot(bot, "main", { scopes: ["group"] });
    expect(created[0]).toMatchObject({ action: "created", panelId: "p-1", itemCount: 1 });
    expect(api.post).toHaveBeenCalledWith("/v2/panels", {
      scope: "group",
      panel: {
        items: [{ type: "command", name: "mute", desc: "群成员禁言", only_admin: true }],
      },
    });

    api.get.mockResolvedValue({ records: [{ panel_id: "p-1" }], is_end: true });
    const unchanged = await syncer.syncBot(bot, "main", { scopes: ["group"] });
    expect(unchanged[0]?.action).toBe("unchanged");
    expect(api.post).toHaveBeenCalledTimes(1);

    commands = [
      defineCommand({
        name: "mute",
        description: "禁言",
        panel: { description: "新版说明", scopes: ["group"] },
        run: () => "ok",
      }),
    ];
    const updated = await syncer.syncBot(bot, "main", { scopes: ["group"] });
    expect(updated[0]?.action).toBe("updated");
    expect(api.put).toHaveBeenCalledWith("/v2/panels/p-1", {
      scope: "group",
      panel: { items: [{ type: "command", name: "mute", desc: "新版说明" }] },
    });

    commands = [];
    const pruned = await syncer.syncBot(bot, "main", { scopes: ["group"], prune: true });
    expect(pruned[0]?.action).toBe("deleted");
    expect(api.delete).toHaveBeenCalledWith("/v2/panels/p-1");
  });

  it("supports dry run without API writes", async () => {
    const api = {
      get: vi.fn(async () => ({ records: [], is_end: true })),
      post: vi.fn(),
      put: vi.fn(),
      delete: vi.fn(),
    };
    const syncer = new PanelSyncer({
      commands: {
        list: () => [
          defineCommand({
            name: "ping",
            panel: { scopes: ["c2c"] },
            run: () => "pong",
          }),
        ],
      },
      storage: createStorage({ driver: "memory" }).scope("panels"),
    });
    const results = await syncer.syncBot(fakeBot(api), "main", { scopes: ["c2c"], dryRun: true });
    expect(results[0]).toMatchObject({ action: "created", itemCount: 1 });
    expect(api.post).not.toHaveBeenCalled();
  });
});
