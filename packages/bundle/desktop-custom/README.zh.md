---
description: "在 base 与 Web 应用 bundle 之上组合 Custom Desktop 运行时：本地模型生命周期、Codex 订阅、任务连续性、任务感知压缩与运行诊断，显式默认 Local Huihui，并保留原生 Computer Use。"
kind: package-bundle
---

# @deepseek-ai/dsh-desktop-custom

[English](README.md) | 中文

## 概述

在 base 与 Web 应用 bundle 之上组合 Custom 运行时插件。完成 profile 初始化后，新 Session 默认使用 Local Huihui。托管的 DeepSeek 账户、模型与搜索默认值不进入该组合；Web 应用 bundle 提供的原生 Computer Use 保持可用。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发说明](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

通过 `desktop-custom` profile 使用，其 bundle 依次为 `@deepseek-ai/dsh-base`、`@deepseek-ai/dsh-web-app` 与本包；本包不拥有应用启动入口。`@deepseek-ai/dsh-custom-foundation` 的 `initializeCustomProfile` 会在 Host 加载前写入 profile 清单与本地模型条目。

-----

<a id="understand-the-implementation"></a>
## 理解实现

此层挂载 Custom foundation 及其本地模型运行时、Codex 订阅插件、Run Details、模型设置卡片、任务感知压缩与任务检查点。它禁用 DeepSeek 账户、托管 DeepSeek 模型路由、DeepSeek 网页搜索、模型生成的 Session 标题和账户设置页，并通过既有的 `ui-settings-models` Config 字段关闭凭据引导。网页搜索不注册；网页抓取保持开启。

`agent-default-model` 指向未注册的 `dsh-local-unconfigured` provider，因此未初始化的 profile 会拒绝执行，而不会路由到托管模型。profile 初始化会将其替换为精确的 Local Huihui 路由。自动续跑最多额外执行 5 轮。

Computer Use 来自 Web 应用 bundle 的 `cua.patch.yml`；本 bundle 既不添加也不禁用它。

-----

<a id="model-experience"></a>
## 模型体验

### 持久化基础

#### 模型可见内容

组合中的 `agent-default-model` 选择 Local Huihui。启用自动续跑后，task-checkpoint 会增加一段简短指引，要求维护并在续跑前读取 `.dsh-task-progress.md`；在后续轮次之前，compaction 可用摘要替换较早的对话范围。

#### Token 效应

一段简短的续跑指引；compaction 摘要大小遵循 profile 初始化写入的 `compaction-basic` 模型策略。

#### KV Cache 影响

Compaction 会替换部分旧消息，因此后续请求只能在保留的前缀仍匹配时复用缓存历史。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- Run Details 的 Client 卡片与运行时诊断传输不在本组合中。
- Codex external turn 依赖 `@deepseek-ai/dsh-agent` 中的 external-turn 执行器；Agent 循环必须把选择 Codex 的轮次路由到该执行器。

-----

<a id="dev-note"></a>
### 开发备注

`tests/desktop-custom.spec.ts` 组合 base、Web 应用与 Custom 三层 patch，并拒绝任何目标条目缺失的覆盖项。
