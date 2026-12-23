import { ApiError } from "@tencent-connect/qqbot-nodejs";

export type ApiErrorKind =
  | "whitelist"
  | "permission"
  | "rate-limit"
  | "auth"
  | "network"
  | "not-found"
  | "unknown";

export interface ActionableApiErrorOptions {
  kind: ApiErrorKind;
  status?: number;
  bizCode?: number;
  path?: string;
  retryable?: boolean;
  hint?: string;
  cause?: unknown;
}

export class QQBotKitApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;
  readonly bizCode?: number;
  readonly path?: string;
  readonly retryable: boolean;
  readonly hint?: string;

  constructor(message: string, options: ActionableApiErrorOptions) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "QQBotKitApiError";
    this.kind = options.kind;
    this.status = options.status;
    this.bizCode = options.bizCode;
    this.path = options.path;
    this.retryable = options.retryable ?? false;
    this.hint = options.hint;
  }
}

export class WhitelistRequiredError extends QQBotKitApiError {
  constructor(message: string, options: Omit<ActionableApiErrorOptions, "kind">) {
    super(message, { ...options, kind: "whitelist" });
    this.name = "WhitelistRequiredError";
  }
}

export class PermissionDeniedError extends QQBotKitApiError {
  constructor(message: string, options: Omit<ActionableApiErrorOptions, "kind">) {
    super(message, { ...options, kind: "permission" });
    this.name = "PermissionDeniedError";
  }
}

export class RateLimitError extends QQBotKitApiError {
  constructor(message: string, options: Omit<ActionableApiErrorOptions, "kind">) {
    super(message, { ...options, kind: "rate-limit", retryable: options.retryable ?? true });
    this.name = "RateLimitError";
  }
}

const WHITELIST_PATTERN = /whitelist|white\s*list|内邀|白名单|invite[\s-]*only/i;
const RATE_LIMIT_PATTERN = /rate[\s-]*limit|too many requests|频繁|限流/i;
const PERMISSION_PATTERN = /permission|forbidden|not allowed|access denied|无权限|权限不足/i;

function looksLikeApiError(error: unknown): error is ApiError {
  return (
    error instanceof ApiError ||
    (error instanceof Error &&
      error.name === "ApiError" &&
      typeof (error as { httpStatus?: unknown }).httpStatus === "number")
  );
}

export function classifyApiError(error: unknown, context?: string): QQBotKitApiError {
  if (error instanceof QQBotKitApiError) return error;
  const prefix = context ? `${context}: ` : "";

  if (looksLikeApiError(error)) {
    const status = error.httpStatus;
    const bizCode = error.bizCode;
    const path = error.path;
    const text = `${error.message} ${error.bizMessage ?? ""}`;
    const base = `${prefix}${error.message}`;

    if (status === 401) {
      return new QQBotKitApiError(base, {
        kind: "auth",
        status,
        bizCode,
        path,
        cause: error,
        hint: "凭证失效或未授权，请检查 AppID/AppSecret，或重新运行 qqbot bot bind。",
      });
    }
    if (status === 429 || RATE_LIMIT_PATTERN.test(text)) {
      return new RateLimitError(base, {
        status,
        bizCode,
        path,
        cause: error,
        hint: "请求过于频繁，请稍后重试并考虑降低调用频率。",
      });
    }
    if (WHITELIST_PATTERN.test(text)) {
      return new WhitelistRequiredError(base, {
        status,
        bizCode,
        path,
        cause: error,
        hint: "该接口需要内邀白名单权限，请联系 QQ 平台开通，或确认机器人已在白名单内。",
      });
    }
    if (status === 403 || PERMISSION_PATTERN.test(text)) {
      return new PermissionDeniedError(base, {
        status,
        bizCode,
        path,
        cause: error,
        hint: "机器人没有调用该接口的权限，请检查接口权限、群内身份或白名单配置。",
      });
    }
    if (status === 404) {
      return new QQBotKitApiError(base, {
        kind: "not-found",
        status,
        bizCode,
        path,
        cause: error,
        hint: "目标不存在或接口路径有误，请检查群/成员 ID 与机器人是否仍在群内。",
      });
    }
    if (status === 0) {
      return new QQBotKitApiError(base, {
        kind: "network",
        status,
        bizCode,
        path,
        cause: error,
        retryable: true,
        hint: "网络请求失败，请检查网络连接、代理配置（HTTPS_PROXY / proxy）与 DNS。",
      });
    }
    return new QQBotKitApiError(base, { kind: "unknown", status, bizCode, path, cause: error });
  }

  if (error instanceof Error) {
    if (/timeout|timed out|abort/i.test(error.message)) {
      return new QQBotKitApiError(`${prefix}${error.message}`, {
        kind: "network",
        retryable: true,
        cause: error,
        hint: "请求超时，请检查网络/代理或稍后重试。",
      });
    }
    return new QQBotKitApiError(`${prefix}${error.message}`, { kind: "unknown", cause: error });
  }

  return new QQBotKitApiError(`${prefix}${String(error)}`, { kind: "unknown" });
}

export function toActionableApiError(error: unknown, context?: string): QQBotKitApiError {
  return classifyApiError(error, context);
}
