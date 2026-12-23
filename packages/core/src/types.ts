import type { Logger as SDKLogger } from "@tencent-connect/qqbot-nodejs";

export type LogLevel = "debug" | "info" | "warn" | "error" | "silent";

export interface Logger extends SDKLogger {
  child?(context: Record<string, unknown>): Logger;
}

export interface LoggingConfig {
  level?: LogLevel;
  format?: "pretty" | "json";
  name?: string;
  redact?: string[];
}

export type TransportKind = "websocket" | "webhook";

export interface WebhookConfig {
  port?: number;
  path?: string;
}

export interface ReconnectConfig {
  maxAttempts?: number;
  delays?: number[];
}

export interface BotConfig {
  alias?: string;
  appId?: string;
  appSecret?: string;
  transport?: TransportKind;
  webhook?: WebhookConfig;
  intents?: string[] | number;
  markdownSupport?: boolean;
  reconnect?: ReconnectConfig;
  accountId?: string;
  sandbox?: boolean;
  enabled?: boolean;
  /** Optional per-bot HTTP/WebSocket proxy; overrides top-level `proxy`. */
  proxy?: import("./proxy.js").ProxySetting;
}

export interface MiddlewareConfig {
  preset?: "minimal" | "standard" | "agent";
  /** Additional middleware, applied after the preset. */
  use?: import("./middleware.js").MiddlewareFactory[];
  access?: {
    c2c?: { mode?: "open" | "allowlist" | "disabled"; allow?: string[]; deny?: string[] };
    group?: { mode?: "open" | "allowlist" | "disabled"; allow?: string[]; deny?: string[] };
    guild?: { mode?: "open" | "allowlist" | "disabled"; allow?: string[]; deny?: string[] };
  };
  rateLimit?: {
    perSender?: { max: number; windowMs: number };
    perGroup?: { max: number; windowMs: number };
    global?: { max: number; windowMs: number };
  };
  mention?: {
    requireMentionInGroup?: boolean;
    ignoreOtherMentions?: boolean;
  };
  concurrency?: {
    strategy?: "queue" | "drop" | "abort" | "merge";
    maxProcessingMs?: number;
    maxQueue?: number;
  };
}

export interface CommandsConfig {
  prefix?: string | string[];
  dir?: string;
  unknownCommandReply?: boolean | string;
}

export interface StorageConfig {
  driver?: "memory" | "file";
  dir?: string;
  fileName?: string;
}

export type PluginEntry =
  | string
  | {
      package: string;
      options?: Record<string, unknown>;
      enabled?: boolean;
    };

export interface PluginsConfig {
  /** Inline plugin entries. `qqbot.plugins.json` is merged on top. */
  entries?: PluginEntry[];
  /** Options keyed by package name. */
  options?: Record<string, Record<string, unknown>>;
  /** Disabled package names. */
  disabled?: string[];
  /** Auto-discover local plugins from this directory. */
  dir?: string;
  /** Package names forced into the sandbox, even if the manifest does not request it. */
  sandbox?: string[];
}

export interface QQBotKitConfig {
  bots: BotConfig[] | BotConfig;
  middleware?: MiddlewareConfig;
  commands?: CommandsConfig;
  plugins?: PluginsConfig;
  storage?: StorageConfig;
  logging?: LoggingConfig;
  sandbox?: boolean;
  dataDir?: string;
  /** Sender openids treated as owners by CommandContext.isOwner. */
  owners?: string[];
  /** HTTP/WebSocket proxy; falls back to HTTPS_PROXY / HTTP_PROXY / ALL_PROXY / NO_PROXY. */
  proxy?: import("./proxy.js").ProxySetting;
  panels?: {
    autoSync?: boolean;
    scopes?: import("./panels.js").PanelScope[];
    prune?: boolean;
  };
}

export interface ResolvedBotConfig extends BotConfig {
  alias: string;
  appId: string;
  appSecret: string;
  sandbox: boolean;
}

export interface AppOptions {
  config: QQBotKitConfig;
  cwd?: string;
  logger?: Logger;
  /** Extra services registered before plugins load. */
  services?: Array<{ name: string; value: unknown }>;
}

export interface PluginManifest {
  kind?: "plugin";
  scope?: "app" | "bot";
  core?: string;
  displayName?: string;
  description?: string;
  capabilities?: string[];
  /** Run this plugin in the sandbox child process. */
  sandbox?: boolean;
  /** Hostnames the sandbox may access through the proxied fetch. */
  network?: string[];
}

export interface LoadedPlugin {
  name: string;
  version?: string;
  scope: "app" | "bot";
  path?: string;
  manifest?: PluginManifest;
  enabled: boolean;
}
