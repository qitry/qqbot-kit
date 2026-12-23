import Module, { createRequire, registerHooks, type ResolveHookSync } from "node:module";
import { pathToFileURL } from "node:url";
import { createJiti } from "jiti";
import type { CommandContext, CommandDefinition, CommandResult } from "../commands.js";
import { GroupApi } from "../group.js";
import type { PluginContext, PluginDefinition } from "../plugin.js";
import type { Logger } from "../types.js";

const BLOCKED_BUILTINS = new Set([
  "net",
  "http",
  "https",
  "tls",
  "dns",
  "dgram",
  "http2",
  "child_process",
  "worker_threads",
  "cluster",
  "inspector",
  // `node:module` exposes createRequire(), which lets plugin code forge a
  // framework-looking `parent.filename` and bypass the CJS exemption below.
  "module",
]);

const BLOCKED_PACKAGES = new Set([
  "ws",
  "jiti",
  "undici",
  "axios",
  "node-fetch",
  "got",
  "request",
  "superagent",
  "@tencent-connect/qqbot-nodejs",
]);

const BLOCKED_MODULES = new Set([
  ...BLOCKED_BUILTINS,
  ...[...BLOCKED_BUILTINS].map((name) => `node:${name}`),
  ...BLOCKED_PACKAGES,
]);

function normalizeBuiltin(specifier: string): string {
  return specifier.startsWith("node:") ? specifier.slice(5) : specifier;
}

function isBlockedPackage(specifier: string): boolean {
  for (const name of BLOCKED_PACKAGES) {
    if (specifier === name || specifier.startsWith(`${name}/`)) return true;
  }
  return false;
}

function isBlockedSpecifier(specifier: string): boolean {
  return (
    BLOCKED_MODULES.has(specifier) ||
    BLOCKED_BUILTINS.has(normalizeBuiltin(specifier)) ||
    isBlockedPackage(specifier)
  );
}

function isBlockedResolved(url: string): boolean {
  if (url.startsWith("node:")) return BLOCKED_BUILTINS.has(url.slice(5));
  for (const name of BLOCKED_PACKAGES) {
    if (url.includes(`/node_modules/${name}/`)) return true;
  }
  return false;
}

const FRAMEWORK_PARENTS = [
  "/node_modules/@qqbot-kit/core/",
  "/node_modules/@tencent-connect/qqbot-nodejs/",
  "/node_modules/ws/",
  "/node_modules/jiti/",
];

function isFrameworkParent(parentPath: string): boolean {
  return FRAMEWORK_PARENTS.some((part) => parentPath.includes(part));
}

const resolveHook: ResolveHookSync = (specifier, context, nextResolve) => {
  if (isFrameworkParent(context.parentURL ?? "")) {
    return nextResolve(specifier, context);
  }
  if (isBlockedSpecifier(specifier)) {
    throw new Error(`sandbox: network/process module blocked: ${specifier}`);
  }
  const resolved = nextResolve(specifier, context);
  if (isBlockedResolved(resolved.url)) {
    throw new Error(`sandbox: network/process module blocked: ${resolved.url}`);
  }
  return resolved;
};
registerHooks({ resolve: resolveHook });

const moduleAny = Module as unknown as { _load: (...args: any[]) => unknown };
const originalModuleLoad = moduleAny._load;
moduleAny._load = function (
  request: unknown,
  parent: { filename?: string } | undefined,
  ...rest: unknown[]
): unknown {
  if (
    typeof request === "string" &&
    !isFrameworkParent(parent?.filename ?? "")
  ) {
    if (isBlockedSpecifier(request)) {
      throw new Error(`sandbox: network/process module blocked: ${request}`);
    }
    // Check the resolved path too: a bare or relative specifier such as
    // "./node_modules/axios/index.js" would otherwise dodge the specifier
    // check while resolving into a blocked package.
    let resolvedFile: string | undefined;
    try {
      const resolveFilename = (Module as unknown as {
        _resolveFilename: (request: string, parent?: unknown, isMain?: boolean) => string;
      })._resolveFilename;
      resolvedFile = resolveFilename.call(Module, request, parent);
    } catch {
      resolvedFile = undefined;
    }
    if (resolvedFile && isBlockedResolved(pathToFileURL(resolvedFile).href)) {
      throw new Error(`sandbox: network/process module blocked: ${resolvedFile}`);
    }
  }
  return originalModuleLoad.call(this, request, parent, ...rest);
};

const processAny = process as unknown as {
  getBuiltinModule?: (id: string) => unknown;
};
const originalGetBuiltinModule = processAny.getBuiltinModule;
if (typeof originalGetBuiltinModule === "function") {
  processAny.getBuiltinModule = (id: string) => {
    if (BLOCKED_BUILTINS.has(normalizeBuiltin(id))) {
      throw new Error(`sandbox: network/process module blocked: ${id}`);
    }
    return originalGetBuiltinModule.call(process, id);
  };
}

interface HostMessage {
  type: string;
  id?: string;
  [key: string]: unknown;
}

interface SandboxCommandMeta {
  names: string[];
  description?: string;
  usage?: string;
  scope?: string;
  hidden?: boolean;
  cooldown?: number;
  hasAuthorize?: boolean;
}

const pending = new Map<
  string,
  { resolve: (value: unknown) => void; reject: (error: Error) => void }
>();
let sequence = 0;
let pluginName = "";
let pluginCwd = process.cwd();

if (process.env.QQBOT_SANDBOX_DEBUG) {
  const requireForDebug = createRequire(import.meta.url);
  const fs = requireForDebug("node:fs") as typeof import("node:fs");
  const originalReadFileSync = fs.readFileSync;
  (fs as unknown as { readFileSync: typeof fs.readFileSync }).readFileSync = function (
    path: Parameters<typeof fs.readFileSync>[0],
    ...args: unknown[]
  ) {
    try {
      return (originalReadFileSync as (...a: unknown[]) => unknown).call(fs, path, ...args);
    } catch (error) {
      process.stderr.write(`[sandbox] read denied: ${String(path)}\n`);
      throw error;
    }
  } as typeof fs.readFileSync;
}
let appInfo: Record<string, unknown> = { cwd: pluginCwd };
let pluginConfig: Record<string, unknown> = {};
let definition: PluginDefinition | undefined;
let applyContext: PluginContext | undefined;
let ready = false;
let shuttingDown = false;

const commandDefs = new Map<string, CommandDefinition<any, any>>();
const commandMetas: SandboxCommandMeta[] = [];
const eventHandlers = new Map<string, Set<(payload: Record<string, unknown>) => unknown>>();
const effects: Array<() => void | Promise<void>> = [];

function send(message: Record<string, unknown>): void {
  if (!process.send) return;
  try {
    process.send(message);
  } catch {
    // The host may be gone.
  }
}

function callHost<T>(type: string, payload: Record<string, unknown>): Promise<T> {
  const id = String(++sequence);
  return new Promise<T>((resolve, reject) => {
    if (!process.send) {
      reject(new Error("sandbox IPC is not available"));
      return;
    }
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
    process.send({ type, id, ...payload });
  });
}

function log(level: "debug" | "info" | "warn" | "error", message: string, meta?: Record<string, unknown>): void {
  send({ type: "log", level, message, meta });
}

const logger: Logger = {
  debug: (message, meta) => log("debug", message, meta),
  info: (message, meta) => log("info", message, meta),
  warn: (message, meta) => log("warn", message, meta),
  error: (message, meta) => log("error", message, meta),
  child: () => logger,
};

function normalizeMediaSource(source: unknown): Record<string, unknown> {
  const value = source as
    | { url?: string; buffer?: Buffer | Uint8Array; fileData?: string; localPath?: string }
    | undefined;
  if (!value) throw new Error("sandbox media source is empty");
  if (value.localPath) {
    throw new Error("sandbox: localPath is not allowed; use url or buffer");
  }
  if (value.buffer) return { bufferBase64: Buffer.from(value.buffer).toString("base64") };
  if (value.fileData) return { bufferBase64: value.fileData };
  if (value.url) return { url: value.url };
  throw new Error("sandbox: media source must be url, buffer or fileData");
}

function createBotProxy(botId?: string, botState?: string, ping?: number) {
  const call = (method: string, args: unknown[]) => callHost("bot.call", { botId, method, args });
  return {
    get connectionState() {
      return botState;
    },
    get ping() {
      return ping;
    },
    sendText: (target: unknown, content: string) => call("sendText", [target, content]),
    sendMarkdown: (target: unknown, content: string, opts?: unknown) =>
      call("sendMarkdown", [target, content, opts]),
    sendImage: (target: unknown, source: unknown, opts?: unknown) =>
      call("sendImage", [target, normalizeMediaSource(source), opts]),
    sendFile: (target: unknown, source: unknown, opts?: unknown) =>
      call("sendFile", [target, normalizeMediaSource(source), opts]),
    sendVoice: (target: unknown, source: unknown, opts?: unknown) =>
      call("sendVoice", [target, normalizeMediaSource(source), opts]),
    sendVideo: (target: unknown, source: unknown, opts?: unknown) =>
      call("sendVideo", [target, normalizeMediaSource(source), opts]),
    sendChannelMessage: (channelId: string, content: string, opts?: unknown) =>
      call("sendChannelMessage", [channelId, content, opts]),
    sendDmMessage: (guildId: string, content: string, opts?: unknown) =>
      call("sendDmMessage", [guildId, content, opts]),
    recallMessage: (target: unknown, messageId: string) => call("recallMessage", [target, messageId]),
    sendTyping: (target: unknown, durationSec?: number) => call("sendTyping", [target, durationSec]),
    acknowledgeInteraction: (id: string, code?: number, data?: unknown) =>
      call("acknowledgeInteraction", [id, code, data]),
    api: {
      get: (path: string, query?: unknown) => call("api.get", [path, query]),
      post: (path: string, body?: unknown) => call("api.post", [path, body]),
      put: (path: string, body?: unknown) => call("api.put", [path, body]),
      patch: (path: string, body?: unknown) => call("api.patch", [path, body]),
      delete: (path: string) => call("api.delete", [path]),
      getToken: () => call("api.getToken", []),
    },
    getCredentials: () => {
      throw new Error("sandbox: credentials are not exposed");
    },
    openStream: () => {
      throw new Error("sandbox: streaming is not supported");
    },
    start: () => {
      throw new Error("sandbox: bot lifecycle is managed by the host");
    },
    stop: () => {
      throw new Error("sandbox: bot lifecycle is managed by the host");
    },
  };
}

const storageProxy = {
  get: (key: string) => callHost("storage.call", { op: "get", key }),
  set: (key: string, value: unknown, ttlMs?: number) =>
    callHost("storage.call", { op: "set", key, value, ttlMs }),
  delete: (key: string) => callHost("storage.call", { op: "delete", key }),
  has: (key: string) => callHost("storage.call", { op: "has", key }),
  keys: (prefix?: string) => callHost("storage.call", { op: "keys", prefix }),
};

const commands = {
  register(def: CommandDefinition<any, any>) {
    const names = [
      ...(Array.isArray(def.name) ? def.name : [def.name]),
      ...(def.aliases ?? []),
    ]
      .map((name) => String(name).replace(/^\/+/, "").trim())
      .filter(Boolean);
    if (names.length === 0) throw new Error("sandbox command name is empty");
    for (const name of names) {
      if (commandDefs.has(name)) throw new Error(`sandbox command already registered: ${name}`);
      commandDefs.set(name, def);
    }
    commandMetas.push({
      names,
      description: def.description,
      usage: def.usage,
      scope: def.scope,
      hidden: def.hidden,
      cooldown: def.cooldown,
      hasAuthorize: typeof def.authorize === "function",
    });
    return commands;
  },
  list() {
    return [...commandDefs.values()];
  },
};

const events = {
  on(event: string, handler: (payload: Record<string, unknown>) => unknown) {
    let set = eventHandlers.get(event);
    if (!set) {
      set = new Set();
      eventHandlers.set(event, set);
      if (ready) send({ type: "subscribe", event });
    }
    set.add(handler);
    return () => events.off(event, handler);
  },
  once(event: string, handler: (payload: Record<string, unknown>) => unknown) {
    const off = events.on(event, async (payload) => {
      off();
      await handler(payload);
    });
    return off;
  },
  off(event: string, handler: (payload: Record<string, unknown>) => unknown) {
    eventHandlers.get(event)?.delete(handler);
  },
};

const context = {
  app: appInfo,
  container: new Proxy(
    {},
    {
      get() {
        throw new Error("sandbox: DI container is not available");
      },
    },
  ),
  logger,
  config: pluginConfig,
  commands,
  middleware: {
    use() {
      throw new Error("sandbox: middleware is not supported; use commands or events");
    },
    list: () => [],
  },
  events,
  storage: storageProxy,
  effect(cleanup: () => void | Promise<void>) {
    effects.push(cleanup);
  },
  provide() {
    throw new Error("sandbox: cross-plugin services are not supported");
  },
  resolve() {
    throw new Error("sandbox: cross-plugin services are not supported");
  },
} as unknown as PluginContext;

function positionalToObject(keys: string[], positional: unknown[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  keys.forEach((key, index) => {
    out[key] = positional[index];
  });
  return out;
}

function buildCommandContext(message: Record<string, unknown>, extra: Record<string, unknown>): CommandContext {
  const bot = createBotProxy(
    extra.botId as string | undefined,
    extra.botState as string | undefined,
    extra.ping as number | undefined,
  );
  const replyTarget = (extra.replyTarget ?? message.replyTarget) as CommandContext["replyTarget"];
  const scope = String(message.kind ?? "c2c") as CommandContext["scope"];
  const groupOpenid =
    (message.groupOpenid as string | undefined) ??
    (replyTarget?.scope === "group" ? replyTarget.targetId : undefined);
  const senderId = String(message.senderId ?? "");
  return {
    bot: bot as never,
    group: new GroupApi(bot as never),
    app: appInfo,
    message: message as never,
    replyTarget,
    scope,
    groupOpenid,
    senderId,
    isOwner: false,
    isGroup: scope === "group",
    isC2C: scope === "c2c",
    args: extra.args,
    options: extra.options,
    rawArgs: Array.isArray(extra.args) ? extra.args.map(String) : [],
    command: {
      name: String(extra.command ?? ""),
      args: [],
      raw: "",
    },
    state: {},
    logger,
    storage: storageProxy as never,
    reply: async (content: string) => {
      if (!replyTarget) throw new Error("sandbox command has no replyTarget");
      return (await bot.sendText(replyTarget, content)) as never;
    },
    send: async (content: string, target?: unknown) => {
      const actual = (target ?? replyTarget) as never;
      if (!actual) throw new Error("sandbox command has no target");
      return (await bot.sendText(actual, content)) as never;
    },
    stream: () => {
      throw new Error("sandbox: streaming is not supported");
    },
  } as CommandContext;
}

async function init(message: HostMessage): Promise<void> {
  pluginName = String(message.pluginName ?? "");
  pluginCwd = String(message.cwd ?? process.cwd());
  pluginConfig = (message.config ?? {}) as Record<string, unknown>;
  appInfo = { cwd: pluginCwd, ...(message.appInfo as Record<string, unknown> | undefined) };
  (context as unknown as { config: Record<string, unknown> }).config = pluginConfig;
  (context as unknown as { app: Record<string, unknown> }).app = appInfo;

  globalThis.fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    const headerSource = init?.headers ?? (input instanceof Request ? input.headers : undefined);
    const headers: Record<string, string> = {};
    new Headers(headerSource).forEach((value, key) => {
      headers[key] = value;
    });
    let bodyBase64: string | undefined;
    if (init?.body) {
      if (typeof init.body === "string") bodyBase64 = Buffer.from(init.body).toString("base64");
      else if (init.body instanceof Uint8Array) bodyBase64 = Buffer.from(init.body).toString("base64");
      else if (init.body instanceof ArrayBuffer) bodyBase64 = Buffer.from(init.body).toString("base64");
      else bodyBase64 = Buffer.from(String(init.body)).toString("base64");
    }
    const result = await callHost<{
      status: number;
      headers: Record<string, string>;
      bodyBase64: string;
    }>("net.fetch", { url, method, headers, bodyBase64 });
    return new Response(Buffer.from(result.bodyBase64, "base64"), {
      status: result.status,
      headers: result.headers,
    });
  };

  let mod: PluginDefinition | { default?: PluginDefinition };
  try {
    mod = (await import(pathToFileURL(String(message.pluginPath)).href)) as
      | PluginDefinition
      | { default?: PluginDefinition };
  } catch {
    const jiti = createJiti(import.meta.url, {
      fsCache: false,
      moduleCache: false,
      interopDefault: true,
    });
    mod = (await jiti.import(String(message.pluginPath), { default: true })) as
      | PluginDefinition
      | { default?: PluginDefinition };
  }
  definition = (mod as { default?: PluginDefinition }).default ?? (mod as PluginDefinition);
  if (!definition || typeof definition.apply !== "function") {
    throw new Error(`sandbox plugin ${pluginName} did not export a valid definePlugin object`);
  }

  await definition.apply(context, pluginConfig);
  ready = true;
  send({
    type: "ready",
    name: definition.name,
    commands: commandMetas,
    events: [...eventHandlers.keys()],
  });
}

async function handleCommand(message: HostMessage): Promise<void> {
  const id = String(message.id);
  try {
    const command = commandDefs.get(String(message.command));
    if (!command) throw new Error(`sandbox command not found: ${message.command}`);
    const extra = message as Record<string, unknown>;
    const ctx = buildCommandContext(
      (message.message ?? {}) as Record<string, unknown>,
      extra,
    );
    if (command.args) {
      const keys = Object.keys(command.args.shape);
      ctx.args = command.args.parse(
        positionalToObject(keys, Array.isArray(extra.args) ? extra.args : []),
      );
    }
    if (command.options) {
      ctx.options = command.options.parse(extra.options ?? {});
    }
    const result = (await command.run(ctx as never)) as CommandResult;
    send({ type: "response", id, ok: true, result });
  } catch (error) {
    send({
      type: "response",
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function handleAuthorize(message: HostMessage): Promise<void> {
  const id = String(message.id);
  try {
    const command = commandDefs.get(String(message.command));
    if (!command?.authorize) {
      send({ type: "response", id, ok: true, result: true });
      return;
    }
    const ctx = buildCommandContext(
      (message.message ?? {}) as Record<string, unknown>,
      message as Record<string, unknown>,
    );
    const result = await command.authorize(ctx as never);
    send({ type: "response", id, ok: true, result });
  } catch (error) {
    send({
      type: "response",
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function handleEvent(message: HostMessage): Promise<void> {
  const event = String(message.event);
  const payload = (message.payload ?? {}) as Record<string, unknown>;
  const handlers = eventHandlers.get(event);
  if (!handlers) return;
  const bot = createBotProxy(
    payload.botId as string | undefined,
    payload.botState as string | undefined,
    payload.ping as number | undefined,
  );
  for (const handler of [...handlers]) {
    try {
      if (event === "bot:message") {
        await handler({ bot, message: payload.message, replyTarget: payload.replyTarget });
      } else if (event === "bot:interaction") {
        await handler({
          bot,
          event: payload.event,
          eventId: payload.eventId,
          replyTarget: payload.replyTarget,
        });
      } else if (event === "bot:raw") {
        await handler({ bot, event: payload.event });
      } else {
        await handler({ bot, ...payload });
      }
    } catch (error) {
      log("error", `sandbox event handler failed: ${String(error)}`, { event });
    }
  }
}

async function handleLifecycle(message: HostMessage): Promise<void> {
  const id = String(message.id);
  try {
    if (message.type === "onReady") await definition?.onReady?.(context);
    else if (message.type === "onStop") await definition?.onStop?.(context);
    else if (message.type === "shutdown") {
      shuttingDown = true;
      for (const cleanup of effects.reverse()) {
        try {
          await cleanup();
        } catch (error) {
          log("error", `sandbox cleanup failed: ${String(error)}`);
        }
      }
    }
    send({ type: "response", id, ok: true });
    if (message.type === "shutdown") {
      setTimeout(() => process.exit(0), 10).unref?.();
    }
  } catch (error) {
    send({
      type: "response",
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

process.on("message", (raw) => {
  const message = raw as HostMessage;
  if (message.type === "response") {
    const pendingRequest = pending.get(String(message.id));
    if (!pendingRequest) return;
    pending.delete(String(message.id));
    if (message.ok) pendingRequest.resolve(message.result);
    else pendingRequest.reject(new Error(String(message.error ?? "host request failed")));
    return;
  }
  if (message.type === "init") {
    void init(message).catch((error: unknown) => {
      process.stderr.write(`[sandbox] init failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
      send({
        type: "init-error",
        error: error instanceof Error ? error.message : String(error),
      });
      process.exit(1);
    });
    return;
  }
  if (!ready && message.type !== "init") return;
  if (message.type === "command.run") void handleCommand(message);
  else if (message.type === "authorize") void handleAuthorize(message);
  else if (message.type === "event") void handleEvent(message);
  else if (message.type === "onReady" || message.type === "onStop" || message.type === "shutdown") {
    void handleLifecycle(message);
  }
});

process.on("uncaughtException", (error) => {
  log("error", `sandbox uncaughtException: ${error.stack ?? error.message}`);
});
process.on("unhandledRejection", (error) => {
  log("error", `sandbox unhandledRejection: ${String(error)}`);
});
process.on("disconnect", () => {
  if (!shuttingDown) process.exit(0);
});
