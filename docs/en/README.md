# qqbot-kit Documentation

A third-party framework and CLI for QQ official bots. Install the latest release.

> Not affiliated with Tencent. QQ is a trademark of Tencent.

## Packages

| Package | Description |
|---|---|
| `@qqbot-kit/cli` | CLI, command `qqbot` |
| `@qqbot-kit/core` | Runtime framework |
| `@qqbot-kit/testing` | Testing utilities |
| `@qqbot-kit/plugin-admin` | Admin commands |
| `@qqbot-kit/plugin-health` | Health checks and metrics |
| `@qqbot-kit/plugin-scheduler` | Cron messages |
| `@qqbot-kit/plugin-bing-image` | `/image` daily Bing wallpaper |
| `@qqbot-kit/plugin-ai` | OpenAI-compatible AI chat |
| `@qqbot-kit/plugin-fun` | Entertainment toolbox |
| `@qqbot-kit/plugin-lab` | Plugin capability lab (test) |
| `@qqbot-kit/plugin-lab-sandbox` | Sandbox lab (test) |
| `create-qqbot-kit` | `pnpm create qqbot-kit` entry |

## Reading paths

### First time

```text
Usage → CLI reference → Configuration
```

1. [Usage](./usage.md): install, bind, scaffold, messaging, events.
2. [CLI reference](./cli.md): commands and options.
3. [Configuration](./configuration.md): bots, middleware, plugins, storage.

### Production

```text
Deployment → Configuration → Plugins
```

1. [Deployment](./deployment.md): Docker, systemd, health, logs, security, upgrades.
2. [Configuration](./configuration.md): production settings.
3. [Plugins](./plugins.md): lockfile and official plugins.

### Plugin authoring

```text
Plugin development overview → Getting started → Commands/events/storage → Sandbox/testing/publishing
```

Start with the [plugin development overview](./plugin-development/README.md).

## Documentation

| Document | Contents | Audience |
|---|---|---|
| [Usage](./usage.md) | Install, bind, project, messages, media, events, groups, guilds, plugins | Everyone |
| [CLI reference](./cli.md) | All commands, options, examples, exit codes | Everyone |
| [Configuration](./configuration.md) | Loading, fields, defaults, env, credentials | Developers/ops |
| [Runtime API](./runtime.md) | App, lifecycle, DI, commands, middleware, events, storage, multi-bot | Framework users |
| [Plugins](./plugins.md) | Install, lockfile, official plugins, scheduler, security | Users |
| [Plugin development](./plugin-development/README.md) | 17 focused chapters | Plugin authors |
| [Sandbox](./sandbox.md) | Child process, permissions, network allowlist, limits | Authors/ops |
| [Deployment](./deployment.md) | Docker, systemd, health, logs, security, upgrades | Ops |
| [API coverage](./api-coverage.md) | Endpoints, CLI, permissions, limits | Developers |
| [Tutorial: AI group admin bot](./guides/ai-group-admin.md) | Build from scratch, group admin, panels, production | Everyone |

Machine-readable API matrix: [`../api-coverage.json`](../api-coverage.json).

## Plugin development chapters

| Document | Contents |
|---|---|
| [Overview](./plugin-development/README.md) | Capability map, learning path, official references |
| [Getting started](./plugin-development/getting-started.md) | Create, build, link, first command |
| [Package and manifest](./plugin-development/manifest.md) | `package.json`, entry, scope, versioning |
| [Lifecycle and dependencies](./plugin-development/lifecycle.md) | `apply`, `onReady`, `onStop`, `ctx.effect`, ordering |
| [Plugin context](./plugin-development/context.md) | Every `ctx` field |
| [Commands](./plugin-development/commands.md) | Args, options, authorization, cooldown, return values |
| [Events](./plugin-development/events.md) | `bot:message`, `bot:interaction`, `bot:raw` |
| [Middleware](./plugin-development/middleware.md) | Pipeline and registration timing |
| [Storage](./plugin-development/storage.md) | Namespaces, TTL, file/memory drivers |
| [Services](./plugin-development/services.md) | `provide` / `inject` / `resolve` |
| [Messages and media](./plugin-development/messaging.md) | Text, Markdown, images, files, voice, streaming |
| [Configuration](./plugin-development/configuration.md) | `configSchema`, merging, env |
| [Sandbox](./plugin-development/sandbox.md) | Child process, allowlist, limits |
| [Testing](./plugin-development/testing.md) | `@qqbot-kit/testing`, command/event tests |
| [Build and publish](./plugin-development/publishing.md) | tsup, `npm pack`, publishing, lockfile |
| [Best practices](./plugin-development/best-practices.md) | Security, idempotency, performance, cleanup |
| [Troubleshooting](./plugin-development/troubleshooting.md) | Common errors and diagnostics |

## Quick start

```bash
pnpm add -g @qqbot-kit/cli@latest
qqbot bot bind --alias main
qqbot create my-bot --template basic --bot main
cd my-bot
qqbot project link main
pnpm dev
```

Send `/ping` to the bot in QQ. A `pong` reply means the pipeline works.

## Boundaries

- The official platform has no public bot-creation API. `bot bind` only binds an existing bot.
- Webhook mode is not supported yet. Use WebSocket.
- Some group APIs are invite-only.
- Plugins run in-process by default; untrusted plugins can use the sandbox, which is best-effort process isolation, not a VM.
- Channel media upload is limited by the official API.

## Conventions

- Examples use pnpm.
- Install commands use `@latest`; no hard-coded version.
- All examples use WebSocket.
- Chinese and English docs share the same chapter structure.

Chinese entry: [中文文档](../zh/README.md).
