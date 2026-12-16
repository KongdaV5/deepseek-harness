/** Real adapter serialization against an isolated deterministic llama.cpp protocol fixture. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PiAiAdapter } from '../src/adapter.ts'
import { startLlamaCppProgressMonitor } from '../src/context-admission.ts'
import { resolveProfiles } from '../src/config.ts'
import { BlockAssembler, CONTEXT_WINDOW_EXCEEDED_CODE, createUserMessage, createAssistantMessage } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, TokenUsage } from '@deepseek-ai/dsh-llm'
import { memoryAuth } from './auth-double.ts'
import { textEvents } from './mock-server.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function fixture(contextWindow = 2000, serverWindow = contextWindow, minimumOutputTokens = 50, streamIdleTimeoutMs = 300_000) {
  const requests: Array<{ path: string; body: Record<string, unknown> }> = []
  vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
    const request = new Request(url, init)
    const path = new URL(request.url).pathname
    const body = request.body === null ? {} : await request.json() as Record<string, unknown>
    requests.push({ path, body })
    if (path === '/props') return Response.json({ default_generation_settings: { n_ctx: serverWindow } })
    if (path === '/slots') return Response.json([{ id: 0, is_processing: false }])
    if (path === '/apply-template') return Response.json({ prompt: JSON.stringify({ messages: body['messages'], tools: body['tools'] }) })
    if (path === '/tokenize') return Response.json({ tokens: Array(String(body['content']).length).fill(1) })
    if (path === '/v1/chat/completions') {
      return new Response(textEvents.map(event => `data: ${event}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } })
    }
    throw new Error(`Unexpected path ${path}`)
  })
  const adapter = new PiAiAdapter({
    profiles: () => resolveProfiles({ local: {
      api: 'openai-completions', baseURL: 'http://127.0.0.1:8080/v1',
      streamIdleTimeoutMs, models: [{ id: 'model', contextWindow, maxTokens: 1000 }],
      llamaCppContextAdmission: { safetyMarginTokens: 100, minimumOutputTokens },
    } }), resolveApiKey: () => Promise.resolve('local'), auth: memoryAuth(),
  })
  const run = async (overrides: Partial<GenerateOptions> = {}) => {
    const assembler = new BlockAssembler()
    try {
      for await (const chunk of adapter.stream({ provider: 'local', model: 'model',
        messages: [createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } })],
        maxTokens: 500, ...overrides })) assembler.push(chunk)
    } catch (error) { return { error, assembler } }
    return { error: undefined, assembler }
  }
  return { requests, run }
}

const message = (text: string) => createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })
const tool = (name: string, description: string) => ({ name, description, parameters: { type: 'object', properties: {} } })

describe('Local pre-dispatch context admission', () => {
  it('extends a pending read only until the new task stalls, then stops polling', async () => {
    vi.useFakeTimers()
    const f = fixture(2000, 2000, 50, 1500)
    const respond = globalThis.fetch
    const dispatched = Promise.withResolvers<undefined>()
    let polls = 0
    vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
      const request = new Request(url, init)
      const path = new URL(request.url).pathname
      if (path === '/slots' && polls++ > 0) {
        return Response.json([{ id: 0, id_task: 1, is_processing: true, n_prompt_tokens: 10, n_prompt_tokens_processed: 10 }])
      }
      if (path === '/v1/chat/completions') {
        dispatched.resolve(undefined)
        return new Promise<Response>((_resolve, reject) => {
          request.signal.addEventListener('abort', () => {
            const reason: unknown = request.signal.reason
            reject(reason instanceof Error ? reason : new Error(String(reason)))
          }, { once: true })
        })
      }
      return respond(request)
    })
    const result = f.run()
    await dispatched.promise
    await vi.advanceTimersByTimeAsync(2100)
    expect(polls).toBe(3)
    await vi.advanceTimersByTimeAsync(500)
    expect((await result).error).toMatchObject({ code: 'TIMEOUT' })
    await vi.advanceTimersByTimeAsync(2000)
    expect(polls).toBe(3)
  })

  it('rejects non-loopback admission and invalid output bounds at configuration time', () => {
    const resolve = (host: string, minimumOutputTokens: number) => resolveProfiles({ local: {
      api: 'openai-completions', baseURL: `http://${host}/v1`,
      llamaCppContextAdmission: { safetyMarginTokens: 0, minimumOutputTokens },
    } })
    expect(() => resolve('example.org', 1)).toThrow(/loopback/)
    expect(() => resolve('localhost', 0)).toThrow(/token bounds/)
  })

  it('refuses missing server capacity before sending any prompt', async () => {
    const f = fixture(2000, 0)
    expect((await f.run()).error).toMatchObject({ code: 'INVALID_RESPONSE' })
    expect(f.requests.map(r => r.path)).toEqual(['/props'])
  })

  it('rejects an input exceeding the declared window without inference dispatch', async () => {
    const f = fixture(1000, 2000)
    const result = await f.run({ messages: [message('x'.repeat(1100))] })
    expect(result.error).toMatchObject({ code: CONTEXT_WINDOW_EXCEEDED_CODE })
    expect(f.requests.map(r => r.path)).toEqual(['/props', '/apply-template', '/tokenize'])
  })

  it('clamps configured output to exact remaining total context before inference', async () => {
    const f = fixture(2000, 1000)
    const result = await f.run({ messages: [message('x'.repeat(500))] })
    expect(result.error).toBeUndefined()
    const prompt = String(f.requests.find(r => r.path === '/tokenize')?.body['content'])
    expect(f.requests.at(-1)?.body['max_completion_tokens']).toBe(1000 - prompt.length - 100)
    expect(result.assembler.finish).toEqual({ kind: 'stop' })
  })

  it('refuses insufficient answer room instead of dispatching with a one-token floor', async () => {
    const f = fixture(1000, 1000, 200)
    const result = await f.run({ messages: [message('x'.repeat(730))] })
    expect(result.error).toMatchObject({ code: CONTEXT_WINDOW_EXCEEDED_CODE })
    expect(f.requests.some(r => r.path === '/v1/chat/completions')).toBe(false)
  })

  it('counts CU OFF and ON schemas in the complete serialized prompt without removing other tools', async () => {
    const f = fixture(2000)
    const other = tool('read', 'Read a workspace file')
    const cu = tool('mcp__cua-driver-mcp__list_windows', 'Observe window identities. '.repeat(100))
    expect((await f.run({ tools: [other] })).error).toBeUndefined()
    const off = f.requests.find(r => r.path === '/tokenize')?.body['content']
    const firstLength = f.requests.length
    expect((await f.run({ tools: [other, cu] })).error).toMatchObject({ code: CONTEXT_WINDOW_EXCEEDED_CODE })
    const on = f.requests.slice(firstLength).find(r => r.path === '/tokenize')?.body['content']
    expect(String(on)).toContain(cu.name)
    expect(String(on)).toContain(other.name)
    expect(String(on).length - String(off).length).toBeGreaterThan(2000)
    expect(f.requests.slice(firstLength).some(r => r.path === '/v1/chat/completions')).toBe(false)
  })

  it('uses the rendered prompt once even when assistant usage includes cached input', async () => {
    const f = fixture(2000)
    const usage: TokenUsage = { inputTokens: 10, cacheReadTokens: 1500, cacheWriteTokens: 0, outputTokens: 10, totalTokens: 1520 }
    const assistant = createAssistantMessage({ content: [{ type: 'text', text: 'previous answer' }],
      source: { provider: 'local', model: 'model', replayState: { format: 'pi-ai', version: 1, response: { api: 'openai-completions', provider: 'local', model: 'model', stopReason: 'stop', timestamp: 1, usage: { input: usage.inputTokens, output: usage.outputTokens, cacheRead: usage.cacheReadTokens, cacheWrite: 0, totalTokens: usage.totalTokens, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } }, blocks: [{}] } } })
    const result = await f.run({ messages: [message('before'), assistant, message('after')] })
    expect(result.error).toBeUndefined()
    expect(f.requests.filter(r => r.path === '/tokenize')).toHaveLength(1)
    expect(f.requests.at(-1)?.body['max_completion_tokens']).toBe(500)
  })

  it('preserves a deliberately short caller cap when context has enough room', async () => {
    const f = fixture(2000, 2000, 200)
    const result = await f.run({ maxTokens: 32 })
    expect(result.error).toBeUndefined()
    expect(f.requests.at(-1)?.body['max_completion_tokens']).toBe(32)
  })

  it('leaves a normal small prompt and its configured output unchanged', async () => {
    const f = fixture()
    const result = await f.run()
    expect(result.error).toBeUndefined()
    expect(f.requests.at(-1)?.body['max_completion_tokens']).toBe(500)
    expect(result.assembler.message({ provider: 'local', model: 'model' }).content).toEqual([{ type: 'text', text: 'hello' }])
  })

  it.each([false, true])('pulses only for new task progress with a fresh idle slot=%s', async (fresh) => {
    const samples = [
      [fresh ? { id: 0, n_ctx: 65536, speculative: false, is_processing: false }
        : { id: 0, id_task: 10, is_processing: false, n_prompt_tokens: 24, n_prompt_tokens_processed: 0 }],
      [{ id: 0, id_task: 10, is_processing: true, n_prompt_tokens: fresh ? 25 : 24, n_prompt_tokens_processed: 20 }],
      [{ id: 0, id_task: 11, is_processing: true, n_prompt_tokens: 6, n_prompt_tokens_processed: 6 }],
      [{ id: 0, id_task: 11, is_processing: true, n_prompt_tokens: 18, n_prompt_tokens_processed: 18 }],
      [{ id: 0, id_task: 11, is_processing: true, n_prompt_tokens: 24, n_prompt_tokens_processed: 24 }],
      [{ id: 0, id_task: 11, is_processing: true, n_prompt_tokens: 25, n_prompt_tokens_processed: 24 }],
      [{ id: 0, id_task: 11, is_processing: false, n_prompt_tokens: 24, n_prompt_tokens_processed: 24 }],
      [{ id: 0, id_task: 12, is_processing: true, n_prompt_tokens: 16, n_prompt_tokens_processed: 5 }],
    ]
    let read = 0
    vi.useFakeTimers()
    const pulses: number[] = []
    const controller = new AbortController()
    const monitor = await startLlamaCppProgressMonitor({
      model: { baseUrl: 'http://127.0.0.1:8080/v1' },
      profile: {},
      signal: controller.signal,
      expectedPromptTokens: 24,
      pulse: () => { pulses.push(read) },
      fetch: async () => new Response(JSON.stringify(samples[read++] ?? samples.at(-1))),
    })
    expect(monitor).toBeDefined()
    await vi.advanceTimersByTimeAsync(1000)
    expect(pulses).toEqual([])
    await vi.advanceTimersByTimeAsync(1000)
    expect(pulses).toEqual([3])
    await vi.advanceTimersByTimeAsync(1000)
    expect(pulses).toEqual([3, 4])
    await vi.advanceTimersByTimeAsync(1000)
    expect(pulses).toEqual([3, 4, 5])
    await vi.advanceTimersByTimeAsync(1000)
    expect(pulses).toEqual([3, 4, 5])
    await vi.advanceTimersByTimeAsync(1000)
    expect(pulses).toEqual([3, 4, 5])
    await vi.advanceTimersByTimeAsync(1000)
    expect(pulses).toEqual([3, 4, 5])
    await monitor?.stop()
  })
})
