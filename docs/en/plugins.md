# Plugins

Plugins are npm packages or local directories enabled through `qqbot.plugins.json`. This guide covers install, lockfile, official plugins, local development, and security.

For authoring, see [Plugin development](./plugin-development/README.md).

## 1. Model

- Plugin ID is the npm package name, e.g. `@qqbot-kit/plugin-health`.
- Local plugins use a relative path or `file:`.
- A plugin exports `definePlugin` and receives `apply(ctx, config)`.
- Plugins can register commands, events, middleware, storage, and services.
- Untrusted plugins can run in the sandbox.

## 2. Install

### npm

```bash
qqbot plugin add @qqbot-kit/plugin-health --yes
```

`plugin add` checks npm, asks for confirmation in a TTY, writes `qqbot.plugins.json`, installs dependencies, and updates `qqbot.lock.json`.

Non-interactive:

```text
Non-interactive install requires --yes
```

Manifest only:

```bash
qqbot plugin add @qqbot-kit/plugin-health --yes --no-install
```

Version:

```bash
qqbot plugin add @qqbot-kit/plugin-health@latest --yes
qqbot plugin add @qqbot-kit/plugin-health@latest --yes
```

### Local

```bash
qqbot plugin link ../my-plugin
```

Or:

```json
{
  "plugins": ["file:../my-plugin"]
}
```

Single file:

```json
{
  "plugins": ["./src/plugins/welcome.ts"]
}
```

### List

```bash
qqbot plugin list
qqbot plugin list --json
```

## 3. Manifest

`qqbot.plugins.json`:

```json
{
  "$schema": "https://qqbot-kit.dev/schema/plugins.json",
  "plugins": [
    "@qqbot-kit/plugin-admin",
    "@qqbot-kit/plugin-health@latest",
    "./src/plugins/welcome.ts",
    {
      "package": "file:../my-plugin",
      "options": { "greeting": "Hello" },
      "enabled": true
    }
  ],
  "disabled": [],
  "options": {
    "@qqbot-kit/plugin-admin": {
      "owners": ["<openid>"]
    }
  }
}
```

| Field | Description |
|---|---|
| `plugins` | Plugin entries |
| `disabled` | Disabled package/runtime names |
| `options` | Options by package/runtime name |

Entry forms:

```json
"@qqbot-kit/plugin-health"
```

```json
{
  "package": "@qqbot-kit/plugin-health",
  "options": { "port": 9090 },
  "enabled": true
}
```

### Merge with config

```text
entries: config.entries + manifest.plugins
disabled: config.disabled + manifest.disabled
options: { ...config.options, ...manifest.options }
```

`options` is a shallow merge; a manifest key replaces the whole plugin object.

## 4. Lockfile

`qqbot.lock.json`:

```json
{
  "lockfileVersion": 1,
  "core": "<core-version>",
  "plugins": {
    "@qqbot-kit/plugin-health": {
      "spec": "@qqbot-kit/plugin-health@latest",
      "version": "<version>",
      "resolved": "https://registry.npmjs.org/...",
      "integrity": "sha512-...",
      "local": false
    }
  }
}
```

Generate:

```bash
qqbot plugin lock
```

Check:

```bash
qqbot plugin doctor
```

Checks install state, version drift, local paths, core compatibility, and missing entries.

Commit both `qqbot.plugins.json` and `qqbot.lock.json` in production.

## 5. Update

```bash
qqbot plugin check
qqbot plugin update
qqbot plugin update @qqbot-kit/plugin-health
qqbot plugin update @qqbot-kit/plugin-health --latest
qqbot plugin lock
pnpm test
pnpm dev
```

## 6. Enable / disable / remove

```bash
qqbot plugin disable @qqbot-kit/plugin-health
qqbot plugin enable @qqbot-kit/plugin-health
qqbot plugin remove @qqbot-kit/plugin-health
qqbot plugin remove @qqbot-kit/plugin-health --no-uninstall
```

Disabling only writes `disabled`; it does not uninstall.

## 7. Search / info

```bash
qqbot plugin search bing
qqbot plugin search weather --json
qqbot plugin info @qqbot-kit/plugin-bing-image
```

## 8. Official plugins

### plugin-admin

Commands: `/admin-ping`, `/admin-status`, `/admin-plugins`, `/admin-commands`.

```json
{
  "options": {
    "@qqbot-kit/plugin-admin": {
      "owners": ["<sender-openid>"]
    }
  }
}
```

Empty `owners` disables all admin commands.

### plugin-health

```json
{
  "options": {
    "@qqbot-kit/plugin-health": {
      "host": "127.0.0.1",
      "port": 9090,
      "token": "optional"
    }
  }
}
```

Endpoints: `/healthz`, `/readyz`, `/metrics`.

### plugin-scheduler

```json
{
  "options": {
    "@qqbot-kit/plugin-scheduler": {
      "timezone": "Asia/Shanghai",
      "jobs": [
        {
          "name": "daily",
          "cron": "0 9 * * *",
          "target": "c2c:<openid>",
          "content": "Good morning",
          "enabled": true
        }
      ]
    }
  }
}
```

CLI:

```bash
qqbot scheduler list
qqbot scheduler add --name daily --cron "0 9 * * *" --target c2c:<openid> --content "Good morning"
qqbot scheduler enable daily
qqbot scheduler disable daily
qqbot scheduler run daily
qqbot scheduler validate
qqbot scheduler remove daily
```

Restart after changes.

### plugin-bing-image

Commands: `/image`, `/bing`, `/壁纸`, `/每日壁纸`.

```json
{
  "options": {
    "@qqbot-kit/plugin-bing-image": {
      "market": "zh-CN",
      "resolution": "1920x1080",
      "caption": true
    }
  }
}
```

Runs in the sandbox with a Bing network allowlist and caches by Beijing date.

### plugin-fun

Entertainment toolbox: `/fun`, `/dice`, `/coin`, `/choose`, `/roll`, `/rps`, `/8ball`, `/fortune`, `/rate`, `/ship`, `/joke`, `/quote`, `/trivia`, `/guess`.

```bash
qqbot plugin add @qqbot-kit/plugin-fun --yes
```

### plugin-lab

Plugin capability lab covering commands, events, middleware, storage, DI, lifecycle, and messaging. Commands use the `/lab-` prefix; `/lab-report` is the self-check.

```bash
qqbot plugin add @qqbot-kit/plugin-lab --yes
```

### plugin-lab-sandbox

Sandbox capability lab covering sandbox commands, storage, events, `fetch` allowlists, and limits. Commands use the `/sandbox-` prefix; `/sandbox-report` is the self-check.

```bash
qqbot plugin add @qqbot-kit/plugin-lab-sandbox --yes
```

### plugin-ai

OpenAI-compatible AI chat plugin for private and group chats:

```bash
qqbot plugin add @qqbot-kit/plugin-ai --yes
```

```ts
plugins: {
  options: {
    "@qqbot-kit/plugin-ai": {
      baseURL: "https://api.openai.com/v1",
      apiKey: "${OPENAI_API_KEY}",
      model: "gpt-4o-mini",
      systemPrompt: "You are a friendly group chat assistant.",
      maxHistory: 20,
      contextScope: "group",
    },
  },
}
```

Private chats reply directly; group chats only handle @ mentions by default (`requireMention`). History is stored in `ctx.storage` per group or user, with `/ai reset` and `/ai status`.

Enable tool calling (OpenAI function calling):

```ts
"@qqbot-kit/plugin-ai": {
  // ...base config
  tools: ["group_info", "group_members", "group_blacklist"],
  maxToolRounds: 4,
}
```

Built-in tools: `group_info`, `group_members`, `group_blacklist`, plus owner-only `mute_member`, `unmute_member`, `kick_member` (top-level `owners`).

## 9. Local development

```bash
qqbot plugin create @acme/my-plugin
cd @acme/my-plugin
pnpm install
pnpm build
pnpm test

cd ../my-bot
qqbot plugin link ../@acme/my-plugin
pnpm dev
```

Rebuild and restart after changes:

```bash
pnpm build
```

## 10. Packaging

```bash
qqbot plugin pack
```

Validates `package.json`, checks the entry and `files`, and runs `npm pack --dry-run`.

Publish:

```bash
pnpm build
npm publish --access public
```

## 11. Security

### Trust model

By default plugins are trusted in-process code and can read env, access the filesystem, use the network, and access `ctx.app`/DI.

Install only trusted plugins.

### Sandbox

```ts
plugins: {
  sandbox: ["@acme/untrusted-plugin"],
}
```

Or:

```json
{
  "qqbot": {
    "sandbox": true,
    "network": ["api.example.com"]
  }
}
```

Limits: read allowlist, no writes/child process/worker/addon, common network modules blocked, `fetch` allowlist, no middleware/DI/streaming/`localPath`.

The sandbox is not a VM. See [Sandbox](./plugin-development/sandbox.md).

### Lockfile

- Commit `qqbot.lock.json`.
- Review `integrity`.
- Check diffs before updating.
- Do not skip install casually.

## 12. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `Not installed` | Missing dependency | `pnpm install` |
| `Plugin entry not found` | Wrong `main` / not built | Check `dist` |
| `Config validation failed` | Wrong option types | Follow the error |
| `Command already registered` | Name collision | Rename |
| Plugin not loaded | Not in entries / disabled | `plugin list` / `plugin doctor` |
| Update not applied | Not restarted | Restart |
| Stale lockfile | Version changed | `qqbot plugin lock` |
| Sandbox start failure | Runner not built | Build core |
| Local plugin stale | Not rebuilt | `pnpm build` |

```bash
qqbot plugin list
qqbot plugin check
qqbot plugin doctor
qqbot project doctor
```

## 13. Related

- [Plugin development](./plugin-development/README.md)
- [Sandbox](./plugin-development/sandbox.md)
- [Configuration](./configuration.md)
- [CLI reference](./cli.md)
- [Deployment](./deployment.md)
