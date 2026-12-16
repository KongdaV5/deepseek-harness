---
description: "Manage local model profiles and the existing macOS local-model service."
kind: "package-reference"
---

# @deepseek-ai/dsh-custom-foundation

English | [中文](README.zh.md)

## Summary

Initialize the Custom profile before Loader starts. The launcher supplies an absolute account home through `DSH_DESKTOP_MACHINE_RESOURCE_HOME` or `machineResourceHome`. The environment value takes precedence. The manager, LaunchAgent and model files live under that home even when the desktop data directory is isolated.

## Use this package

Mount the package entry with ConfigEditor and mount `./local-runtime` for the `localModels` Remote. Legacy import merges provider keys, keeps current values and archives the source with a digest. Existing `dsh-local-qwen` and `dsh-local-summary` routes keep their model IDs. Generated `local-huihui-qwen` aliases retain `selectable: false` for stored sessions. Selector filtering belongs to the provider and client.

## Understand the implementation

The controller serializes commands and checks service ownership, port release and the exact served model. Only an explicit start or restart loads a model. An unavailable local selection stops the step.
