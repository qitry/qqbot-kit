import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { QQBot, QQBotInboundMessage } from "@tencent-connect/qqbot-nodejs";
import {
  defineCommand,
  type CommandContext,
  type CommandDefinition,
  type CommandRegistry,
  type CommandResult,
  type CommandScope,
} from "../commands.js";
import type { EventBus } from "../events.js";
import type { Logger, PluginManifest } from "../types.js";
import type { StorageService } from "../storage.js";

interface SandboxCommandMeta {
  names: string[];
  description?: string;
  usage?: string;
  scope?: CommandScope;
  hidden?: boolean;
  cooldown?: number;
  hasAuthorize?: boolean;
}

interface SandboxReady {
  commands: SandboxCommandMeta[];
  events: string[];
  name?: string;
  version?: string;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

// Sandboxed plugins only get a minimal, whitelisted environment: the host
// process may hold bot credentials or other secrets that must never reach
// untrusted plugin code through `process.env`.
const SANDBOX_ENV_KEYS = new Set([
  "PATH",
  "HOME",
  "TMPDIR",
  "TEMP",
  "TMP",
  "LANG",
  "LC_ALL",
  "TZ",
  "NODE_ENV",
  // Windows runtime basics
  "SystemRoot",
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "COMSPEC",
  "PATHEXT",
  "WINDIR",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "PROGRAMFILES",
  "COMMONPROGRAMFILES",
  // debug passthrough
  "QQBOT_SANDBOX_DEBUG",
]);

function sandboxEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of SANDBOX_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

// Nearest enclosing node_modules directory, or undefined when `start` sits
// above any node_modules. Used to cap the fs-read allowlist at the package
// boundary instead of blindly walking fixed parent levels (which, in dev
// src/ layouts, used to reach the project root).
function enclosingNodeModules(start: string): string | undefined {
  let current = resolve(start);
  for (let i = 0; i < 32; i += 1) {
    const candidate = join(current, "node_modules");
    if (existsSync(candidate)) return candidate;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
  return undefined;
}

export interface SandboxedPluginOptions {
  cwd: string;
  pluginName: string;
  pluginPath: string;
  config: Record<string, unknown>;
  manifest?: PluginManifest;
  logger: Logger;
  commands: CommandRegistry;
  events: EventBus<any>;
  storage: StorageService;
  app: unknown;
  bot?: QQBot;
}

function serializeMessage(message: QQBotInboundMessage): Record<string, unknown> {
  return {
    rawEventType: message.rawEventType,
    kind: message.kind,
    senderId: message.senderId,
    senderName: message.senderName,
    author: message.author,
    content: message.content,
    messageId: message.messageId,
    timestamp: message.timestamp,
    channelId: message.channelId,
    guildId: message.guildId,
    groupOpenid: message.groupOpenid,
    attachments: message.attachments,
    mentions: message.mentions,
    msgType: message.msgType,
  };
}

function mediaSource(source: unknown): { url?: string; buffer?: Buffer } {
  const value = source as { url?: string; bufferBase64?: string } | undefined;
  if (value?.bufferBase64) return { buffer: Buffer.from(value.bufferBase64, "base64") };
  if (value?.url) return { url: value.url };
  throw new Error("sandbox media source must be url or bufferBase64");
}

export class SandboxedPlugin {
  private readonly options: SandboxedPluginOptions;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly unsubscribers: Array<() => void> = [];
  private readonly eventSubscriptions = new Set<string>();
  private child?: ChildProcess;
  private readyResolve?: (value: SandboxReady) => void;
  private readyReject?: (error: Error) => void;
  private readonly readyPromise: Promise<SandboxReady>;
  private stopped = false;

  constructor(options: SandboxedPluginOptions) {
    this.options = options;
    this.readyPromise = new Promise<SandboxReady>((resolveReady, rejectReady) => {
      this.readyResolve = resolveReady;
      this.readyReject = rejectReady;
    });
  }

  async start(): Promise<void> {
    const runnerCandidates = [
      fileURLToPath(new URL("./sandbox/runner.js", import.meta.url)),
      fileURLToPath(new URL("../../dist/sandbox/runner.js", import.meta.url)),
      fileURLToPath(new URL("./runner.js", import.meta.url)),
    ];
    const runner = runnerCandidates.find((path) => existsSync(path));
    if (!runner) {
      throw new Error("sandbox runner not found; run `pnpm --filter @qqbot-kit/core build` first");
    }
    const allowRead = await this.collectAllowRead(runner);
    const execArgv = [
      "--permission",
      "--max-old-space-size=256",
      ...allowRead.map((path) => `--allow-fs-read=${path}`),
    ];
    if (process.env.QQBOT_SANDBOX_DEBUG) {
      process.stderr.write(`[sandbox:${this.options.pluginName}] execArgv=${JSON.stringify(execArgv)}\n`);
    }

    this.child = fork(runner, [], {
      cwd: this.options.cwd,
      env: {
        ...sandboxEnv(),
        JITI_FS_CACHE: "false",
        QQBOT_SANDBOX: "1",
      },
      execArgv,
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });

    this.child.stdout?.on("data", (chunk) => {
      this.options.logger.debug?.(`[sandbox:${this.options.pluginName}] ${String(chunk).trimEnd()}`);
    });
    this.child.stderr?.on("data", (chunk) => {
      this.options.logger.warn?.(`[sandbox:${this.options.pluginName}] ${String(chunk).trimEnd()}`);
    });
    this.child.on("message", (message) => {
      void this.handleMessage(message as Record<string, unknown>);
    });
    this.child.on("error", (error) => {
      this.options.logger.error("sandbox process error", {
        plugin: this.options.pluginName,
        error: error.message,
      });
      this.failAll(error);
    });
    this.child.on("exit", (code, signal) => {
      this.options.logger.warn?.("sandbox process exited", {
        plugin: this.options.pluginName,
        code,
        signal,
      });
      this.failAll(new Error(`sandbox exited (code=${code}, signal=${signal})`));
    });

    this.child.send({
      type: "init",
      pluginPath: this.options.pluginPath,
      pluginName: this.options.pluginName,
      config: this.options.config,
      cwd: this.options.cwd,
      network: this.options.manifest?.network ?? [],
      appInfo: { cwd: this.options.cwd },
    });

    const ready = await this.withTimeout(this.readyPromise, 15_000, "sandbox plugin did not become ready");
    this.registerCommands(ready.commands);
    this.registerEvents(ready.events);
  }

  async ready(): Promise<void> {
    await this.request("onReady", {}, 30_000);
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    for (const off of this.unsubscribers.splice(0)) off();
    try {
      await this.request("onStop", {}, 10_000);
    } catch {
      // The plugin may already be gone.
    }
    try {
      await this.request("shutdown", {}, 10_000);
    } catch {
      // Ignore shutdown failures; kill below.
    }
    const child = this.child;
    if (child && !child.killed) {
      child.kill("SIGTERM");
      const timer = setTimeout(() => {
        if (!child.killed) child.kill("SIGKILL");
      }, 2000);
      timer.unref?.();
    }
  }
  private async collectAllowRead(runner: string): Promise<string[]> {
    const paths = new Set<string>();
    const add = async (path: string): Promise<void> => {
      if (!path || dirname(path) === path) return;
      try {
        paths.add(await realpath(path));
      } catch {
        if (existsSync(path)) paths.add(resolve(path));
      }
    };
    await add(runner);
    await add(dirname(runner));
    await add(join(dirname(runner), "..", ".."));
    // pnpm store links keep core's dependencies (jiti, etc.) as siblings
    // under the store's node_modules, not inside the core package. Walk up
    // from the runner's real directory to the nearest enclosing
    // node_modules instead of blindly adding fixed parent levels: in dev
    // (src/) layouts the old fixed walk reached the project root, which
    // exposed .env / qqbot.config.ts / .qqbot/ to sandboxed plugins.
    try {
      const realRunnerDir = await realpath(dirname(runner));
      const storeModules = enclosingNodeModules(realRunnerDir);
      if (storeModules) await add(storeModules);
    } catch {
      // Fall back to the fixed levels below.
    }
    await add(join(dirname(runner), "..", "..", "node_modules"));
    await add(join(dirname(runner), "..", "..", "..", "node_modules"));
    await add(join(dirname(runner), "..", "..", "..", "..", "node_modules"));
    await add(this.options.pluginPath);
    await add(dirname(this.options.pluginPath));
    await add(join(this.options.cwd, "package.json"));
    await add(join(this.options.cwd, "tsconfig.json"));
    await add(join(this.options.cwd, "node_modules"));
    await add(join(this.options.cwd, "node_modules", this.options.pluginName));

    let pluginRoot = dirname(this.options.pluginPath);
    let packageRoot: string | undefined;
    for (let i = 0; i < 6; i += 1) {
      if (existsSync(join(pluginRoot, "package.json"))) {
        packageRoot = pluginRoot;
        break;
      }
      const parent = dirname(pluginRoot);
      if (parent === pluginRoot) break;
      pluginRoot = parent;
    }
    if (packageRoot) {
      await add(packageRoot);
      await add(join(packageRoot, "node_modules"));
      await add(join(packageRoot, "node_modules", "@qqbot-kit", "core"));
      await add(join(packageRoot, "node_modules", "@tencent-connect", "qqbot-nodejs"));
    } else {
      await add(dirname(this.options.pluginPath));
    }

    let current = dirname(this.options.pluginPath);
    for (let i = 0; i < 6; i += 1) {
      await add(join(current, "node_modules"));
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
    return [...paths];
  }

  private registerCommands(metas: SandboxCommandMeta[]): void {
    for (const meta of metas) {
      const names = meta.names.filter(Boolean);
      if (names.length === 0) continue;
      const definition = defineCommand({
        name: names[0]!,
        aliases: names.slice(1),
        description: meta.description,
        usage: meta.usage,
        scope: meta.scope ?? "all",
        hidden: meta.hidden,
        cooldown: meta.cooldown,
        authorize: meta.hasAuthorize
          ? (ctx) => this.authorize(names[0]!, ctx)
          : undefined,
        run: (ctx) => this.runCommand(names[0]!, ctx),
      }) as CommandDefinition<any, any>;
      this.options.commands.register(definition);
    }
  }

  private registerEvents(events: string[]): void {
    for (const event of events) this.registerEvent(event);
  }

  private registerEvent(event: string): void {
    if (this.eventSubscriptions.has(event)) return;
    this.eventSubscriptions.add(event);
    const off = this.options.events.on(event as never, (payload) => this.sendEvent(event, payload));
    this.unsubscribers.push(off);
  }

  private async runCommand(name: string, ctx: CommandContext): Promise<CommandResult> {
    return this.request<CommandResult>(
      "command.run",
      {
        command: name,
        message: serializeMessage(ctx.message),
        args: ctx.args,
        options: ctx.options,
        replyTarget: ctx.replyTarget,
        botId: ctx.bot.accountId,
        botState: ctx.bot.connectionState,
        ping: ctx.bot.ping,
      },
      60_000,
    );
  }

  private async authorize(name: string, ctx: CommandContext): Promise<boolean | string> {
    return this.request<boolean | string>(
      "authorize",
      {
        command: name,
        message: serializeMessage(ctx.message),
        botId: ctx.bot.accountId,
        botState: ctx.bot.connectionState,
        ping: ctx.bot.ping,
      },
      10_000,
    );
  }

  private async sendEvent(event: string, payload: Record<string, unknown>): Promise<void> {
    const bot = payload.bot as QQBot | undefined;
    const botId = bot?.accountId;
    let data: Record<string, unknown> = { botId };
    if (event === "bot:message") {
      data = {
        botId,
        message: serializeMessage(payload.message as QQBotInboundMessage),
        replyTarget: (payload.message as QQBotInboundMessage).replyTarget,
        botState: bot?.connectionState,
        ping: bot?.ping,
      };
    } else if (event === "bot:interaction") {
      const ctx = payload.ctx as { eventId?: string; replyTarget?: unknown } | undefined;
      data = {
        botId,
        event: payload.event,
        eventId: ctx?.eventId,
        replyTarget: ctx?.replyTarget,
        botState: bot?.connectionState,
        ping: bot?.ping,
      };
    } else if (event === "bot:raw") {
      data = { botId, event: payload.event };
    }
    this.send({ type: "event", event, payload: data });
  }

  private async handleMessage(message: Record<string, unknown>): Promise<void> {
    const type = String(message.type ?? "");
    if (type === "ready") {
      this.readyResolve?.(message as unknown as SandboxReady);
      return;
    }
    if (type === "init-error") {
      this.readyReject?.(new Error(String(message.error ?? "sandbox init failed")));
      return;
    }
    if (type === "response") {
      const pending = this.pending.get(String(message.id));
      if (!pending) return;
      this.pending.delete(String(message.id));
      clearTimeout(pending.timer);
      if (message.ok) pending.resolve(message.result);
      else pending.reject(new Error(String(message.error ?? "sandbox request failed")));
      return;
    }
    if (type === "bot.call") {
      await this.handleBotCall(message);
      return;
    }
    if (type === "storage.call") {
      await this.handleStorageCall(message);
      return;
    }
    if (type === "log") {
      const level = String(message.level ?? "info");
      const logger = this.options.logger;
      const text = `[sandbox:${this.options.pluginName}] ${String(message.message ?? "")}`;
      if (level === "error") logger.error(text, message.meta as Record<string, unknown> | undefined);
      else if (level === "warn") logger.warn?.(text, message.meta as Record<string, unknown> | undefined);
      else if (level === "debug") logger.debug?.(text, message.meta as Record<string, unknown> | undefined);
      else logger.info(text, message.meta as Record<string, unknown> | undefined);
      return;
    }
    if (type === "net.fetch") {
      await this.handleNetFetch(message);
      return;
    }
    if (type === "subscribe") {
      this.registerEvent(String(message.event));
    }
  }

  private async handleBotCall(message: Record<string, unknown>): Promise<void> {
    const id = String(message.id);
    try {
      const bot = this.getBot(message.botId as string | undefined);
      const method = String(message.method);
      const args = (message.args ?? []) as unknown[];
      let result: unknown;
      switch (method) {
        case "sendText":
          result = await bot.sendText(args[0] as never, String(args[1]));
          break;
        case "sendMarkdown":
          result = await bot.sendMarkdown(args[0] as never, String(args[1]), args[2] as never);
          break;
        case "sendImage":
          result = await bot.sendImage(args[0] as never, mediaSource(args[1]), args[2] as never);
          break;
        case "sendFile":
          result = await bot.sendFile(args[0] as never, mediaSource(args[1]), args[2] as never);
          break;
        case "sendVoice":
          result = await bot.sendVoice(args[0] as never, mediaSource(args[1]), args[2] as never);
          break;
        case "sendVideo":
          result = await bot.sendVideo(args[0] as never, mediaSource(args[1]), args[2] as never);
          break;
        case "sendChannelMessage":
          result = await bot.sendChannelMessage(String(args[0]), String(args[1]), args[2] as never);
          break;
        case "sendDmMessage":
          result = await bot.sendDmMessage(String(args[0]), String(args[1]), args[2] as never);
          break;
        case "recallMessage":
          result = await bot.recallMessage(args[0] as never, String(args[1]));
          break;
        case "sendTyping":
          result = await bot.sendTyping(args[0] as never, args[1] as number | undefined);
          break;
        case "acknowledgeInteraction":
          result = await bot.acknowledgeInteraction(String(args[0]), args[1] as number | undefined, args[2] as Record<string, unknown> | undefined);
          break;
        case "api.get":
          result = await bot.api.get(String(args[0]), args[1] as Record<string, string | number | boolean> | undefined);
          break;
        case "api.post":
          result = await bot.api.post(String(args[0]), args[1]);
          break;
        case "api.put":
          result = await bot.api.put(String(args[0]), args[1]);
          break;
        case "api.patch":
          result = await bot.api.patch(String(args[0]), args[1]);
          break;
        case "api.delete":
          result = await bot.api.delete(String(args[0]));
          break;
        // NOTE: intentionally no "api.getToken" (and no getCredentials) case
        // here. The child-side bot proxy rejects these methods, but the IPC
        // channel is the real trust boundary: sandboxed code can send raw
        // messages, so capability restrictions must be enforced host-side.
        case "getState":
          result = { connectionState: bot.connectionState, ping: bot.ping };
          break;
        default:
          throw new Error(`unsupported sandbox bot method: ${method}`);
      }
      this.respond(id, true, result);
    } catch (error) {
      this.respond(id, false, undefined, error instanceof Error ? error.message : String(error));
    }
  }

  private async handleStorageCall(message: Record<string, unknown>): Promise<void> {
    const id = String(message.id);
    try {
      const storage = this.options.storage.scope(this.options.pluginName);
      const op = String(message.op);
      let result: unknown;
      if (op === "get") result = await storage.get(String(message.key));
      else if (op === "set") await storage.set(String(message.key), message.value, message.ttlMs as number | undefined);
      else if (op === "delete") result = await storage.delete(String(message.key));
      else if (op === "has") result = await storage.has(String(message.key));
      else if (op === "keys") result = await storage.keys(message.prefix as string | undefined);
      else throw new Error(`unsupported sandbox storage op: ${op}`);
      this.respond(id, true, result);
    } catch (error) {
      this.respond(id, false, undefined, error instanceof Error ? error.message : String(error));
    }
  }

  private async handleNetFetch(message: Record<string, unknown>): Promise<void> {
    const id = String(message.id);
    try {
      const allowed = this.options.manifest?.network ?? [];
      if (allowed.length === 0) throw new Error("sandbox network is disabled (declare qqbot.network)");
      let url = new URL(String(message.url));
      let method = String(message.method ?? "GET");
      let headers = message.headers as Record<string, string> | undefined;
      let body: Buffer | undefined = message.bodyBase64
        ? Buffer.from(String(message.bodyBase64), "base64")
        : undefined;
      let response!: Response;
      let redirects = 0;
      for (;;) {
        if (url.protocol !== "http:" && url.protocol !== "https:") {
          throw new Error(`sandbox fetch protocol denied: ${url.protocol}`);
        }
        // Re-validate every hop: fetch follows redirects itself, and the
        // redirect target would otherwise bypass the hostname allowlist
        // (classic SSRF pivot into internal/metadata endpoints).
        const hostAllowed = allowed.some(
          (host) => host === "*" || url.hostname === host || url.hostname.endsWith(`.${host}`),
        );
        if (!hostAllowed) throw new Error(`sandbox network denied: ${url.hostname}`);
        response = await fetch(url, {
          method,
          headers,
          body,
          redirect: "manual",
          signal: AbortSignal.timeout(15_000),
        });
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location");
          if (!location) break;
          if (++redirects > 5) throw new Error("sandbox fetch: too many redirects");
          url = new URL(location, url);
          // Redirects re-validate the URL above; drop the body on change of
          // method semantics (307/308 keep it, others become GET).
          if (response.status !== 307 && response.status !== 308 && (method === "POST" || method === "PUT" || method === "PATCH")) {
            method = "GET";
            body = undefined;
          }
          continue;
        }
        break;
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > 30 * 1024 * 1024) throw new Error("sandbox fetch response exceeds 30 MB");
      const responseHeaders: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        responseHeaders[key] = value;
      });
      this.respond(id, true, {
        status: response.status,
        headers: responseHeaders,
        bodyBase64: buffer.toString("base64"),
      });
    } catch (error) {
      this.respond(id, false, undefined, error instanceof Error ? error.message : String(error));
    }
  }

  private getBot(botId?: string): QQBot {
    if (this.options.bot) return this.options.bot;
    const app = this.options.app as {
      bots?: Array<{ config?: { alias?: string }; bot: QQBot }>;
    };
    const bots = app.bots ?? [];
    if (bots.length === 0) throw new Error("sandbox has no available bot");
    if (botId) {
      const found = bots.find((item) => item.bot.accountId === botId || item.config?.alias === botId);
      if (found) return found.bot;
    }
    return bots[0]!.bot;
  }

  private send(message: Record<string, unknown>): void {
    if (!this.child?.connected) return;
    this.child.send(message);
  }

  private respond(id: string, ok: boolean, result?: unknown, error?: string): void {
    this.send({ type: "response", id, ok, result, error });
  }

  private request<T>(type: string, payload: Record<string, unknown>, timeoutMs: number): Promise<T> {
    const id = randomUUID();
    return new Promise<T>((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectPromise(new Error(`sandbox request timeout: ${type}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => resolvePromise(value as T),
        reject: rejectPromise,
        timer,
      });
      if (!this.child?.connected) {
        this.pending.delete(id);
        clearTimeout(timer);
        rejectPromise(new Error("sandbox process is not connected"));
        return;
      }
      this.child.send({ type, id, ...payload });
    });
  }

  private failAll(error: Error): void {
    this.readyReject?.(error);
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  private withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
    return new Promise<T>((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => rejectPromise(new Error(message)), timeoutMs);
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolvePromise(value);
        },
        (error) => {
          clearTimeout(timer);
          rejectPromise(error);
        },
      );
    });
  }
}
