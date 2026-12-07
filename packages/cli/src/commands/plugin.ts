import type { Command } from "commander";
import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import semver from "semver";
import {
  capture,
  confirm,
  globalOptions,
  projectPackageManager,
  resolveCwd,
  run,
  type GlobalOptions,
} from "../context.js";
import { createPlugin } from "../scaffold.js";
import {
  CliError,
  handleCliError,
  printJson,
  printKeyValue,
  printSuccess,
  printTable,
  printWarn,
} from "../output.js";
import {
  coreVersion,
  entrySpec,
  isLocalSpec,
  readLock,
  readManifest,
  refreshLockEntry,
  removeLockEntry,
  resolveLockEntry,
  splitSpec,
  verifyLockEntry,
  writeLock,
  writeManifest,
} from "../plugin-lock.js";

async function installedVersion(cwd: string, name: string): Promise<string | undefined> {
  try {
    const pkg = JSON.parse(await readFile(join(cwd, "node_modules", name, "package.json"), "utf8")) as {
      version?: string;
    };
    return pkg.version;
  } catch {
    return undefined;
  }
}

async function packageManifest(cwd: string, name: string): Promise<{ version?: string; qqbot?: Record<string, unknown> } | undefined> {
  try {
    return JSON.parse(await readFile(join(cwd, "node_modules", name, "package.json"), "utf8")) as {
      version?: string;
      qqbot?: Record<string, unknown>;
    };
  } catch {
    return undefined;
  }
}

async function latestVersion(cwd: string, name: string): Promise<string | undefined> {
  const result = await capture("npm", ["view", name, "version"], cwd);
  if (result.code !== 0) return undefined;
  return result.stdout.trim() || undefined;
}

const OFFICIAL_PLUGINS = [
  { name: "@qqbot-kit/plugin-admin", description: "管理员命令：状态、插件、命令列表" },
  { name: "@qqbot-kit/plugin-health", description: "健康检查与 Prometheus 指标" },
  { name: "@qqbot-kit/plugin-scheduler", description: "cron 定时消息" },
  { name: "@qqbot-kit/plugin-bing-image", description: "/image 每日 Bing 壁纸" },
];

export function registerPluginCommands(program: Command): void {
  const plugin = program.command("plugin").description("管理 npm 包插件与本地插件");

  plugin
    .command("list")
    .description("列出项目插件")
    .action(async (_options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const manifest = await readManifest(cwd);
        const disabled = new Set(manifest.disabled ?? []);
        const rows: Array<[string, string, string, string]> = [];
        for (const entry of manifest.plugins) {
          const spec = entrySpec(entry);
          const { name } = splitSpec(spec);
          const local = isLocalSpec(spec);
          const version = local ? "local" : ((await installedVersion(cwd, name)) ?? "-");
          rows.push([name, version, disabled.has(name) ? "禁用" : "启用", local ? spec : spec]);
        }
        if (globals.json) {
          printJson({
            ok: true,
            data: rows.map(([name, version, status, spec]) => ({ name, version, status, spec })),
          });
          return;
        }
        printTable(["插件", "版本", "状态", "规格"], rows);
      } catch (error) {
        handleCliError(error);
      }
    });

  plugin
    .command("add <spec>")
    .description("安装 npm 插件或添加本地插件")
    .option("--no-install", "只写入 qqbot.plugins.json，不安装依赖")
    .option("--yes", "跳过安装确认")
    .action(async (spec: string, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        if (!options.yes) {
          if (!process.stdin.isTTY) {
            throw new CliError("非交互环境安装插件请加 --yes", "USAGE");
          }
          const ok = await confirm(`安装插件 ${spec}？`, globals);
          if (!ok) throw new CliError("已取消", "GENERAL");
        }

        if (options.install !== false) {
          const pm = projectPackageManager(cwd);
          if (isLocalSpec(spec)) {
            const local = spec.startsWith("file:") || spec.startsWith("link:") ? spec.slice(5) : spec;
            const absolute = resolve(cwd, local);
            const pkgPath = join(absolute, "package.json");
            if (existsSync(pkgPath)) {
              const pkg = JSON.parse(await readFile(pkgPath, "utf8")) as { name?: string };
              if (pkg.name) {
                const protocol = spec.startsWith("link:") ? "link" : "file";
                const code = await run(pm, ["add", `${pkg.name}@${protocol}:${absolute}`], cwd);
                if (code !== 0) throw new CliError(`安装失败：${spec}`, "GENERAL");
              }
            }
          } else {
            const code = await run(pm, ["add", spec], cwd);
            if (code !== 0) throw new CliError(`安装失败：${spec}`, "GENERAL");
          }
        }

        const manifest = await readManifest(cwd);
        if (
          manifest.plugins.some(
            (entry) => entrySpec(entry) === spec || splitSpec(entrySpec(entry)).name === splitSpec(spec).name,
          )
        ) {
          throw new CliError(`插件已存在：${spec}`, "CONFLICT");
        }
        manifest.plugins.push(spec);
        await writeManifest(cwd, manifest);

        const { name, entry } = await resolveLockEntry(cwd, spec);
        const lock = await readLock(cwd);
        lock.core = await coreVersion(cwd);
        lock.plugins[name] = entry;
        await writeLock(cwd, lock);

        if (globals.json) {
          printJson({ ok: true, data: { spec, manifest: "qqbot.plugins.json", lock: "qqbot.lock.json" } });
        } else {
          printSuccess(`已添加插件 ${spec}`);
        }
      } catch (error) {
        handleCliError(error);
      }
    });

  plugin
    .command("verify")
    .description("校验锁文件记录的插件版本与 integrity")
    .action(async (_options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const lock = await readLock(cwd);
        const names = Object.keys(lock.plugins);
        if (names.length === 0) {
          if (globals.json) printJson({ ok: true, data: [] });
          else printWarn("锁文件中没有插件记录。");
          return;
        }
        const rows: Array<[string, string, string]> = [];
        let failed = 0;
        for (const name of names) {
          const verification = await verifyLockEntry(cwd, name, lock.plugins[name]!);
          if (verification.status === "version-mismatch" || verification.status === "integrity-mismatch") {
            failed += 1;
          }
          rows.push([name, verification.status, verification.detail ?? "-"]);
        }
        if (globals.json) {
          printJson({
            ok: failed === 0,
            data: rows.map(([name, status, detail]) => ({ name, status, detail })),
          });
          return;
        }
        printTable(["插件", "状态", "详情"], rows);
        if (failed > 0) throw new CliError(`${failed} 个插件校验失败`, "GENERAL");
      } catch (error) {
        handleCliError(error);
      }
    });

  plugin
    .command("remove <name>")
    .description("移除插件")
    .option("--no-uninstall", "只从清单移除，不卸载 npm 包")
    .action(async (name: string, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const manifest = await readManifest(cwd);
        const index = manifest.plugins.findIndex((entry) => {
          const spec = entrySpec(entry);
          return spec === name || splitSpec(spec).name === name;
        });
        if (index < 0) throw new CliError(`未找到插件：${name}`, "NOT_FOUND");
        const [removed] = manifest.plugins.splice(index, 1);
        manifest.disabled = (manifest.disabled ?? []).filter((item) => item !== name);
        await writeManifest(cwd, manifest);
        await removeLockEntry(cwd, name);
        const spec = entrySpec(removed!);
        if (!isLocalSpec(spec) && options.uninstall !== false) {
          const pm = projectPackageManager(cwd);
          await run(pm, ["remove", splitSpec(spec).name], cwd);
        }
        if (globals.json) printJson({ ok: true, data: { name } });
        else printSuccess(`已移除插件 ${name}`);
      } catch (error) {
        handleCliError(error);
      }
    });

  for (const action of ["enable", "disable"] as const) {
    plugin
      .command(`${action} <name>`)
      .description(action === "enable" ? "启用插件" : "禁用插件")
      .action(async (name: string, _options, command: Command) => {
        const globals = globalOptions(command);
        try {
          const cwd = resolveCwd(globals);
          const manifest = await readManifest(cwd);
          const exists = manifest.plugins.some((entry) => {
            const spec = entrySpec(entry);
            return spec === name || splitSpec(spec).name === name;
          });
          if (!exists) throw new CliError(`未找到插件：${name}`, "NOT_FOUND");
          const disabled = new Set(manifest.disabled ?? []);
          if (action === "disable") disabled.add(name);
          else disabled.delete(name);
          manifest.disabled = [...disabled];
          await writeManifest(cwd, manifest);
          if (globals.json) printJson({ ok: true, data: { name, enabled: action === "enable" } });
          else printSuccess(`${action === "enable" ? "已启用" : "已禁用"} ${name}`);
        } catch (error) {
          handleCliError(error);
        }
      });
  }

  plugin
    .command("check")
    .description("检查插件更新")
    .action(async (_options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const manifest = await readManifest(cwd);
        const rows: Array<[string, string, string, string]> = [];
        for (const entry of manifest.plugins) {
          const spec = entrySpec(entry);
          if (isLocalSpec(spec)) continue;
          const { name, range } = splitSpec(spec);
          const installed = (await installedVersion(cwd, name)) ?? "-";
          const latest = (await latestVersion(cwd, name)) ?? "-";
          const status = installed === latest ? "最新" : "可更新";
          rows.push([name, installed, latest, range ?? status]);
        }
        if (globals.json) printJson({ ok: true, data: rows.map(([name, installed, latest, range]) => ({ name, installed, latest, range })) });
        else printTable(["插件", "已安装", "最新", "范围"], rows);
      } catch (error) {
        handleCliError(error);
      }
    });

  plugin
    .command("update [name]")
    .description("更新插件")
    .option("--latest", "更新到 latest")
    .action(async (name: string | undefined, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const manifest = await readManifest(cwd);
        const targets = name
          ? manifest.plugins.filter((entry) => splitSpec(entrySpec(entry)).name === name)
          : manifest.plugins;
        if (targets.length === 0) throw new CliError(name ? `未找到插件：${name}` : "没有插件", "NOT_FOUND");
        const pm = projectPackageManager(cwd);
        for (const entry of targets) {
          const spec = entrySpec(entry);
          if (isLocalSpec(spec)) continue;
          const pkg = splitSpec(spec).name;
          const code = await run(pm, options.latest ? ["add", `${pkg}@latest`] : ["update", pkg], cwd);
          if (code !== 0) throw new CliError(`更新失败：${pkg}`, "GENERAL");
          await refreshLockEntry(cwd, spec);
        }
        if (globals.json) printJson({ ok: true, data: { updated: targets.map(entrySpec) } });
        else printSuccess("插件更新完成");
      } catch (error) {
        handleCliError(error);
      }
    });

  plugin
    .command("create <name>")
    .description("创建插件包")
    .option("--dir <dir>", "目标目录")
    .option("--description <text>", "描述")
    .action(async (name: string, options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const target = await createPlugin({
          name,
          cwd,
          dir: options.dir,
          description: options.description,
          local: true,
        });
        if (globals.json) printJson({ ok: true, data: { path: target } });
      } catch (error) {
        handleCliError(error);
      }
    });

  plugin
    .command("link <path>")
    .description("把本地插件目录加入项目")
    .action(async (path: string, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const absolute = resolve(cwd, path);
        if (!existsSync(join(absolute, "package.json"))) {
          throw new CliError(`本地插件缺少 package.json：${absolute}`, "USAGE");
        }
        const manifest = await readManifest(cwd);
        const relative = `file:${absolute}`;
        if (manifest.plugins.some((entry) => entrySpec(entry) === relative)) {
          throw new CliError(`插件已存在：${relative}`, "CONFLICT");
        }
        manifest.plugins.push(relative);
        await writeManifest(cwd, manifest);
        const pm = projectPackageManager(cwd);
        await run(pm, ["add", relative], cwd);
        const { name, entry } = await resolveLockEntry(cwd, relative);
        const lock = await readLock(cwd);
        lock.core = await coreVersion(cwd);
        lock.plugins[name] = entry;
        await writeLock(cwd, lock);
        if (globals.json) printJson({ ok: true, data: { path: absolute, lock: "qqbot.lock.json" } });
        else printSuccess(`已链接本地插件 ${absolute}`);
      } catch (error) {
        handleCliError(error);
      }
    });

  plugin
    .command("doctor")
    .description("检查插件清单、安装状态与兼容性")
    .action(async (_options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const manifest = await readManifest(cwd);
        const lock = await readLock(cwd);
        const checks: Array<{ name: string; status: string; detail: string }> = [];
        for (const entry of manifest.plugins) {
          const spec = entrySpec(entry);
          const { name } = splitSpec(spec);
          if (isLocalSpec(spec)) {
            const local = spec.startsWith("file:") || spec.startsWith("link:") ? spec.slice(5) : spec;
            const path = resolve(cwd, local);
            const targetExists = existsSync(path);
            const isDirectory = targetExists && statSync(path).isDirectory();
            const hasPackage = isDirectory && existsSync(join(path, "package.json"));
            const locked = Object.values(lock.plugins).find((item) => item.spec === spec || item.path === path);
            checks.push({
              name,
              status: targetExists ? (locked ? "ok" : "warn") : "fail",
              detail: `${path}${hasPackage ? "" : " · 单文件/无 package.json"}${
                locked ? " · locked" : " · 未写入 qqbot.lock.json"
              }`,
            });
            continue;
          }
          const pkg = await packageManifest(cwd, name);
          if (!pkg) {
            checks.push({ name, status: "fail", detail: "未安装" });
            continue;
          }
          const coreRange = pkg.qqbot?.core as string | undefined;
          const compatible = coreRange ? semver.satisfies(lock.core, coreRange, { includePrerelease: true }) : true;
          const locked = lock.plugins[name];
          const lockOk = locked?.version === pkg.version;
          checks.push({
            name,
            status: compatible ? (lockOk ? "ok" : "warn") : "fail",
            detail: `${pkg.version ?? "-"}${coreRange ? ` · core ${coreRange}` : ""}${
              locked ? ` · lock ${locked.version ?? "-"}` : " · 未写入 qqbot.lock.json"
            }`,
          });
        }
        if (globals.json) printJson({ ok: checks.every((check) => check.status === "ok"), data: checks });
        else printTable(["插件", "状态", "详情"], checks.map((check) => [check.name, check.status, check.detail]));
      } catch (error) {
        handleCliError(error);
      }
    });

  plugin
    .command("lock")
    .description("根据清单与已安装版本生成 qqbot.lock.json")
    .action(async (_options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const manifest = await readManifest(cwd);
        const lock = await readLock(cwd);
        lock.core = await coreVersion(cwd);
        lock.plugins = {};
        for (const entry of manifest.plugins) {
          const spec = entrySpec(entry);
          const { name, entry: lockEntry } = await resolveLockEntry(cwd, spec);
          lock.plugins[name] = lockEntry;
        }
        await writeLock(cwd, lock);
        if (globals.json) printJson({ ok: true, data: lock });
        else {
          printSuccess(`已写入 qqbot.lock.json（${Object.keys(lock.plugins).length} 个插件）`);
          printTable(
            ["插件", "版本", "来源"],
            Object.entries(lock.plugins).map(([name, entry]) => [
              name,
              entry.version ?? "-",
              entry.local ? (entry.path ?? "local") : (entry.resolved ?? "npm"),
            ]),
          );
        }
      } catch (error) {
        handleCliError(error);
      }
    });

  plugin
    .command("search [query]")
    .description("搜索 npm 上的 qqbot-kit 插件")
    .action(async (query: string | undefined, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const text = query?.trim() || "qqbot-kit";
        const response = await fetch(
          `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(text)}&size=20`,
        );
        if (!response.ok) throw new CliError(`npm 搜索失败：HTTP ${response.status}`, "NETWORK");
        const data = (await response.json()) as {
          objects?: Array<{
            package?: { name?: string; version?: string; description?: string; keywords?: string[] };
          }>;
        };
        const npmResults = (data.objects ?? [])
          .map((item) => item.package)
          .filter((pkg): pkg is { name: string; version?: string; description?: string; keywords?: string[] } => {
            if (!pkg?.name) return false;
            return (
              pkg.name.startsWith("@qqbot-kit/") ||
              pkg.name.includes("qqbot-kit") ||
              pkg.keywords?.includes("qqbot-kit-plugin") === true
            );
          });

        const official = await Promise.all(
          OFFICIAL_PLUGINS.filter(
            (pkg) =>
              !text ||
              pkg.name.includes(text) ||
              pkg.description.includes(text) ||
              text === "qqbot-kit" ||
              text === "qqbot",
          ).map(async (pkg) => ({
            name: pkg.name,
            version: await latestVersion(cwd, pkg.name),
            description: pkg.description,
          })),
        );
        const merged = new Map<string, { name: string; version?: string; description?: string }>();
        for (const pkg of [...official, ...npmResults]) {
          if (pkg.name) merged.set(pkg.name, pkg);
        }
        const results = [...merged.values()];
        if (globals.json) printJson({ ok: true, data: results });
        else if (results.length === 0) {
          printWarn("没有找到匹配的插件。可以直接 `qqbot plugin add <npm包名>`。");
        } else {
          printTable(
            ["名称", "版本", "说明"],
            results.map((pkg) => [pkg.name, pkg.version ?? "-", pkg.description ?? ""]),
          );
        }
      } catch (error) {
        handleCliError(error);
      }
    });

  plugin
    .command("info <name>")
    .description("查看 npm 插件信息")
    .action(async (name: string, _options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const result = await capture("npm", ["view", name, "--json"], cwd);
        if (result.code !== 0) throw new CliError(result.stderr.trim() || `未找到插件：${name}`, "NOT_FOUND");
        const data = JSON.parse(result.stdout) as Record<string, unknown>;
        if (globals.json) printJson({ ok: true, data });
        else
          printKeyValue([
            ["名称", data.name],
            ["版本", data.version],
            ["描述", data.description],
            ["许可证", data.license],
            ["主页", data.homepage],
          ]);
      } catch (error) {
        handleCliError(error);
      }
    });

  plugin
    .command("pack")
    .description("校验插件包并执行 npm pack --dry-run")
    .action(async (_options, command: Command) => {
      const globals = globalOptions(command);
      try {
        const cwd = resolveCwd(globals);
        const pkgPath = join(cwd, "package.json");
        if (!existsSync(pkgPath)) throw new CliError("当前目录没有 package.json", "USAGE");
        const pkg = JSON.parse(await readFile(pkgPath, "utf8")) as { qqbot?: { kind?: string } };
        if (pkg.qqbot?.kind !== "plugin") printWarn("package.json 未声明 qqbot.kind = plugin");
        const result = await capture("npm", ["pack", "--dry-run"], cwd);
        if (result.code !== 0) throw new CliError(result.stderr.trim() || "npm pack 失败", "GENERAL");
        if (globals.json) printJson({ ok: true, data: { output: result.stdout } });
        else process.stdout.write(result.stdout);
      } catch (error) {
        handleCliError(error);
      }
    });
}
