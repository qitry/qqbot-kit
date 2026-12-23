# 最佳实践

本文汇总插件开发中最容易踩坑的地方，按安全、稳定、性能、可维护性分类。

## 1. 安全

### 不读取凭证

插件不需要 AppID/AppSecret。发送消息用 `ctx.bot`，调用 API 用 `ctx.bot.api`：

```ts
// 不要
const secret = process.env.QQBOT_APP_SECRET;

// 推荐
await c.bot.sendText(target, "hello");
```

沙箱中 `ctx.bot.getCredentials` 会直接抛错。

### 最小网络白名单

```json
{
  "qqbot": {
    "sandbox": true,
    "network": ["api.example.com"]
  }
}
```

不要写 `*`，除非确实需要访问任意域名。

### 不拼接不可信输入到命令

```ts
// 危险：用户输入直接进 shell
exec(`ping ${c.args.host}`);

// 安全：用参数数组，并校验
const host = z.string().regex(/^[a-z0-9.-]+$/i).parse(c.args.host);
execFile("ping", ["-c", "1", host]);
```

沙箱禁止 `child_process`，但非沙箱插件要自己注意。

### 权限检查

管理命令必须校验 `senderId`：

```ts
authorize: (c) => {
  if (!owners.has(c.message.senderId)) return "无权限。";
  return true;
}
```

不要把权限判断放在 `run` 里然后仍然执行副作用。

### 日志脱敏

```ts
ctx.logger.info("request", { url, status });
// 不要记录 authorization、token、cookie、完整 body
```

## 2. 稳定

### 用 ctx.effect 清理

```ts
const timer = setInterval(() => {}, 60_000);
ctx.effect(() => clearInterval(timer));
```

所有资源都要清理：定时器、连接、服务、监听器、cron。

### 处理异常

```ts
try {
  const data = await fetchData();
  await c.reply(format(data));
} catch (error) {
  c.logger.error("fetch failed", { error: String(error) });
  await c.reply("服务暂时不可用，请稍后再试。");
}
```

不要让异常冒泡到用户看到堆栈。

### 幂等

QQ 网关是至少一次投递：断线重连、RESUME 重放或平台重试都可能重复推送同一条事件。

框架会在事件进入命令和插件前，按消息 ID、交互 eventId、原始事件 eventId 做入站去重（默认 10 分钟、最多 5000 条），重复事件直接丢弃并记录 debug 日志。但跨重启、外部写操作重试等仍可能重复执行，插件应自己保证幂等：

```ts
const seen = new Set<string>();
if (seen.has(c.message.messageId)) return;
seen.add(c.message.messageId);
```

需要跨重启去重时用 `ctx.storage` 记录处理过的消息 ID 并设置 TTL。不要依赖内存去重掩盖多进程问题：同一项目只运行一个 `qqbot start` 进程，用 SIGINT/SIGTERM 退出，让 CLI 把信号转发给子进程并优雅停止。

### 不要在 apply 中阻塞

`apply` 阶段应快速完成。耗时初始化放到 `onReady`，或懒加载：

```ts
let clientPromise: Promise<Client> | undefined;
function getClient() {
  clientPromise ??= createClient();
  return clientPromise;
}
```

### 超时

外部请求要设置超时：

```ts
await fetch(url, { signal: AbortSignal.timeout(10_000) });
```

### 限流

调用外部 API 时自己做节流，避免触发对方限流：

```ts
let last = 0;
async function rateLimited<T>(fn: () => Promise<T>): Promise<T> {
  const wait = Math.max(0, 1000 - (Date.now() - last));
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
  last = Date.now();
  return fn();
}
```

## 3. 性能

### 缓存

对不常变的数据做缓存：

```ts
let cache: { value: Data; at: number } | undefined;
async function getData(): Promise<Data> {
  if (cache && Date.now() - cache.at < 60_000) return cache.value;
  const value = await fetchData();
  cache = { value, at: Date.now() };
  return value;
}
```

需要跨重启缓存时用 `ctx.storage`。

### 避免重复请求

并发请求同一资源时复用 Promise：

```ts
let pending: Promise<Data> | undefined;
function getData() {
  pending ??= fetchData().finally(() => { pending = undefined; });
  return pending;
}
```

### 控制消息大小

- 图片/文件先检查大小。
- 长文本分页。
- 不要把整个 API 响应直接发给用户。

### 存储批量操作

沙箱存储每次读写都有 IPC 开销。批量数据一次写入：

```ts
await ctx.storage.set("cache", { a, b, c });
```

而不是多次 `set`。

## 4. 可维护性

### 命名

- 包名：`@scope/qqbot-plugin-<name>`
- 命令名：加插件前缀，避免冲突
- 配置键：小写驼峰
- 存储键：加业务前缀，如 `user:123`

### 配置 schema

给所有配置默认值：

```ts
configSchema: z.object({
  timeoutMs: z.coerce.number().int().positive().default(10_000),
})
```

这样用户不配置也能运行。

### 拆分模块

```text
src/
├─ index.ts        # definePlugin，只做注册
├─ commands/       # 命令实现
├─ services/       # 业务逻辑
└─ types.ts
```

`apply` 保持短小，便于阅读。

### 类型

导出服务接口和常量：

```ts
export interface WeatherService { ... }
export const WEATHER_SERVICE = "acme.weather";
```

消费方可以 `import type`，避免运行时耦合。

### 文档

README 至少包含：

- 安装
- 配置示例
- 命令列表
- 权限要求
- 沙箱/网络说明

### 版本

遵循 semver。破坏性变更升 major，新增功能升 minor，修复升 patch。

## 5. 测试

- 纯函数单独测试。
- 命令至少测成功和失败路径。
- 权限和冷却要有拒绝用例。
- 事件处理测正常和异常。
- 沙箱单独 e2e。
- CI 中跑 `typecheck`、`test`、`build`。

## 6. 日志

使用结构化字段：

```ts
ctx.logger.info("weather fetched", {
  city,
  status: response.status,
  ms: Date.now() - started,
});
```

不要拼接字符串：

```ts
// 不推荐
ctx.logger.info(`weather fetched ${city} ${status}`);

// 推荐
ctx.logger.info("weather fetched", { city, status });
```

生产环境用 `logging.format: "json"`，便于检索。

## 7. 命令设计

- 命令名短、可读、无歧义。
- 提供 `description` 和 `usage`。
- 参数缺失时给出用法提示。
- 长耗时操作先回复“处理中”，再发送结果。
- 失败时给出可操作的建议，而不是堆栈。

```ts
async run(c) {
  if (!c.args.city) {
    await c.reply("用法：/weather <城市>");
    return;
  }
  await c.reply("查询中...");
  const data = await fetchWeather(c.args.city);
  await c.send(format(data));
}
```

## 8. 事件设计

- `bot:raw` 处理要快，避免阻塞网关。
- 事件处理器内部捕获异常。
- 不要在每个事件里做全量数据库查询。
- 需要顺序处理时用队列。

## 9. 沙箱插件

- 只声明必要的网络域名。
- 不依赖 `args` / `options` 的 zod 自动校验。
- 不用 `localPath`。
- 不用中间件、DI、流式。
- 需要复杂能力时，改用非沙箱插件，并只安装可信代码。

## 10. 发布

- `files` 只包含必要文件。
- `peerDependencies` 声明 core。
- `npm pack --dry-run` 检查。
- 发布后在临时项目安装验证。
- 提交 `qqbot.lock.json`。

## 11. 检查清单

```text
[ ] 命令名不冲突
[ ] 配置有默认值
[ ] 权限检查在 authorize
[ ] 所有资源用 ctx.effect 清理
[ ] 外部请求有超时
[ ] 日志不包含密钥
[ ] 写操作幂等
[ ] 错误有用户友好提示
[ ] 测试覆盖成功/失败路径
[ ] 沙箱网络白名单最小化
[ ] README 有安装和配置示例
[ ] 版本号已更新
```

下一章：[故障排查](./troubleshooting.md)。
