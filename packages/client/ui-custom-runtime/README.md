---
description: "Manage local models from the Models settings footer."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-custom-runtime

English | [中文](README.zh.md)

## Summary

The `./client` plugin replaces the sidebar product name and contributes one card to `settings.models.footer`. It mounts the generated `localModels` Remote itself; the product name registers without waiting for that Remote, and the card registers once it is ready.

## Use this package

Opening the card reads status. The user can register an installed model, start a profile, restart or stop the current profile, and refresh status. Registration leaves the model stopped.

## Understand the implementation

The Host owns process control and configuration. The card discards stale reads after a newer request or disposal and disables controls on a failed status read.
