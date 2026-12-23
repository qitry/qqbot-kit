export {
  QQBot,
  MsgType,
  MediaFileType,
  ApiError,
  StreamSession,
  GatewayError,
  GatewayErrorCode,
  UploadDailyLimitExceededError,
} from "@tencent-connect/qqbot-nodejs";

export type {
  InboundMessage,
  InteractionEvent,
  InlineKeyboard,
  MessageResponse,
  ReplyTarget,
  QQBotInboundMessage,
  Middleware,
  MiddlewareContext,
  Logger as SDKLogger,
} from "@tencent-connect/qqbot-nodejs";

export {
  configSchema,
  defineConfig,
  findConfigFile,
  findProjectRoot,
  interpolateEnv,
  loadConfig,
  mergePluginsManifest,
  normalizeBots,
} from "./config.js";
export type { LoadedConfig } from "./config.js";

export {
  addBot,
  getBot,
  getConfigDir,
  getDefaultBotAlias,
  getStorePath,
  listBots,
  maskAppId,
  maskSecret,
  readStore,
  removeBot,
  resolveCredentials,
  setDefaultBot,
  storeFileMode,
  withStoreLock,
  writeStore,
} from "./credentials.js";
export type {
  CredentialSource,
  CredentialStoreData,
  ResolvedCredentials,
  StoredBot,
} from "./credentials.js";

export { Container, CORE_SERVICES, token } from "./container.js";
export type { Factory, Lifetime, Token } from "./container.js";

export { EventBus } from "./events.js";
export type { EventHandler } from "./events.js";

export { InboundDeduper } from "./dedupe.js";
export type { InboundDeduperOptions } from "./dedupe.js";

export { createLogger, noopLogger } from "./logger.js";

export { createStorage } from "./storage.js";
export type { ScopedStorage, StorageService } from "./storage.js";

export { INTENT_BITS, INTENT_NAMES, describeIntents, resolveIntents } from "./intents.js";
export type { IntentName } from "./intents.js";

export { formatTarget, parseTarget, targetLabel } from "./target.js";
export type { Target, TargetScope } from "./target.js";

export {
  CommandRegistry,
  createCommandMiddleware,
  defineCommand,
} from "./commands.js";
export type {
  CommandContext,
  CommandDefinition,
  CommandMiddlewareOptions,
  CommandResult,
  CommandScope,
  ParsedCommand,
} from "./commands.js";

export {
  PluginManager,
  createMiddlewareRegistry,
  definePlugin,
} from "./plugin.js";
export type {
  MiddlewareRegistry,
  PluginContext,
  PluginDefinition,
  PluginManagerOptions,
} from "./plugin.js";

export { createDedupeMiddleware, createMiddlewarePreset } from "./middleware.js";
export type { MiddlewareFactory, PresetRuntime } from "./middleware.js";

export { App, createApp, createAppFromConfig } from "./app.js";
export type { AppEvents, BotRuntime } from "./app.js";

export { SandboxedPlugin } from "./sandbox/host.js";
export type { SandboxedPluginOptions } from "./sandbox/host.js";

export type {
  AppOptions,
  BotConfig,
  CommandsConfig,
  LoadedPlugin,
  Logger,
  LoggingConfig,
  LogLevel,
  MiddlewareConfig,
  PluginEntry,
  PluginManifest,
  PluginsConfig,
  QQBotKitConfig,
  ResolvedBotConfig,
  StorageConfig,
  TransportKind,
  WebhookConfig,
} from "./types.js";

export const CORE_VERSION = "0.1.4";
