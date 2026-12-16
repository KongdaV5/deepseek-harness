---
description: "管理本地模型配置和已有的 macOS local-model 服务。"
kind: "package-reference"
---

# @deepseek-ai/dsh-custom-foundation

[English](README.md) | 中文

## 摘要

在 Loader 启动前初始化 Custom 配置。启动器通过 `DSH_DESKTOP_MACHINE_RESOURCE_HOME` 或 `machineResourceHome` 提供账户主目录的绝对路径，环境变量优先。桌面数据目录隔离时，管理脚本、LaunchAgent 和模型文件仍从该主目录定位。

## 使用此包

通过 ConfigEditor 挂载包入口，通过 `./local-runtime` 提供 `localModels` 远程服务。旧配置按提供方合并，保留当前值并记录摘要、归档源文件。已有 `dsh-local-qwen` 和 `dsh-local-summary` 路由保留模型 ID。自动生成的 `local-huihui-qwen` 别名为历史会话保留 `selectable: false`。选择器过滤由提供方和客户端负责。

## 理解实现

控制器串行执行命令，核对服务归属、端口释放与实际模型。只有显式启动或重启才会加载模型。选中的本地模型不可用时，中止本步。
