import type { Command } from "commander";
import { createWriteStream } from "node:fs";
import { appendFile } from "node:fs/promises";
import {
  MediaFileType,
  createApp,
  parseTarget,
  type PanelScope,
  type QQBot,
  type ReplyTarget,
  type Target,
} from "@qqbot-kit/core";
import {
  cliLogger,
  createBotContext,
  globalOptions,
  loadProject,
  readJsonFile,
  readStdin,
  type BotContext,
  type GlobalOptions,
} from "../context.js";
import {
  CliError,
  handleCliError,
  printJson,
  printKeyValue,
  printLine,
  printSuccess,
  printTable,
  printWarn,
} from "../output.js";

function parseJson(value: string | undefined, label: string): unknown {
  if (!value) return undefined;
  try {
    return JSON.parse(value);
  } catch (error) {
    throw new CliError(`${label} 不是有效 JSON：${String(error)}`, "USAGE");
  }
}

function parseCsv(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function replyTarget(target: Target, msgId?: string, eventId?: string): ReplyTarget {
  return {
    scope: target.scope === "group" ? "group" : "c2c",
    targetId: target.id,
    msgId,
    eventId,
  };
}

function assertC2C(target: Target): void {
  if (target.scope !== "c2c") throw new CliError("该命令仅支持 c2c:<openid> 目标", "USAGE");
}

function printHumanResult(globals: GlobalOptions, data: unknown, label = "结果"): void {
  if (globals.json) {
    printJson({ ok: true, data });
    return;
  }
  if (data && typeof data === "object" && !Array.isArray(data)) {
    printKeyValue(Object.entries(data as Record<string, unknown>));
  } else {
    printLine(`${label}：${JSON.stringify(data)}`);
  }
}

async function getContext(command: Command, globals: GlobalOptions): Promise<BotContext> {
  return createBotContext(command, globals);
}

function buildKeyboard(value: unknown): unknown {
  if (!value) return undefined;
  if (typeof value === "object" && value !== null && "content" in (value as Record<string, unknown>)) return value;
  return { content: value };
}

export function registerMessageCommands(program: Command): void {
  const msg = program.command("msg").description("发送、流式发送、撤回消息");

  msg
    .command("send")
    .description("发送消息（单聊/群聊/频道/频道私信）")
    .requiredOption("--target <target>", "c2c:<openid> | group:<group_openid> | channel:<channel_id> | dm:<guild_id>")
    .option("--type <type>", "text | markdown | ark | embed | media | card | input-notify", "text")
    .option("--content <text>", "文本内容")
    .option("--markdown <text>", "Markdown 内容")
    .option("--media <file_info>", "富媒体 file_info")
    .option("--card <json>", "图文卡片 JSON")
    .option("--ark <json>", "Ark JSON")
    .option("--embed <json>", "Embed JSON")
    .option("--keyboard <json>", "内联键盘 JSON")
    .option("--keyboard-file <path>", "内联键盘 JSON 文件")
    .option("--file <path>", "完整请求体 JSON 文件")
    .option("--msg-id <id>", "被动回复的消息 ID")
    .option("--event-id <id>", "被动回复的事件 ID")
    .option("--msg-seq <n>", "消息序号", (value) => Number(value))
    .option("--wakeup", "互动召回消息")
    .option("--reference <message_id>", "引用消息 ID")
    .option("--dry-run", "只打印请求体，不发送")
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const target = parseTarget(options.target);
        const context = await getContext(command, globals);
        const body: Record<string, unknown> = options.file
          ? ((await readJsonFile<Record<string, unknown>>(options.file)) as Record<string, unknown>)
          : {};

        if (!options.file) {
          const type = String(options.type ?? "text");
          body.msg_type = {
            text: 0,
            markdown: 2,
            ark: 3,
            embed: 4,
            media: 7,
            card: 8,
            "input-notify": 6,
          }[type] ?? 0;
          if (type === "text") body.content = options.content ?? "";
          if (type === "markdown") body.markdown = { content: options.markdown ?? options.content ?? "" };
          if (type === "media") body.media = { file_info: options.media };
          if (type === "card") body.card = parseJson(options.card, "--card");
          if (type === "ark") body.ark = parseJson(options.ark, "--ark");
          if (type === "embed") body.embed = parseJson(options.embed, "--embed");
          if (type === "input-notify") body.input_notify = { input_type: 1, input_second: 30 };
        }

        const keyboard = options.keyboardFile
          ? await readJsonFile<unknown>(options.keyboardFile)
          : parseJson(options.keyboard, "--keyboard");
        if (keyboard) body.keyboard = buildKeyboard(keyboard);
        if (options.msgId) body.msg_id = options.msgId;
        if (options.eventId) body.event_id = options.eventId;
        if (options.msgSeq !== undefined) body.msg_seq = options.msgSeq;
        if (options.wakeup) body.is_wakeup = true;
        if (options.reference) body.message_reference = { message_id: options.reference };

        if (!options.msgId && !options.eventId && !options.wakeup) {
          printWarn("未提供 --msg-id / --event-id，将作为主动消息发送（受平台额度限制）。");
        }

        if (options.dryRun) {
          printJson({ ok: true, dryRun: true, target, body });
          return;
        }

        let response: unknown;
        if (target.scope === "c2c" || target.scope === "group") {
          response = await context.bot.messageApi.sendRaw(
            target.scope,
            target.id,
            context.bot.getCredentials(),
            body,
          );
        } else if (target.scope === "channel") {
          response = await context.bot.messageApi.sendChannelMessageRaw(
            target.id,
            context.bot.getCredentials(),
            body,
          );
        } else {
          response = await context.bot.messageApi.sendDmMessageRaw(
            target.id,
            context.bot.getCredentials(),
            body,
          );
        }
        printHumanResult(globals, response);
      } catch (error) {
        handleCliError(error);
      }
    });

  msg
    .command("stream")
    .description("流式发送单聊消息（仅 c2c）")
    .requiredOption("--target <target>", "c2c:<openid>")
    .requiredOption("--msg-id <id>", "触发消息 ID（5 分钟内）")
    .option("--content <text>", "要流式发送的完整文本")
    .option("--file <path>", "从文件读取完整文本")
    .option("--stdin", "从 stdin 读取完整文本")
    .option("--chunk-size <n>", "每次追加的字符数", (value) => Number(value), 20)
    .option("--interval <ms>", "分片间隔", (value) => Number(value), 300)
    .option("--dry-run", "只打印分片")
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const target = parseTarget(options.target);
        assertC2C(target);
        let text = options.content as string | undefined;
        if (options.file) {
          const { readFile } = await import("node:fs/promises");
          text = await readFile(options.file, "utf8");
        } else if (options.stdin) {
          text = await readStdin();
        }
        if (!text) throw new CliError("需要 --content、--file 或 --stdin", "USAGE");

        const chunkSize = Math.max(1, Number(options.chunkSize ?? 20));
        const chunks: string[] = [];
        for (let i = 0; i < text.length; i += chunkSize) chunks.push(text.slice(0, i + chunkSize));
        if (chunks.length === 0) chunks.push(text);

        if (options.dryRun) {
          printJson({ ok: true, dryRun: true, target, chunks: chunks.length, preview: chunks[chunks.length - 1] });
          return;
        }

        const context = await getContext(command, globals);
        const stream = context.bot.openStream({
          target: replyTarget(target, options.msgId),
          throttleMs: Math.max(300, Number(options.interval ?? 300)),
        });
        for (const partial of chunks) {
          await stream.update(partial);
        }
        const final = await stream.complete();
        printHumanResult(globals, final ?? { ok: true });
      } catch (error) {
        handleCliError(error);
      }
    });

  msg
    .command("recall")
    .description("撤回机器人消息")
    .requiredOption("--target <target>", "c2c | group | channel | dm 目标")
    .requiredOption("--message-id <id>", "消息 ID")
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const target = parseTarget(options.target);
        const context = await getContext(command, globals);
        if (target.scope === "c2c" || target.scope === "group") {
          await context.bot.recallMessage(replyTarget(target), options.messageId);
        } else if (target.scope === "channel") {
          await context.bot.api.delete(`/channels/${target.id}/messages/${options.messageId}`);
        } else {
          await context.bot.api.delete(`/dms/${target.id}/messages/${options.messageId}`);
        }
        if (globals.json) printJson({ ok: true, data: { target, messageId: options.messageId } });
        else printSuccess("消息已撤回");
      } catch (error) {
        handleCliError(error);
      }
    });

  msg
    .command("typing")
    .description("发送单聊输入中状态")
    .requiredOption("--target <target>", "c2c:<openid>")
    .option("--duration <sec>", "持续时间（秒）", (value) => Number(value), 30)
    .option("--msg-id <id>", "关联消息 ID")
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const target = parseTarget(options.target);
        assertC2C(target);
        const context = await getContext(command, globals);
        const result = await context.bot.sendTyping(replyTarget(target, options.msgId), options.duration);
        printHumanResult(globals, result ?? { ok: true });
      } catch (error) {
        handleCliError(error);
      }
    });

  msg
    .command("raw")
    .description("向单聊/群聊发送原始消息体")
    .requiredOption("--target <target>", "c2c | group 目标")
    .option("--body <json>", "请求体 JSON")
    .option("--file <path>", "请求体 JSON 文件")
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const target = parseTarget(options.target);
        if (target.scope !== "c2c" && target.scope !== "group") {
          throw new CliError("msg raw 仅支持 c2c/group；频道消息请用 msg send", "USAGE");
        }
        const body = options.file
          ? await readJsonFile<Record<string, unknown>>(options.file)
          : (parseJson(options.body, "--body") as Record<string, unknown> | undefined);
        if (!body) throw new CliError("需要 --body 或 --file", "USAGE");
        const context = await getContext(command, globals);
        const response = await context.bot.messageApi.sendRaw(
          target.scope,
          target.id,
          context.bot.getCredentials(),
          body,
        );
        printHumanResult(globals, response);
      } catch (error) {
        handleCliError(error);
      }
    });

  const media = program.command("media").description("上传和发送富媒体");

  media
    .command("upload")
    .description("上传图片/视频/语音/文件，输出 file_info")
    .requiredOption("--target <target>", "c2c:<openid> | group:<group_openid>")
    .requiredOption("--type <type>", "image | video | voice | file")
    .option("--file <path>", "本地文件路径")
    .option("--url <url>", "远程 URL（由 QQ 服务端拉取）")
    .option("--base64 <data>", "base64 数据")
    .option("--file-name <name>", "文件名")
    .option("--no-send", "只上传，不让服务端发送")
    .option("--progress", "打印上传进度")
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const target = parseTarget(options.target);
        if (target.scope !== "c2c" && target.scope !== "group") {
          throw new CliError("富媒体上传仅支持 c2c/group 目标", "USAGE");
        }
        const fileType = {
          image: MediaFileType.IMAGE,
          video: MediaFileType.VIDEO,
          voice: MediaFileType.VOICE,
          file: MediaFileType.FILE,
        }[String(options.type)] as MediaFileType | undefined;
        if (fileType === undefined) throw new CliError("--type 仅支持 image/video/voice/file", "USAGE");
        const sourceCount = [options.file, options.url, options.base64].filter(Boolean).length;
        if (sourceCount !== 1) throw new CliError("--file、--url、--base64 必须且只能传一个", "USAGE");

        const context = await getContext(command, globals);
        const response = await context.bot.uploadMedia({
          target: replyTarget(target),
          fileType,
          localPath: options.file,
          url: options.url,
          fileData: options.base64,
          fileName: options.fileName,
          srvSendMsg: options.send !== false,
          onProgress: options.progress
            ? (uploaded, total) => {
                process.stderr.write(`\r上传 ${uploaded}/${total} (${((uploaded / total) * 100).toFixed(1)}%)`);
              }
            : undefined,
        });
        if (options.progress) process.stderr.write("\n");
        printHumanResult(globals, response);
      } catch (error) {
        handleCliError(error);
      }
    });

  media
    .command("send")
    .description("上传并发送富媒体")
    .requiredOption("--target <target>", "c2c:<openid> | group:<group_openid>")
    .requiredOption("--type <type>", "image | video | voice | file")
    .option("--file <path>", "本地文件路径")
    .option("--url <url>", "远程 URL")
    .option("--base64 <data>", "base64 数据")
    .option("--file-name <name>", "文件名")
    .option("--content <text>", "附带文本")
    .option("--msg-id <id>", "被动回复的消息 ID")
    .option("--event-id <id>", "被动回复的事件 ID")
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const target = parseTarget(options.target);
        if (target.scope !== "c2c" && target.scope !== "group") {
          throw new CliError("富媒体发送仅支持 c2c/group 目标", "USAGE");
        }
        const fileType = {
          image: MediaFileType.IMAGE,
          video: MediaFileType.VIDEO,
          voice: MediaFileType.VOICE,
          file: MediaFileType.FILE,
        }[String(options.type)] as MediaFileType | undefined;
        if (fileType === undefined) throw new CliError("--type 仅支持 image/video/voice/file", "USAGE");
        const sourceCount = [options.file, options.url, options.base64].filter(Boolean).length;
        if (sourceCount !== 1) throw new CliError("--file、--url、--base64 必须且只能传一个", "USAGE");
        const context = await getContext(command, globals);
        const result = await context.bot.sendMedia({
          target: replyTarget(target, options.msgId, options.eventId),
          fileType,
          localPath: options.file,
          url: options.url,
          fileData: options.base64,
          fileName: options.fileName,
          content: options.content,
        });
        printHumanResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  const interaction = program.command("interaction").description("互动事件");

  interaction
    .command("ack <id>")
    .description("回应 INTERACTION_CREATE 事件")
    .option("--code <code>", "0 成功 / 1 失败 / 2 频繁 / 3 重复 / 4 无权限 / 5 仅管理员", (value) => Number(value), 0)
    .action(async (id: string, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await getContext(command, globals);
        await context.bot.acknowledgeInteraction(id, Number(options.code ?? 0));
        if (globals.json) printJson({ ok: true, data: { interactionId: id, code: options.code } });
        else printSuccess("互动事件已回应");
      } catch (error) {
        handleCliError(error);
      }
    });

  const menu = program.command("menu").description("自定义菜单（仅 C2C）");

  menu
    .command("get")
    .description("查询全局自定义菜单")
    .action(async (_options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await getContext(command, globals);
        const result = await context.bot.api.get<unknown>("/v2/menu");
        printHumanResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  menu
    .command("set")
    .description("修改全局自定义菜单")
    .option("--file <path>", "菜单 JSON 文件")
    .option("--items <json>", "菜单 items JSON 数组")
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        let body: Record<string, unknown>;
        if (options.file) {
          const raw = await readJsonFile<Record<string, unknown>>(options.file);
          body = raw.menu ? raw : { menu: raw };
        } else {
          const items = parseJson(options.items, "--items");
          if (!items) throw new CliError("需要 --file 或 --items", "USAGE");
          body = { menu: { items } };
        }
        const context = await getContext(command, globals);
        const result = await context.bot.api.put<unknown>("/v2/menu", body);
        printHumanResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  menu
    .command("clear")
    .description("清空全局自定义菜单")
    .option("--yes", "跳过确认")
    .action(async (_options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await getContext(command, globals);
        const result = await context.bot.api.put<unknown>("/v2/menu", { menu: { items: [] } });
        printHumanResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  menu
    .command("export")
    .description("导出菜单到文件")
    .requiredOption("--file <path>", "输出文件")
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await getContext(command, globals);
        const result = await context.bot.api.get<unknown>("/v2/menu");
        const { writeFile } = await import("node:fs/promises");
        await writeFile(options.file, `${JSON.stringify(result, null, 2)}\n`);
        if (globals.json) printJson({ ok: true, data: { file: options.file } });
        else printSuccess(`已导出到 ${options.file}`);
      } catch (error) {
        handleCliError(error);
      }
    });

  const panel = program.command("panel").description("指令面板");

  panel
    .command("list")
    .description("查询指令面板列表")
    .requiredOption("--scope <scope>", "c2c | group | channel | dm")
    .option("--cursor <cursor>", "分页游标")
    .option("--limit <n>", "每页数量", (value) => Number(value), 20)
    .option("--all", "自动拉取全部")
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await getContext(command, globals);
        const records: unknown[] = [];
        let cursor = options.cursor as string | undefined;
        do {
          const query = new URLSearchParams({ scope: options.scope, limit: String(options.limit) });
          if (cursor) query.set("cursor", cursor);
          const page = await context.bot.api.get<{
            records?: unknown[];
            next_cursor?: string;
            is_end?: boolean;
          }>(`/v2/panels?${query.toString()}`);
          records.push(...(page.records ?? []));
          cursor = page.next_cursor;
          if (!options.all || page.is_end || !cursor) break;
        } while (cursor);
        if (globals.json) printJson({ ok: true, data: records });
        else
          printTable(
            ["panel_id", "scope", "target_type", "items", "updated_at"],
            records.map((item) => {
              const record = item as Record<string, unknown>;
              const panelData = record.panel as { items?: unknown[] } | undefined;
              return [
                String(record.panel_id ?? ""),
                String(record.scope ?? ""),
                String(record.target_type ?? ""),
                panelData?.items?.length ?? 0,
                String(record.updated_at ?? ""),
              ];
            }),
          );
      } catch (error) {
        handleCliError(error);
      }
    });

  panel
    .command("get <panelId>")
    .description("查询指令面板详情")
    .action(async (panelId: string, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await getContext(command, globals);
        const result = await context.bot.api.get<unknown>(`/v2/panels/${panelId}`);
        printHumanResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  panel
    .command("create")
    .description("创建指令面板")
    .requiredOption("--file <path>", "面板 JSON 文件")
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const body = await readJsonFile<Record<string, unknown>>(options.file);
        const context = await getContext(command, globals);
        const result = await context.bot.api.post<unknown>("/v2/panels", body);
        printHumanResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  panel
    .command("update <panelId>")
    .description("修改指令面板")
    .requiredOption("--file <path>", "面板 JSON 文件")
    .action(async (panelId: string, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const body = await readJsonFile<Record<string, unknown>>(options.file);
        const context = await getContext(command, globals);
        const result = await context.bot.api.put<unknown>(`/v2/panels/${panelId}`, body);
        printHumanResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  panel
    .command("delete <panelId>")
    .description("删除指令面板")
    .option("--yes", "跳过确认")
    .action(async (panelId: string, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await getContext(command, globals);
        await context.bot.api.delete(`/v2/panels/${panelId}`);
        if (globals.json) printJson({ ok: true, data: { panelId } });
        else printSuccess(`已删除面板 ${panelId}`);
      } catch (error) {
        handleCliError(error);
      }
    });

  panel
    .command("sync")
    .description("按命令注册的面板元数据同步指令面板")
    .option("--scope <scopes>", "逗号分隔的面板范围", "c2c,group")
    .option("--prune", "删除没有命令的自有面板")
    .option("--dry-run", "只显示将要执行的变更")
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const loaded = await loadProject(command, globals);
        const app = await createApp({ config: loaded.config, cwd: loaded.root, logger: cliLogger(globals) });
        try {
          const scopes = parseCsv(options.scope) as PanelScope[];
          const results = await app.syncPanels({
            bot: globals.bot,
            scopes,
            prune: Boolean(options.prune),
            dryRun: Boolean(options.dryRun),
          });
          if (globals.json) {
            printJson({ ok: true, data: results });
            return;
          }
          printTable(
            ["机器人", "范围", "动作", "面板", "条目"],
            results.map((item) => [
              item.bot,
              item.scope,
              item.action,
              item.panelId ?? "-",
              item.itemCount,
            ]),
          );
        } finally {
          await app.stop();
        }
      } catch (error) {
        handleCliError(error);
      }
    });

  panel
    .command("target <panelId>")
    .description("修改指令面板关联对象")
    .requiredOption("--op <op>", "add | del")
    .option("--users <ids>", "用户 openid，逗号分隔")
    .option("--groups <ids>", "群 openid，逗号分隔")
    .action(async (panelId: string, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const body: Record<string, unknown> = { op: options.op };
        const users = parseCsv(options.users);
        const groups = parseCsv(options.groups);
        if (users.length) body.user_openids = users;
        if (groups.length) body.group_openids = groups;
        if (!users.length && !groups.length) throw new CliError("需要 --users 或 --groups", "USAGE");
        const context = await getContext(command, globals);
        const result = await context.bot.api.put<unknown>(`/v2/panels/${panelId}/target`, body);
        printHumanResult(globals, result ?? { ok: true });
      } catch (error) {
        handleCliError(error);
      }
    });

  const user = program.command("user").description("用户信息");

  user
    .command("info <openid>")
    .description("获取用户基本信息")
    .action(async (openid: string, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await getContext(command, globals);
        const result = await context.bot.api.get<unknown>(`/v2/users/${openid}/info`);
        printHumanResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  program
    .command("api")
    .description("调用任意已鉴权 OpenAPI：qqbot api GET /users/@me")
    .argument("<method>", "HTTP 方法")
    .argument("<path>", "API 路径")
    .option("--query <pair>", "查询参数 key=value，可重复", (value, previous: string[] = []) => [...previous, value], [])
    .option("--body <json>", "请求体 JSON")
    .option("--file <path>", "请求体 JSON 文件")
    .option("--dry-run", "只打印请求，不发送")
    .action(async (method: string, path: string, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const normalizedMethod = method.toUpperCase();
        if (!/^[A-Z]+$/.test(normalizedMethod)) throw new CliError("HTTP 方法无效", "USAGE");
        if (!path.startsWith("/") || path.includes("..") || path.includes("://") || /[\r\n]/.test(path)) {
          throw new CliError("path 必须以 / 开头，且不能包含 ..、:// 或换行", "USAGE");
        }
        const query = new URLSearchParams();
        for (const pair of options.query as string[]) {
          const index = pair.indexOf("=");
          if (index <= 0) throw new CliError(`查询参数格式无效：${pair}`, "USAGE");
          query.set(pair.slice(0, index), pair.slice(index + 1));
        }
        const body = options.file
          ? await readJsonFile<unknown>(options.file)
          : parseJson(options.body, "--body");
        const fullPath = query.size ? `${path}?${query.toString()}` : path;
        if (options.dryRun) {
          printJson({ ok: true, dryRun: true, method: normalizedMethod, path: fullPath, body });
          return;
        }
        const context = await getContext(command, globals);
        let result: unknown;
        switch (normalizedMethod) {
          case "GET":
            result = await context.bot.api.get(fullPath);
            break;
          case "POST":
            result = await context.bot.api.post(fullPath, body);
            break;
          case "PUT":
            result = await context.bot.api.put(fullPath, body);
            break;
          case "PATCH":
            result = await context.bot.api.patch(fullPath, body);
            break;
          case "DELETE":
            result = await context.bot.api.delete(fullPath);
            break;
          default:
            throw new CliError(`不支持的方法：${normalizedMethod}`, "USAGE");
        }
        if (globals.json) printJson({ ok: true, data: result });
        else printJson(result);
      } catch (error) {
        handleCliError(error);
      }
    });

  program
    .command("listen")
    .description("连接机器人并输出事件（NDJSON，不进入 TUI）")
    .option("--transport <transport>", "websocket | webhook", "websocket")
    .option("--intents <names>", "逗号分隔的 intents 名称")
    .option("--events <names>", "只输出指定事件类型，逗号分隔")
    .option("--raw", "同时输出 rawEvent")
    .option("--once", "收到第一条事件后退出")
    .option("--timeout <sec>", "超时退出（秒）", (value) => Number(value))
    .option("--webhook-port <port>", "Webhook 端口", (value) => Number(value), 8080)
    .option("--webhook-path <path>", "Webhook 路径", "/qqbot")
    .option("--save <path>", "追加写入 NDJSON 文件")
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        if (options.transport === "webhook") {
          throw new CliError("Webhook 模式暂时不支持，请使用 --transport websocket。", "USAGE");
        }
        const cwd = globals.cwd ?? process.cwd();
        const { loadEnv } = await import("../context.js");
        loadEnv(cwd);
        const { QQBot, resolveCredentials, resolveIntents, createLogger } = await import("@qqbot-kit/core");
        const credentials = await resolveCredentials({ alias: globals.bot, sandbox: globals.sandbox });
        const logger = createLogger({ level: globals.debug ? "debug" : "warn" });
        const eventFilter = new Set(parseCsv(options.events));
        const bot = new QQBot({
          appId: credentials.appId,
          appSecret: credentials.appSecret,
          accountId: credentials.alias,
          logger,
          transport: options.transport === "webhook" ? "webhook" : "websocket",
          webhook:
            options.transport === "webhook"
              ? { port: Number(options.webhookPort), path: String(options.webhookPath) }
              : undefined,
          intents: resolveIntents(options.intents ? parseCsv(options.intents) : undefined),
          baseUrl: credentials.sandbox ? "https://sandbox.api.sgroup.qq.com" : undefined,
        });

        let stopped = false;
        let saveStream: ReturnType<typeof createWriteStream> | undefined;
        if (options.save) saveStream = createWriteStream(options.save, { flags: "a" });

        const emit = async (payload: Record<string, unknown>) => {
          const line = JSON.stringify(payload);
          process.stdout.write(`${line}\n`);
          if (saveStream) saveStream.write(`${line}\n`);
          if (options.once) {
            await stop();
          }
        };

        const stop = async () => {
          if (stopped) return;
          stopped = true;
          bot.stop();
          saveStream?.end();
          clearTimeout(timer);
        };

        const timer = options.timeout
          ? setTimeout(() => {
              process.stderr.write(`监听超时（${options.timeout}s），退出。\n`);
              void stop();
            }, Number(options.timeout) * 1000)
          : undefined;

        bot.on("ready", (data) => {
          process.stderr.write(`已连接：${JSON.stringify((data as { user?: unknown })?.user ?? {})}\n`);
        });
        bot.on("resumed", () => process.stderr.write("连接已恢复。\n"));
        bot.on("disconnected", (event) => process.stderr.write(`连接断开：${JSON.stringify(event)}\n`));
        bot.on("error", (error) => process.stderr.write(`错误：${error.message}\n`));
        bot.on("message", (ctx, message) => {
          if (eventFilter.size && !eventFilter.has(message.rawEventType)) return;
          void emit({
            type: "message",
            event: message.rawEventType,
            kind: message.kind,
            messageId: message.messageId,
            senderId: message.senderId,
            content: message.content,
            groupOpenid: message.groupOpenid,
            channelId: message.channelId,
            guildId: message.guildId,
            timestamp: message.timestamp,
            raw: options.raw ? message.raw : undefined,
          });
        });
        bot.on("interaction", (ctx, event) => {
          if (eventFilter.size && !eventFilter.has("INTERACTION_CREATE")) return;
          void emit({ type: "interaction", event, eventId: ctx.eventId });
        });
        if (options.raw) {
          bot.on("rawEvent", (event) => {
            if (event.eventType === "INTERACTION_CREATE") return;
            if (eventFilter.size && !eventFilter.has(event.eventType)) return;
            void emit({ type: "raw", event: event.eventType, data: event.data, eventId: event.eventId });
          });
        }

        process.once("SIGINT", () => void stop());
        process.once("SIGTERM", () => void stop());
        await bot.start();
      } catch (error) {
        handleCliError(error);
      }
    });
}
