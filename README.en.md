# qqbot-kit

A third-party framework and CLI for QQ official bots, built on
[`@tencent-connect/qqbot-nodejs`](https://github.com/tencent-connect/qqbot-nodejs)
and the QQ Open Platform API v2.

> Not affiliated with Tencent. QQ is a trademark of Tencent.

[中文 README](./README.md) · [Documentation](./docs/en/README.md)

Install the latest release

## Features

- CLI-first scaffolding and project management.
- Full API coverage: messages, streaming, media, interactions, menus, panels, groups, guilds, raw API.
- Plugin system: npm packages and local directories, lockfile, search, install confirmation.
- Plugin sandbox: child process, Node permission model, IPC proxy, fetch hostname allowlist.
- Credential management: QR binding, manual add, AES-256-GCM encrypted export/import.
- Runtime: config, DI, lifecycle, commands, middleware presets, storage, logging, multi-bot.
- Scheduler CLI and official plugins: admin, health, scheduler, Bing image.
- No TUI: tables, `--json`, NDJSON event debugging.
- WebSocket transport. Webhook is not supported yet.

## Packages

| Package | Description |
|---|---|
| `@qqbot-kit/cli` | CLI, command `qqbot` |
| `@qqbot-kit/core` | Runtime framework |
| `@qqbot-kit/testing` | Testing utilities |
| `@qqbot-kit/plugin-admin` | Admin commands |
| `@qqbot-kit/plugin-health` | Health and metrics |
| `@qqbot-kit/plugin-scheduler` | Cron messages |
| `@qqbot-kit/plugin-bing-image` | `/image` daily Bing wallpaper |
| `@qqbot-kit/plugin-ai` | OpenAI-compatible AI chat |
| `@qqbot-kit/plugin-fun` | Entertainment toolbox |
| `@qqbot-kit/plugin-lab` | Plugin capability lab (test) |
| `@qqbot-kit/plugin-lab-sandbox` | Sandbox lab (test) |
| `create-qqbot-kit` | `pnpm create qqbot-kit` |

## Installation

### Global CLI

```bash
# npm
npm install -g @qqbot-kit/cli@latest

# pnpm
pnpm add -g @qqbot-kit/cli@latest

# without installing
npx @qqbot-kit/cli@latest --version
```

### Project dependencies

```bash
# npm
npm install @qqbot-kit/core@latest
npm install -D @qqbot-kit/cli@latest

# or pnpm
pnpm add @qqbot-kit/core@latest
pnpm add -D @qqbot-kit/cli@latest
```

### Plugins

```bash
# npm
npm install @qqbot-kit/plugin-health@latest

# or pnpm
pnpm add @qqbot-kit/plugin-health@latest
```

Or use the CLI:

```bash
qqbot plugin add @qqbot-kit/plugin-health --yes
```

## Quick start

```bash
qqbot bot bind --alias main
qqbot create my-bot --template basic --bot main
cd my-bot
qqbot project link main
pnpm dev
```

Send `/ping` to the bot in QQ. A `pong` reply means the pipeline works.

## Documentation

- [English documentation](./docs/en/README.md) · [中文文档](./docs/zh/README.md)
- [Usage](./docs/en/usage.md) · [使用指南](./docs/zh/usage.md)
- [CLI reference](./docs/en/cli.md) · [CLI 参考](./docs/zh/cli.md)
- [Configuration](./docs/en/configuration.md) · [配置参考](./docs/zh/configuration.md)
- [Runtime API](./docs/en/runtime.md) · [运行时 API](./docs/zh/runtime.md)
- [Plugins](./docs/en/plugins.md) · [插件使用](./docs/zh/plugins.md)
- [Plugin development](./docs/en/plugin-development/README.md) · [插件开发](./docs/zh/plugin-development/README.md) 
- [Deployment](./docs/en/deployment.md) · [部署指南](./docs/zh/deployment.md)
- [Sandbox](./docs/en/sandbox.md) · [沙箱](./docs/zh/sandbox.md)
- [API coverage](./docs/en/api-coverage.md) · [API 覆盖](./docs/zh/api-coverage.md)

## Development

```bash
pnpm install
pnpm build
pnpm test
pnpm cli --help
```

## License

[MITNC-1.0](./LICENSE)
