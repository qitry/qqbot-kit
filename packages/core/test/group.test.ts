import { describe, expect, it, vi } from "vitest";
import { ApiError, type QQBot } from "@tencent-connect/qqbot-nodejs";
import { WhitelistRequiredError, classifyApiError, toActionableApiError } from "../src/errors.js";
import { GroupApi, attachGroupApi } from "../src/group.js";

function fakeBot(api: Record<string, ReturnType<typeof vi.fn>>) {
  return { api } as unknown as QQBot;
}

describe("GroupApi", () => {
  it("wraps group endpoints with typed payloads", async () => {
    const api = {
      get: vi.fn(async () => ({})),
      post: vi.fn(async () => ({})),
      put: vi.fn(),
      patch: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    };
    const bot = fakeBot(api);
    const group = attachGroupApi(bot).group;
    expect(group).toBeInstanceOf(GroupApi);

    await group.info("g1");
    expect(api.get).toHaveBeenCalledWith("/v2/groups/g1/info");

    await group.approveJoin("g1", "m1", { decline: true, reason: "no", blacklist: true });
    expect(api.post).toHaveBeenCalledWith("/v2/groups/g1/approval_join_request/m1", {
      op: "decline",
      reject_reason: "no",
      add_to_member_blacklist: true,
    });

    await group.mute("g1", "m1", "2026-12-24T00:00:00Z");
    expect(api.post).toHaveBeenCalledWith("/v2/groups/g1/restrict_chat_setting", {
      members: [{ op: "add", member_openid: "m1", mute_expire_at: "2026-12-24T00:00:00Z" }],
    });

    await group.blacklistAdd("g1", ["m1", "m2"]);
    expect(api.post).toHaveBeenCalledWith("/v2/groups/g1/member_blacklist", {
      op: "add",
      member_openids: ["m1", "m2"],
    });
  });

  it("paginates members when all is enabled", async () => {
    const api = {
      get: vi
        .fn()
        .mockResolvedValueOnce({ members: [{ member_openid: "m1" }], next_cursor: "c2" })
        .mockResolvedValueOnce({ members: [{ member_openid: "m2" }] }),
      post: vi.fn(),
    };
    const group = new GroupApi(fakeBot(api));
    const members = await group.members("g1", { all: true });
    expect(members.map((m) => m.member_openid)).toEqual(["m1", "m2"]);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(api.get).toHaveBeenNthCalledWith(2, "/v2/groups/g1/members?cursor=c2");
  });

  it("maps whitelist API errors to an actionable typed error", async () => {
    const api = {
      get: vi.fn(async () => {
        throw new ApiError("forbidden", 403, "/v2/groups/g1/info", 11253, "接口仅内邀白名单可用");
      }),
    };
    const group = new GroupApi(fakeBot(api));
    await expect(group.info("g1")).rejects.toBeInstanceOf(WhitelistRequiredError);
    const error = classifyApiError(new ApiError("rate limit", 429, "/x"));
    expect(error.kind).toBe("rate-limit");
    expect(error.retryable).toBe(true);
    expect(toActionableApiError(new Error("fetch timeout")).kind).toBe("network");
  });
});
