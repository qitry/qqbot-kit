import type { InteractionEvent } from "@tencent-connect/qqbot-nodejs";

export type InteractionScope = "c2c" | "group" | "guild";

export interface ParsedInteractionBase {
  /** Event id used for interaction acknowledgement (`PUT /interactions/{id}`). */
  eventId: string;
  type: number;
  version?: number;
  timestamp?: string;
  buttonData?: string;
  buttonId?: string;
  messageId?: string;
  raw: InteractionEvent;
}

export interface ParsedC2CInteraction extends ParsedInteractionBase {
  scope: "c2c";
  userOpenid?: string;
}

export interface ParsedGroupInteraction extends ParsedInteractionBase {
  scope: "group";
  groupOpenid?: string;
  groupMemberOpenid?: string;
}

export interface ParsedGuildInteraction extends ParsedInteractionBase {
  scope: "guild";
  guildId?: string;
  channelId?: string;
  userId?: string;
}

export type ParsedInteraction = ParsedC2CInteraction | ParsedGroupInteraction | ParsedGuildInteraction;

function resolveScope(event: InteractionEvent): InteractionScope {
  const scene = event.scene?.toLowerCase();
  if (scene === "c2c" || scene === "group" || scene === "guild") return scene;
  if (event.chat_type === 1 || event.group_openid) return "group";
  if (event.chat_type === 0 || event.guild_id) return "guild";
  if (event.chat_type === 2 || event.user_openid) return "c2c";
  return "c2c";
}

/**
 * Normalize an SDK InteractionEvent into a scene-discriminated union with
 * the fields plugins commonly need (groupOpenid / userOpenid / buttonData).
 */
export function parseInteraction(event: InteractionEvent): ParsedInteraction {
  const scope = resolveScope(event);
  const base: ParsedInteractionBase = {
    eventId: event.id,
    type: event.type,
    version: event.version,
    timestamp: event.timestamp,
    buttonData: event.data?.resolved?.button_data,
    buttonId: event.data?.resolved?.button_id,
    messageId: event.data?.resolved?.message_id,
    raw: event,
  };
  if (scope === "group") {
    return {
      ...base,
      scope,
      groupOpenid: event.group_openid,
      groupMemberOpenid: event.group_member_openid,
    };
  }
  if (scope === "guild") {
    return {
      ...base,
      scope,
      guildId: event.guild_id,
      channelId: event.channel_id,
      userId: event.data?.resolved?.user_id,
    };
  }
  return {
    ...base,
    scope,
    userOpenid: event.user_openid,
  };
}
