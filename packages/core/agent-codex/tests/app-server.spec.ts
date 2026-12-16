import { basename } from 'node:path'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import type { SubprocessHandle, SubprocessOutcome, SubprocessSpawnSpec } from '@deepseek-ai/dsh-subprocess'
import { CodexAppServerClient, codexServerArgv, resolveSystemCodexRuntime } from '../src/app-server.ts'

describe('Codex App Server process launch', () => {
  it('launches the pinned package-local native App Server with only the dedicated Codex home override', async () => {
    let settleDone!: (outcome: SubprocessOutcome) => void
    const done = new Promise<SubprocessOutcome>((resolve) => { settleDone = resolve })
    const child: SubprocessHandle = {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      control: undefined,
      collected: {},
      done,
      terminate: vi.fn(() => { settleDone({ exitCode: 0, signal: 'SIGTERM' }) }),
      waitForExit: vi.fn(async () => true),
    }
    const spawn = vi.fn((_spec: SubprocessSpawnSpec) => child)
    const client = CodexAppServerClient.start(spawn, '/isolated/codex-home', '/isolated/codex-home', {
      onNotification: vi.fn(),
      onRequest: vi.fn(async () => ({})),
      onExit: vi.fn(),
    })

    expect(spawn).toHaveBeenCalledOnce()
    const spec = spawn.mock.calls[0]?.[0]
    expect(spec?.argv).toEqual(codexServerArgv())
    expect(basename(spec?.argv[0] ?? '')).toBe(process.platform === 'win32' ? 'codex.exe' : 'codex')
    expect(spec?.argv[0]).toContain('/node_modules/@openai/codex')
    expect(spec?.argv[0]).toContain('/vendor/')
    expect(spec?.cwd).toBe('/isolated/codex-home')
    expect(spec?.env).toEqual({ CODEX_HOME: '/isolated/codex-home' })
    expect(spec?.stdio).toEqual({ stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })

    await client.dispose()
  })
})

const tools = vi.hoisted(() => ({ run: vi.fn(), canonical: vi.fn() }))
vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(), spawnSync: tools.run,
}))
vi.mock('node:fs', async importOriginal => ({
  ...await importOriginal<typeof import('node:fs')>(),
  existsSync: () => true,
  realpathSync: tools.canonical,
}))

it.runIf(process.platform === 'darwin')('rejects a foreign team before resolving a PATH wrapper to signed ChatGPT', () => {
  const root = '/Fixture/ChatGPT.app/Contents/Resources/codex-cli'
  const binary = root + '/CodexCLI.app/Contents/MacOS/codex'
  vi.stubEnv('DSH_CODEX_PATH', '/foreign/codex')
  vi.stubEnv('PATH', '/links')
  tools.canonical.mockImplementation((path: string) => path === '/links/codex' ? root + '/bin/codex' : path)
  tools.run.mockImplementation((command: string, args: string[]) => {
    const path = args.at(-1)!
    const id = path.includes('CodexCLI.app') ? 'codex' : 'com.openai.codex'
    const team = path === '/foreign/codex' ? 'OTHER' : '2DC432GLL2'
    let stdout = ''
    if (command === '/usr/bin/codesign') stdout = `Identifier=${team === 'OTHER' ? 'codex' : id}\nTeamIdentifier=${team}`
    if (command === '/usr/bin/plutil') stdout = path.includes('CodexCLI.app') ? 'com.openai.codex.cli' : id
    if (command === '/usr/bin/lipo') stdout = 'arm64 x86_64'
    if (command === binary) stdout = 'codex-cli 1.0.0'
    return { status: 0, stdout, stderr: '' }
  })
  try {
    expect(resolveSystemCodexRuntime().runtime?.executablePath).toBe(binary)
    expect(tools.canonical.mock.calls.slice(0, 2)).toEqual([['/foreign/codex'], ['/links/codex']])
    expect(tools.run.mock.calls.filter(call => call[1][0] === '--version').map(call => call[0])).toEqual([binary])
  } finally {
    vi.unstubAllEnvs()
  }
})
