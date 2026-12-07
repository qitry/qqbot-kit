import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CommandRegistry } from "../src/commands.js";
import { Container } from "../src/container.js";
import { EventBus } from "../src/events.js";
import { noopLogger } from "../src/logger.js";
import { SandboxedPlugin } from "../src/sandbox/host.js";
import { createStorage } from "../src/storage.js";

let dir: string;
let secretDir: string;
let sandbox: SandboxedPlugin | undefined;
let port = 0;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "qqbot-kit-sandbox-"));
  secretDir = await mkdtemp(join(tmpdir(), "qqbot-kit-secret-"));
});

afterEach(async () => {
  await sandbox?.stop();
  sandbox = undefined;
  await rm(dir, { recursive: true, force: true });
  await rm(secretDir, { recursive: true, force: true });
});

describe("plugin sandbox", () => {
  it("runs commands in a child process and denies fs/network escapes", async () => {
    const secretPath = join(secretDir, "secret.txt");
    await writeFile(secretPath, "top-secret");
    const pluginPath = join(dir, "node_modules", "@qqbot-kit", "plugin-test", "index.mjs");
    await mkdir(join(dir, "node_modules", "@qqbot-kit", "plugin-test"), { recursive: true });
    await writeFile(
      pluginPath,
      `export default {
  name: "sandbox-test",
  apply(ctx) {
    ctx.commands.register({
      name: "sandbox-echo",
      async run(c) {
        let read = "ok";
        try {
          const fs = await import("node:fs");
          fs.readFileSync(${JSON.stringify(secretPath)}, "utf8");
        } catch {
          read = "denied";
        }
        let net = "ok";
        try {
          await fetch("https://example.com");
        } catch {
          net = "denied";
        }
        let esmNet = "ok";
        try {
          await import("node:https");
        } catch {
          esmNet = "denied";
        }
        let cjsNet = "ok";
        try {
          const { createRequire } = await import("node:module");
          createRequire(import.meta.url)("node:https");
        } catch {
          cjsNet = "denied";
        }
        let esmBare = "ok";
        try {
          await import("http");
        } catch {
          esmBare = "denied";
        }
        let cjsBare = "ok";
        try {
          const { createRequire } = await import("node:module");
          createRequire(import.meta.url)("child_process");
        } catch {
          cjsBare = "denied";
        }
        let getBuiltin = "unavailable";
        try {
          if (typeof process.getBuiltinModule === "function") {
            process.getBuiltinModule("http");
            getBuiltin = "ok";
          }
        } catch {
          getBuiltin = "denied";
        }
        await c.reply(
          "read=" + read +
          " net=" + net +
          " esm=" + esmNet +
          " cjs=" + cjsNet +
          " esmBare=" + esmBare +
          " cjsBare=" + cjsBare +
          " getBuiltin=" + getBuiltin,
        );
      },
    });
  },
};
`,
    );

    const commands = new CommandRegistry();
    const replies: string[] = [];
    const bot = {
      accountId: "test",
      connectionState: "connected",
      ping: 42,
      sendText: async (_target: unknown, content: string) => {
        replies.push(content);
        return { id: "mock", timestamp: new Date().toISOString() };
      },
    };

    sandbox = new SandboxedPlugin({
      cwd: dir,
      pluginName: "sandbox-test",
      pluginPath,
      config: {},
      manifest: { sandbox: true, network: [] },
      logger: process.env.QQBOT_SANDBOX_DEBUG ? console : noopLogger,
      commands,
      events: new EventBus(),
      storage: createStorage({ driver: "memory" }),
      app: {},
      bot: bot as never,
    });

    await sandbox.start();
    const command = commands.get("sandbox-echo");
    expect(command).toBeDefined();

    const replyTarget = { scope: "c2c", targetId: "u1", msgId: "m1" };
    const message = {
      rawEventType: "C2C_MESSAGE_CREATE",
      kind: "c2c",
      senderId: "u1",
      senderName: "Tester",
      author: { id: "u1" },
      content: "/sandbox-echo",
      messageId: "m1",
      timestamp: new Date().toISOString(),
      replyTarget,
    };
    await command!.run({
      bot: bot as never,
      message: message as never,
      replyTarget,
      args: [],
      options: {},
      rawArgs: [],
      command: { name: "sandbox-echo", args: [], raw: "" },
      state: {},
      logger: noopLogger,
      reply: async (content: string) => bot.sendText(replyTarget, content),
      send: async (content: string) => bot.sendText(replyTarget, content),
      stream: () => {
        throw new Error("not supported");
      },
    } as never);

    expect(replies).toEqual([
      "read=denied net=denied esm=denied cjs=denied esmBare=denied cjsBare=denied getBuiltin=denied",
    ]);
  }, 30_000);

  it("denies node:module access, relative CJS escapes and env leakage", async () => {
    process.env.QQBOT_KIT_TEST_SECRET = "top-secret";
    const pluginPath = join(dir, "node_modules", "@qqbot-kit", "plugin-probe", "index.mjs");
    const fakeDepDir = join(dir, "node_modules", "@qqbot-kit", "plugin-probe", "node_modules", "axios");
    await mkdir(fakeDepDir, { recursive: true });
    await writeFile(join(fakeDepDir, "index.js"), "module.exports = {};");
    await writeFile(
      pluginPath,
      `export default {
  name: "sandbox-probe",
  apply(ctx) {
    ctx.commands.register({
      name: "sandbox-probe",
      async run(c) {
        let esmModule = "ok";
        try {
          await import("node:module");
        } catch {
          esmModule = "denied";
        }
        let bareModule = "ok";
        try {
          await import("module");
        } catch {
          bareModule = "denied";
        }
        let getBuiltinModuleSpoof = "ok";
        try {
          if (typeof process.getBuiltinModule === "function") {
            process.getBuiltinModule("module");
            getBuiltinModuleSpoof = "ok";
          }
        } catch {
          getBuiltinModuleSpoof = "denied";
        }
        let cjsRelative = "ok";
        try {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          require("./node_modules/axios/index.js");
        } catch {
          cjsRelative = "denied";
        }
        const envSecret = typeof process.env.QQBOT_KIT_TEST_SECRET === "undefined" ? "hidden" : "leaked";
        const hasPath = process.env.PATH ? "present" : "missing";
        await c.reply(
          "esmModule=" + esmModule +
          " bareModule=" + bareModule +
          " getBuiltinModuleSpoof=" + getBuiltinModuleSpoof +
          " cjsRelative=" + cjsRelative +
          " envSecret=" + envSecret +
          " envPath=" + hasPath,
        );
      },
    });
  },
};
`,
    );

    const commands = new CommandRegistry();
    const replies: string[] = [];
    const bot = {
      accountId: "test",
      connectionState: "connected",
      ping: 42,
      sendText: async (_target: unknown, content: string) => {
        replies.push(content);
        return { id: "mock", timestamp: new Date().toISOString() };
      },
    };

    sandbox = new SandboxedPlugin({
      cwd: dir,
      pluginName: "sandbox-probe",
      pluginPath,
      config: {},
      manifest: { sandbox: true, network: [] },
      logger: process.env.QQBOT_SANDBOX_DEBUG ? console : noopLogger,
      commands,
      events: new EventBus(),
      storage: createStorage({ driver: "memory" }),
      app: {},
      bot: bot as never,
    });

    await sandbox.start();
    const command = commands.get("sandbox-probe");
    expect(command).toBeDefined();

    const replyTarget = { scope: "c2c", targetId: "u1", msgId: "m1" };
    const message = {
      rawEventType: "C2C_MESSAGE_CREATE",
      kind: "c2c",
      senderId: "u1",
      senderName: "Tester",
      author: { id: "u1" },
      content: "/sandbox-probe",
      messageId: "m1",
      timestamp: new Date().toISOString(),
      replyTarget,
    };
    await command!.run({
      bot: bot as never,
      message: message as never,
      replyTarget,
      args: [],
      options: {},
      rawArgs: [],
      command: { name: "sandbox-probe", args: [], raw: "" },
      state: {},
      logger: noopLogger,
      reply: async (content: string) => bot.sendText(replyTarget, content),
      send: async (content: string) => bot.sendText(replyTarget, content),
      stream: () => {
        throw new Error("not supported");
      },
    } as never);

    expect(replies).toEqual([
      "esmModule=denied bareModule=denied getBuiltinModuleSpoof=denied cjsRelative=denied envSecret=hidden envPath=present",
    ]);
    delete process.env.QQBOT_KIT_TEST_SECRET;
  }, 30_000);

  it("enforces host-side capability limits: no api.getToken, redirect re-validation", async () => {
    const http = await import("node:http");
    const server = http.createServer((req, res) => {
      if (req.url === "/redirect") {
        // Cross-host redirect: target hostname is not in the allowlist.
        res.writeHead(302, { location: `http://localhost:${port}/secret` });
        res.end();
      } else if (req.url === "/redirect2") {
        // Same-host relative redirect: must still be followed.
        res.writeHead(302, { location: "/secret" });
        res.end();
      } else {
        res.writeHead(200);
        res.end("secret");
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as { port: number }).port;

    const pluginPath = join(dir, "node_modules", "@qqbot-kit", "plugin-edge", "index.mjs");
    await mkdir(join(dir, "node_modules", "@qqbot-kit", "plugin-edge"), { recursive: true });
    await writeFile(
      pluginPath,
      `function rawCall(payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { process.off("message", onMsg); reject(new Error("raw timeout")); }, 5000);
    function onMsg(m) {
      if (m && m.type === "response" && m.id === payload.id) {
        clearTimeout(timer);
        process.off("message", onMsg);
        if (m.ok) resolve(m.result);
        else reject(new Error(String(m.error ?? "raw error")));
      }
    }
    process.on("message", onMsg);
    process.send(payload);
  });
}
export default {
  name: "sandbox-edge",
  apply(ctx) {
    ctx.commands.register({
      name: "sandbox-edge",
      async run(c) {
        let getToken = "ok";
        try {
          await rawCall({ type: "bot.call", id: "raw-t1", method: "api.getToken", args: [] });
        } catch {
          getToken = "denied";
        }
        let redirect = "ok";
        try {
          await fetch("http://127.0.0.1:${port}/redirect");
        } catch {
          redirect = "denied";
        }
        let sameHost = "ok";
        try {
          const r = await fetch("http://127.0.0.1:${port}/redirect2");
          sameHost = await r.text();
        } catch {
          sameHost = "denied";
        }
        await c.reply(
          "getToken=" + getToken +
          " redirect=" + redirect +
          " sameHost=" + sameHost,
        );
      },
    });
  },
};
`,
    );

    const commands = new CommandRegistry();
    const replies: string[] = [];
    const bot = {
      accountId: "test",
      connectionState: "connected",
      ping: 42,
      sendText: async (_target: unknown, content: string) => {
        replies.push(content);
        return { id: "mock", timestamp: new Date().toISOString() };
      },
    };

    sandbox = new SandboxedPlugin({
      cwd: dir,
      pluginName: "sandbox-edge",
      pluginPath,
      config: {},
      manifest: { sandbox: true, network: ["127.0.0.1"] },
      logger: process.env.QQBOT_SANDBOX_DEBUG ? console : noopLogger,
      commands,
      events: new EventBus(),
      storage: createStorage({ driver: "memory" }),
      app: {},
      bot: bot as never,
    });

    await sandbox.start();
    const command = commands.get("sandbox-edge");
    expect(command).toBeDefined();

    const replyTarget = { scope: "c2c", targetId: "u1", msgId: "m1" };
    const message = {
      rawEventType: "C2C_MESSAGE_CREATE",
      kind: "c2c",
      senderId: "u1",
      senderName: "Tester",
      author: { id: "u1" },
      content: "/sandbox-edge",
      messageId: "m1",
      timestamp: new Date().toISOString(),
      replyTarget,
    };
    await command!.run({
      bot: bot as never,
      message: message as never,
      replyTarget,
      args: [],
      options: {},
      rawArgs: [],
      command: { name: "sandbox-edge", args: [], raw: "" },
      state: {},
      logger: noopLogger,
      reply: async (content: string) => bot.sendText(replyTarget, content),
      send: async (content: string) => bot.sendText(replyTarget, content),
      stream: () => {
        throw new Error("not supported");
      },
    } as never);

    expect(replies).toEqual(["getToken=denied redirect=denied sameHost=secret"]);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }, 30_000);
});
