import { Command } from "commander";
import { registerBotCommands } from "./commands/bot.js";
import { registerMessageCommands } from "./commands/messages.js";
import { registerManagementCommands } from "./commands/management.js";
import { registerProjectCommands } from "./commands/project.js";
import { registerPluginCommands } from "./commands/plugin.js";
import { registerSchedulerCommands } from "./commands/scheduler.js";
import { registerSystemCommands } from "./commands/system.js";
import { setOutputOptions } from "./output.js";

const program = new Command();

program
  .name("qqbot")
  .description("QQ 官方机器人第三方框架与开发脚手架")
  .version("0.1.4", "-V, --version", "显示版本")
  .option("--bot <alias>", "使用的机器人别名")
  .option("--config <path>", "指定 qqbot.config.* 路径")
  .option("--cwd <dir>", "工作目录")
  .option("--json", "以 JSON 输出")
  .option("--quiet", "减少输出")
  .option("--verbose", "详细日志")
  .option("--debug", "调试日志与堆栈")
  .option("--no-color", "禁用颜色")
  .option("--sandbox", "使用沙箱环境")
  .showHelpAfterError("（使用 --help 查看帮助）")
  .hook("preAction", (_thisCommand, actionCommand) => {
    const options = actionCommand.optsWithGlobals() as Record<string, unknown>;
    if (options.color === false) process.env.NO_COLOR = "1";
    setOutputOptions({
      json: Boolean(options.json),
      quiet: Boolean(options.quiet),
      verbose: Boolean(options.verbose),
      debug: Boolean(options.debug),
    });
  });

registerBotCommands(program);
registerMessageCommands(program);
registerManagementCommands(program);
registerProjectCommands(program);
registerPluginCommands(program);
registerSchedulerCommands(program);
registerSystemCommands(program);

program.parseAsync(process.argv).catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
