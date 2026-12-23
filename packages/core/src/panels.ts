import type { QQBot } from "@tencent-connect/qqbot-nodejs";
import type { CommandDefinition } from "./commands.js";
import type { Logger } from "./types.js";
import type { ScopedStorage } from "./storage.js";
import { toActionableApiError } from "./errors.js";

export type PanelScope = "c2c" | "group" | "channel" | "dm";

export interface PanelItem {
  type: "command" | string;
  name: string;
  desc?: string;
  only_admin?: boolean;
  [key: string]: unknown;
}

export interface PanelPayload {
  scope: PanelScope;
  target_type?: string;
  panel: {
    items: PanelItem[];
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface PanelRecord {
  panel_id: string;
  scope?: string;
  target_type?: string;
  panel?: { items?: unknown[]; [key: string]: unknown };
  updated_at?: string;
  [key: string]: unknown;
}

export interface PanelSyncOptions {
  bot?: string;
  scopes?: PanelScope[];
  targetType?: string;
  /** Delete managed panels when no commands remain for that scope. */
  prune?: boolean;
  dryRun?: boolean;
}

export interface PanelSyncResult {
  bot: string;
  scope: PanelScope;
  action: "created" | "updated" | "unchanged" | "deleted" | "skipped";
  panelId?: string;
  itemCount: number;
}

export interface PanelSyncerOptions {
  commands: { list(): CommandDefinition<any, any>[] };
  storage: ScopedStorage;
  logger?: Logger;
}

interface PanelMapping {
  panelId?: string;
  hash: string;
}

function commandName(command: CommandDefinition<any, any>): string {
  return Array.isArray(command.name) ? (command.name[0] ?? "") : command.name;
}

function buildItems(commands: CommandDefinition<any, any>[], scope: PanelScope): PanelItem[] {
  const items: PanelItem[] = [];
  for (const command of commands) {
    const meta = command.panel;
    if (!meta) continue;
    if (meta.scopes && !meta.scopes.includes(scope)) continue;
    const name = commandName(command);
    if (!name) continue;
    items.push({
      type: "command",
      ...(meta.item ?? {}),
      name,
      desc: meta.description ?? command.description ?? "",
      ...(meta.onlyAdmin ? { only_admin: true } : {}),
    });
  }
  return items;
}

function hashItems(items: PanelItem[]): string {
  return JSON.stringify(items);
}

function panelIdOf(record: PanelRecord): string | undefined {
  return record.panel_id || (typeof record.id === "string" ? record.id : undefined);
}

export class PanelSyncer {
  constructor(private readonly options: PanelSyncerOptions) {}

  private async listPanels(bot: QQBot, scope: PanelScope): Promise<PanelRecord[]> {
    const records: PanelRecord[] = [];
    let cursor: string | undefined;
    do {
      const query = new URLSearchParams({ scope, limit: "50" });
      if (cursor) query.set("cursor", cursor);
      const page = await bot.api.get<{ records?: PanelRecord[]; next_cursor?: string; is_end?: boolean }>(
        `/v2/panels?${query.toString()}`,
      );
      records.push(...(page.records ?? []));
      cursor = page.next_cursor;
      if (page.is_end || !cursor) break;
    } while (cursor);
    return records;
  }

  async syncBot(
    bot: QQBot,
    botAlias: string,
    options: PanelSyncOptions = {},
  ): Promise<PanelSyncResult[]> {
    const scopes = options.scopes ?? ["c2c", "group"];
    const results: PanelSyncResult[] = [];
    const commands = this.options.commands.list();
    const keyBase = `bot:${bot.accountId}`;

    for (const scope of scopes) {
      const items = buildItems(commands, scope);
      const hash = hashItems(items);
      const key = `${keyBase}:${scope}`;
      const mapping = (await this.options.storage.get<PanelMapping>(key)) ?? { hash: "" };
      const records = await this.listPanels(bot, scope).catch((error) => {
        throw toActionableApiError(error, "panel.list");
      });
      const existing = mapping.panelId
        ? records.find((record) => panelIdOf(record) === mapping.panelId)
        : undefined;

      if (items.length === 0) {
        if (mapping.panelId && existing && options.prune) {
          if (!options.dryRun) {
            await bot.api.delete(`/v2/panels/${encodeURIComponent(mapping.panelId)}`);
            await this.options.storage.delete(key);
          }
          results.push({ bot: botAlias, scope, action: "deleted", panelId: mapping.panelId, itemCount: 0 });
          continue;
        }
        results.push({
          bot: botAlias,
          scope,
          action: "skipped",
          panelId: mapping.panelId,
          itemCount: 0,
        });
        continue;
      }

      const payload: PanelPayload = {
        scope,
        ...(options.targetType ? { target_type: options.targetType } : {}),
        panel: { items },
      };

      if (existing && mapping.panelId) {
        if (mapping.hash === hash) {
          results.push({
            bot: botAlias,
            scope,
            action: "unchanged",
            panelId: mapping.panelId,
            itemCount: items.length,
          });
          continue;
        }
        if (!options.dryRun) {
          await bot.api.put(`/v2/panels/${encodeURIComponent(mapping.panelId)}`, payload);
          await this.options.storage.set<PanelMapping>(key, { panelId: mapping.panelId, hash });
        }
        results.push({
          bot: botAlias,
          scope,
          action: "updated",
          panelId: mapping.panelId,
          itemCount: items.length,
        });
        continue;
      }

      if (options.dryRun) {
        results.push({ bot: botAlias, scope, action: "created", itemCount: items.length });
        continue;
      }

      const created = await bot.api.post<{ panel_id?: string; id?: string }>("/v2/panels", payload);
      const panelId = created?.panel_id ?? created?.id;
      if (panelId) {
        await this.options.storage.set<PanelMapping>(key, { panelId, hash });
      }
      results.push({
        bot: botAlias,
        scope,
        action: "created",
        panelId,
        itemCount: items.length,
      });
    }
    return results;
  }
}
