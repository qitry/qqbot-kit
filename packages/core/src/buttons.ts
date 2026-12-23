import { randomUUID } from "node:crypto";
import type {
  InlineKeyboard,
  InteractionEvent,
  MessageResponse,
  QQBot,
  ReplyTarget,
} from "@tencent-connect/qqbot-nodejs";
import { parseInteraction, type ParsedInteraction } from "./interaction.js";

export type ButtonStyle = "default" | "primary" | "success" | "danger";

const STYLE_VALUES: Record<ButtonStyle, number> = {
  default: 0,
  primary: 1,
  success: 2,
  danger: 3,
};

export interface ButtonSpec {
  id?: string;
  label: string;
  visitedLabel?: string;
  style?: ButtonStyle | number;
  /** Callback data sent back in `data.resolved.button_data`. Defaults to id. */
  data?: string;
  /** Platform action type. Defaults to 1 (callback). */
  actionType?: number;
  /** Platform permission type. Defaults to 2. */
  permission?: number;
  clickLimit?: number;
}

export type ButtonRow = ButtonSpec[];

function styleValue(style: ButtonSpec["style"]): number {
  if (typeof style === "number") return style;
  return STYLE_VALUES[style ?? "default"];
}

export function buildKeyboard(rows: ButtonRow[]): InlineKeyboard {
  return {
    content: {
      rows: rows.map((row, rowIndex) => ({
        buttons: row.map((button, buttonIndex) => {
          const id = button.id ?? `btn-${rowIndex}-${buttonIndex}`;
          return {
            id,
            render_data: {
              label: button.label,
              visited_label: button.visitedLabel ?? button.label,
              style: styleValue(button.style),
            },
            action: {
              type: button.actionType ?? 1,
              permission: { type: button.permission ?? 2 },
              data: button.data ?? id,
              click_limit: button.clickLimit,
            },
          };
        }),
      })),
    },
  };
}

export function sendButtons(
  bot: QQBot,
  target: ReplyTarget,
  content: string,
  rows: ButtonRow[],
  options: { markdown?: boolean } = {},
): Promise<MessageResponse> {
  const keyboard = buildKeyboard(rows);
  if (options.markdown) return bot.sendMarkdown(target, content, { keyboard });
  return bot.sendTextWithKeyboard(target, content, keyboard);
}

const DATA_PREFIX = "qqbk:1:";
const MAX_DATA_LENGTH = 256;

export function encodeButtonData(payload: string | Record<string, unknown>): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const value = `${DATA_PREFIX}${encoded}`;
  if (value.length > MAX_DATA_LENGTH) throw new Error(`按钮回调数据过长（${value.length} > ${MAX_DATA_LENGTH}）`);
  return value;
}

export function decodeButtonData(data: string | undefined): unknown {
  if (!data || !data.startsWith(DATA_PREFIX)) return undefined;
  try {
    const raw = Buffer.from(data.slice(DATA_PREFIX.length), "base64url").toString("utf8");
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

export interface ConfirmOptions {
  content: string;
  confirmLabel?: string;
  cancelLabel?: string;
  timeoutMs?: number;
  markdown?: boolean;
  confirmStyle?: ButtonStyle;
  cancelStyle?: ButtonStyle;
}

export interface ConfirmResult {
  confirmed: boolean;
  timedOut: boolean;
  interaction?: ParsedInteraction;
  event?: InteractionEvent;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Send a confirm/cancel button message and wait for the matching interaction.
 * Concurrent confirms are correlated by a random token in button data.
 */
export async function confirm(
  bot: QQBot,
  target: ReplyTarget,
  options: ConfirmOptions,
): Promise<ConfirmResult> {
  const token = randomUUID();
  const timeoutMs = options.timeoutMs ?? 60_000;
  const rows: ButtonRow[] = [
    [
      {
        label: options.confirmLabel ?? "确认",
        style: options.confirmStyle ?? "primary",
        data: encodeButtonData({ type: "confirm", token, value: true }),
      },
      {
        label: options.cancelLabel ?? "取消",
        style: options.cancelStyle ?? "default",
        data: encodeButtonData({ type: "confirm", token, value: false }),
      },
    ],
  ];

  let finish: (result: ConfirmResult) => void = () => undefined;
  const pending = new Promise<ConfirmResult>((resolve) => {
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const handler = async (_ctx: unknown, event: InteractionEvent) => {
      const parsed = parseInteraction(event);
      const data = decodeButtonData(parsed.buttonData);
      if (!isRecord(data) || data.type !== "confirm" || data.token !== token) return;
      try {
        await bot.acknowledgeInteraction(event.id, 0, {});
      } catch {
        // Acknowledgement failures should not lose the user's choice.
      }
      settle({ confirmed: data.value === true, timedOut: false, interaction: parsed, event });
    };
    const settle = (result: ConfirmResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      bot.off("interaction", handler as never);
      resolve(result);
    };
    finish = settle;
    bot.on("interaction", handler as never);
    timer = setTimeout(() => settle({ confirmed: false, timedOut: true }), timeoutMs);
    timer.unref?.();
  });

  try {
    await sendButtons(bot, target, options.content, rows, { markdown: options.markdown });
  } catch (error) {
    finish({ confirmed: false, timedOut: false });
    throw error;
  }
  return pending;
}
