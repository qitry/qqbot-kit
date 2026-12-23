import { createServer, type Server } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { definePlugin } from "@qqbot-kit/core";
import { z } from "zod";

interface AppShape {
  bots?: Array<{ config?: { alias?: string }; ready?: boolean }>;
}

// Constant-time comparison so token checks do not leak length/prefix timing.
function tokenMatches(expected: string, received: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(received, "utf8");
  if (a.length !== b.length) {
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

export default definePlugin({
  name: "@qqbot-kit/plugin-health",
  configSchema: z.object({
    host: z.string().default("127.0.0.1"),
    port: z.number().int().positive().default(9090),
    token: z.string().optional(),
  }),
  apply(ctx, config) {
    const host = String(config.host ?? "127.0.0.1");
    const port = Number(config.port ?? 9090);
    const token = config.token ? String(config.token) : "";
    const startedAt = Date.now();
    let server: Server | undefined;

    const bots = () => (ctx.app as AppShape).bots ?? [];

    server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      const send = (status: number, body: string, type = "application/json") => {
        res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
        res.end(body);
      };

      if (token) {
        const auth = req.headers.authorization ?? "";
        // Only the Authorization header is accepted. Query-parameter tokens
        // leak into access logs, proxy logs and browser history.
        if (!tokenMatches(`Bearer ${token}`, auth)) {
          send(401, JSON.stringify({ error: "unauthorized" }));
          return;
        }
      }

      if (url.pathname === "/healthz") {
        send(200, JSON.stringify({ status: "ok", uptime: process.uptime() }));
        return;
      }

      if (url.pathname === "/readyz") {
        const list = bots();
        const ready = list.length > 0 && list.every((bot) => bot.ready);
        send(
          ready ? 200 : 503,
          JSON.stringify({
            status: ready ? "ready" : "not-ready",
            bots: list.map((bot) => ({ alias: bot.config?.alias ?? "-", ready: Boolean(bot.ready) })),
          }),
        );
        return;
      }

      if (url.pathname === "/metrics") {
        const list = bots();
        const ready = list.filter((bot) => bot.ready).length;
        const lines = [
          "# HELP qqbot_uptime_seconds Process uptime in seconds.",
          "# TYPE qqbot_uptime_seconds gauge",
          `qqbot_uptime_seconds ${((Date.now() - startedAt) / 1000).toFixed(3)}`,
          "# HELP qqbot_bots_total Configured bots.",
          "# TYPE qqbot_bots_total gauge",
          `qqbot_bots_total ${list.length}`,
          "# HELP qqbot_bots_ready Bots in ready state.",
          "# TYPE qqbot_bots_ready gauge",
          `qqbot_bots_ready ${ready}`,
          "",
        ];
        send(200, lines.join("\n"), "text/plain; version=0.0.4");
        return;
      }

      send(404, JSON.stringify({ error: "not found" }));
    });

    server.on("error", (error) => {
      ctx.logger.error("health server failed", { host, port, error: error.message });
    });
    server.listen(port, host, () => {
      ctx.logger.info("health server listening", { host, port });
    });

    ctx.effect(() => {
      server?.close();
    });
  },
});
