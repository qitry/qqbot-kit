import Table from "cli-table3";
import pc from "picocolors";
import { ApiError, GatewayError, QQBotKitApiError } from "@qqbot-kit/core";

export interface OutputOptions {
  json?: boolean;
  quiet?: boolean;
  verbose?: boolean;
  debug?: boolean;
}

let current: OutputOptions = {};

export function setOutputOptions(options: OutputOptions): void {
  current = { ...current, ...options };
}

export function outputOptions(): OutputOptions {
  return current;
}

export function printJson(data: unknown): void {
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
}

export function printLine(message = ""): void {
  if (current.quiet) return;
  process.stdout.write(`${message}\n`);
}

export function printSuccess(message: string): void {
  if (current.json) return;
  printLine(`${pc.green("✓")} ${message}`);
}

export function printWarn(message: string): void {
  if (current.json) return;
  process.stderr.write(`${pc.yellow("!")} ${message}\n`);
}

export function printError(message: string): void {
  process.stderr.write(`${pc.red("✗")} ${message}\n`);
}

export function printTable(headers: string[], rows: Array<Array<string | number | boolean | undefined | null>>): void {
  if (current.json) return;
  const table = new Table({
    head: headers.map((header) => pc.bold(header)),
    style: { head: [], border: [] },
    wordWrap: true,
  });
  for (const row of rows) {
    table.push(row.map((cell) => (cell === undefined || cell === null ? "" : String(cell))));
  }
  process.stdout.write(`${table.toString()}\n`);
}

export function printKeyValue(entries: Array<[string, unknown]>): void {
  if (current.json) return;
  const width = Math.max(...entries.map(([key]) => key.length), 0);
  for (const [key, value] of entries) {
    printLine(`${pc.dim(key.padEnd(width))}  ${formatValue(value)}`);
  }
}

export function formatValue(value: unknown): string {
  if (value === undefined || value === null || value === "") return pc.dim("-");
  if (typeof value === "boolean") return value ? "是" : "否";
  if (Array.isArray(value)) return value.length ? value.join(", ") : pc.dim("-");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export type ErrorCode =
  | "GENERAL"
  | "USAGE"
  | "AUTH"
  | "API"
  | "NETWORK"
  | "NOT_FOUND"
  | "CONFLICT";

const EXIT_CODES: Record<ErrorCode, number> = {
  GENERAL: 1,
  USAGE: 2,
  AUTH: 3,
  API: 4,
  NETWORK: 5,
  NOT_FOUND: 6,
  CONFLICT: 7,
};

export interface CliErrorDetails {
  httpStatus?: number;
  bizCode?: number;
  path?: string;
  traceId?: string;
  cause?: unknown;
}

export class CliError extends Error {
  readonly code: ErrorCode;
  readonly details?: CliErrorDetails;

  constructor(message: string, code: ErrorCode = "GENERAL", details?: CliErrorDetails) {
    super(message);
    this.name = "CliError";
    this.code = code;
    this.details = details;
  }
}

function classify(error: unknown): { message: string; code: ErrorCode; details?: CliErrorDetails } {
  if (error instanceof CliError) {
    return { message: error.message, code: error.code, details: error.details };
  }
  if (error instanceof QQBotKitApiError) {
    const code: ErrorCode =
      error.kind === "auth"
        ? "AUTH"
        : error.kind === "network"
          ? "NETWORK"
          : error.kind === "not-found"
            ? "NOT_FOUND"
            : "API";
    const message = error.hint ? `${error.message}\n提示：${error.hint}` : error.message;
    return {
      message,
      code,
      details: { httpStatus: error.status, bizCode: error.bizCode, path: error.path, cause: error.cause },
    };
  }
  if (error instanceof ApiError) {
    const detail = [
      `HTTP ${error.httpStatus}`,
      error.bizCode ? `业务码 ${error.bizCode}` : undefined,
      error.path,
    ]
      .filter(Boolean)
      .join(" · ");
    const hint = error.bizCode === 11253 ? "（该接口仅内邀白名单机器人可用）" : "";
    return {
      message: `${detail}${error.bizMessage ? `：${error.bizMessage}` : ""}${hint}`,
      code: error.httpStatus === 401 ? "AUTH" : "API",
      details: { httpStatus: error.httpStatus, bizCode: error.bizCode, path: error.path },
    };
  }
  if (error instanceof GatewayError) {
    return {
      message: `Gateway 错误：${error.code}${error.closeCode ? `（关闭码 ${error.closeCode}）` : ""}`,
      code: "NETWORK",
      details: { cause: error.cause },
    };
  }
  if (error instanceof Error) {
    const message = error.message || String(error);
    if (/fetch failed|ECONN|ENOTFOUND|ETIMEDOUT|network|timeout/i.test(message)) {
      return { message, code: "NETWORK" };
    }
    if (/凭证|AppID|AppSecret|token|unauthorized|401/i.test(message)) {
      return { message, code: "AUTH" };
    }
    return { message, code: "GENERAL" };
  }
  return { message: String(error), code: "GENERAL" };
}

export function handleCliError(error: unknown): never {
  const { message, code, details } = classify(error);
  if (current.json) {
    printJson({
      ok: false,
      error: {
        code,
        message,
        ...details,
      },
    });
  } else {
    printError(message);
    if (current.debug && error instanceof Error && error.stack) {
      process.stderr.write(`${error.stack}\n`);
    }
  }
  process.exit(EXIT_CODES[code] ?? 1);
}

export async function runAction<T>(action: () => Promise<T>): Promise<T | undefined> {
  try {
    return await action();
  } catch (error) {
    handleCliError(error);
    return undefined;
  }
}
