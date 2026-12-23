# 插件使用

插件是 npm 包或本地目录，通过 `qqbot.plugins.json` 启用。本文覆盖安装、锁文件、官方插件、本地开发和安全管理。

插件开发见[插件开发文档](./plugin-development/README.md)。

## 1. 插件模型

- 插件标识是 npm 包名，例如 `@qqbot-kit/plugin-health`。
- 本地插件用相对路径或 `file:`，例如 `./src/plugins/welcome.ts`、`file:../my-plugin`。
- 插件导出 `definePlugin` 对象，运行时调用 `apply(ctx, config)`。
- 插件可以注册命令、事件、中间件、存储和跨插件服务。
- 不可信插件可以启用沙箱。

## 2. 安装

### npm 插件

```bash
qqbot plugin add @qqbot-kit/plugin-health --yes
```

`plugin add` 会：

1. 检查 npm 上的包。
2. 显示包信息并确认（TTY 下）。
3. 写入 `qqbot.plugins.json`。
4. 安装依赖。
5. 更新 `qqbot.lock.json`。

非交互环境必须加 `--yes`：

```text
非交互环境安装插件请加 --yes
```

只写清单、不安装：

```bash
qqbot plugin add @qqbot-kit/plugin-health --yes --no-install
```

### 指定版本

```bash
qqbot plugin add @qqbot-kit/plugin-health@latest --yes
qqbot plugin add @qqbot-kit/plugin-health@latest --yes
```

### 本地插件

```bash
qqbot plugin link ../my-plugin
```

或手动写入：

```json
{
  "plugins": ["file:../my-plugin"]
}
```

本地单文件：

```json
{
  "plugins": ["./src/plugins/welcome.ts"]
}
```

### 查看

```bash
qqbot plugin list
qqbot plugin list --json
```

输出：

```text
插件                              版本    状态   规格
@qqbot-kit/plugin-health          latest  启用   @qqbot-kit/plugin-health
@qqbot-kit/plugin-bing-image      latest  启用   @qqbot-kit/plugin-bing-image
```

## 3. 清单

`qqbot.plugins.json`：

```json
{
  "$schema": "https://qqbot-kit.dev/schema/plugins.json",
  "plugins": [
    "@qqbot-kit/plugin-admin",
    "@qqbot-kit/plugin-health@latest",
    "./src/plugins/welcome.ts",
    {
      "package": "file:../my-plugin",
      "options": {
        "greeting": "你好"
      },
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

字段：

| 字段 | 说明 |
|---|---|
| `plugins` | 插件条目 |
| `disabled` | 禁用的包名或运行时名称 |
| `options` | 按包名/运行时名称的配置 |

条目形式：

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

`enabled: false` 与加入 `disabled` 等价。

### 与 qqbot.config.ts 合并

```text
entries: config.entries + manifest.plugins
disabled: config.disabled + manifest.disabled
options: { ...config.options, ...manifest.options }
```

`options` 浅合并，同名插件键整个对象被 manifest 覆盖。

## 4. 锁文件

`qqbot.lock.json` 记录已解析的版本、tarball 和 integrity：

```json
{
  "lockfileVersion": 1,
  "core": "<core-version>",
  "plugins": {
    "@qqbot-kit/plugin-health": {
      "spec": "@qqbot-kit/plugin-health@latest",
      "version": "<version>",
      "resolved": "https://registry.npmjs.org/@qqbot-kit/plugin-health/-/plugin-health-<version>.tgz",
      "integrity": "sha512-...",
      "local": false
    },
    "../my-plugin": {
      "spec": "file:../my-plugin",
      "version": "0.1.0",
      "path": "/abs/path/my-plugin",
      "resolved": "file:/abs/path/my-plugin",
      "local": true
    }
  }
}
```

### 生成

```bash
qqbot plugin lock
```

### 检查

```bash
qqbot plugin doctor
```

检查：

- 清单中的插件是否安装。
- 版本是否与锁文件一致。
- 本地路径是否存在。
- `qqbot.core` 是否兼容。
- 是否有缺失/过期的锁条目。

### 提交

生产项目应提交 `qqbot.plugins.json` 和 `qqbot.lock.json`，确保部署一致。

## 5. 更新

### 检查更新

```bash
qqbot plugin check
```

### 更新全部

```bash
qqbot plugin update
```

### 更新单个

```bash
qqbot plugin update @qqbot-kit/plugin-health
qqbot plugin update @qqbot-kit/plugin-health --latest
```

更新后：

```bash
qqbot plugin lock
pnpm test
pnpm dev
```

## 6. 启停与移除

```bash
qqbot plugin disable @qqbot-kit/plugin-health
qqbot plugin enable @qqbot-kit/plugin-health
```

禁用只写入 `disabled`，不卸载依赖。

移除：

```bash
qqbot plugin remove @qqbot-kit/plugin-health
qqbot plugin remove @qqbot-kit/plugin-health --no-uninstall
```

- 默认从清单移除并卸载 npm 包。
- `--no-uninstall` 只改清单。

## 7. 搜索与信息

```bash
qqbot plugin search bing
qqbot plugin search weather --json
qqbot plugin info @qqbot-kit/plugin-bing-image
```

搜索基于 npm registry 的 `qqbot-kit` 关键词/包名匹配。

## 8. 官方插件

### plugin-admin

管理命令：

```text
/admin-ping
/admin-status
/admin-plugins
/admin-commands
```

配置：

```json
{
  "options": {
    "@qqbot-kit/plugin-admin": {
      "owners": ["<sender-openid>"]
    }
  }
}
```

`owners` 为空时所有管理命令都拒绝执行。

### plugin-health

HTTP 健康检查：

```json
{
  "options": {
    "@qqbot-kit/plugin-health": {
      "host": "127.0.0.1",
      "port": 9090,
      "token": "可选"
    }
  }
}
```

端点：

```text
/healthz
/readyz
/metrics
```

详见[部署指南](./deployment.md#7-健康检查)。

### plugin-scheduler

cron 定时消息：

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
          "content": "早上好",
          "enabled": true
        }
      ]
    }
  }
}
```

字段：

| 字段 | 说明 |
|---|---|
| `name` | 任务名 |
| `cron` | cron 表达式 |
| `target` | `c2c:` / `group:` / `channel:` / `dm:` |
| `content` | 文本 |
| `enabled` | 是否启用 |
| `bot` | 可选，指定 Bot 别名 |

CLI：

```bash
qqbot scheduler list
qqbot scheduler add --name daily --cron "0 9 * * *" --target c2c:<openid> --content "早上好"
qqbot scheduler add --name weekly --cron "0 9 * * 1" --target group:<group_openid> --content "周一好" --bot main
qqbot scheduler enable daily
qqbot scheduler disable daily
qqbot scheduler run daily
qqbot scheduler validate
qqbot scheduler remove daily
```

修改后重启机器人。

### plugin-bing-image

每日 Bing 壁纸：

```text
/image
/bing
/壁纸
/每日壁纸
```

配置：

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

- `market`：Bing 市场。
- `resolution`：`1920x1080` 或 `UHD`。
- `caption`：是否附带标题和版权。

插件声明了沙箱和 Bing 域名白名单：

```json
{
  "qqbot": {
    "sandbox": true,
    "network": ["www.bing.com", "bing.com"]
  }
}
```

按北京时间按天缓存。群主动图片可能受平台权限限制，被动回复通常可用。

### plugin-fun

娱乐工具箱：`/fun`、`/dice`、`/coin`、`/choose`、`/roll`、`/rps`、`/8ball`、`/fortune`、`/rate`、`/ship`、`/joke`、`/quote`、`/trivia`、`/guess`。

```bash
qqbot plugin add @qqbot-kit/plugin-fun --yes
```

### plugin-lab

插件能力实验室，覆盖命令、事件、中间件、存储、DI、生命周期和消息发送。命令以 `/lab-` 开头，综合自检 `/lab-report`。

```bash
qqbot plugin add @qqbot-kit/plugin-lab --yes
```

### plugin-lab-sandbox

沙箱能力实验室，覆盖沙箱命令、存储、事件、`fetch` 白名单和能力边界。命令以 `/sandbox-` 开头，综合自检 `/sandbox-report`。

```bash
qqbot plugin add @qqbot-kit/plugin-lab-sandbox --yes
```

### plugin-ai

OpenAI 兼容接口的私聊/群聊 AI 对话插件：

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
      systemPrompt: "你是一个友好的群聊助手。",
      maxHistory: 20,
      contextScope: "group",
    },
  },
}
```

私聊直接回复，群聊默认只处理 @ 消息（`requireMention`）。上下文按群或用户保存在 `ctx.storage`，支持 `/ai reset` 和 `/ai status`。

开启工具调用（OpenAI function calling）：

```ts
"@qqbot-kit/plugin-ai": {
  // ...基础配置
  tools: ["group_info", "group_members", "group_blacklist"],
  maxToolRounds: 4,
}
```

内置工具：`group_info`、`group_members`、`group_blacklist`，以及仅顶层 `owners` 可用的 `mute_member`、`unmute_member`、`kick_member`。

## 9. 本地开发

```bash
qqbot plugin create @acme/my-plugin
cd @acme/my-plugin
pnpm install
pnpm build
pnpm test
```

链接到机器人项目：

```bash
cd ../my-bot
qqbot plugin link ../@acme/my-plugin
pnpm dev
```

修改插件后：

```bash
pnpm build
# 重启机器人，或触发 src 变更
```

开发循环：

```bash
# 终端 1
pnpm build --watch

# 终端 2
pnpm dev
```

## 10. 打包

```bash
qqbot plugin pack
```

执行：

1. 校验 `package.json`。
2. 检查入口和 `files`。
3. 执行 `npm pack --dry-run`。

发布：

```bash
pnpm build
npm publish --access public
```

## 11. 安全

### 信任模型

默认插件是进程内可信代码，可以：

- 读取环境变量。
- 访问文件系统。
- 使用网络。
- 访问 `ctx.app` 和 DI 容器。

只安装可信插件。

### 沙箱

不可信插件启用沙箱：

```ts
plugins: {
  sandbox: ["@acme/untrusted-plugin"],
}
```

或插件清单：

```json
{
  "qqbot": {
    "sandbox": true,
    "network": ["api.example.com"]
  }
}
```

沙箱限制：

- 文件读取白名单。
- 禁止写入、子进程、Worker、addon。
- 拦截常见网络模块。
- `fetch` 域名白名单。
- 不支持中间件、DI、流式、`localPath`。

沙箱不是虚拟机，详见[沙箱](./plugin-development/sandbox.md)。

### 锁文件

- 提交 `qqbot.lock.json`。
- 检查 `integrity`。
- 更新前看 diff。
- 不要随意使用 `--no-install` 跳过安装。

### 安装确认

TTY 下 `plugin add` 会要求确认。CI 中使用 `--yes` 时，确保来源可信。

## 12. 故障排查

| 现象 | 原因 | 处理 |
|---|---|---|
| `未安装` | 依赖缺失 | `pnpm install` |
| `插件入口不存在` | `main` 错误/未构建 | 检查 `dist` |
| `配置校验失败` | options 类型错误 | 按错误路径修复 |
| `命令重复注册` | 命令名冲突 | 改名 |
| 插件未加载 | 未在 entries/被 disabled | `plugin list` / `plugin doctor` |
| 更新后不生效 | 未重启 | 重启 |
| 锁文件过期 | 版本变化 | `qqbot plugin lock` |
| 沙箱启动失败 | runner 未构建 | 构建 core |
| 本地插件不更新 | 未重新构建 | `pnpm build` |

诊断：

```bash
qqbot plugin list
qqbot plugin check
qqbot plugin doctor
qqbot project doctor
```

## 13. 相关文档

- [插件开发](./plugin-development/README.md)
- [沙箱](./plugin-development/sandbox.md)
- [配置参考](./configuration.md)
- [CLI 参考](./cli.md)
- [部署指南](./deployment.md)
