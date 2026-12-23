# qqbot-kit

QQ 官方机器人第三方开发框架与 CLI。基于
[`@tencent-connect/qqbot-nodejs`](https://github.com/tencent-connect/qqbot-nodejs)
与 QQ 开放平台 API v2。

> 非腾讯官方项目。QQ 是腾讯公司的商标，本项目与腾讯无隶属或背书关系。

[中文文档](./docs/zh/README.md) · [English documentation](./docs/en/README.md)

安装最新版：`@latest`

## 特性

- **CLI 即脚手架**：`qqbot create` 生成可直接运行的机器人项目。
- **完整 API 覆盖**：消息、流式、富媒体、互动、菜单、面板、群、频道、用户、原始 API。
- **插件系统**：npm 包名即插件名，支持本地文件/目录、版本范围、启停、安装确认、`qqbot.lock.json`、`plugin search`、生命周期与清理。
- **插件沙箱**：独立子进程 + Node permission model + IPC 代理；限制文件读取、子进程、Worker、addon，并对 `fetch` 做域名白名单。
- **凭证管理**：扫码绑定、手动添加、AES-256-GCM 加密导出/导入。
- **项目管理**：create/init、upgrade、graph、eject、doctor、Docker/systemd 部署文件生成。
- **定时任务**：scheduler 插件的 list/add/remove/enable/disable/run CLI 管理。
- **运行时框架**：配置、DI 容器、命令路由、中间件预设、存储、日志、多 Bot。
- **无 TUI**：普通表格 + `--json`，事件调试输出 NDJSON，适合脚本与 CI。
- **扫码绑定**：内置实现，兼容 `@tencent-connect/qqbot-connector`，也支持手动填写。
- **模板**：basic、agent、minimal、js、plugin。Webhook 模式暂时不支持。

## 包

| 包 | 说明 |
|---|---|
| `@qqbot-kit/cli` | CLI，命令 `qqbot` |
| `@qqbot-kit/core` | 运行时框架 |
| `@qqbot-kit/testing` | 测试工具 |
| `@qqbot-kit/plugin-admin` | 管理员命令 |
| `@qqbot-kit/plugin-health` | `/healthz`、`/readyz`、`/metrics` |
| `@qqbot-kit/plugin-scheduler` | cron 定时消息 |
| `@qqbot-kit/plugin-bing-image` | `/image` 每日 Bing 壁纸 |
| `@qqbot-kit/plugin-ai` | OpenAI 兼容接口的 AI 对话 |
| `@qqbot-kit/plugin-fun` | 娱乐工具箱 |
| `@qqbot-kit/plugin-lab` | 插件能力实验室（测试） |
| `@qqbot-kit/plugin-lab-sandbox` | 沙箱实验室（测试） |

## 安装

### 全局 CLI

```bash
# npm
npm install -g @qqbot-kit/cli@latest

# pnpm
pnpm add -g @qqbot-kit/cli@latest

# 不安装，直接运行
npx @qqbot-kit/cli@latest --version
```

### 项目依赖

```bash
# npm
npm install @qqbot-kit/core@latest
npm install -D @qqbot-kit/cli@latest

# 或 pnpm
pnpm add @qqbot-kit/core@latest
pnpm add -D @qqbot-kit/cli@latest
```

### 插件

```bash
# npm
npm install @qqbot-kit/plugin-health@latest

# 或 pnpm
pnpm add @qqbot-kit/plugin-health@latest
```

也可以直接用 CLI 安装：

```bash
qqbot plugin add @qqbot-kit/plugin-health --yes
```

## 快速开始

```bash
# 绑定机器人（扫码，或手动 add）
qqbot bot bind --alias main

# 创建项目
qqbot create my-bot --template basic --bot main

cd my-bot
qqbot project link main --export-env
pnpm dev
```

在群里 @ 机器人或私聊发送 `/ping`，收到 `pong` 即表示链路正常。

## 常用命令

```bash
qqbot bot verify --ws
qqbot listen --events C2C_MESSAGE_CREATE
qqbot msg send --target c2c:<openid> --content "hello"
qqbot menu get
qqbot panel list --scope c2c
qqbot group info <group_openid>
qqbot guild channels <guild_id>
qqbot api GET /users/@me
qqbot doctor
```

完整命令见 [CLI 参考](./docs/zh/cli.md) · [CLI reference](./docs/en/cli.md)。

## 项目结构

```text
qqbot-kit/
├─ packages/
│  ├─ cli/                  @qqbot-kit/cli
│  ├─ core/                 @qqbot-kit/core
│  ├─ testing/              @qqbot-kit/testing
│  ├─ plugin-admin/
│  ├─ plugin-health/
│  ├─ plugin-scheduler/
│  └─ plugin-bing-image/
├─ templates/
├─ docs/
└─ examples/basic/
```

## 开发

```bash
pnpm install
pnpm build
pnpm test
pnpm cli --help
```

## 已知边界

- 官方没有创建机器人 API。`qqbot bot bind` 是绑定已有机器人；创建机器人请使用官方开放平台网页。
- 群信息、群成员、群黑名单等接口可能需要内邀白名单权限。
- 富媒体上传仅支持单聊/群聊；频道消息按官方字段透传。
- 插件默认是进程内可信代码；不可信插件可启用沙箱。沙箱是进程级最佳努力隔离，不是虚拟机级绝对隔离。
- **Webhook 模式暂时不支持**，请使用 WebSocket。官方 Webhook 还要求公网 HTTPS 和 80/443/8080/8443 端口。

## 文档

- [中文文档](./docs/zh/README.md) · [English documentation](./docs/en/README.md)
- [使用指南](./docs/zh/usage.md) · [Usage](./docs/en/usage.md)
- [CLI 参考](./docs/zh/cli.md) · [CLI reference](./docs/en/cli.md)
- [配置参考](./docs/zh/configuration.md) · [Configuration](./docs/en/configuration.md)
- [运行时 API](./docs/zh/runtime.md) · [Runtime API](./docs/en/runtime.md)
- [插件使用](./docs/zh/plugins.md) · [Plugins](./docs/en/plugins.md)
- [插件开发](./docs/zh/plugin-development/README.md) · [Plugin development](./docs/en/plugin-development/README.md)
- [沙箱](./docs/zh/sandbox.md) · [Sandbox](./docs/en/sandbox.md)
- [部署指南](./docs/zh/deployment.md) · [Deployment](./docs/en/deployment.md)
- [API 覆盖](./docs/zh/api-coverage.md) · [API coverage](./docs/en/api-coverage.md)

## 许可证

[MITNC-1.0](./LICENSE)
