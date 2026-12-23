import type { QQBot } from "@tencent-connect/qqbot-nodejs";
import { toActionableApiError } from "./errors.js";

export interface GroupInfo {
  group_openid?: string;
  group_name?: string;
  [key: string]: unknown;
}

export interface GroupMember {
  member_openid: string;
  username?: string;
  member_role?: string;
  bot?: boolean;
  joined_at?: string;
  [key: string]: unknown;
}

export interface GroupMemberPage {
  members: GroupMember[];
  nextCursor?: string;
}

export interface GroupJoinRequest {
  member_openid?: string;
  username?: string;
  apply_at?: string;
  apply_source?: string;
  join_request_id?: string;
  [key: string]: unknown;
}

export interface GroupJoinRequestPage {
  list: GroupJoinRequest[];
  nextCursor?: string;
}

export interface GroupMuteEntry {
  op: "add" | "del";
  member_openid: string;
  mute_expire_at: string;
  [key: string]: unknown;
}

export interface GroupMuteSetting {
  members?: GroupMuteEntry[];
  [key: string]: unknown;
}

export interface GroupBlacklist {
  member_openids?: string[];
  [key: string]: unknown;
}

export interface GroupApproveOptions {
  /** Explicit approve/decline; `decline: true` wins when both are set. */
  approve?: boolean;
  decline?: boolean;
  joinRequestId?: string;
  reason?: string;
  /** Add the member to the group blacklist after declining. */
  blacklist?: boolean;
}

export interface GroupPaginationOptions {
  cursor?: string;
  /** Auto-fetch every page. Defaults to true when cursor is omitted. */
  all?: boolean;
}

function toRfc3339(value: string | number | Date): string {
  if (typeof value === "string") return value;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`无效的禁言到期时间：${String(value)}`);
  return date.toISOString();
}

/**
 * Typed QQ group management API.
 *
 * Some group endpoints require an invited whitelist; errors are wrapped into
 * actionable QQBotKitApiError subclasses such as WhitelistRequiredError.
 */
export class GroupApi {
  constructor(private readonly bot: QQBot) {}

  private async call<T>(action: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      throw toActionableApiError(error, `group.${action}`);
    }
  }

  private get api() {
    return this.bot.api;
  }

  info(groupOpenid: string): Promise<GroupInfo> {
    return this.call("info", () => this.api.get<GroupInfo>(`/v2/groups/${encodeURIComponent(groupOpenid)}/info`));
  }

  botState(groupOpenid: string): Promise<unknown> {
    return this.call("botState", () =>
      this.api.get<unknown>(`/v2/groups/${encodeURIComponent(groupOpenid)}/bot_state`),
    );
  }

  state(groupOpenid: string): Promise<unknown> {
    return this.botState(groupOpenid);
  }

  membersPage(groupOpenid: string, cursor?: string): Promise<GroupMemberPage> {
    const query = new URLSearchParams();
    if (cursor) query.set("cursor", cursor);
    const suffix = query.toString() ? `?${query.toString()}` : "";
    return this.call("members", async () => {
      const page = await this.api.get<{ members?: GroupMember[]; next_cursor?: string }>(
        `/v2/groups/${encodeURIComponent(groupOpenid)}/members${suffix}`,
      );
      return { members: page.members ?? [], nextCursor: page.next_cursor };
    });
  }

  async members(groupOpenid: string, options: GroupPaginationOptions = {}): Promise<GroupMember[]> {
    const all = options.all ?? !options.cursor;
    const result: GroupMember[] = [];
    let cursor = options.cursor;
    do {
      const page = await this.membersPage(groupOpenid, cursor);
      result.push(...page.members);
      cursor = page.nextCursor;
      if (!all || !cursor) break;
    } while (cursor);
    return result;
  }

  member(groupOpenid: string, memberOpenid: string): Promise<GroupMember> {
    return this.call("member", () =>
      this.api.get<GroupMember>(
        `/v2/groups/${encodeURIComponent(groupOpenid)}/members/${encodeURIComponent(memberOpenid)}`,
      ),
    );
  }

  removeMembers(groupOpenid: string, memberOpenids: string[]): Promise<unknown> {
    return this.call("removeMembers", () =>
      this.api.post<unknown>(`/v2/groups/${encodeURIComponent(groupOpenid)}/batch_remove_members`, {
        member_openids: memberOpenids,
      }),
    );
  }

  kick(groupOpenid: string, memberOpenids: string | string[]): Promise<unknown> {
    return this.removeMembers(groupOpenid, Array.isArray(memberOpenids) ? memberOpenids : [memberOpenids]);
  }

  joinRequestsPage(groupOpenid: string, cursor?: string): Promise<GroupJoinRequestPage> {
    const query = new URLSearchParams();
    if (cursor) query.set("cursor", cursor);
    const suffix = query.toString() ? `?${query.toString()}` : "";
    return this.call("joinRequests", async () => {
      const page = await this.api.get<{ list?: GroupJoinRequest[]; next_cursor?: string }>(
        `/v2/groups/${encodeURIComponent(groupOpenid)}/join_request_list${suffix}`,
      );
      return { list: page.list ?? [], nextCursor: page.next_cursor };
    });
  }

  async joinRequests(groupOpenid: string, options: GroupPaginationOptions = {}): Promise<GroupJoinRequest[]> {
    const all = options.all ?? !options.cursor;
    const result: GroupJoinRequest[] = [];
    let cursor = options.cursor;
    do {
      const page = await this.joinRequestsPage(groupOpenid, cursor);
      result.push(...page.list);
      cursor = page.nextCursor;
      if (!all || !cursor) break;
    } while (cursor);
    return result;
  }

  approveJoin(groupOpenid: string, memberOpenid: string, options: GroupApproveOptions = {}): Promise<unknown> {
    const decline = options.decline === true || options.approve === false;
    const body: Record<string, unknown> = { op: decline ? "decline" : "approve" };
    if (options.joinRequestId) body.join_request_id = options.joinRequestId;
    if (decline && options.reason) body.reject_reason = options.reason;
    if (options.blacklist) body.add_to_member_blacklist = true;
    return this.call("approveJoin", () =>
      this.api.post<unknown>(
        `/v2/groups/${encodeURIComponent(groupOpenid)}/approval_join_request/${encodeURIComponent(memberOpenid)}`,
        body,
      ),
    );
  }

  joinStrategies(): Promise<unknown> {
    return this.call("joinStrategies", () => this.api.get<unknown>("/v2/groups/join_approval_strategy"));
  }

  createJoinStrategy(body: Record<string, unknown>): Promise<unknown> {
    return this.call("createJoinStrategy", () => this.api.post<unknown>("/v2/groups/join_approval_strategy", body));
  }

  updateJoinStrategy(strategyId: string, body: Record<string, unknown>): Promise<unknown> {
    return this.call("updateJoinStrategy", () =>
      this.api.patch<unknown>(`/v2/groups/join_approval_strategy/${encodeURIComponent(strategyId)}`, body),
    );
  }

  deleteJoinStrategy(strategyId: string): Promise<unknown> {
    return this.call("deleteJoinStrategy", () =>
      this.api.delete(`/v2/groups/join_approval_strategy/${encodeURIComponent(strategyId)}`),
    );
  }

  executeJoinStrategy(strategyId: string): Promise<unknown> {
    return this.call("executeJoinStrategy", () =>
      this.api.post<unknown>(`/v2/groups/join_approval_strategy/${encodeURIComponent(strategyId)}/execute`, {}),
    );
  }

  setJoinStrategyWhitelist(strategyId: string, body: Record<string, unknown>): Promise<unknown> {
    return this.call("setJoinStrategyWhitelist", () =>
      this.api.post<unknown>(
        `/v2/groups/join_approval_strategy/${encodeURIComponent(strategyId)}/whitelist_users`,
        body,
      ),
    );
  }

  blacklist(groupOpenid: string): Promise<GroupBlacklist> {
    return this.call("blacklist", () =>
      this.api.get<GroupBlacklist>(`/v2/groups/${encodeURIComponent(groupOpenid)}/member_blacklist`),
    );
  }

  blacklistAdd(groupOpenid: string, memberOpenids: string[]): Promise<unknown> {
    return this.call("blacklistAdd", () =>
      this.api.post<unknown>(`/v2/groups/${encodeURIComponent(groupOpenid)}/member_blacklist`, {
        op: "add",
        member_openids: memberOpenids,
      }),
    );
  }

  blacklistRemove(groupOpenid: string, memberOpenids: string[]): Promise<unknown> {
    return this.call("blacklistRemove", () =>
      this.api.post<unknown>(`/v2/groups/${encodeURIComponent(groupOpenid)}/member_blacklist`, {
        op: "del",
        member_openids: memberOpenids,
      }),
    );
  }

  muteList(groupOpenid: string): Promise<GroupMuteSetting> {
    return this.call("muteList", () =>
      this.api.get<GroupMuteSetting>(`/v2/groups/${encodeURIComponent(groupOpenid)}/restrict_chat_setting`),
    );
  }

  mute(groupOpenid: string, memberOpenid: string, until: string | number | Date): Promise<unknown> {
    const muteExpireAt = toRfc3339(until);
    return this.call("mute", () =>
      this.api.post<unknown>(`/v2/groups/${encodeURIComponent(groupOpenid)}/restrict_chat_setting`, {
        members: [{ op: "add", member_openid: memberOpenid, mute_expire_at: muteExpireAt }],
      }),
    );
  }

  unmute(groupOpenid: string, memberOpenid: string): Promise<unknown> {
    return this.call("unmute", () =>
      this.api.post<unknown>(`/v2/groups/${encodeURIComponent(groupOpenid)}/restrict_chat_setting`, {
        members: [{ op: "del", member_openid: memberOpenid, mute_expire_at: "" }],
      }),
    );
  }
}

export function attachGroupApi<T extends QQBot>(bot: T): T & { group: GroupApi } {
  const target = bot as T & { group?: GroupApi };
  if (!target.group) {
    Object.defineProperty(target, "group", {
      value: new GroupApi(bot),
      enumerable: true,
      configurable: true,
    });
  }
  return target as T & { group: GroupApi };
}

declare module "@tencent-connect/qqbot-nodejs" {
  interface QQBot {
    group: GroupApi;
  }
}
