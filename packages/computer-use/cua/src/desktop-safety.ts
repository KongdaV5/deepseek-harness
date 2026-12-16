/** Foreground turn ownership for the profile's shared desktop. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import type { CuaHeldInputs } from './held-inputs.ts'
import { NativeError } from './native-client.ts'
import type { CuaOperation } from './types.ts'

/** Inbox sources a human produces; scheduled, delegated, goal, and automatic continuations end desktop ownership. */
const humanSources = new Set<string>(['user', 'user-question-reply', 'user-approval'])
const reads = new Set<CuaOperation['method']>([
  'getCapabilities', 'listApps', 'findApps', 'getApp', 'listWindows', 'getState', 'listActions', 'getActionSchema', 'screenshot',
])

interface Turn {
  agent: Agent
  number: number
  controller: AbortController
  pending: Set<Promise<unknown>>
  inputs: Set<CuaHeldInputs>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Shared by native providers in the profile runtime group. */
    cuaDesktopSafety: DesktopSafety
  }
}

/** The group outlives provider reloads and retains uncertain outcomes until Host restart. */
export class DesktopSafety {
  private readonly turns = new Map<Agent, Turn>()
  private readonly consumed = new WeakMap<Agent, Set<string>>()
  private owner: Turn | undefined
  private uncertain = false

  constructor(private readonly ctx: Context) {}

  /** Track only turns beginning while the user has enabled Computer Use.
   * @param scope Lifetime of the enabled runtime group.
   */
  listen(scope: Context): void {
    let stopped = false
    // Plugin context appended to the step, such as reminders and runtime context, does not change who started the turn.
    scope.on('agent/pre-step', async ({ agent, turn, step, messages, signal }, next) => {
      const decision = await next()
      if (stopped) return decision
      const current = this.turns.get(agent)
      if (decision.kind !== 'enter' || signal.aborted || agent.session.header.origin === 'subagent'
        || messages.some(message => !humanSources.has(message.source.kind))) {
        if (current) await this.retire(current)
      } else if (step === 1 && messages.some(message => message.source.kind === 'user') && !current) {
        this.turns.set(agent, { agent, number: turn, controller: new AbortController(), pending: new Set(), inputs: new Set() })
      }
      return decision
    })
    scope.on('session/event', (session, event) => {
      if (event.type !== 'turn/end') return
      for (const turn of this.turns.values()) {
        if (turn.agent.session === session && turn.number === event.data.turn) void this.retire(turn)
      }
    })
    scope.on('agent/disposed', ({ agent }) => {
      const current = this.turns.get(agent)
      if (current) void this.retire(current)
    })
    scope.effect(() => async () => {
      stopped = true
      await Promise.all([...this.turns.values()].map(turn => this.retire(turn)))
    })
  }

  private async retire(turn: Turn): Promise<void> {
    this.turns.delete(turn.agent)
    turn.controller.abort()
    if (this.owner !== turn) return
    await Promise.allSettled(turn.pending)
    try {
      await Promise.all([...turn.inputs].map(inputs => inputs.release(turn.agent)))
    } catch (error) {
      this.uncertain = true
      this.ctx.logger.error('Desktop input release failed. Inspect the desktop and restart the Host: %s', error)
    }
    this.owner = undefined
  }

  /** Acquire synchronously, including while application consent is pending.
   * @param agent Live caller.
   * @param execution Raw or nested tool call.
   * @param inputs Provider-owned key and button cleanup.
   * @returns Cancellation for this lease.
   */
  acquire(agent: Agent, execution: ToolExecution, inputs?: CuaHeldInputs): AbortSignal {
    const turn = this.turns.get(agent)
    if (!turn || execution.host || execution.parent?.host || execution.toolStep?.agent !== agent) {
      throw new NativeError('CUA_ORIGIN_DENIED', 'Computer Use requires a foreground user turn on this desktop')
    }
    if (this.uncertain) throw new NativeError('NO_REPLAY', 'Desktop outcome unknown. Inspect the desktop and restart the Host')
    if (this.owner && this.owner !== turn) throw new NativeError('BUSY', 'Another turn owns the desktop')
    this.owner = turn
    if (inputs) turn.inputs.add(inputs)
    return turn.controller.signal
  }

  /** Track work until native cancellation settles.
   * @param agent Live caller.
   * @param operation Admitted call.
   * @returns The original result.
   */
  async track(agent: Agent, operation: Promise<unknown>): Promise<unknown> {
    const turn = this.turns.get(agent)
    turn?.pending.add(operation)
    try { return await operation } finally { turn?.pending.delete(operation) }
  }

  /** Require a fresh human decision for each mutation, including implicit application launch.
   * @param execution Native submission context.
   * @param method Actual helper operation.
   * @param target Selected application name.
   * @returns Whether native failure would leave an uncertain action.
   */
  async approve(execution: ToolExecution & { agent: Agent }, method: CuaOperation['method'], target?: string): Promise<boolean> {
    if (reads.has(method)) return false
    const { agent, signal, callId } = execution
    const used = this.consumed.get(agent) ?? new Set<string>()
    if (used.has(callId)) throw new NativeError('NO_REPLAY', 'This action was already requested. Inspect fresh desktop state')
    used.add(callId)
    this.consumed.set(agent, used)
    const questions = this.ctx.get('userQuestions')
    if (!questions) throw new NativeError('CUA_APPROVAL_REQUIRED', 'No human answerer is available for desktop actions')
    const id = 'cua-action'
    const approve = 'Allow once'
    const reject = 'Deny'
    const detail = [method, target].filter(Boolean).join(' · ')
    const question = 'Allow this desktop action?'
    const result = await questions.ask({ agent, signal, questions: [{
      id, question, detail, options: [{ label: approve }, { label: reject }],
      intent: { kind: 'approval', approve, reject, display: {
        question: { en: question, zh: '允许此次桌面操作吗？' }, approve: { en: approve, zh: '仅允许一次' },
      } },
    }] })
    signal.throwIfAborted()
    const [answer] = result.answers
    if (result.answers.length !== 1 || answer?.id !== id || answer.custom?.trim()
      || answer.selected.length !== 1 || answer.selected[0] !== approve) {
      throw new NativeError('CUA_ACTION_DENIED', 'Desktop action declined. No input was sent')
    }
    return true
  }

  /** Stop all remaining work after an unconfirmed native action. */
  failClosed(): void {
    this.uncertain = true
    this.owner?.controller.abort()
  }
}
