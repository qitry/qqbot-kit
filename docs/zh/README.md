# qqbot-kit 中文文档

QQ 官方机器人第三方开发框架与 CLI。安装最新版即可。

> 非腾讯官方项目。QQ 是腾讯公司的商标，本项目与腾讯无隶属或背书关系。

## 包

| 包 | 说明 |
|---|---|
| `@qqbot-kit/cli` | CLI，命令 `qqbot` |
| `@qqbot-kit/core` | 运行时框架 |
| `@qqbot-kit/testing` | 测试工具 |
| `@qqbot-kit/plugin-admin` | 管理员命令 |
| `@qqbot-kit/plugin-health` | 健康检查与指标 |
| `@qqbot-kit/plugin-scheduler` | cron 定时消息 |
| `@qqbot-kit/plugin-bing-image` | `/image` 每日 Bing 壁纸 |
| `@qqbot-kit/plugin-ai` | OpenAI 兼容接口的 AI 对话 |
| `@qqbot-kit/plugin-fun` | 娱乐工具箱 |
| `@qqbot-kit/plugin-lab` | 插件能力实验室（测试） |
| `@qqbot-kit/plugin-lab-sandbox` | 沙箱实验室（测试） |
| `create-qqbot-kit` | `pnpm create qqbot-kit` |

## 阅读路径

### 第一次使用

```text
使用指南 → CLI 参考 → 配置参考
```

1. [使用指南](./usage.md)：安装、绑定、创建项目、发消息、调试事件。
2. [CLI 参考](./cli.md)：查具体命令和参数。
3. [配置参考](./configuration.md)：Bot、中间件、插件、存储。

### 部署上线

```text
部署指南 → 配置参考 → 插件使用
```

1. [部署指南](./deployment.md)：Docker、systemd、健康检查、日志、安全、升级。
2. [配置参考](./configuration.md)：生产配置。
3. [插件使用](./plugins.md)：锁文件与官方插件。

### 开发插件

```text
插件开发总览 → 快速开始 → 命令/事件/存储 → 沙箱/测试/发布
```

从[插件开发总览](./plugin-development/README.md)开始。

## 文档目录

| 文档 | 内容 | 适合 |
|---|---|---|
| [使用指南](./usage.md) | 安装、绑定、项目、消息、媒体、事件、群、频道、插件 | 所有用户 |
| [CLI 参考](./cli.md) | 全部命令、参数、示例、退出码 | 所有用户 |
| [配置参考](./configuration.md) | 配置加载、字段、默认值、环境变量、凭证 | 开发者/运维 |
| [运行时 API](./runtime.md) | App、生命周期、DI、命令、中间件、事件、存储、多 Bot | 框架使用者 |
| [插件使用](./plugins.md) | 安装、锁文件、官方插件、scheduler、安全 | 使用者 |
| [插件开发](./plugin-development/README.md) | 17 篇插件开发专题 | 插件作者 |
| [沙箱](./sandbox.md) | 子进程、权限、网络白名单、限制 | 插件作者/运维 |
| [部署指南](./deployment.md) | Docker、systemd、健康检查、日志、安全、升级 | 运维 |
| [API 覆盖](./api-coverage.md) | 官方接口、CLI、权限、限制 | 开发者 |
| [实战：AI 群管机器人](./guides/ai-group-admin.md) | 从零搭建、群管、面板、生产部署 | 所有用户 |

机器可读的 API 覆盖矩阵：[`../api-coverage.json`](../api-coverage.json)。

## 插件开发专题

| 文档 | 内容 |
|---|---|
| [总览](./plugin-development/README.md) | 能力地图、学习路径、官方插件参考 |
| [快速开始](./plugin-development/getting-started.md) | 创建、构建、链接、跑通第一个命令 |
| [插件包与清单](./plugin-development/manifest.md) | `package.json`、入口、scope、版本兼容 |
| [生命周期与依赖](./plugin-development/lifecycle.md) | `apply`、`onReady`、`onStop`、`ctx.effect`、排序 |
| [插件上下文](./plugin-development/context.md) | `ctx` 每个字段 |
| [命令](./plugin-development/commands.md) | 参数、选项、权限、冷却、返回值 |
| [事件](./plugin-development/events.md) | `bot:message`、`bot:interaction`、`bot:raw` |
| [中间件](./plugin-development/middleware.md) | 消息处理链与注册时机 |
| [存储](./plugin-development/storage.md) | 命名空间、TTL、文件/内存驱动 |
| [依赖注入与跨插件服务](./plugin-development/services.md) | `provide` / `inject` / `resolve` |
| [消息与媒体](./plugin-development/messaging.md) | 文本、Markdown、图片、文件、语音、流式 |
| [配置](./plugin-development/configuration.md) | `configSchema`、合并、环境变量 |
| [沙箱](./plugin-development/sandbox.md) | 子进程、网络白名单、能力边界 |
| [测试](./plugin-development/testing.md) | `@qqbot-kit/testing`、命令/事件测试 |
| [构建与发布](./plugin-development/publishing.md) | tsup、`npm pack`、发布、锁文件 |
| [最佳实践](./plugin-development/best-practices.md) | 安全、幂等、性能、清理 |
| [故障排查](./plugin-development/troubleshooting.md) | 常见错误与诊断 |

## 最快上手

```bash
pnpm add -g @qqbot-kit/cli@latest
qqbot bot bind --alias main
qqbot create my-bot --template basic --bot main
cd my-bot
qqbot project link main
pnpm dev
```

在 QQ 里给机器人发 `/ping`，收到 `pong` 即表示链路正常。

## 核心边界

- 官方没有创建机器人 API，`bot bind` 只能绑定已有机器人。
- Webhook 模式暂时不支持，请使用 WebSocket。
- 群信息、群成员、群黑名单等接口可能需要内邀白名单。
- 插件默认进程内运行，不可信插件可启用沙箱；沙箱是进程级最佳努力隔离，不是虚拟机级绝对隔离。
- 频道富媒体上传受官方接口限制。

## 文档约定

- 命令示例默认使用 pnpm。
- 安装命令统一使用 `@latest`，不写死版本。
- 所有示例使用 WebSocket。
- 中文与英文文档保持相同章节结构。

英文入口：[English documentation](../en/README.md)。
