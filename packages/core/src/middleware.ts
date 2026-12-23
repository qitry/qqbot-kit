import {
  accessPolicy,
  concurrencyGuard,
  contentSanitizer,
  envelopeFormatter,
  errorHandler,
  historyBuffer,
  mentionGate,
  messageFilter,
  quoteRef,
  rateLimiter,
  typingIndicator,
  type Middleware,
  type QQBot,
} from "@tencent-connect/qqbot-nodejs";
import type { InboundDeduper } from "./dedupe.js";
import type { ScopedStorage } from "./storage.js";
import type { Logger, MiddlewareConfig } from "./types.js";

export type MiddlewareFactory = (runtime: {
  bot: QQBot;
  app: unknown;
  logger: Logger;
  storage?: ScopedStorage;
}) => Middleware;

export interface PresetRuntime {
  bot: QQBot;
  app: unknown;
  logger: Logger;
  storage?: ScopedStorage;
}

/**
 * Drops duplicate inbound messages before any preset, command or plugin
 * middleware runs. Duplicates are matched by the platform message ID and
 * logged at debug level.
 */
export function createDedupeMiddleware(dedupe: InboundDeduper, logger: Logger): Middleware {
  return async (ctx, next) => {
    const id = ctx.message.messageId ?? ctx.message.replyTarget?.msgId;
    if (id) {
      if (!dedupe.accept(`message:${id}`)) {
        logger.debug?.("duplicate message dropped", { messageId: id });
        ctx.stop("deduplication");
        return;
      }
      ctx.state.__qqbotDeduped = true;
    }
    await next();
  };
}

export function createMiddlewarePreset(
  config: MiddlewareConfig = {},
  runtime: PresetRuntime,
): Middleware[] {
  const preset = config.preset ?? "standard";
  const middlewares: Middleware[] = [errorHandler()];

  if (preset === "minimal") {
    return middlewares;
  }

  middlewares.push(
    messageFilter({
      skipSelfEcho: true,
      dedup: { windowMs: 5000, maxSize: 2000 },
    }),
    contentSanitizer({
      stripBotMention: true,
      collapseWhitespace: true,
    }),
    mentionGate({
      requireMentionInGroup: config.mention?.requireMentionInGroup ?? true,
      ignoreOtherMentions: config.mention?.ignoreOtherMentions ?? false,
      alwaysAnswerC2C: true,
    }),
  );

  if (config.rateLimit) {
    middlewares.push(
      rateLimiter({
        perSender: config.rateLimit.perSender,
        perGroup: config.rateLimit.perGroup,
        global: config.rateLimit.global,
      }),
    );
  }

  middlewares.push(
    concurrencyGuard({
      strategy: config.concurrency?.strategy ?? "queue",
      maxProcessingMs: config.concurrency?.maxProcessingMs,
      maxQueue: config.concurrency?.maxQueue ?? 20,
    }),
  );

  if (config.access) {
    middlewares.push(
      accessPolicy({
        c2c: config.access.c2c,
        group: config.access.group,
        guild: config.access.guild,
      }),
    );
  }

  if (preset === "agent") {
    middlewares.push(
      quoteRef(),
      historyBuffer({ limit: 20 }),
      envelopeFormatter({ historyLimit: 20, includeQuote: true, includeSender: true }),
      typingIndicator({ durationSec: 30, keepAlive: true }),
    );
  }

  for (const factory of config.use ?? []) {
    middlewares.push(factory(runtime));
  }

  return middlewares;
}
