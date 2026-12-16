---
description: "在模型设置页底部管理本地模型。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-custom-runtime

[English](README.md) | 中文

## 摘要

`./client` 插件替换侧栏产品名，并向 `settings.models.footer` 注册一张卡片。插件自行挂载生成的 `localModels` 远程服务；产品名无需等待该远程服务即可注册，卡片在其就绪后注册。

## 使用此包

打开卡片时读取状态。用户可登记已安装的模型、启动指定配置、重启或停止当前配置、刷新状态。登记不会自动启动模型。

## 理解实现

进程与配置由主机管理。新请求发出或插件卸载后，卡片丢弃旧响应。读取状态失败时禁用控件。
