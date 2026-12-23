import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createJiti } from "jiti";
import semver from "semver";
import { z } from "zod";
import type { QQBot, Middleware } from "@tencent-connect/qqbot-nodejs";
import type { Container } from "./container.js";
import { token } from "./container.js";
import type { EventBus } from "./events.js";
import type { CommandRegistry } from "./commands.js";
import type { ScopedStorage, StorageService } from "./storage.js";
import type { LoadedPlugin, Logger, PluginEntry, PluginManifest, QQBotKitConfig } from "./types.js";
import { SandboxedPlugin } from "./sandbox/host.js";

export interface MiddlewareRegistry {
  use(middleware: Middleware): void;
  list(): Middleware[];
}

export interface PluginContext {
  app: unknown;
  bot?: QQBot;
  group?: import("./group.js").GroupApi;
  container: Container;
  logger: Logger;
  config: Record<string, unknown>;
  commands: CommandRegistry;
  middleware: MiddlewareRegistry;
  events: EventBus<any>;
  storage: ScopedStorage;
  effect(cleanup: () => void | Promise<void>): void;
  provide(name: string, value: unknown): void;
  resolve<T = unknown>(name: string): Promise<T>;
}

export interface PluginDefinition {
  name: string;
  inject?: string[];
  provide?: string[];
  dependencies?: string[];
  configSchema?: z.ZodTypeAny;
  apply: (ctx: PluginContext, config: Record<string, unknown>) => void | Promise<void>;
  onReady?: (ctx: PluginContext) => void | Promise<void>;
  onStop?: (ctx: PluginContext) => void | Promise<void>;
}

export function definePlugin(definition: PluginDefinition): PluginDefinition {
  return definition;
}

interface ResolvedPlugin {
  name: string;
  packageName?: string;
  version?: string;
  path?: string;
  manifest?: PluginManifest;
  definition: PluginDefinition;
  config: Record<string, unknown>;
  scope: "app" | "bot";
  cleanup: Array<() => void | Promise<void>>;
  context?: PluginContext;
  sandbox?: SandboxedPlugin;
}

export interface PluginManagerOptions {
  cwd: string;
  container: Container;
  logger: Logger;
  commands: CommandRegistry;
  events: EventBus<any>;
  storage: StorageService;
  middleware: MiddlewareRegistry;
  config: QQBotKitConfig;
  app: unknown;
  coreVersion: string;
  bot?: QQBot;
  scope?: "app" | "bot";
}

function splitPackageSpec(spec: string): { name: string; range?: string } {
  if (spec.startsWith("@")) {
    const at = spec.indexOf("@", 1);
    if (at > 0) return { name: spec.slice(0, at), range: spec.slice(at + 1) };
    return { name: spec };
  }
  const at = spec.indexOf("@");
  if (at > 0) return { name: spec.slice(0, at), range: spec.slice(at + 1) };
  return { name: spec };
}

function isLocalSpec(spec: string): boolean {
  return spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("file:");
}

function packageNameFromSpec(spec: string): string {
  return splitPackageSpec(spec).name;
}

async function findPackageJson(start: string): Promise<string | undefined> {
  let current = start;
  for (let i = 0; i < 12; i += 1) {
    const candidate = join(current, "package.json");
    if (existsSync(candidate)) return candidate;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}

async function resolvePluginEntry(entry: PluginEntry, cwd: string): Promise<{
  name: string;
  packageName: string;
  version?: string;
  path: string;
  manifest?: PluginManifest;
  options: Record<string, unknown>;
  enabled: boolean;
}> {
  const normalized = typeof entry === "string" ? { package: entry } : entry;
  const spec = normalized.package;
  const options = normalized.options ?? {};
  const enabled = normalized.enabled !== false;
  const packageName = packageNameFromSpec(spec);

  let resolvedPath: string;
  let packageJsonPath: string | undefined;

  if (isLocalSpec(spec)) {
    const local = spec.startsWith("file:") ? spec.slice("file:".length) : spec;
    const absolute = isAbsolute(local) ? local : resolve(cwd, local);
    const localStat = existsSync(absolute) ? await stat(absolute) : undefined;
    if (localStat?.isDirectory()) {
      const pkg = join(absolute, "package.json");
      if (existsSync(pkg)) {
        packageJsonPath = pkg;
        const pkgData = JSON.parse(await readFile(pkg, "utf8")) as { main?: string; module?: string; exports?: unknown };
        const main = typeof pkgData.exports === "string" ? pkgData.exports : pkgData.main ?? pkgData.module;
        resolvedPath = main ? resolve(absolute, main) : join(absolute, "index.ts");
      } else {
        resolvedPath = join(absolute, "index.ts");
      }
    } else {
      resolvedPath = absolute;
    }
  } else {
    const require = createRequire(join(cwd, "package.json"));
    try {
      packageJsonPath = require.resolve(`${packageName}/package.json`);
    } catch {
      // Some packages use an exports map without "./package.json".
    }
    try {
      resolvedPath = require.resolve(packageName);
    } catch {
      resolvedPath = require.resolve(spec);
    }
    if (!packageJsonPath) {
      packageJsonPath = await findPackageJson(dirname(resolvedPath));
    }
  }

  if (!existsSync(resolvedPath)) {
    throw new Error(`插件入口不存在：${spec} -> ${resolvedPath}`);
  }

  let version: string | undefined;
  let manifest: PluginManifest | undefined;
  let actualPackageName = packageName;
  if (packageJsonPath && existsSync(packageJsonPath)) {
    const pkg = JSON.parse(await readFile(packageJsonPath, "utf8")) as {
      name?: string;
      version?: string;
      qqbot?: PluginManifest;
    };
    actualPackageName = pkg.name ?? packageName;
    version = pkg.version;
    manifest = pkg.qqbot;
  }

  return {
    name: manifest?.displayName ?? actualPackageName,
    packageName: actualPackageName,
    version,
    path: resolvedPath,
    manifest,
    options,
    enabled,
  };
}

function checkCoreCompatibility(name: string, manifest: PluginManifest | undefined, coreVersion: string): void {
  const range = manifest?.core;
  if (!range) return;
  if (!semver.satisfies(coreVersion, range, { includePrerelease: true })) {
    throw new Error(`插件 ${name} 要求 @qqbot-kit/core ${range}，当前版本 ${coreVersion}`);
  }
}

function pluginScope(manifest: PluginManifest | undefined): "app" | "bot" {
  return manifest?.scope === "bot" ? "bot" : "app";
}

function mergePluginConfig(
  keys: string[],
  config: QQBotKitConfig,
  entryOptions: Record<string, unknown>,
): Record<string, unknown> {
  let configured: Record<string, unknown> = {};
  for (const key of keys) {
    const value = config.plugins?.options?.[key];
    if (value) configured = { ...configured, ...value };
  }
  return { ...configured, ...entryOptions };
}

export class PluginManager {
  private readonly plugins: ResolvedPlugin[] = [];
  private readonly loaded: LoadedPlugin[] = [];
  private readonly options: PluginManagerOptions;

  constructor(options: PluginManagerOptions) {
    this.options = options;
  }

  get list(): LoadedPlugin[] {
    return this.loaded;
  }

  async load(entries: PluginEntry[] = []): Promise<LoadedPlugin[]> {
    const disabled = new Set(this.options.config.plugins?.disabled ?? []);
    const resolved: ResolvedPlugin[] = [];

    for (const entry of entries) {
      const info = await resolvePluginEntry(entry, this.options.cwd);
      const packageName = info.packageName;
      if (!info.enabled || disabled.has(packageName) || disabled.has(info.name)) {
        this.loaded.push({
          name: info.name,
          version: info.version,
          scope: pluginScope(info.manifest),
          path: info.path,
          manifest: info.manifest,
          enabled: false,
        });
        continue;
      }

      // Skip plugins owned by another scope before importing them: bot-scope
      // managers otherwise imported and config-validated every app-scope
      // plugin just to discard it, running module top-level side effects twice.
      if (this.options.scope && pluginScope(info.manifest) !== this.options.scope) continue;

      checkCoreCompatibility(info.name, info.manifest, this.options.coreVersion);

      const jiti = createJiti(import.meta.url, { interopDefault: true });
      const module = (await jiti.import(info.path, { default: true })) as PluginDefinition | { default?: PluginDefinition };
      const definition = (module as { default?: PluginDefinition }).default ?? (module as PluginDefinition);
      if (!definition || typeof definition.apply !== "function") {
        throw new Error(`插件 ${info.name} 没有导出有效的 definePlugin 对象`);
      }
      if (definition.name) info.name = definition.name;

      const rawConfig = mergePluginConfig(
        [definition.name, info.packageName, info.name].filter(Boolean),
        this.options.config,
        info.options,
      );
      let config = rawConfig;
      if (definition.configSchema) {
        const parsed = definition.configSchema.safeParse(rawConfig);
        if (!parsed.success) {
          throw new Error(`插件 ${info.name} 配置校验失败：\n${z.prettifyError(parsed.error)}`);
        }
        config = parsed.data as Record<string, unknown>;
      }

      resolved.push({
        name: info.name,
        packageName: info.packageName,
        version: info.version,
        path: info.path,
        manifest: info.manifest,
        definition,
        config,
        scope: pluginScope(info.manifest),
        cleanup: [],
      });
    }

    const ordered = this.sort(resolved);
    for (const plugin of ordered) {
      if (this.options.scope && plugin.scope !== this.options.scope) continue;
      await this.apply(plugin);
      this.plugins.push(plugin);
      this.loaded.push({
        name: plugin.name,
        version: plugin.version,
        scope: plugin.scope,
        path: plugin.path,
        manifest: plugin.manifest,
        enabled: true,
      });
    }
    return this.loaded;
  }

  private sort(plugins: ResolvedPlugin[]): ResolvedPlugin[] {
    const byName = new Map(plugins.map((plugin) => [plugin.name, plugin]));
    const providers = new Map<string, string>();
    for (const plugin of plugins) {
      for (const service of plugin.definition.provide ?? []) {
        providers.set(service, plugin.name);
      }
    }

    const edges = new Map<string, Set<string>>();
    for (const plugin of plugins) {
      const deps = new Set<string>();
      for (const dep of plugin.definition.dependencies ?? []) {
        if (byName.has(dep)) deps.add(dep);
      }
      for (const service of plugin.definition.inject ?? []) {
        const provider = providers.get(service);
        if (provider && provider !== plugin.name) deps.add(provider);
      }
      edges.set(plugin.name, deps);
    }

    const result: ResolvedPlugin[] = [];
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const visit = (name: string) => {
      if (visited.has(name)) return;
      if (visiting.has(name)) throw new Error(`插件依赖存在循环：${name}`);
      visiting.add(name);
      for (const dep of edges.get(name) ?? []) visit(dep);
      visiting.delete(name);
      visited.add(name);
      const plugin = byName.get(name);
      if (plugin) result.push(plugin);
    };
    for (const plugin of plugins) visit(plugin.name);
    return result;
  }

  private async apply(plugin: ResolvedPlugin): Promise<void> {
    const pluginLogger = this.options.logger.child?.({ plugin: plugin.name }) ?? this.options.logger;
    const sandboxList = this.options.config.plugins?.sandbox ?? [];
    const useSandbox =
      plugin.manifest?.sandbox === true ||
      sandboxList.includes(plugin.packageName ?? plugin.name) ||
      sandboxList.includes(plugin.name);

    if (useSandbox) {
      if (!plugin.path) throw new Error(`沙箱插件缺少入口路径：${plugin.name}`);
      if ((plugin.definition.inject ?? []).length > 0) {
        throw new Error(`沙箱插件不支持 inject 服务依赖：${plugin.name}`);
      }
      const sandbox = new SandboxedPlugin({
        cwd: this.options.cwd,
        pluginName: plugin.name,
        pluginPath: plugin.path,
        config: plugin.config,
        manifest: plugin.manifest,
        logger: pluginLogger,
        commands: this.options.commands,
        events: this.options.events,
        storage: this.options.storage,
        app: this.options.app,
        bot: this.options.bot,
      });
      await sandbox.start();
      plugin.sandbox = sandbox;
      return;
    }

    const context: PluginContext = {
      app: this.options.app,
      bot: this.options.bot,
      group: this.options.bot?.group,
      container: this.options.container,
      logger: pluginLogger,
      config: plugin.config,
      commands: this.options.commands,
      middleware: this.options.middleware,
      events: this.options.events,
      storage: this.options.storage.scope(plugin.name),
      effect: (cleanup) => plugin.cleanup.push(cleanup),
      provide: (name, value) => {
        this.options.container.value(token(name), value);
      },
      resolve: async <T = unknown>(name: string) => this.options.container.resolve<T>(token(name)),
    };
    plugin.context = context;

    for (const service of plugin.definition.inject ?? []) {
      if (!this.options.container.has(token(service))) {
        throw new Error(`插件 ${plugin.name} 依赖的服务未注册：${service}`);
      }
    }

    await plugin.definition.apply(context, plugin.config);
  }

  async ready(): Promise<void> {
    for (const plugin of this.plugins) {
      if (plugin.sandbox) {
        await plugin.sandbox.ready();
        continue;
      }
      if (plugin.context && plugin.definition.onReady) await plugin.definition.onReady(plugin.context);
    }
  }

  async stop(): Promise<void> {
    for (const plugin of [...this.plugins].reverse()) {
      if (plugin.sandbox) {
        await plugin.sandbox.stop().catch((error: unknown) => {
          this.options.logger.error("sandbox plugin stop failed", {
            plugin: plugin.name,
            error: String(error),
          });
        });
        continue;
      }
      if (plugin.context && plugin.definition.onStop) {
        await Promise.resolve(plugin.definition.onStop(plugin.context)).catch((error: unknown) => {
          this.options.logger.error("plugin onStop failed", { plugin: plugin.name, error: String(error) });
        });
      }
      for (const cleanup of plugin.cleanup.reverse()) {
        try {
          await cleanup();
        } catch (error) {
          this.options.logger.error("plugin cleanup failed", { plugin: plugin.name, error: String(error) });
        }
      }
    }
  }
}

export function createMiddlewareRegistry(): MiddlewareRegistry {
  const middlewares: Middleware[] = [];
  return {
    use: (middleware) => middlewares.push(middleware),
    list: () => [...middlewares],
  };
}
