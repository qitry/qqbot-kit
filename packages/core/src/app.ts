import {
  QQBot,
  type InboundMessage,
  type InteractionEvent,
  type Middleware,
  type MiddlewareContext,
  type QQBotInboundMessage,
  type RawEventContext,
} from "@tencent-connect/qqbot-nodejs";
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { createJiti } from "jiti";
import { CommandRegistry, createCommandMiddleware, type CommandDefinition } from "./commands.js";
import { loadConfig, normalizeBots, type LoadedConfig } from "./config.js";
import { Container, CORE_SERVICES, token } from "./container.js";
import { resolveCredentials } from "./credentials.js";
import { InboundDeduper } from "./dedupe.js";
import { EventBus } from "./events.js";
import { attachGroupApi, type GroupApi } from "./group.js";
import { resolveIntents } from "./intents.js";
import { parseInteraction, type ParsedInteraction } from "./interaction.js";
import { createLogger } from "./logger.js";
import { createDedupeMiddleware, createMiddlewarePreset } from "./middleware.js";
import { PanelSyncer, type PanelSyncOptions, type PanelSyncResult } from "./panels.js";
import { PluginManager, createMiddlewareRegistry, type MiddlewareRegistry } from "./plugin.js";
import { applyProxy, resolveProxyConfig, type ProxyHandle } from "./proxy.js";
import { createStorage, type StorageService } from "./storage.js";
import type {
  AppOptions,
  LoadedPlugin,
  Logger,
  QQBotKitConfig,
  ResolvedBotConfig,
} from "./types.js";

const VERSION = "0.1.5";

export interface BotRuntime {
  config: ResolvedBotConfig;
  bot: QQBot;
  group: GroupApi;
  container: Container;
  plugins: PluginManager;
  ready: boolean;
}

export interface AppEvents extends Record<string, unknown> {
  "app:ready": { app: App };
  "app:stop": { app: App };
  "app:error": { app: App; error: Error };
  "bot:ready": { app: App; bot: QQBot; config: ResolvedBotConfig; data: unknown };
  "bot:resumed": { app: App; bot: QQBot; config: ResolvedBotConfig; data: unknown };
  "bot:disconnected": { app: App; bot: QQBot; config: ResolvedBotConfig; event: unknown };
  "bot:error": { app: App; bot: QQBot; config: ResolvedBotConfig; error: Error };
  "bot:message": {
    app: App;
    bot: QQBot;
    config: ResolvedBotConfig;
    message: QQBotInboundMessage;
    ctx: MiddlewareContext;
  };
  "bot:interaction": {
    app: App;
    bot: QQBot;
    config: ResolvedBotConfig;
    event: InteractionEvent;
    interaction: ParsedInteraction;
    ctx: unknown;
  };
  "bot:raw": {
    app: App;
    bot: QQBot;
    config: ResolvedBotConfig;
    event: RawEventContext;
  };
  "plugin:loaded": { app: App; plugin: LoadedPlugin };
}

export class App {
  readonly config: QQBotKitConfig;
  readonly cwd: string;
  readonly logger: Logger;
  readonly container: Container;
  readonly events: EventBus<AppEvents>;
  readonly commands: CommandRegistry;
  readonly storage: StorageService;
  readonly middleware: MiddlewareRegistry;
  readonly bots: BotRuntime[] = [];
  readonly plugins: PluginManager;
  readonly loadedPlugins: LoadedPlugin[] = [];

  private started = false;
  private stopping = false;
  private proxyHandle?: ProxyHandle;
  private readonly stopPromises: Promise<void>[] = [];
  private readonly readyResolvers: Array<() => void> = [];
  private readonly readyPromise: Promise<void>;
  private resolveReady!: () => void;

  constructor(options: AppOptions) {
    this.config = options.config;
    this.cwd = options.cwd ?? process.cwd();
    this.logger = options.logger ?? createLogger(this.config.logging);
    this.events = new EventBus<AppEvents>();
    this.container = new Container();
    this.commands = new CommandRegistry();
    this.storage = createStorage(this.config.storage, this.cwd);
    this.middleware = createMiddlewareRegistry();

    this.readyPromise = new Promise<void>((resolve) => {
      this.resolveReady = resolve;
    });

    this.registerCoreServices(options.services);

    this.plugins = new PluginManager({
      cwd: this.cwd,
      container: this.container,
      logger: this.logger,
      commands: this.commands,
      events: this.events,
      storage: this.storage,
      middleware: this.middleware,
      config: this.config,
      app: this,
      coreVersion: VERSION,
      scope: "app",
    });
  }

  private async loadCommands(dir: string): Promise<void> {
    if (!existsSync(dir)) return;
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        await this.loadCommands(path);
        continue;
      }
      if (!/\.(ts|js|mts|mjs)$/.test(entry.name) || entry.name.endsWith(".d.ts")) continue;
      try {
        const jiti = createJiti(import.meta.url, { interopDefault: true });
        const mod = await jiti.import(path, { default: true });
        const definitions = Array.isArray(mod) ? mod : [mod];
        for (const definition of definitions) {
          if (
            definition &&
            typeof definition === "object" &&
            "name" in definition &&
            "run" in definition &&
            typeof (definition as { run?: unknown }).run === "function"
          ) {
            this.commands.register(definition as CommandDefinition<any, any>);
          }
        }
      } catch (error) {
        this.logger.error("command load failed", {
          path,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  private registerCoreServices(extra?: Array<{ name: string; value: unknown }>): void {
    const values: Array<[string, unknown]> = [
      ["app", this],
      ["logger", this.logger],
      ["config", this.config],
      ["events", this.events],
      ["commands", this.commands],
      ["storage", this.storage],
      ["container", this.container],
    ];
    for (const [name, value] of values) {
      this.container.value(token(name), value);
    }
    this.container.value(CORE_SERVICES.app, this);
    this.container.value(CORE_SERVICES.logger, this.logger);
    this.container.value(CORE_SERVICES.config, this.config);
    this.container.value(CORE_SERVICES.events, this.events);
    this.container.value(CORE_SERVICES.commands, this.commands);
    this.container.value(CORE_SERVICES.storage, this.storage);
    this.container.value(CORE_SERVICES.container, this.container);
    for (const item of extra ?? []) this.container.value(token(item.name), item.value);
  }

  async init(): Promise<this> {
    await this.plugins.load(this.config.plugins?.entries ?? []);
    this.loadedPlugins.push(...this.plugins.list);
    for (const plugin of this.plugins.list) {
      await this.events.emit("plugin:loaded", { app: this, plugin });
    }

    await this.loadCommands(join(this.cwd, this.config.commands?.dir ?? "src/commands"));

    const bots = normalizeBots(this.config);
    if (bots.length === 0) throw new Error("配置中没有启用的机器人");

    const proxySetting = this.config.proxy ?? bots.find((bot) => bot.proxy)?.proxy;
    const proxyConfig = resolveProxyConfig(proxySetting);
    if (proxyConfig) this.proxyHandle = applyProxy(proxyConfig);

    for (const config of bots) {
      if ((config.transport ?? "websocket") === "webhook") {
        throw new Error("Webhook 模式暂时不支持，请使用 WebSocket。");
      }
      const credentials = await resolveCredentials({
        alias: config.alias,
        appId: config.appId || undefined,
        appSecret: config.appSecret || undefined,
        sandbox: config.sandbox,
      });

      const botContainer = this.container.createScope();
      const botLogger = this.logger.child?.({ bot: credentials.alias ?? config.alias }) ?? this.logger;
      const bot = new QQBot({
        appId: credentials.appId,
        appSecret: credentials.appSecret,
        accountId: config.accountId ?? credentials.alias ?? config.alias,
        markdownSupport: config.markdownSupport ?? false,
        logger: botLogger,
        transport: config.transport ?? "websocket",
        webhook: config.webhook,
        intents: resolveIntents(config.intents),
        reconnect: config.reconnect,
        baseUrl: credentials.sandbox ? "https://sandbox.api.sgroup.qq.com" : undefined,
        sessionPersistence: this.storage.sessionPersistence(config.accountId ?? credentials.alias ?? config.alias),
      });
      attachGroupApi(bot);

      const resolvedConfig: ResolvedBotConfig = {
        ...config,
        alias: config.alias,
        appId: credentials.appId,
        appSecret: credentials.appSecret,
        sandbox: credentials.sandbox ?? config.sandbox,
      };

      const runtime: BotRuntime = {
        config: resolvedConfig,
        bot,
        group: bot.group,
        container: botContainer,
        plugins: new PluginManager({
          cwd: this.cwd,
          container: botContainer,
          logger: botLogger,
          commands: this.commands,
          events: this.events,
          storage: this.storage,
          middleware: this.middleware,
          config: this.config,
          app: this,
          coreVersion: VERSION,
          scope: "bot",
          bot,
        }),
        ready: false,
      };

      const dedupe = new InboundDeduper();
      this.applyMiddleware(runtime, dedupe);
      this.wireEvents(runtime, dedupe);
      await runtime.plugins.load(this.config.plugins?.entries ?? []);
      this.loadedPlugins.push(...runtime.plugins.list);
      this.bots.push(runtime);
    }

    if (this.bots.length === 0) this.resolveReady();
    return this;
  }

  private applyMiddleware(runtime: BotRuntime, dedupe: InboundDeduper): void {
    runtime.bot.use(createDedupeMiddleware(dedupe, this.logger));
    const preset = createMiddlewarePreset(this.config.middleware, {
      bot: runtime.bot,
      app: this,
      logger: this.logger,
      storage: this.storage.scope(runtime.config.alias),
    });
    for (const middleware of preset) runtime.bot.use(middleware);
    for (const middleware of this.middleware.list()) runtime.bot.use(middleware);
    runtime.bot.use(
      createCommandMiddleware(this.commands, {
        bot: runtime.bot,
        app: this,
        logger: this.logger,
        storage: this.storage.scope(runtime.config.alias),
        services: runtime.container,
        prefixes: normalizePrefixes(this.config.commands?.prefix),
        unknownCommandReply: this.config.commands?.unknownCommandReply ?? false,
        owners: this.config.owners ?? [],
      }),
    );
  }

  private wireEvents(runtime: BotRuntime, dedupe: InboundDeduper): void {
    const { bot, config } = runtime;
    const markReady = () => {
      if (runtime.ready) return;
      runtime.ready = true;
      if (this.bots.every((item) => item.ready)) this.resolveReady();
    };

    bot.on("ready", (data) => {
      markReady();
      void this.events.emit("bot:ready", { app: this, bot, config, data });
    });
    bot.on("resumed", (data) => {
      markReady();
      void this.events.emit("bot:resumed", { app: this, bot, config, data });
    });
    bot.on("connection", (state) => {
      if (state === "connected") markReady();
    });
    bot.on("disconnected", (event) => {
      runtime.ready = false;
      void this.events.emit("bot:disconnected", { app: this, bot, config, event });
    });
    bot.on("error", (error) => {
      void this.events.emit("bot:error", { app: this, bot, config, error });
    });
    bot.on("message", (ctx, message) => {
      // The dedupe middleware normally handles this before any command or
      // plugin runs; keep a fallback for direct emit paths.
      if (!ctx.state?.__qqbotDeduped) {
        const id = message.messageId ?? message.replyTarget?.msgId;
        if (id && !dedupe.accept(`message:${id}`)) {
          this.logger.debug?.("duplicate message dropped", { bot: config.alias, messageId: id });
          return;
        }
      }
      void this.events.emit("bot:message", { app: this, bot, config, message, ctx });
    });
    bot.on("interaction", (ctx, event) => {
      const id = (ctx as { eventId?: string } | undefined)?.eventId ?? (event as { id?: string } | undefined)?.id;
      if (id && !dedupe.accept(`interaction:${id}`)) {
        this.logger.debug?.("duplicate interaction dropped", { bot: config.alias, eventId: id });
        return;
      }
      void this.events.emit("bot:interaction", {
        app: this,
        bot,
        config,
        event,
        interaction: parseInteraction(event),
        ctx,
      });
    });
    bot.on("rawEvent", (event) => {
      if (event.eventId && !dedupe.accept(`raw:${event.eventId}`)) {
        this.logger.debug?.("duplicate raw event dropped", { bot: config.alias, eventId: event.eventId });
        return;
      }
      void this.events.emit("bot:raw", { app: this, bot, config, event });
    });
  }

  async start(options: { timeoutMs?: number; waitForReady?: boolean } = {}): Promise<this> {
    if (this.started) return this;
    this.started = true;
    const timeoutMs = options.timeoutMs ?? 30_000;
    const waitForReady = options.waitForReady ?? true;

    const failures: Array<Promise<never>> = [];
    for (const runtime of this.bots) {
      const promise = runtime.bot
        .start()
        .catch((error: unknown) => {
          this.logger.error("bot start failed", {
            bot: runtime.config.alias,
            error: error instanceof Error ? error.message : String(error),
          });
          throw error;
        })
        .finally(() => {
          runtime.ready = false;
        });
      this.stopPromises.push(promise);
      failures.push(promise.then(() => new Promise<never>(() => undefined)));
    }

    if (waitForReady) {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`等待机器人连接超时（${timeoutMs}ms）。请检查凭证、网络、IP 白名单与 intents 权限。`));
        }, timeoutMs);
      });
      try {
        await Promise.race([this.readyPromise, timeout, ...failures]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    await this.plugins.ready();
    for (const runtime of this.bots) await runtime.plugins.ready();
    if (this.config.panels?.autoSync) {
      try {
        await this.syncPanels({
          scopes: this.config.panels.scopes,
          prune: this.config.panels.prune,
        });
      } catch (error) {
        this.logger.error("panel sync failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    await this.events.emit("app:ready", { app: this });
    return this;
  }

  async wait(): Promise<void> {
    await Promise.allSettled(this.stopPromises);
  }

  async stop(): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    for (const runtime of this.bots) {
      try {
        runtime.bot.stop();
        // Graceful shutdown ends this session explicitly; the next start will
        // IDENTIFY a fresh session instead of RESUMEing a stale server-side one.
        if (this.started) this.storage.sessionPersistence(runtime.bot.accountId).clear();
      } catch (error) {
        this.logger.error("bot stop failed", { bot: runtime.config.alias, error: String(error) });
      }
    }
    for (const runtime of this.bots) await runtime.plugins.stop();
    await this.plugins.stop();
    await this.storage.flush();
    this.proxyHandle?.dispose();
    this.proxyHandle = undefined;
    await this.events.emit("app:stop", { app: this });
    this.started = false;
    this.stopping = false;
  }

  async syncPanels(options: PanelSyncOptions = {}): Promise<PanelSyncResult[]> {
    const syncer = new PanelSyncer({
      commands: this.commands,
      storage: this.storage.scope("__panels"),
      logger: this.logger,
    });
    const results: PanelSyncResult[] = [];
    for (const runtime of this.bots) {
      if (options.bot && runtime.config.alias !== options.bot) continue;
      results.push(...(await syncer.syncBot(runtime.bot, runtime.config.alias, options)));
    }
    return results;
  }

  use(middleware: Middleware): this {
    this.middleware.use(middleware);
    for (const runtime of this.bots) runtime.bot.use(middleware);
    return this;
  }

  command(definition: CommandDefinition<any, any>): this {
    this.commands.register(definition);
    return this;
  }

  getBot(alias?: string): BotRuntime | undefined {
    if (!alias) return this.bots[0];
    return this.bots.find((runtime) => runtime.config.alias === alias);
  }
}

function normalizePrefixes(input?: string | string[]): string[] {
  if (!input) return ["/"];
  return Array.isArray(input) ? input : [input];
}

export async function createApp(options: AppOptions): Promise<App> {
  const app = new App(options);
  await app.init();
  return app;
}

export async function createAppFromConfig(options: {
  cwd?: string;
  path?: string;
  logger?: Logger;
} = {}): Promise<{ app: App; loaded: LoadedConfig }> {
  const loaded = await loadConfig({ cwd: options.cwd, path: options.path });
  const app = await createApp({ config: loaded.config, cwd: loaded.root, logger: options.logger });
  return { app, loaded };
}

export function resolveConfigRoot(configPath: string): string {
  return join(configPath, "..");
}
