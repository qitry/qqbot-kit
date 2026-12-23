import type {
  MessageResponse,
  Middleware,
  MiddlewareContext,
  QQBot,
  QQBotInboundMessage,
  ReplyTarget,
} from "@tencent-connect/qqbot-nodejs";
import yargsParser from "yargs-parser";
import { z } from "zod";
import { GroupApi } from "./group.js";
import type { Container } from "./container.js";
import type { Logger } from "./types.js";
import type { ScopedStorage } from "./storage.js";

export type CommandScope = "c2c" | "group" | "guild" | "dm" | "all";

export type MessageScope = "c2c" | "group" | "guild" | "dm";

export interface PositionalSpec {
  name: string;
  type?: "string" | "number" | "boolean";
  /** Defaults to true for fixed positionals and false for variadic ones. */
  required?: boolean;
  variadic?: boolean;
  integer?: boolean;
  min?: number;
  max?: number;
  description?: string;
}

export interface CommandPanelMeta {
  description?: string;
  onlyAdmin?: boolean;
  scopes?: import("./panels.js").PanelScope[];
  /** Extra fields merged into the generated panel item. */
  item?: Record<string, unknown>;
}

export interface ParsedCommand {
  name: string;
  args: string[];
  raw: string;
}

export type CommandResult =
  | string
  | { kind: "text"; content: string }
  | { kind: "noop" }
  | void;

export interface CommandContext<Args = unknown, Options = unknown> {
  bot: QQBot;
  group: GroupApi;
  app?: unknown;
  message: QQBotInboundMessage;
  replyTarget?: ReplyTarget;
  scope: MessageScope;
  groupOpenid?: string;
  senderId: string;
  isOwner: boolean;
  isGroup: boolean;
  isC2C: boolean;
  args: Args;
  options: Options;
  rawArgs: string[];
  command: ParsedCommand;
  state: Record<string, unknown>;
  logger: Logger;
  storage?: ScopedStorage;
  services?: Container;
  reply(content: string): Promise<MessageResponse | void>;
  send(content: string, target?: ReplyTarget): Promise<MessageResponse>;
  stream(): ReturnType<QQBot["openStream"]>;
}

export interface CommandDefinition<
  ArgsSchema extends z.ZodObject<any> | undefined = z.ZodObject<any> | undefined,
  OptionsSchema extends z.ZodObject<any> | undefined = z.ZodObject<any> | undefined,
> {
  name: string | string[];
  description?: string;
  usage?: string;
  scope?: CommandScope;
  hidden?: boolean;
  aliases?: string[];
  args?: ArgsSchema;
  options?: OptionsSchema;
  /** Mixed positional argument specs; parsed and validated before run(). */
  positionals?: PositionalSpec[];
  /** Metadata for app.syncPanels(). */
  panel?: CommandPanelMeta;
  cooldown?: number;
  authorize?: (ctx: CommandContext<unknown, unknown>) => boolean | string | Promise<boolean | string>;
  run: (
    ctx: CommandContext<
      ArgsSchema extends z.ZodObject<any> ? z.infer<ArgsSchema> : string[],
      OptionsSchema extends z.ZodObject<any> ? z.infer<OptionsSchema> : Record<string, unknown>
    >,
  ) => CommandResult | Promise<CommandResult>;
}

export function defineCommand<
  A extends z.ZodObject<any> | undefined = undefined,
  O extends z.ZodObject<any> | undefined = undefined,
>(definition: CommandDefinition<A, O>): CommandDefinition<A, O> {
  return definition;
}

export interface CommandRuntime {
  bot: QQBot;
  app?: unknown;
  logger: Logger;
  storage?: ScopedStorage;
  services?: Container;
}

export interface CommandMiddlewareOptions extends CommandRuntime {
  prefixes?: string[];
  unknownCommandReply?: boolean | string;
  catchErrors?: boolean;
  /** Sender openids treated as owners for CommandContext.isOwner. */
  owners?: string[];
}

interface RegisteredCommand {
  definition: CommandDefinition<any, any>;
  names: string[];
}

export class CommandRegistry {
  private readonly commands = new Map<string, RegisteredCommand>();

  register(definition: CommandDefinition<any, any>): this {
    const names = [
      ...(Array.isArray(definition.name) ? definition.name : [definition.name]),
      ...(definition.aliases ?? []),
    ]
      .map((name) => name.trim().replace(/^\/+/, ""))
      .filter(Boolean);
    if (names.length === 0) throw new Error("命令名不能为空");
    for (const name of names) {
      if (this.commands.has(name)) throw new Error(`命令重复注册：${name}`);
    }
    const entry: RegisteredCommand = { definition, names };
    for (const name of names) this.commands.set(name, entry);
    return this;
  }

  get(name: string): CommandDefinition<any, any> | undefined {
    return this.commands.get(name)?.definition;
  }

  list(): CommandDefinition<any, any>[] {
    return [...new Set(this.commands.values())].map((entry) => entry.definition);
  }

  helpText(prefix = "/"): string {
    const lines = ["可用命令："];
    for (const command of this.list().filter((item) => !item.hidden)) {
      const names = Array.isArray(command.name) ? command.name : [command.name];
      const aliases = command.aliases?.length ? `（别名：${command.aliases.join(", ")}）` : "";
      const usage = commandUsage(command);
      const usageText = usage ? ` ${usage}` : "";
      lines.push(`  ${prefix}${names[0]}${usageText}  ${command.description ?? ""}${aliases}`.trimEnd());
    }
    lines.push(`使用 ${prefix}help <命令> 查看详情。`);
    return lines.join("\n");
  }

  commandHelp(name: string, prefix = "/"): string | undefined {
    const command = this.get(name);
    if (!command) return undefined;
    const names = Array.isArray(command.name) ? command.name : [command.name];
    const usage = commandUsage(command);
    const lines = [
      `${prefix}${names[0]}${usage ? ` ${usage}` : ""}`,
      command.description ?? "",
    ];
    if (command.aliases?.length) lines.push(`别名：${command.aliases.join(", ")}`);
    if (command.positionals?.length) {
      for (const spec of command.positionals) {
        lines.push(
          `  ${spec.variadic ? `${spec.name}...` : spec.name}${spec.type && spec.type !== "string" ? ` (${spec.type})` : ""}${spec.required === false ? " [可选]" : ""}${spec.description ? ` — ${spec.description}` : ""}`,
        );
      }
    }
    if (command.args) lines.push(`参数：${Object.keys(command.args.shape).join(", ")}`);
    if (command.options) lines.push(`选项：${Object.keys(command.options.shape).join(", ")}`);
    return lines.filter(Boolean).join("\n");
  }
}

function commandNames(command: CommandDefinition<any, any>): string[] {
  return [
    ...(Array.isArray(command.name) ? command.name : [command.name]),
    ...(command.aliases ?? []),
  ];
}

function normalizePrefixes(input?: string[]): string[] {
  const prefixes = input?.length ? input : ["/"];
  return prefixes.map((prefix) => prefix.trim()).filter(Boolean);
}

function stripPrefix(content: string, prefixes: string[]): { prefix: string; rest: string } | undefined {
  for (const prefix of prefixes) {
    if (content.startsWith(prefix)) {
      return { prefix, rest: content.slice(prefix.length).trim() };
    }
  }
  return undefined;
}

function omitUnderscore(value: Record<string, unknown>): Record<string, unknown> {
  const { _: _ignored, ...rest } = value;
  return rest;
}

function positionalToObject(keys: string[], positional: unknown[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  keys.forEach((key, index) => {
    out[key] = positional[index];
  });
  return out;
}

export function commandUsage(command: CommandDefinition<any, any>): string | undefined {
  if (command.usage) return command.usage;
  if (!command.positionals?.length) return undefined;
  return command.positionals
    .map((spec) => {
      const name = spec.variadic ? `${spec.name}...` : spec.name;
      const required = spec.required ?? !spec.variadic;
      return required ? `<${name}>` : `[${name}]`;
    })
    .join(" ");
}

function coercePositional(spec: PositionalSpec, raw: string): unknown {
  const type = spec.type ?? "string";
  if (type === "string") return raw;
  if (type === "number") {
    if (raw.trim() === "") throw new Error(`${spec.name} 需要数字`);
    const value = Number(raw);
    if (!Number.isFinite(value)) throw new Error(`${spec.name} 需要数字，收到：${raw}`);
    if (spec.integer && !Number.isInteger(value)) throw new Error(`${spec.name} 需要整数，收到：${raw}`);
    if (spec.min !== undefined && value < spec.min) throw new Error(`${spec.name} 不能小于 ${spec.min}`);
    if (spec.max !== undefined && value > spec.max) throw new Error(`${spec.name} 不能大于 ${spec.max}`);
    return value;
  }
  const lower = raw.toLowerCase();
  if (["true", "1", "yes", "y", "on"].includes(lower)) return true;
  if (["false", "0", "no", "n", "off"].includes(lower)) return false;
  throw new Error(`${spec.name} 需要布尔值，收到：${raw}`);
}

function parsePositionals(specs: PositionalSpec[], raw: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  let index = 0;
  for (const spec of specs) {
    const required = spec.required ?? !spec.variadic;
    if (spec.variadic) {
      const rest = raw.slice(index);
      if (required && rest.length === 0) throw new Error(`缺少参数 <${spec.name}>`);
      out[spec.name] = rest.map((value) => coercePositional(spec, value));
      index = raw.length;
      continue;
    }
    const value = raw[index];
    if (value === undefined) {
      if (required) throw new Error(`缺少参数 <${spec.name}>`);
      continue;
    }
    out[spec.name] = coercePositional(spec, value);
    index += 1;
  }
  return out;
}

function replyForMessage(bot: QQBot, message: QQBotInboundMessage, content: string): Promise<MessageResponse | void> {
  if (message.kind === "c2c" || message.kind === "group") {
    const target = message.replyTarget;
    if (!target) throw new Error("当前消息没有可用的 replyTarget");
    return bot.sendText(target, content);
  }
  if (message.kind === "guild") {
    if (!message.channelId) throw new Error("频道消息缺少 channelId");
    return bot.sendChannelMessage(message.channelId, content, { msgId: message.messageId });
  }
  if (message.kind === "dm") {
    if (!message.guildId) throw new Error("频道私信缺少 guildId");
    return bot.sendDmMessage(message.guildId, content, { msgId: message.messageId });
  }
  return Promise.resolve();
}

function scopeMatches(commandScope: CommandScope | undefined, kind: QQBotInboundMessage["kind"]): boolean {
  if (!commandScope || commandScope === "all") return true;
  return commandScope === kind;
}

export function createCommandMiddleware(
  registry: CommandRegistry,
  options: CommandMiddlewareOptions,
): Middleware {
  const prefixes = normalizePrefixes(options.prefixes);
  const catchErrors = options.catchErrors ?? true;
  const owners = new Set(options.owners ?? []);
  const cooldowns = new Map<string, number>();

  return async (ctx: MiddlewareContext, next) => {
    const message = ctx.message;
    const parsedPrefix = stripPrefix(message.content.trim(), prefixes);
    if (!parsedPrefix) {
      await next();
      return;
    }

    const [rawName, ...tokens] = parsedPrefix.rest.split(/\s+/);
    if (!rawName) {
      await next();
      return;
    }

    if (rawName === "help") {
      const topic = tokens[0];
      const text = topic ? registry.commandHelp(topic, parsedPrefix.prefix) : registry.helpText(parsedPrefix.prefix);
      await replyForMessage(options.bot, message, text ?? `未找到命令：${topic}`);
      ctx.stop("help");
      return;
    }

    const command = registry.get(rawName);
    if (!command) {
      const unknown = options.unknownCommandReply;
      if (unknown) {
        const text = typeof unknown === "string" ? unknown : registry.helpText(parsedPrefix.prefix);
        await replyForMessage(options.bot, message, text);
        ctx.stop("unknown-command");
      } else {
        await next();
      }
      return;
    }

    if (!scopeMatches(command.scope, message.kind)) {
      await replyForMessage(options.bot, message, `该命令仅支持 ${command.scope} 场景。`);
      ctx.stop("scope-mismatch");
      return;
    }

    const parsed = yargsParser(tokens, {
      configuration: {
        "camel-case-expansion": false,
        "dot-notation": false,
        "parse-numbers": false,
        "boolean-negation": true,
      },
    }) as Record<string, unknown> & { _: unknown[] };

    let args: unknown;
    let commandOptions: unknown;
    try {
      if (command.positionals) {
        args = parsePositionals(command.positionals, parsed._.map(String));
      } else if (command.args) {
        args = command.args.parse(positionalToObject(Object.keys(command.args.shape), parsed._));
      } else {
        args = parsed._.map(String);
      }
      if (command.options) {
        commandOptions = command.options.parse(omitUnderscore(parsed));
      } else {
        commandOptions = omitUnderscore(parsed);
      }
    } catch (error) {
      const messageText =
        error instanceof z.ZodError ? z.prettifyError(error) : error instanceof Error ? error.message : String(error);
      const usage = commandUsage(command);
      const usageLine = usage ? `\n用法：${parsedPrefix.prefix}${rawName} ${usage}` : "";
      await replyForMessage(options.bot, message, `参数错误：${messageText}${usageLine}`);
      ctx.stop("invalid-args");
      return;
    }

    const scope = message.kind as MessageScope;
    const groupOpenid =
      message.groupOpenid ?? (message.replyTarget?.scope === "group" ? message.replyTarget.targetId : undefined);
    const commandContext: CommandContext = {
      bot: options.bot,
      group: options.bot.group ?? new GroupApi(options.bot),
      app: options.app,
      message,
      replyTarget: message.replyTarget,
      scope,
      groupOpenid,
      senderId: message.senderId,
      isOwner: owners.has(message.senderId),
      isGroup: scope === "group",
      isC2C: scope === "c2c",
      args,
      options: commandOptions,
      rawArgs: tokens,
      command: { name: rawName, args: tokens, raw: parsedPrefix.rest },
      state: ctx.state,
      logger: options.logger,
      storage: options.storage,
      services: options.services,
      reply: (content) => replyForMessage(options.bot, message, content),
      send: (content, target) => options.bot.sendText(target ?? message.replyTarget!, content),
      stream: () => options.bot.openStream({ target: message.replyTarget! }),
    };

    if (command.authorize) {
      const allowed = await command.authorize(commandContext);
      if (allowed !== true) {
        await replyForMessage(options.bot, message, typeof allowed === "string" ? allowed : "无权限执行此命令。");
        ctx.stop("unauthorized");
        return;
      }
    }

    if (command.cooldown && command.cooldown > 0) {
      const key = `${commandNames(command)[0]}:${message.senderId}:${message.replyTarget?.targetId ?? ""}`;
      const now = Date.now();
      const until = cooldowns.get(key) ?? 0;
      if (now < until) {
        await replyForMessage(options.bot, message, `操作过于频繁，请 ${Math.ceil((until - now) / 1000)} 秒后再试。`);
        ctx.stop("cooldown");
        return;
      }
      cooldowns.set(key, now + command.cooldown);
    }

    ctx.stop("command");
    try {
      const result = await command.run(commandContext as never);
      if (typeof result === "string") {
        await replyForMessage(options.bot, message, result);
      } else if (result && result.kind === "text") {
        await replyForMessage(options.bot, message, result.content);
      }
    } catch (error) {
      options.logger.error("command failed", {
        command: rawName,
        error: error instanceof Error ? error.message : String(error),
      });
      if (catchErrors) {
        await replyForMessage(
          options.bot,
          message,
          `命令执行失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  };
}
