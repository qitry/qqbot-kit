import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import dotenv from "dotenv";
import { createJiti } from "jiti";
import { z } from "zod";
import type { BotConfig, PluginEntry, PluginsConfig, QQBotKitConfig, ResolvedBotConfig } from "./types.js";

const webhookSchema = z.object({
  port: z.number().int().positive().optional(),
  path: z.string().optional(),
});

const reconnectSchema = z.object({
  maxAttempts: z.number().optional(),
  delays: z.array(z.number()).optional(),
});

const proxySchema = z.union([
  z.string(),
  z.object({
    http: z.string().optional(),
    https: z.string().optional(),
    all: z.string().optional(),
    noProxy: z.union([z.string(), z.array(z.string())]).optional(),
  }),
]);

export const botConfigSchema = z.object({
  alias: z.string().min(1).optional(),
  appId: z.string().min(1).optional(),
  appSecret: z.string().min(1).optional(),
  transport: z.enum(["websocket", "webhook"]).optional(),
  webhook: webhookSchema.optional(),
  intents: z.union([z.array(z.string()), z.number()]).optional(),
  markdownSupport: z.boolean().optional(),
  reconnect: reconnectSchema.optional(),
  accountId: z.string().optional(),
  sandbox: z.boolean().optional(),
  enabled: z.boolean().optional(),
  proxy: proxySchema.optional(),
});

const pluginEntrySchema = z.union([
  z.string().min(1),
  z.object({
    package: z.string().min(1),
    options: z.record(z.string(), z.unknown()).optional(),
    enabled: z.boolean().optional(),
  }),
]);

const pluginsSchema = z.object({
  entries: z.array(pluginEntrySchema).optional(),
  options: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  disabled: z.array(z.string()).optional(),
  dir: z.string().optional(),
  sandbox: z.array(z.string()).optional(),
});

const middlewareSchema = z.object({
  preset: z.enum(["minimal", "standard", "agent"]).optional(),
  use: z.array(z.any()).optional(),
  access: z.any().optional(),
  rateLimit: z.any().optional(),
  mention: z.any().optional(),
  concurrency: z.any().optional(),
});

export const configSchema = z.object({
  bots: z.union([botConfigSchema, z.array(botConfigSchema)]),
  middleware: middlewareSchema.optional(),
  commands: z
    .object({
      prefix: z.union([z.string(), z.array(z.string())]).optional(),
      dir: z.string().optional(),
      unknownCommandReply: z.union([z.boolean(), z.string()]).optional(),
    })
    .optional(),
  plugins: pluginsSchema.optional(),
  storage: z
    .object({
      driver: z.enum(["memory", "file"]).optional(),
      dir: z.string().optional(),
      fileName: z.string().optional(),
    })
    .optional(),
  logging: z
    .object({
      level: z.enum(["debug", "info", "warn", "error", "silent"]).optional(),
      format: z.enum(["pretty", "json"]).optional(),
      name: z.string().optional(),
      redact: z.array(z.string()).optional(),
    })
    .optional(),
  sandbox: z.boolean().optional(),
  dataDir: z.string().optional(),
  owners: z.array(z.string()).optional(),
  proxy: proxySchema.optional(),
  panels: z
    .object({
      autoSync: z.boolean().optional(),
      scopes: z.array(z.enum(["c2c", "group", "channel", "dm"])).optional(),
      prune: z.boolean().optional(),
    })
    .optional(),
});

export function defineConfig(config: QQBotKitConfig): QQBotKitConfig {
  return config;
}

export interface LoadedConfig {
  config: QQBotKitConfig;
  path?: string;
  root: string;
}

const CONFIG_FILES = [
  "qqbot.config.ts",
  "qqbot.config.mts",
  "qqbot.config.js",
  "qqbot.config.mjs",
  "qqbot.config.json",
];

export function findConfigFile(cwd = process.cwd()): string | undefined {
  let current = resolve(cwd);
  for (let i = 0; i < 20; i += 1) {
    for (const name of CONFIG_FILES) {
      const candidate = join(current, name);
      if (existsSync(candidate)) return candidate;
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}

export function findProjectRoot(cwd = process.cwd()): string {
  const configFile = findConfigFile(cwd);
  if (configFile) return dirname(configFile);
  return resolve(cwd);
}

export function interpolateEnv<T>(value: T): T {
  if (typeof value === "string") {
    return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_all, name: string, fallback?: string) => {
      const envValue = process.env[name];
      return envValue !== undefined ? envValue : (fallback ?? "");
    }) as T;
  }
  if (Array.isArray(value)) return value.map((item) => interpolateEnv(item)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out[key] = interpolateEnv(child);
    }
    return out as T;
  }
  return value;
}

export async function loadConfig(options: { cwd?: string; path?: string } = {}): Promise<LoadedConfig> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const file = options.path ? resolve(cwd, options.path) : findConfigFile(cwd);
  if (!file) {
    throw new Error(`未找到 qqbot.config.ts / qqbot.config.js / qqbot.config.json（从 ${cwd} 向上查找）`);
  }

  for (const dir of [cwd, dirname(file)]) {
    for (const name of [".env.local", ".env"]) {
      const envPath = join(dir, name);
      if (existsSync(envPath)) dotenv.config({ path: envPath, override: false, quiet: true });
    }
  }

  let raw: unknown;
  if (file.endsWith(".json")) {
    raw = JSON.parse(await readFile(file, "utf8"));
  } else {
    const jiti = createJiti(import.meta.url, { interopDefault: true });
    raw = await jiti.import(file, { default: true });
  }

  const interpolated = interpolateEnv(raw);
  const parsed = configSchema.safeParse(interpolated);
  if (!parsed.success) {
    throw new Error(`配置文件校验失败：${file}\n${z.prettifyError(parsed.error)}`);
  }

  const root = dirname(file);
  const config = await mergePluginsManifest(parsed.data, root);
  return { config, path: file, root };
}

export async function mergePluginsManifest(config: QQBotKitConfig, root: string): Promise<QQBotKitConfig> {
  const manifestPath = join(root, "qqbot.plugins.json");
  if (!existsSync(manifestPath)) return config;

  const raw = JSON.parse(await readFile(manifestPath, "utf8")) as {
    plugins?: PluginEntry[];
    disabled?: string[];
    options?: Record<string, Record<string, unknown>>;
  };
  if (!Array.isArray(raw.plugins)) return config;

  const plugins: PluginsConfig = {
    ...(config.plugins ?? {}),
    entries: [...(config.plugins?.entries ?? []), ...raw.plugins],
    disabled: [...(config.plugins?.disabled ?? []), ...(raw.disabled ?? [])],
    options: { ...(config.plugins?.options ?? {}), ...(raw.options ?? {}) },
  };

  return { ...config, plugins };
}

export function normalizeBots(config: QQBotKitConfig): ResolvedBotConfig[] {
  const list = Array.isArray(config.bots) ? config.bots : [config.bots];
  const envAlias = process.env.QQBOT_BOT_ALIAS;
  return list
    .filter((bot) => bot.enabled !== false)
    .map((bot, index) => {
      const configuredAlias = bot.alias ?? (index === 0 ? "default" : `bot-${index + 1}`);
      const alias = envAlias && (configuredAlias === "default" || !bot.alias) ? envAlias : configuredAlias;
      return {
        ...bot,
        alias,
        appId: bot.appId ?? process.env.QQBOT_APP_ID ?? process.env.QQ_APP_ID ?? "",
        appSecret: bot.appSecret ?? process.env.QQBOT_APP_SECRET ?? process.env.QQ_APP_SECRET ?? "",
        sandbox: bot.sandbox ?? config.sandbox ?? false,
      };
    });
}

export function resolveConfigPath(cwd: string, input?: string): string | undefined {
  if (!input) return findConfigFile(cwd);
  return isAbsolute(input) ? input : resolve(cwd, input);
}
