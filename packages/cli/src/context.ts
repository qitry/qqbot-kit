import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import dotenv from "dotenv";
import type { Command } from "commander";
import {
  QQBot,
  attachGroupApi,
  createLogger,
  findConfigFile,
  findProjectRoot,
  loadConfig,
  resolveCredentials,
  type LoadedConfig,
  type Logger,
  type QQBotKitConfig,
  type ResolvedCredentials,
} from "@qqbot-kit/core";
import { CliError, outputOptions, printWarn } from "./output.js";

export interface GlobalOptions {
  bot?: string;
  config?: string;
  cwd?: string;
  json?: boolean;
  quiet?: boolean;
  verbose?: boolean;
  debug?: boolean;
  noColor?: boolean;
  sandbox?: boolean;
  timeout?: number;
}

export function globalOptions(command: Command): GlobalOptions {
  return command.optsWithGlobals() as GlobalOptions;
}

export function resolveCwd(options: GlobalOptions): string {
  return resolve(options.cwd ?? process.cwd());
}

export function loadEnv(cwd: string): void {
  for (const name of [".env.local", ".env"]) {
    const path = join(cwd, name);
    if (existsSync(path)) dotenv.config({ path, override: false, quiet: true });
  }
}

export function cliLogger(options: GlobalOptions): Logger {
  return createLogger({
    level: options.debug ? "debug" : options.verbose ? "info" : "warn",
    format: "pretty",
  });
}

export interface BotContext {
  bot: QQBot;
  credentials: ResolvedCredentials;
  logger: Logger;
  cwd: string;
  config?: QQBotKitConfig;
  loaded?: LoadedConfig;
}

export async function createBotContext(
  command: Command,
  options: GlobalOptions,
  explicit?: { appId?: string; appSecret?: string },
): Promise<BotContext> {
  const cwd = resolveCwd(options);
  loadEnv(cwd);
  const logger = cliLogger(options);
  const credentials =
    explicit?.appId && explicit?.appSecret
      ? {
          appId: explicit.appId,
          appSecret: explicit.appSecret,
          alias: options.bot,
          sandbox: options.sandbox,
          source: "explicit" as const,
        }
      : await resolveCredentials({
          alias: options.bot,
          sandbox: options.sandbox,
        });
  const bot = new QQBot({
    appId: credentials.appId,
    appSecret: credentials.appSecret,
    accountId: credentials.alias,
    markdownSupport: false,
    logger,
    baseUrl: credentials.sandbox ? "https://sandbox.api.sgroup.qq.com" : undefined,
    tokenPrefetch: "async",
  });
  attachGroupApi(bot);
  return { bot, credentials, logger, cwd };
}

export async function loadProject(command: Command, options: GlobalOptions): Promise<LoadedConfig> {
  const cwd = resolveCwd(options);
  loadEnv(cwd);
  try {
    return await loadConfig({ cwd, path: options.config });
  } catch (error) {
    throw new CliError(error instanceof Error ? error.message : String(error), "USAGE");
  }
}

export async function readJsonFile<T>(path: string): Promise<T> {
  const absolute = resolve(path);
  try {
    return JSON.parse(await readFile(absolute, "utf8")) as T;
  } catch (error) {
    throw new CliError(`读取 JSON 失败：${absolute}\n${String(error)}`, "USAGE");
  }
}

export async function prompt(question: string, opts: { silent?: boolean; defaultValue?: string } = {}): Promise<string> {
  if (!input.isTTY) {
    throw new CliError(`非交互环境无法询问：${question}。请通过参数传入。`, "USAGE");
  }
  const rl = createInterface({ input, output });
  try {
    if (opts.silent) {
      // readline/promises has no silent mode; print a hint instead of echoing is not supported.
      // Keep this branch explicit so callers can use --app-secret-stdin for automation.
      process.stderr.write("提示：密钥输入会回显，自动化场景请使用 --app-secret-stdin。\n");
    }
    const answer = await rl.question(`${question}${opts.defaultValue ? `（默认 ${opts.defaultValue}）` : ""}: `);
    return answer.trim() || opts.defaultValue || "";
  } finally {
    rl.close();
  }
}

export async function confirm(question: string, options: GlobalOptions): Promise<boolean> {
  if (options.json || !input.isTTY) return false;
  const answer = await prompt(`${question} [y/N]`);
  return /^y(es)?$/i.test(answer);
}

export async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8").trim();
}

export interface RunOptions {
  /** Forward parent termination signals to the child. Defaults to true. */
  forwardSignals?: boolean;
  /** Time to wait after forwarding a signal before forcing SIGKILL. Defaults to 5000ms. */
  killTimeoutMs?: number;
}

function exitCodeForSignal(signal: NodeJS.Signals): number {
  const numbers: Partial<Record<NodeJS.Signals, number>> = {
    SIGHUP: 1,
    SIGINT: 2,
    SIGQUIT: 3,
    SIGKILL: 9,
    SIGTERM: 15,
  };
  return 128 + (numbers[signal] ?? 0);
}

export async function run(
  command: string,
  args: string[],
  cwd: string,
  options: RunOptions = {},
): Promise<number> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd, stdio: "inherit", shell: process.platform === "win32" });
    const forwardSignals = options.forwardSignals !== false;
    const killTimeoutMs = options.killTimeoutMs ?? 5000;
    const signalHandlers: Array<[NodeJS.Signals, () => void]> = [];
    let killTimer: NodeJS.Timeout | undefined;
    let forwarded = false;

    const killChild = () => {
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill("SIGTERM");
        } catch {
          // Child may already be gone.
        }
      }
    };
    const onParentExit = () => killChild();

    const cleanup = () => {
      for (const [signal, handler] of signalHandlers) process.off(signal, handler);
      process.off("exit", onParentExit);
      if (killTimer) clearTimeout(killTimer);
    };

    if (forwardSignals) {
      for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
        const handler = () => {
          if (forwarded) {
            // Second signal: stop waiting for a graceful child exit.
            if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
            return;
          }
          forwarded = true;
          if (child.exitCode === null && child.signalCode === null) child.kill(signal);
          killTimer = setTimeout(() => {
            if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
          }, killTimeoutMs);
          killTimer.unref?.();
        };
        signalHandlers.push([signal, handler]);
        process.on(signal, handler);
      }
      process.once("exit", onParentExit);
    }

    child.on("error", (error) => {
      cleanup();
      reject(error);
    });
    child.on("close", (code, signal) => {
      cleanup();
      if (code !== null) resolvePromise(code);
      else if (signal) resolvePromise(exitCodeForSignal(signal));
      else resolvePromise(1);
    });
  });
}

export async function capture(command: string, args: string[], cwd: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd, shell: process.platform === "win32" });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr?.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", (error) => {
      resolvePromise({ code: 127, stdout, stderr: `${stderr}${String(error)}` });
    });
    child.on("close", (code) => resolvePromise({ code: code ?? 1, stdout, stderr }));
  });
}

export async function ensureGitignore(cwd: string, entries: string[]): Promise<void> {
  const path = join(cwd, ".gitignore");
  let text = "";
  try {
    text = await readFile(path, "utf8");
  } catch {
    text = "";
  }
  const lines = new Set(text.split(/\r?\n/).filter(Boolean));
  let changed = false;
  for (const entry of entries) {
    if (!lines.has(entry)) {
      lines.add(entry);
      changed = true;
    }
  }
  if (changed) await writeFile(path, `${[...lines].join("\n")}\n`);
}

export async function writeEnvFile(cwd: string, values: Record<string, string>): Promise<string> {
  const path = join(cwd, ".env.local");
  let existing = "";
  try {
    existing = await readFile(path, "utf8");
  } catch {
    existing = "";
  }
  const map = new Map<string, string>();
  for (const line of existing.split(/\r?\n/)) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (match) map.set(match[1]!, match[2]!);
  }
  for (const [key, value] of Object.entries(values)) map.set(key, value);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${[...map.entries()].map(([key, value]) => `${key}=${value}`).join("\n")}\n`, {
    mode: 0o600,
  });
  await chmod(path, 0o600).catch(() => undefined);
  await ensureGitignore(cwd, [".env", ".env.local", ".qqbot", "node_modules", "dist"]);
  return path;
}

export function findProject(start: string): string {
  return findProjectRoot(start);
}

export function warnIfNoConfig(command: Command, options: GlobalOptions): void {
  const cwd = resolveCwd(options);
  if (!findConfigFile(cwd)) {
    printWarn(`当前目录未找到 qqbot.config.*，部分项目命令不可用（${cwd}）。`);
  }
}

export function projectPackageManager(cwd: string): "pnpm" | "npm" | "yarn" {
  if (existsSync(join(cwd, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(join(cwd, "yarn.lock"))) return "yarn";
  if (existsSync(join(cwd, "package-lock.json"))) return "npm";
  return "pnpm";
}

export function printDebug(message: string, meta?: Record<string, unknown>): void {
  if (!outputOptions().debug) return;
  process.stderr.write(`[debug] ${message}${meta ? ` ${JSON.stringify(meta)}` : ""}\n`);
}
