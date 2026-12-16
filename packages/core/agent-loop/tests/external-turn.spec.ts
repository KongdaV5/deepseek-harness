import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import AgentRegistry, { type Agent, type ExternalTurnEvent, type ExternalTurnExecutor } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { MockAdapter, textResponse } from './mock-adapter.ts'

async function harness() {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SessionStore)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt, { personaPrefix: 'local-only persona' })
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolRegistry)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, {})
  const adapter = new MockAdapter([])
  ctx.llm.registerAdapter(['codex'], adapter)
  ctx.provide('externalModelProviders', {
    listProviders: () => [{
      id: 'codex',
      name: 'Codex',
      listModels: async () => [],
      resolveSelection: async selection => selection,
    }],
  })
  return { ctx, adapter }
}

const id = (value: string) => brandString<SessionId>(value)

function send(agent: Agent, text: string): void {
  agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
}

function waitForIdle(ctx: Context, agent: Agent): Promise<void> {
  return new Promise((resolve) => {
    const dispose = ctx.on('agent/status', ({ agent: subject, status }) => {
      if (subject === agent && status === 'idle') {
        dispose()
        resolve()
      }
    })
  })
}

describe('external Agent turns', () => {
  it('keeps model selection and disposal independent across live Sessions', async () => {
    const { ctx } = await harness()
    try {
      const local = new MockAdapter([textResponse('Local first'), textResponse('Local retained')])
      ctx.llm.registerAdapter(['local'], local)
      const first = await ctx.agentLoop.create(id('selection-local'), { provider: 'local', model: 'huihui' }, { cwd: process.cwd() })
      const secondHandle = await ctx.agents.create({
        sessionId: id('selection-codex'),
        agentOptions: { provider: 'local', model: 'huihui' },
        meta: { cwd: process.cwd() },
      })
      const second = secondHandle.agent
      second.model.select({ provider: 'codex', model: 'dynamic-model' })
      const external = vi.fn(async () => ({ text: 'Codex selected' }))
      ctx.on('agent/resolve-external-turn', async (_request, next) => await next() ?? {
        providerId: 'codex',
        resolveWorkspace: async (_session, cwd) => ({ identity: 'isolated-selection', cwd }),
        executeTurn: external,
      })
      const localIdle = waitForIdle(ctx, first)
      const codexIdle = waitForIdle(ctx, second)
      send(first, 'Local only')
      send(second, 'Codex only')
      await Promise.all([localIdle, codexIdle])
      expect(external).toHaveBeenCalledTimes(1)
      expect(local.requests).toHaveLength(1)
      expect(second.session.snapshotEvents().at(-1)).toMatchObject({
        type: 'turn/end', data: { reason: { kind: 'completed' } },
      })
      await secondHandle.dispose()
      const retainedIdle = waitForIdle(ctx, first)
      send(first, 'Still Local')
      await retainedIdle
      expect(local.requests).toHaveLength(2)
      expect(external).toHaveBeenCalledTimes(1)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('resolves a frozen external route before local prompt/tool assembly and settles through DSH', async () => {
    const { ctx, adapter } = await harness()
    const agent = await ctx.agentLoop.create(id('external-before-local-assembly'), {
      provider: 'codex', model: 'gpt-5.4',
    }, { cwd: process.cwd() })
    const localAssembly = vi.fn()
    const externalEvents: ExternalTurnEvent[] = []
    ctx.on('agent/external-turn-event', ({ event }) => { externalEvents.push(event) }, { global: true })
    ctx.on('system-prompt/assemble', async (...args) => {
      localAssembly()
      return args[2]()
    })
    let requestRoute: { provider: string; model: string } | undefined
    let workspaceIdentity: string | undefined
    const executor: ExternalTurnExecutor = {
      providerId: 'codex',
      async resolveWorkspace(_session, cwd) { return { identity: 'workspace-test', cwd } },
      async executeTurn(request) {
        expect(Object.isFrozen(request.selection)).toBe(true)
        requestRoute = request.selection
        workspaceIdentity = request.workspaceIdentity
        request.publish.event({
          kind: 'command', id: 'codex-item-1', command: 'node', status: 'completed',
          identity: {
            activityId: 'codex-thread:codex-turn:codex-item-1',
            eventId: 'codex-thread:codex-turn:codex-item-1:item/completed:completed',
            sessionId: request.session.id, dshTurn: request.turn, dshStep: request.step,
            provider: 'codex', runtimeSource: 'system', runtimeVersion: 'test-runtime',
            threadId: 'codex-thread', turnId: 'codex-turn', itemId: 'codex-item-1',
            eventKind: 'item/completed', terminalState: 'completed',
          },
        })
        request.publish.textDelta('Codex response')
        return { text: 'Codex response', usage: { inputTokens: 12, outputTokens: 3 } }
      },
    }
    ctx.on('agent/resolve-external-turn', async ({ selection }, next) => {
      expect(selection).toEqual({ provider: 'codex', model: 'gpt-5.4' })
      return await next() ?? executor
    })

    const idle = waitForIdle(ctx, agent)
    send(agent, 'Run through the external provider')
    await idle

    expect(adapter.requests).toHaveLength(0)
    expect(localAssembly).not.toHaveBeenCalled()
    expect(requestRoute).toEqual({ provider: 'codex', model: 'gpt-5.4' })
    expect(workspaceIdentity).toBe('workspace-test')
    expect(externalEvents).toHaveLength(1)
    expect(externalEvents[0]).toMatchObject({ kind: 'command', status: 'completed', id: 'codex-item-1' })
    const events = agent.session.snapshotEvents()
    expect(events.filter(event => event.type === 'assistant/message')).toHaveLength(1)
    expect(events.filter(event => event.type === 'tool/call')).toHaveLength(0)
    expect(events.at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
    await ctx.fiber.dispose()
  })

  it('fails visibly when a declared external provider has no executor', async () => {
    const { ctx, adapter } = await harness()
    const agent = await ctx.agentLoop.create(id('external-missing-executor'), {
      provider: 'codex', model: 'gpt-5.4',
    }, { cwd: process.cwd() })
    const idle = waitForIdle(ctx, agent)
    send(agent, 'No executor')
    await idle
    expect(adapter.requests).toHaveLength(0)
    expect(agent.session.snapshotEvents().at(-1)).toMatchObject({
      type: 'turn/end', data: { reason: { kind: 'error', error: { message: expect.stringContaining('has no turn executor') } } },
    })
    await ctx.fiber.dispose()
  })

  it('fails closed instead of falling back to the Local adapter when external execution fails', async () => {
    const { ctx, adapter } = await harness()
    const agent = await ctx.agentLoop.create(id('external-failure-no-fallback'), {
      provider: 'codex', model: 'gpt-5.4',
    }, { cwd: process.cwd() })
    ctx.on('agent/resolve-external-turn', async (_payload, next) => await next() ?? {
      providerId: 'codex',
      async resolveWorkspace(_session, cwd) { return { identity: 'workspace-test', cwd } },
      async executeTurn() { throw new Error('Codex account is unavailable') },
    })

    const idle = waitForIdle(ctx, agent)
    send(agent, 'Do not route this to Local')
    await idle

    expect(adapter.requests).toHaveLength(0)
    const events = agent.session.snapshotEvents()
    expect(events.some(event => event.type === 'assistant/message')).toBe(false)
    expect(events.some(event => event.type === 'assistant/attempt')).toBe(true)
    expect(events.at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'error' } } })
    await ctx.fiber.dispose()
  })

  it.each<[string, Partial<ExternalTurnExecutor> & { noWorkspace?: true }, string]>([
    ['a mismatched executor', { providerId: 'other' }, 'cannot serve "codex"'],
    ['a Session without a workspace', { noWorkspace: true }, 'requires a verified local workspace'],
    ['an unstable workspace', { resolveWorkspace: async () => ({ identity: '', cwd: '' }) }, 'did not resolve a stable DSH workspace'],
    ['an empty final answer', { executeTurn: async () => ({ text: '' }) }, 'completed without a public final answer'],
    ['a disagreeing final answer', {
      executeTurn: async (request) => {
        request.publish.textDelta('streamed')
        return { text: 'final' }
      },
    }, 'did not agree'],
  ])('fails the turn for %s', async (name, override, message) => {
    const { ctx, adapter } = await harness()
    const agent = await ctx.agentLoop.create(id(`external-invalid-${name.replaceAll(' ', '-')}`), {
      provider: 'codex', model: 'gpt-5.4',
    }, override.noWorkspace ? {} : { cwd: process.cwd() })
    ctx.on('agent/resolve-external-turn', async (_payload, next) => await next() ?? {
      providerId: override.providerId ?? 'codex',
      resolveWorkspace: override.resolveWorkspace ?? (async (_session, cwd) => ({ identity: 'workspace-test', cwd })),
      executeTurn: override.executeTurn ?? (async () => ({ text: 'unused' })),
    })
    const idle = waitForIdle(ctx, agent)
    send(agent, 'Invalid external turn')
    await idle
    expect(adapter.requests).toHaveLength(0)
    expect(agent.session.snapshotEvents().at(-1)).toMatchObject({
      type: 'turn/end', data: { reason: { kind: 'error', error: { message: expect.stringContaining(message) } } },
    })
    await ctx.fiber.dispose()
  })

  it('keeps max-tokens and records interrupted external text', async () => {
    const { ctx } = await harness()
    const agent = await ctx.agentLoop.create(id('external-max-tokens'), { provider: 'codex', model: 'gpt-5.4' }, { cwd: process.cwd() })
    const started = Promise.withResolvers<undefined>()
    let call = 0
    ctx.on('agent/resolve-external-turn', async (_payload, next) => await next() ?? {
      providerId: 'codex',
      resolveWorkspace: async (_session, cwd) => ({ identity: 'workspace-test', cwd }),
      executeTurn: async ({ publish, signal }) => {
        if (call++ === 0) return { text: 'truncated', reason: 'max-tokens' }
        publish.textDelta('partial')
        started.resolve(undefined)
        return await new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true })
        })
      },
    })
    let idle = waitForIdle(ctx, agent)
    send(agent, 'Long answer')
    await idle
    expect(agent.session.snapshotEvents().at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'max-tokens' } } })
    idle = waitForIdle(ctx, agent)
    send(agent, 'Interrupt me')
    await started.promise
    agent.cancel({ kind: 'user' })
    await idle
    const interrupted = agent.session.snapshotEvents().filter(event => event.type === 'assistant/message').at(-1)
    expect(interrupted).toMatchObject({ data: { interrupted: true } })
    await ctx.fiber.dispose()
  })

  it('settles cancellation through the existing DSH turn end without local fallback', async () => {
    const { ctx, adapter } = await harness()
    const agent = await ctx.agentLoop.create(id('external-cancel'), {
      provider: 'codex', model: 'gpt-5.4',
    }, { cwd: process.cwd() })
    const started = Promise.withResolvers<boolean>()
    ctx.on('agent/resolve-external-turn', async (_payload, next) => await next() ?? {
      providerId: 'codex',
      async resolveWorkspace(_session, cwd) { return { identity: 'workspace-test', cwd } },
      executeTurn: ({ signal }) => new Promise((_resolve, reject) => {
        started.resolve(true)
        signal.addEventListener('abort', () => { reject(new Error('external turn aborted')) }, { once: true })
      }),
    })

    const idle = waitForIdle(ctx, agent)
    send(agent, 'Cancel external turn')
    await started.promise
    agent.cancel({ kind: 'user' })
    await idle

    expect(adapter.requests).toHaveLength(0)
    expect(agent.session.snapshotEvents().at(-1)).toMatchObject({
      type: 'turn/end', data: { reason: { kind: 'aborted', reason: { kind: 'user' } } },
    })
    await ctx.fiber.dispose()
  })

  it('switches Local → Codex → Local through one Session without substitute routing or local request duplication', async () => {
    const { ctx } = await harness()
    const local = new MockAdapter([textResponse('Local first'), textResponse('Local returned')])
    ctx.llm.registerAdapter(['local'], local)
    const agent = await ctx.agentLoop.create(id('cross-provider'), { provider: 'local', model: 'huihui' }, { cwd: process.cwd() })
    let external = 0
    ctx.on('agent/resolve-external-turn', async ({ selection }, next) => await next() ?? (selection.provider !== 'codex' ? undefined : {
      providerId: 'codex',
      resolveWorkspace: async (_session, cwd) => ({ identity: 'isolated-switch', cwd }),
      executeTurn: async (request) => {
        external++
        request.publish.textDelta('Codex selected')
        return { text: 'Codex selected' }
      },
    }))
    for (const route of [{ provider: 'local', model: 'huihui' }, { provider: 'codex', model: 'dynamic-model' }, { provider: 'local', model: 'huihui' }]) {
      agent.model.select(route)
      const idle = waitForIdle(ctx, agent)
      send(agent, 'Selected route only')
      await idle
    }
    expect(local.requests).toHaveLength(2)
    expect(external).toBe(1)
    const events = agent.session.snapshotEvents()
    expect(events.filter(e => e.type === 'assistant/message')).toHaveLength(3)
    expect(events.filter(e => e.type === 'request/header').map(e => e.data.header.config.provider)).toEqual(['local', 'codex', 'local'])
    expect(events.filter(e => e.type === 'turn/end').every(e => e.data.reason.kind === 'completed')).toBe(true)
    await ctx.fiber.dispose()
  })

  it('drains an admitted external turn through Agent disposal before root shutdown completes', async () => {
    const { ctx, adapter } = await harness()
    const agent = await ctx.agentLoop.create(id('external-shutdown'), { provider: 'codex', model: 'fixture' }, { cwd: process.cwd() })
    const entered = Promise.withResolvers<undefined>()
    let cancelled = false
    ctx.on('agent/resolve-external-turn', async (_payload, next) => await next() ?? {
      providerId: 'codex',
      resolveWorkspace: async (_session, cwd) => ({ identity: 'fixture', cwd }),
      executeTurn: async ({ signal }) => {
        entered.resolve(undefined)
        await new Promise<void>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            cancelled = true
            reject(new Error('external owner disposed'))
          }, { once: true })
        })
        return { text: '' }
      },
    })
    send(agent, 'Shut down this external turn')
    await entered.promise
    await ctx.fiber.dispose()
    expect(cancelled).toBe(true)
    expect(adapter.requests).toHaveLength(0)
    expect(agent.session.snapshotEvents().at(-1)).toMatchObject({
      type: 'turn/end', data: { reason: { kind: 'aborted', reason: { kind: 'disposed' } } },
    })
  })
})
