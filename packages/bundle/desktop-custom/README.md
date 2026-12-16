---
description: "Compose the Custom Desktop runtime over the base and Web application bundles: Local model lifecycle, Codex subscription, task continuity, task-aware compaction and run diagnostics, with an explicit Local Huihui default and native Computer Use."
kind: package-bundle
---

# @deepseek-ai/dsh-desktop-custom

English | [中文](README.zh.md)

## Summary

Compose Custom runtime plugins over the base and Web application bundles. New Sessions start with Local Huihui after profile initialization. Hosted DeepSeek account, model and search defaults stay out of the composition; native Computer Use from the Web application bundle stays available.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Use through the `desktop-custom` profile, whose bundles are `@deepseek-ai/dsh-base`, `@deepseek-ai/dsh-web-app` and this package in that order; this package owns no application launcher. `initializeCustomProfile` from `@deepseek-ai/dsh-custom-foundation` writes the profile manifest and the Local model rows before the Host loads it.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

The layer mounts the Custom foundation and its Local model runtime, the Codex subscription plugin, Run Details, the Models settings card, task-aware compaction and task checkpoints. It disables the DeepSeek account, the hosted DeepSeek model routes, DeepSeek web search, model-generated Session titles and the account settings page, and turns off credential onboarding through the existing `ui-settings-models` Config field. Web search registration is off; Web fetch stays on.

`agent-default-model` names the unregistered `dsh-local-unconfigured` provider, so an uninitialized profile fails closed instead of routing to a hosted model. Profile initialization replaces it with the exact Local Huihui route. Automatic continuation is bounded to five extra turns.

Computer Use comes from the Web application bundle's `cua.patch.yml`; this bundle neither adds nor disables it.

-----

<a id="model-experience"></a>
## Model Experience

### Persistence foundation

#### What the model sees

The composed `agent-default-model` selects Local Huihui. When automatic continuation is enabled, task-checkpoint adds a short instruction to maintain and read `.dsh-task-progress.md`; compaction can replace older conversation ranges with a summary before a follow-up turn.

#### Token effect

One short continuation-instruction section; compaction summary size follows the `compaction-basic` model policies that profile initialization writes.

#### KV Cache effect

Compaction replaces part of the prior message surface, so the next request can reuse cached history only where the retained prefix still matches.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The Run Details Client card and the runtime diagnostics transport are not part of this composition.
- Codex external turns depend on the external-turn executor in `@deepseek-ai/dsh-agent`; the Agent loop must route a Codex-selected turn to it.

-----

<a id="dev-note"></a>
### Dev Note

`tests/desktop-custom.spec.ts` composes the base, Web application and Custom patch layers and rejects any override whose target row is missing.
