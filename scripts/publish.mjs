#!/usr/bin/env node
import { spawnSync } from "node:child_process";

const otpArg = process.argv.find((arg) => arg.startsWith("--otp="));
const otp = otpArg?.slice("--otp=".length);

const order = [
  "@qqbot-kit/core",
  "@qqbot-kit/testing",
  "@qqbot-kit/plugin-admin",
  "@qqbot-kit/plugin-health",
  "@qqbot-kit/plugin-scheduler",
  "@qqbot-kit/plugin-bing-image",
  "@qqbot-kit/plugin-fun",
  "@qqbot-kit/plugin-lab",
  "@qqbot-kit/plugin-lab-sandbox",
  "@qqbot-kit/plugin-ai",
  "@qqbot-kit/cli",
  "create-qqbot-kit",
];

const who = spawnSync("npm", ["whoami"], { encoding: "utf8" });
if (who.status !== 0) {
  console.error("npm 未登录，请先 npm login。");
  process.exit(1);
}
console.log(`npm user: ${who.stdout.trim()}`);

for (const name of order) {
  const local = spawnSync(
    "pnpm",
    ["--silent", "--filter", name, "exec", "node", "-p", "require('./package.json').version"],
    { encoding: "utf8" },
  );
  const localVersion = local.stdout.trim();
  const latest = spawnSync("npm", ["view", name, "version"], { encoding: "utf8" });
  if (localVersion && latest.status === 0 && latest.stdout.trim() === localVersion) {
    console.log(`skip ${name}@${localVersion} (already published)`);
    continue;
  }

  console.log(`\n=== publishing ${name}@${localVersion || "?"} ===`);
  const args = ["--filter", name, "publish", "--access", "public", "--no-git-checks"];
  if (otp) args.push("--otp", otp);
  const result = spawnSync("pnpm", args, { stdio: "inherit" });
  if (result.status !== 0) {
    console.error(`发布失败：${name}`);
    process.exit(result.status ?? 1);
  }
}

console.log("\n全部包发布完成。");
