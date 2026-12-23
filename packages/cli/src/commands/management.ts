import type { Command } from "commander";
import { createBotContext, globalOptions, readJsonFile, type GlobalOptions } from "../context.js";
import {
  CliError,
  handleCliError,
  printJson,
  printKeyValue,
  printSuccess,
  printTable,
} from "../output.js";

function parseCsv(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function printResult(globals: GlobalOptions, data: unknown): void {
  if (globals.json) {
    printJson({ ok: true, data });
    return;
  }
  if (data && typeof data === "object" && !Array.isArray(data)) {
    printKeyValue(Object.entries(data as Record<string, unknown>));
  } else if (Array.isArray(data)) {
    printJson(data);
  } else {
    printJson(data);
  }
}

export function registerManagementCommands(program: Command): void {
  const group = program.command("group").description("QQ 群管理（部分接口需要内邀白名单）");

  group
    .command("info <groupOpenid>")
    .description("获取群基本信息")
    .action(async (groupOpenid: string, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await createBotContext(command, globals);
        const result = await context.bot.group.info(groupOpenid);
        printResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  group
    .command("state <groupOpenid>")
    .description("获取机器人群内状态")
    .action(async (groupOpenid: string, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await createBotContext(command, globals);
        const result = await context.bot.group.botState(groupOpenid);
        printResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  group
    .command("members <groupOpenid>")
    .description("获取群成员列表")
    .option("--cursor <cursor>", "分页游标")
    .option("--all", "自动拉取全部")
    .action(async (groupOpenid: string, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await createBotContext(command, globals);
        const members = await context.bot.group.members(groupOpenid, {
          cursor: options.cursor as string | undefined,
          all: Boolean(options.all),
        });
        if (globals.json) printJson({ ok: true, data: members });
        else
          printTable(
            ["member_openid", "username", "role", "bot", "joined_at"],
            members.map((item) => {
              const member = item as Record<string, unknown>;
              return [
                String(member.member_openid ?? ""),
                String(member.username ?? ""),
                String(member.member_role ?? ""),
                member.bot ? "是" : "否",
                String(member.joined_at ?? ""),
              ];
            }),
          );
      } catch (error) {
        handleCliError(error);
      }
    });

  group
    .command("member <groupOpenid> <memberOpenid>")
    .description("获取群成员信息")
    .action(async (groupOpenid: string, memberOpenid: string, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await createBotContext(command, globals);
        const result = await context.bot.group.member(groupOpenid, memberOpenid);
        printResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  group
    .command("remove-members <groupOpenid>")
    .description("批量移除群成员（最多 20 个）")
    .requiredOption("--members <ids>", "member_openid，逗号分隔")
    .action(async (groupOpenid: string, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const members = parseCsv(options.members);
        if (!members.length) throw new CliError("--members 不能为空", "USAGE");
        const context = await createBotContext(command, globals);
        const result = await context.bot.group.removeMembers(groupOpenid, members);
        printResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  group
    .command("join-requests <groupOpenid>")
    .description("拉取入群申请列表")
    .option("--cursor <cursor>", "分页游标")
    .option("--all", "自动拉取全部")
    .action(async (groupOpenid: string, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await createBotContext(command, globals);
        const list = await context.bot.group.joinRequests(groupOpenid, {
          cursor: options.cursor as string | undefined,
          all: Boolean(options.all),
        });
        if (globals.json) printJson({ ok: true, data: list });
        else
          printTable(
            ["member_openid", "username", "apply_at", "apply_source", "join_request_id"],
            list.map((item) => {
              const request = item as Record<string, unknown>;
              return [
                String(request.member_openid ?? ""),
                String(request.username ?? ""),
                String(request.apply_at ?? ""),
                String(request.apply_source ?? ""),
                String(request.join_request_id ?? ""),
              ];
            }),
          );
      } catch (error) {
        handleCliError(error);
      }
    });

  group
    .command("approve <groupOpenid> <memberOpenid>")
    .description("审批入群申请")
    .option("--join-request-id <id>", "申请 ID")
    .option("--decline", "拒绝申请")
    .option("--reason <text>", "拒绝理由")
    .option("--blacklist", "拒绝并加入黑名单")
    .action(async (groupOpenid: string, memberOpenid: string, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await createBotContext(command, globals);
        const result = await context.bot.group.approveJoin(groupOpenid, memberOpenid, {
          decline: Boolean(options.decline),
          joinRequestId: options.joinRequestId as string | undefined,
          reason: options.reason as string | undefined,
          blacklist: Boolean(options.blacklist),
        });
        printResult(globals, result ?? { ok: true });
      } catch (error) {
        handleCliError(error);
      }
    });

  const strategy = group.command("join-strategy").description("入群自动审批策略");

  strategy
    .command("list")
    .description("查询策略列表")
    .action(async (_options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await createBotContext(command, globals);
        const result = await context.bot.group.joinStrategies();
        printResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  strategy
    .command("create")
    .description("创建策略")
    .requiredOption("--file <path>", "策略 JSON 文件")
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const body = await readJsonFile<Record<string, unknown>>(options.file);
        const context = await createBotContext(command, globals);
        const result = await context.bot.group.createJoinStrategy(body);
        printResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  strategy
    .command("update <strategyId>")
    .description("修改策略")
    .requiredOption("--file <path>", "策略 JSON 文件")
    .action(async (strategyId: string, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const body = await readJsonFile<Record<string, unknown>>(options.file);
        const context = await createBotContext(command, globals);
        const result = await context.bot.group.updateJoinStrategy(strategyId, body);
        printResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  strategy
    .command("delete <strategyId>")
    .description("删除策略")
    .action(async (strategyId: string, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await createBotContext(command, globals);
        await context.bot.group.deleteJoinStrategy(strategyId);
        if (globals.json) printJson({ ok: true, data: { strategyId } });
        else printSuccess(`已删除策略 ${strategyId}`);
      } catch (error) {
        handleCliError(error);
      }
    });

  strategy
    .command("execute <strategyId>")
    .description("执行策略")
    .action(async (strategyId: string, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await createBotContext(command, globals);
        const result = await context.bot.group.executeJoinStrategy(strategyId);
        printResult(globals, result ?? { ok: true });
      } catch (error) {
        handleCliError(error);
      }
    });

  strategy
    .command("whitelist <strategyId>")
    .description("修改策略白名单号码")
    .requiredOption("--file <path>", "白名单 JSON 文件")
    .action(async (strategyId: string, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const body = await readJsonFile<Record<string, unknown>>(options.file);
        const context = await createBotContext(command, globals);
        const result = await context.bot.group.setJoinStrategyWhitelist(strategyId, body);
        printResult(globals, result ?? { ok: true });
      } catch (error) {
        handleCliError(error);
      }
    });

  const blacklist = group.command("blacklist").description("群黑名单");

  blacklist
    .command("list <groupOpenid>")
    .description("查询群黑名单")
    .action(async (groupOpenid: string, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await createBotContext(command, globals);
        const result = await context.bot.group.blacklist(groupOpenid);
        printResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  for (const op of ["add", "remove"] as const) {
    blacklist
      .command(`${op} <groupOpenid>`)
      .description(op === "add" ? "加入群黑名单" : "移出群黑名单")
      .requiredOption("--members <ids>", "member_openid，逗号分隔")
      .action(async (groupOpenid: string, options, command: Command) => {
        const globals = globalOptions(command);
        try {
          const members = parseCsv(options.members);
          if (!members.length) throw new CliError("--members 不能为空", "USAGE");
          const context = await createBotContext(command, globals);
          const result =
            op === "add"
              ? await context.bot.group.blacklistAdd(groupOpenid, members)
              : await context.bot.group.blacklistRemove(groupOpenid, members);
          printResult(globals, result);
        } catch (error) {
          handleCliError(error);
        }
      });
  }

  const mute = group.command("mute").description("群成员禁言");

  mute
    .command("get <groupOpenid>")
    .description("查询群禁言状态")
    .action(async (groupOpenid: string, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await createBotContext(command, globals);
        const result = await context.bot.group.muteList(groupOpenid);
        printResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  mute
    .command("set <groupOpenid>")
    .description("禁言群成员")
    .requiredOption("--member <openid>", "member_openid")
    .requiredOption("--until <time>", "到期时间（RFC3339）")
    .action(async (groupOpenid: string, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await createBotContext(command, globals);
        const result = await context.bot.group.mute(groupOpenid, options.member, options.until);
        printResult(globals, result ?? { ok: true });
      } catch (error) {
        handleCliError(error);
      }
    });

  mute
    .command("clear <groupOpenid>")
    .description("解除群成员禁言")
    .requiredOption("--member <openid>", "member_openid")
    .action(async (groupOpenid: string, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await createBotContext(command, globals);
        const result = await context.bot.group.unmute(groupOpenid, options.member);
        printResult(globals, result ?? { ok: true });
      } catch (error) {
        handleCliError(error);
      }
    });

  const guild = program.command("guild").description("QQ 频道管理（私域接口）");

  guild
    .command("list")
    .description("获取机器人频道列表")
    .action(async (_options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await createBotContext(command, globals);
        const result = await context.bot.api.get<unknown[]>("/users/@me/guilds");
        if (globals.json) printJson({ ok: true, data: result });
        else
          printTable(
            ["频道 ID", "名称"],
            result.map((item) => {
              const row = item as Record<string, unknown>;
              return [String(row.id ?? ""), String(row.name ?? "")];
            }),
          );
      } catch (error) {
        handleCliError(error);
      }
    });

  guild
    .command("info <guildId>")
    .description("获取频道详情")
    .action(async (guildId: string, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await createBotContext(command, globals);
        const result = await context.bot.api.get<unknown>(`/guilds/${guildId}`);
        printResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  guild
    .command("channels <guildId>")
    .description("获取子频道列表")
    .action(async (guildId: string, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await createBotContext(command, globals);
        const result = await context.bot.api.get<unknown[]>(`/guilds/${guildId}/channels`);
        if (globals.json) printJson({ ok: true, data: result });
        else
          printTable(
            ["子频道 ID", "名称", "类型", "子类型", "排序"],
            result.map((item) => {
              const row = item as Record<string, unknown>;
              return [
                String(row.id ?? ""),
                String(row.name ?? ""),
                String(row.type ?? ""),
                String(row.sub_type ?? ""),
                String(row.position ?? ""),
              ];
            }),
          );
      } catch (error) {
        handleCliError(error);
      }
    });

  guild
    .command("channel <channelId>")
    .description("获取子频道详情")
    .action(async (channelId: string, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await createBotContext(command, globals);
        const result = await context.bot.api.get<unknown>(`/channels/${channelId}`);
        printResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  const channel = guild.command("channel-admin").description("子频道管理");

  channel
    .command("create <guildId>")
    .description("创建子频道")
    .requiredOption("--name <name>", "子频道名称")
    .option("--type <type>", "类型（0 文字 / 2 语音 / 4 分组）", (value) => Number(value), 0)
    .option("--sub-type <type>", "子类型", (value) => Number(value))
    .option("--position <n>", "排序", (value) => Number(value))
    .option("--parent-id <id>", "所属分组 ID")
    .option("--private-type <n>", "私密类型", (value) => Number(value))
    .option("--speak-permission <n>", "发言权限", (value) => Number(value))
    .action(async (guildId: string, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const body: Record<string, unknown> = {
          name: options.name,
          type: options.type,
          sub_type: options.subType,
          position: options.position,
          parent_id: options.parentId,
          private_type: options.privateType,
          speak_permission: options.speakPermission,
        };
        for (const key of Object.keys(body)) if (body[key] === undefined) delete body[key];
        const context = await createBotContext(command, globals);
        const result = await context.bot.api.post<unknown>(`/guilds/${guildId}/channels`, body);
        printResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  channel
    .command("update <channelId>")
    .description("修改子频道")
    .requiredOption("--file <path>", "修改字段 JSON 文件")
    .action(async (channelId: string, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const body = await readJsonFile<Record<string, unknown>>(options.file);
        const context = await createBotContext(command, globals);
        const result = await context.bot.api.patch<unknown>(`/channels/${channelId}`, body);
        printResult(globals, result);
      } catch (error) {
        handleCliError(error);
      }
    });

  channel
    .command("delete <channelId>")
    .description("删除子频道")
    .action(async (channelId: string, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const context = await createBotContext(command, globals);
        await context.bot.api.delete(`/channels/${channelId}`);
        if (globals.json) printJson({ ok: true, data: { channelId } });
        else printSuccess(`已删除子频道 ${channelId}`);
      } catch (error) {
        handleCliError(error);
      }
    });
}
