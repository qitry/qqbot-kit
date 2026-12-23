import type { Command } from "commander";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import {
  getBot,
  getDefaultBotAlias,
  loadConfig,
  maskAppId,
  resolveCredentials,
} from "@qqbot-kit/core";
import {
  createBotContext,
  ensureGitignore,
  globalOptions,
  loadProject,
  projectPackageManager,
  readJsonFile,
  resolveCwd,
  run,
  writeEnvFile,
  type GlobalOptions,
} from "../context.js";
import { resolveBuildMode, resolveStartPlan } from "../project-build.js";
import { createPlugin, createProject, initProject, listTemplates } from "../scaffold.js";
import { entrySpec, splitSpec } from "../plugin-lock.js";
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

async function scanProjects(root: string, depth = 3): Promise<string[]> {
  const found: string[] = [];
  async function walk(dir: string, level: number): Promise<void> {
    if (level > depth) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (["node_modules", ".git", "dist", ".qqbot", "coverage"].includes(entry.name)) continue;
      const child = join(dir, entry.name);
      for (const configName of ["qqbot.config.ts", "qqbot.config.js", "qqbot.config.mjs", "qqbot.config.json"]) {
        if (existsSync(join(child, configName))) {
          found.push(child);
          break;
        }
      }
      await walk(child, level + 1);
    }
  }
  await walk(root, 0);
  return found;
}

async function packageName(dir: string): Promise<string> {
  try {
    const pkg = JSON.parse(await readFile(join(dir, "package.json"), "utf8")) as { name?: string };
    return pkg.name ?? basename(dir);
  } catch {
    return basename(dir);
  }
}

async function projectInfo(command: Command, globals: GlobalOptions): Promise<void> {
  const loaded = await loadProject(command, globals);
  const config = loaded.config;
  const bots = (Array.isArray(config.bots) ? config.bots : [config.bots]).map((bot, index) => ({
    alias: bot.alias ?? (index === 0 ? "default" : `bot-${index + 1}`),
    transport: bot.transport ?? "websocket",
    sandbox: bot.sandbox ?? config.sandbox ?? false,
    intents: bot.intents ?? "FULL",
  }));
  const data = {
    root: loaded.root,
    config: loaded.path,
    bots,
    plugins: config.plugins?.entries ?? [],
    disabledPlugins: config.plugins?.disabled ?? [],
    middleware: config.middleware?.preset ?? "standard",
    storage: config.storage ?? { driver: "file", dir: ".qqbot" },
    commands: config.commands ?? { prefix: "/" },
  };
  if (globals.json) {
    printJson({ ok: true, data });
    return;
  }
  printKeyValue([
    ["项目根目录", data.root],
    ["配置文件", data.config],
    ["中间件预设", data.middleware],
    ["存储", `${data.storage.driver ?? "file"} (${data.storage.dir ?? ".qqbot"})`],
    ["插件", data.plugins.length ? data.plugins : "无"],
  ]);
  printTable(
    ["别名", "传输", "沙箱", "Intents"],
    bots.map((bot) => [bot.alias, bot.transport, bot.sandbox ? "是" : "否", String(bot.intents)]),
  );
}

async function projectLink(command: Command, globals: GlobalOptions, alias?: string): Promise<void> {
  const cwd = resolveCwd(globals);
  const targetAlias = alias ?? (await getDefaultBotAlias());
  if (!targetAlias) throw new CliError("没有默认机器人，请先运行 `qqbot bot bind` 或 `qqbot bot add`。", "NOT_FOUND");
  const stored = await getBot(targetAlias);
  if (!stored) throw new CliError(`未找到机器人：${targetAlias}`, "NOT_FOUND");

  const values: Record<string, string> = { QQBOT_BOT_ALIAS: stored.alias };
  if (command.getOptionValue("exportEnv")) {
    values.QQBOT_APP_ID = stored.appId;
    values.QQBOT_APP_SECRET = stored.appSecret;
    values.QQBOT_SANDBOX = stored.sandbox ? "true" : "false";
  }
  const path = await writeEnvFile(cwd, values);
  if (globals.json) {
    printJson({
      ok: true,
      data: {
        alias: stored.alias,
        appId: maskAppId(stored.appId),
        envFile: path,
        exportedSecrets: Boolean(command.getOptionValue("exportEnv")),
      },
    });
    return;
  }
  printSuccess(`项目已绑定机器人 ${stored.alias}`);
  printKeyValue([
    ["环境文件", path],
    ["AppID", maskAppId(stored.appId)],
    ["已导出密钥", command.getOptionValue("exportEnv") ? "是（文件权限 0600）" : "否"],
  ]);
}

async function projectDoctor(command: Command, globals: GlobalOptions): Promise<void> {
  const loaded = await loadProject(command, globals);
  const checks: Array<{ name: string; status: "ok" | "warn" | "fail"; detail: string }> = [];
  checks.push({ name: "Node.js", status: "ok", detail: process.version });
  checks.push({ name: "配置文件", status: "ok", detail: loaded.path ?? "" });

  const bots = Array.isArray(loaded.config.bots) ? loaded.config.bots : [loaded.config.bots];
  for (const bot of bots) {
    const alias = bot.alias ?? "default";
    try {
      const credentials = await resolveCredentials({ alias, appId: bot.appId, appSecret: bot.appSecret, sandbox: bot.sandbox });
      checks.push({ name: `凭证 ${alias}`, status: "ok", detail: maskAppId(credentials.appId) });
      const context = await createBotContext(command, { ...globals, bot: alias }, { appId: bot.appId, appSecret: bot.appSecret });
      await context.bot.api.getToken();
      checks.push({ name: `Token ${alias}`, status: "ok", detail: "可获取" });
    } catch (error) {
      checks.push({
        name: `凭证 ${alias}`,
        status: "fail",
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const gitignore = existsSync(join(loaded.root, ".gitignore"))
    ? await readFile(join(loaded.root, ".gitignore"), "utf8")
    : "";
  checks.push({
    name: ".env.local 忽略",
    status: /\.env\.local/.test(gitignore) ? "ok" : "warn",
    detail: /\.env\.local/.test(gitignore) ? "已忽略" : "建议加入 .gitignore",
  });

  const plugins = loaded.config.plugins?.entries ?? [];
  checks.push({ name: "插件", status: "ok", detail: plugins.length ? `${plugins.length} 个` : "无" });

  if (globals.json) {
    printJson({ ok: checks.every((check) => check.status !== "fail"), data: checks });
    return;
  }
  printTable(
    ["检查项", "状态", "详情"],
    checks.map((check) => [check.name, check.status === "ok" ? "通过" : check.status === "warn" ? "警告" : "失败", check.detail]),
  );
  if (checks.some((check) => check.status === "fail")) process.exitCode = 1;
}

async function writeDeploy(cwd: string, name: string): Promise<void> {
  const target = name.toLowerCase();
  if (target === "docker") {
    const pm = projectPackageManager(cwd);
    const install = pm === "npm" ? "npm install" : pm === "yarn" ? "yarn install" : "pnpm install";
    const start = pm === "npm" ? '["npm","start"]' : pm === "yarn" ? '["yarn","start"]' : '["pnpm","start"]';
    const dockerfile = `FROM node:24-slim
WORKDIR /app
RUN corepack enable
COPY package.json ./
RUN ${install}
COPY . .
RUN ${pm === "npm" ? "npm run build" : `${pm} build`}
ENV NODE_ENV=production
CMD ${start}
`;
    const compose = `services:
  bot:
    build: .
    env_file:
      - .env.local
    restart: unless-stopped
`;
    const dockerignore = `node_modules
dist
.git
.env
.env.local
.qqbot
coverage
*.log
`;
    await writeFile(join(cwd, "Dockerfile"), dockerfile);
    await writeFile(join(cwd, "docker-compose.yml"), compose);
    await writeFile(join(cwd, ".dockerignore"), dockerignore);
    printSuccess("已生成 Dockerfile、docker-compose.yml、.dockerignore");
    printLine("构建：docker compose build && docker compose up -d");
    return;
  }

  if (target === "systemd") {
    const dir = join(cwd, "deploy");
    await mkdir(dir, { recursive: true });
    const unit = `[Unit]
Description=QQ Bot (${basename(cwd)})
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${cwd}
EnvironmentFile=${cwd}/.env.local
ExecStart=/usr/bin/env pnpm start
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
`;
    const path = join(dir, "qqbot.service");
    await writeFile(path, unit);
    printSuccess(`已生成 ${path}`);
    printLine("安装：sudo cp deploy/qqbot.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now qqbot");
    return;
  }

  throw new CliError("deploy 仅支持 docker 或 systemd", "USAGE");
}

async function projectAdd(command: Command, globals: GlobalOptions, type: string, name: string): Promise<void> {
  const cwd = resolveCwd(globals);
  const safeName = name.replace(/[^A-Za-z0-9_-]/g, "-");
  if (!safeName) throw new CliError("名称无效", "USAGE");
  if (type === "deploy") {
    await writeDeploy(cwd, name);
    return;
  }
  if (type === "plugin") {
    const target = await createPlugin({ name: safeName, cwd: join(cwd, "src/plugins"), local: true });
    printSuccess(`本地插件已创建：${target}`);
    return;
  }
  const dirs: Record<string, string> = {
    command: "src/commands",
    middleware: "src/middleware",
    event: "src/events",
    service: "src/services",
  };
  const dir = dirs[type];
  if (!dir) throw new CliError("类型仅支持 command、middleware、event、service、plugin、deploy", "USAGE");
  const targetDir = join(cwd, dir);
  await mkdir(targetDir, { recursive: true });
  const file = join(targetDir, `${safeName}.ts`);
  if (existsSync(file)) throw new CliError(`文件已存在：${file}`, "CONFLICT");
  const templates: Record<string, string> = {
    command: `import { defineCommand } from "@qqbot-kit/core";\n\nexport default defineCommand({\n  name: "${safeName}",\n  description: "${safeName}",\n  async run(ctx) {\n    await ctx.reply("${safeName} ok");\n  },\n});\n`,
    middleware: `import type { Middleware } from "@qqbot-kit/core";\n\nexport const ${safeName}Middleware: Middleware = async (ctx, next) => {\n  await next();\n};\n`,
    event: `import { definePlugin } from "@qqbot-kit/core";\n\nexport default definePlugin({\n  name: "${safeName}",\n  apply(ctx) {\n    ctx.events.on("bot:message", async ({ message }) => {\n      void message;\n    });\n  },\n});\n`,
    service: `import { token } from "@qqbot-kit/core";\n\nexport interface ${safeName}Service {\n  ping(): string;\n}\n\nexport const ${safeName}Token = token<${safeName}Service>("${safeName}");\n`,
  };
  await writeFile(file, templates[type]!);
  printSuccess(`已创建 ${file}`);
}

export function registerProjectCommands(program: Command): void {
  program
    .command("create <name>")
    .description("创建机器人项目")
    .option("--template <template>", "模板名称", "basic")
    .option("--dir <dir>", "目标目录")
    .option("--pm <pm>", "pnpm | npm | yarn")
    .option("--bot <alias>", "绑定的机器人别名", "default")
    .option("--description <text>", "项目描述")
    .option("--no-install", "不安装依赖")
    .option("--no-git", "不初始化 git")
    .option("--force", "覆盖非空目录")
    .option("--local", "使用本地 workspace 包（开发 qqbot-kit 时使用）")
    .action(async (name: string, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        if (!/^[a-z0-9][a-z0-9._-]*$/.test(name)) {
          throw new CliError("项目名只能包含小写字母、数字、点、下划线、短横线，且不能以符号开头", "USAGE");
        }
        const target = await createProject({
          name,
          cwd: resolveCwd(globals),
          dir: options.dir,
          template: options.template,
          packageManager: options.pm,
          botAlias: options.bot,
          install: options.install !== false,
          git: options.git !== false,
          force: Boolean(options.force),
          local: Boolean(options.local),
          description: options.description,
        });
        if (globals.json) printJson({ ok: true, data: { path: target } });
      } catch (error) {
        handleCliError(error);
      }
    });

  program
    .command("init [dir]")
    .description("在现有目录初始化 qqbot-kit")
    .option("--template <template>", "模板名称", "basic")
    .option("--bot <alias>", "绑定的机器人别名", "default")
    .option("--force", "覆盖已有配置")
    .option("--local", "使用本地 workspace 包")
    .action(async (dir: string | undefined, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolve(resolveCwd(globals), dir ?? ".");
        await initProject({
          cwd,
          template: options.template,
          force: Boolean(options.force),
          botAlias: options.bot,
          local: Boolean(options.local),
        });
        if (globals.json) printJson({ ok: true, data: { path: cwd } });
      } catch (error) {
        handleCliError(error);
      }
    });

  const templates = program.command("templates").description("模板列表");
  templates
    .command("list")
    .description("列出内置模板")
    .action(async (_options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const list = await listTemplates();
        if (globals.json) printJson({ ok: true, data: list });
        else
          printTable(
            ["名称", "语言", "传输", "状态", "说明"],
            list.map((item) => [
              item.name,
              item.language,
              item.transport,
              item.unsupported ? "暂不支持" : "可用",
              item.unsupported ? (item.unsupportedReason ?? item.description) : item.description,
            ]),
          );
      } catch (error) {
        handleCliError(error);
      }
    });

  const project = program.command("project").description("管理机器人项目");

  project
    .command("list [root]")
    .description("扫描并列出机器人项目")
    .action(async (root: string | undefined, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const base = resolveCwd(globals);
        const dirs = await scanProjects(root ? resolve(base, root) : base);
        const rows: Array<[string, string, string]> = [];
        for (const dir of dirs) {
          rows.push([await packageName(dir), dir, "qqbot.config"]);
        }
        if (globals.json) printJson({ ok: true, data: rows.map(([name, path]) => ({ name, path })) });
        else printTable(["项目", "路径", "配置"], rows);
      } catch (error) {
        handleCliError(error);
      }
    });

  project
    .command("info")
    .description("查看当前项目配置")
    .action(async (_options, command: Command) => {
      const globals = globalOptions(command);
      try {
        await projectInfo(command, globals);
      } catch (error) {
        handleCliError(error);
      }
    });

  project
    .command("link [alias]")
    .description("把机器人凭证绑定到当前项目")
    .option("--export-env", "把 AppID/AppSecret 写入 .env.local（0600）")
    .action(async (alias: string | undefined, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        await projectLink(command, globals, alias);
      } catch (error) {
        handleCliError(error);
      }
    });

  project
    .command("unlink")
    .description("移除项目中的机器人绑定")
    .action(async (_options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const path = join(cwd, ".env.local");
        if (!existsSync(path)) {
          printWarn("没有 .env.local，无需移除。");
          return;
        }
        const text = await readFile(path, "utf8");
        const lines = text
          .split(/\r?\n/)
          .filter((line) => !/^QQBOT_(APP_ID|APP_SECRET|BOT_ALIAS|SANDBOX)=/.test(line));
        await writeFile(path, `${lines.filter(Boolean).join("\n")}\n`, { mode: 0o600 });
        if (globals.json) printJson({ ok: true, data: { path } });
        else printSuccess("已移除项目绑定");
      } catch (error) {
        handleCliError(error);
      }
    });

  project
    .command("doctor")
    .description("检查项目配置、凭证与依赖")
    .action(async (_options, command: Command) => {
      const globals = globalOptions(command);
      try {
        await projectDoctor(command, globals);
      } catch (error) {
        handleCliError(error);
      }
    });

  project
    .command("clean")
    .description("清理构建产物与本地缓存")
    .option("--all", "同时清理 node_modules")
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const targets = ["dist", ".qqbot", "coverage"];
        if (options.all) targets.push("node_modules");
        for (const target of targets) {
          await rm(join(cwd, target), { recursive: true, force: true });
        }
        if (globals.json) printJson({ ok: true, data: { removed: targets } });
        else printSuccess(`已清理：${targets.join(", ")}`);
      } catch (error) {
        handleCliError(error);
      }
    });

  project
    .command("upgrade")
    .description("升级项目依赖（core / CLI / 官方 SDK）")
    .option("--latest", "升级到 latest")
    .option("--dry-run", "只打印命令")
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const pm = projectPackageManager(cwd);
        const updateCommand = pm === "yarn" ? "upgrade" : "update";
        const commands = options.latest
          ? [
              [pm, "add", "@qqbot-kit/core@latest", "@tencent-connect/qqbot-nodejs@latest"],
              [pm, "add", "-D", "@qqbot-kit/cli@latest"],
            ]
          : [[pm, updateCommand]];
        if (options.dryRun) {
          for (const item of commands) printLine(`[dry-run] ${item.join(" ")}`);
          return;
        }
        for (const [bin, ...args] of commands) {
          const code = await run(bin!, args, cwd);
          if (code !== 0) throw new CliError(`升级失败：${bin} ${args.join(" ")}`, "GENERAL");
        }
        const pkg = JSON.parse(await readFile(join(cwd, "package.json"), "utf8")) as {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        if (globals.json) printJson({ ok: true, data: { dependencies: pkg.dependencies, devDependencies: pkg.devDependencies } });
        else {
          printSuccess("项目依赖已升级");
          printKeyValue([
            ["@qqbot-kit/core", pkg.dependencies?.["@qqbot-kit/core"] ?? "-"],
            ["@qqbot-kit/cli", pkg.devDependencies?.["@qqbot-kit/cli"] ?? "-"],
            ["@tencent-connect/qqbot-nodejs", pkg.dependencies?.["@tencent-connect/qqbot-nodejs"] ?? "-"],
          ]);
        }
      } catch (error) {
        handleCliError(error);
      }
    });

  project
    .command("graph")
    .description("输出项目插件依赖图")
    .option("--format <format>", "mermaid | dot | json", "mermaid")
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const loaded = await loadProject(command, globals);
        const entries = loaded.config.plugins?.entries ?? [];
        const nodes = entries.map((entry, index) => {
          const spec = entrySpec(entry);
          return { id: `p${index}`, spec, name: splitSpec(spec).name };
        });
        if (globals.json || options.format === "json") {
          printJson({ ok: true, data: { nodes } });
          return;
        }
        if (options.format === "dot") {
          const lines = ['digraph qqbot {', '  app [label="qqbot-kit"];'];
          for (const node of nodes) lines.push(`  ${node.id} [label="${node.name.replace(/"/g, "'")}"];`);
          for (const node of nodes) lines.push(`  app -> ${node.id};`);
          lines.push("}");
          process.stdout.write(`${lines.join("\n")}\n`);
          return;
        }
        const lines = ["graph TD", '  app["qqbot-kit"]'];
        for (const node of nodes) {
          lines.push(`  ${node.id}["${node.name.replace(/"/g, "'")}"]`);
          lines.push(`  app --> ${node.id}`);
        }
        process.stdout.write(`${lines.join("\n")}\n`);
      } catch (error) {
        handleCliError(error);
      }
    });

  project
    .command("eject")
    .description("生成一个直接使用官方 SDK 的 standalone 入口")
    .option("--force", "覆盖已有文件")
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const file = join(cwd, "src", "standalone.ts");
        if (existsSync(file) && !options.force) {
          throw new CliError(`文件已存在：${file}，使用 --force 覆盖`, "CONFLICT");
        }
        await mkdir(dirname(file), { recursive: true });
        await writeFile(
          file,
          `import { QQBot } from "@tencent-connect/qqbot-nodejs";

const appId = process.env.QQBOT_APP_ID;
const appSecret = process.env.QQBOT_APP_SECRET;
if (!appId || !appSecret) throw new Error("请设置 QQBOT_APP_ID / QQBOT_APP_SECRET");

const bot = new QQBot({
  appId,
  appSecret,
  logger: console,
  baseUrl: process.env.QQBOT_SANDBOX === "true" ? "https://sandbox.api.sgroup.qq.com" : undefined,
});

bot.on("message", async (_ctx, message) => {
  await bot.sendText(message.replyTarget, \`Echo: \${message.content}\`);
});

process.once("SIGINT", () => bot.stop());
process.once("SIGTERM", () => bot.stop());
await bot.start();
`,
        );
        printSuccess(`已生成 ${file}`);
        printWarn("standalone 入口不包含插件、命令与中间件，需要手动迁移。");
        printLine("运行：pnpm exec tsx src/standalone.ts");
      } catch (error) {
        handleCliError(error);
      }
    });

  project
    .command("add <type> <name>")
    .description("新增 command / middleware / event / service / plugin / deploy")
    .action(async (type: string, name: string, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        await projectAdd(command, globals, type, name);
      } catch (error) {
        handleCliError(error);
      }
    });

  program
    .command("dev")
    .description("开发模式（watch）")
    .option("--no-watch", "不启用 watch")
    .option("--inspect", "启用 Node inspector")
    .allowUnknownOption(true)
    .action(async (options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const pm = projectPackageManager(cwd);
        const hasTs = existsSync(join(cwd, "src/index.ts"));
        const code = hasTs
          ? await run(
              pm,
              [
                "exec",
                "tsx",
                ...(options.inspect ? ["--inspect"] : []),
                ...(options.watch !== false ? ["watch"] : []),
                "src/index.ts",
              ],
              cwd,
            )
          : await run(
              "node",
              [...(options.watch !== false ? ["--watch"] : []), ...(options.inspect ? ["--inspect"] : []), "src/index.js"],
              cwd,
            );
        if (code !== 0) process.exitCode = code;
      } catch (error) {
        handleCliError(error);
      }
    });

  program
    .command("start")
    .description("生产模式启动")
    .allowUnknownOption(true)
    .action(async (_options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        let plan;
        try {
          plan = resolveStartPlan(cwd);
        } catch (error) {
          throw new CliError(error instanceof Error ? error.message : String(error), "USAGE");
        }
        const code = await run("node", [plan.entry], cwd);
        if (code !== 0) process.exitCode = code;
      } catch (error) {
        handleCliError(error);
      }
    });

  program
    .command("build")
    .description("构建项目")
    .action(async (_options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const pm = projectPackageManager(cwd);
        const mode = resolveBuildMode(cwd);
        if (mode === "js") {
          printLine("项目没有 tsconfig.json，使用源码入口，无需构建。");
          return;
        }
        if (mode === "missing-tsconfig") {
          throw new CliError(
            "未找到 tsconfig.json，无法构建 TypeScript 项目。请先补充 tsconfig.json，或使用 qqbot create 重新生成项目模板。",
            "USAGE",
          );
        }
        if (mode === "missing-entry") {
          throw new CliError("未找到入口文件 src/index.ts 或 src/index.js，无法构建。", "USAGE");
        }
        const code = await run(pm, ["exec", "tsc", "-p", "tsconfig.json"], cwd);
        if (code !== 0) process.exitCode = code;
      } catch (error) {
        handleCliError(error);
      }
    });

  program
    .command("test")
    .description("运行测试")
    .allowUnknownOption(true)
    .action(async (_options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const pm = projectPackageManager(cwd);
        const code = await run(pm, ["exec", "vitest", "run"], cwd);
        if (code !== 0) process.exitCode = code;
      } catch (error) {
        handleCliError(error);
      }
    });

  program
    .command("lint")
    .description("运行 ESLint")
    .action(async (_options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const pm = projectPackageManager(cwd);
        const code = await run(pm, ["exec", "eslint", "."], cwd);
        if (code !== 0) process.exitCode = code;
      } catch (error) {
        handleCliError(error);
      }
    });
}
