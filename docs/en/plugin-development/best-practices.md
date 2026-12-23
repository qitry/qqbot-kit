# Best Practices

This chapter collects the most common pitfalls, grouped by security, reliability, performance, and maintainability.

## 1. Security

### Never read credentials

Plugins do not need AppID/AppSecret. Use `ctx.bot` and `ctx.bot.api`:

```ts
// Do not
const secret = process.env.QQBOT_APP_SECRET;

// Do
await c.bot.sendText(target, "hello");
```

`ctx.bot.getCredentials` throws in the sandbox.

### Minimal network allowlist

```json
{
  "qqbot": {
    "sandbox": true,
    "network": ["api.example.com"]
  }
}
```

Avoid `*` unless truly necessary.

### No untrusted shell input

```ts
// Dangerous
exec(`ping ${c.args.host}`);

// Safe
const host = z.string().regex(/^[a-z0-9.-]+$/i).parse(c.args.host);
execFile("ping", ["-c", "1", host]);
```

The sandbox blocks `child_process`, but non-sandbox plugins must be careful.

### Authorization

```ts
authorize: (c) => {
  if (!owners.has(c.message.senderId)) return "Permission denied.";
  return true;
}
```

Do not perform privileged side effects before checking.

### Redact logs

```ts
ctx.logger.info("request", { url, status });
// Never log authorization, tokens, cookies, or full bodies
```

## 2. Reliability

### Clean up with ctx.effect

```ts
const timer = setInterval(() => {}, 60_000);
ctx.effect(() => clearInterval(timer));
```

Clean up timers, connections, servers, listeners, and cron jobs.

### Handle errors

```ts
try {
  const data = await fetchData();
  await c.reply(format(data));
} catch (error) {
  c.logger.error("fetch failed", { error: String(error) });
  await c.reply("Service unavailable, try again later.");
}
```

Do not expose stack traces to users.

### Idempotency

The QQ gateway is at-least-once: reconnects, RESUME replays, and platform retries can push the same event again.

The framework deduplicates inbound events before commands and plugins run, keyed by message ID, interaction eventId, or raw event eventId (10 minutes, up to 5000 entries). Duplicates are dropped and logged at debug level. Side effects can still repeat across restarts or external retries, so handlers should stay idempotent:

```ts
const seen = new Set<string>();
if (seen.has(c.message.messageId)) return;
seen.add(c.message.messageId);
```

For cross-restart deduplication, store processed IDs in `ctx.storage` with a TTL. Do not use in-memory deduplication to hide multiple processes: run a single `qqbot start` process per project and stop it with SIGINT/SIGTERM so the CLI forwards the signal to the child and shuts down gracefully.

### Keep apply fast

Move slow initialization to `onReady` or lazy-load:

```ts
let clientPromise: Promise<Client> | undefined;
function getClient() {
  clientPromise ??= createClient();
  return clientPromise;
}
```

### Timeouts

```ts
await fetch(url, { signal: AbortSignal.timeout(10_000) });
```

### Rate limiting

```ts
let last = 0;
async function rateLimited<T>(fn: () => Promise<T>): Promise<T> {
  const wait = Math.max(0, 1000 - (Date.now() - last));
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
  last = Date.now();
  return fn();
}
```

## 3. Performance

### Cache

```ts
let cache: { value: Data; at: number } | undefined;
async function getData(): Promise<Data> {
  if (cache && Date.now() - cache.at < 60_000) return cache.value;
  const value = await fetchData();
  cache = { value, at: Date.now() };
  return value;
}
```

Use `ctx.storage` for cross-restart caching.

### Deduplicate concurrent requests

```ts
let pending: Promise<Data> | undefined;
function getData() {
  pending ??= fetchData().finally(() => { pending = undefined; });
  return pending;
}
```

### Control message size

- Check image/file sizes.
- Paginate long text.
- Do not forward raw API responses.

### Batch storage writes

Sandbox storage has IPC overhead:

```ts
await ctx.storage.set("cache", { a, b, c });
```

## 4. Maintainability

### Naming

- Package: `@scope/qqbot-plugin-<name>`
- Command: plugin prefix to avoid collisions
- Config: lower camelCase
- Storage: business prefix, e.g. `user:123`

### Config schema

Give every option a default so the plugin runs without configuration.

### Split modules

```text
src/
├─ index.ts        # definePlugin, registration only
├─ commands/
├─ services/
└─ types.ts
```

Keep `apply` short.

### Types

Export service interfaces and constants:

```ts
export interface WeatherService { ... }
export const WEATHER_SERVICE = "acme.weather";
```

### Documentation

README should cover install, config, commands, permissions, and sandbox/network requirements.

### Versioning

semver: breaking = major, feature = minor, fix = patch.

## 5. Testing

- Unit test pure functions.
- Test success and failure paths for commands.
- Test authorization and cooldown denials.
- Test event handlers with errors.
- Run sandbox e2e separately.
- CI: typecheck, test, build.

## 6. Logging

Use structured fields:

```ts
ctx.logger.info("weather fetched", {
  city,
  status: response.status,
  ms: Date.now() - started,
});
```

Prefer structured logs over string concatenation.

## 7. Command design

- Short, readable names.
- Provide `description` and `usage`.
- Show usage when args are missing.
- For long operations, reply "processing" first.
- Give actionable errors.

```ts
async run(c) {
  if (!c.args.city) {
    await c.reply("Usage: /weather <city>");
    return;
  }
  await c.reply("Querying...");
  const data = await fetchWeather(c.args.city);
  await c.send(format(data));
}
```

## 8. Event design

- Keep `bot:raw` handlers fast.
- Catch errors inside handlers.
- Avoid full database scans per event.
- Use a queue when order matters.

## 9. Sandbox plugins

- Minimal network allowlist.
- Do not rely on zod `args` / `options` validation.
- No `localPath`.
- No middleware, DI, or streaming.
- Use non-sandbox plugins for complex features, and install only trusted code.

## 10. Publishing

- `files` only contains what is needed.
- `peerDependencies` declares core.
- Run `npm pack --dry-run`.
- Install in a temporary project after publishing.
- Commit `qqbot.lock.json`.

## 11. Checklist

```text
[ ] Command names do not collide
[ ] Config has defaults
[ ] Authorization is in authorize
[ ] All resources cleaned up with ctx.effect
[ ] External requests have timeouts
[ ] Logs contain no secrets
[ ] Write operations are idempotent
[ ] Errors have friendly messages
[ ] Tests cover success and failure
[ ] Sandbox network allowlist is minimal
[ ] README has install and config examples
[ ] Version bumped
```

Next: [Troubleshooting](./troubleshooting.md).
