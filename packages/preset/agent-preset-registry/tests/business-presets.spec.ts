/** Shipped Web business presets are ordinary AgentPreset declarations over the Standard and PTC compositions. */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { EntryOptions } from '@deepseek-ai/cordis-plugin-loader'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import AgentPreset, { type Config } from '@deepseek-ai/dsh-agent-preset'

const webApp = new URL('../../../bundle/web-app/', import.meta.url)

interface Declaration {
  readonly id: string
  readonly name?: string
  readonly description?: string
  readonly order?: number
  readonly plugins: EntryOptions[]
}

function declaration(id: string): Declaration {
  const patches = loadOverlayPatches('business-presets', fileURLToPath(new URL(`presets/${id}.patch.yml`, webApp)))
  expect(patches).toHaveLength(1)
  const rows = patches[0]!.insert ?? []
  expect(rows.map(row => [row.id, row.name])).toEqual([[`preset-${id}`, '@deepseek-ai/dsh-agent-preset']])
  return AgentPreset.Config(rows[0]!.config as Config) as Declaration
}

function findById(rows: readonly EntryOptions[], id: string): EntryOptions | undefined {
  for (const row of rows) {
    if (row.id === id) return row
    const nested = Array.isArray(row.config) ? findById(row.config as EntryOptions[], id) : undefined
    if (nested !== undefined) return nested
  }
  return undefined
}

/** Remove the rows a business preset owns, keeping every other row of its base composition comparable. */
function withoutOwnedRows(rows: readonly EntryOptions[]): EntryOptions[] {
  const owned = new Set(['persona', 'skill-filesystem', 'compaction-basic'])
  return rows.filter(row => row.id === undefined || !owned.has(row.id)).map(row => Array.isArray(row.config)
    ? { ...row, config: withoutOwnedRows(row.config) }
    : row)
}

const BUSINESS = [
  { id: 'general', base: 'standard', name: 'General', order: 2, scopes: ['general'] },
  { id: 'amz', base: 'standard', name: 'AMZ', order: 3, scopes: ['common', 'amazon'] },
  { id: 'development', base: 'ptc', name: 'Development / Script', order: 4, scopes: ['common'] },
  { id: 'github-cloudflare', base: 'ptc', name: 'GitHub / Cloudflare', order: 5, scopes: ['common', 'cloudflare-dev'] },
] as const

describe('shipped business AgentPreset declarations', () => {
  it('applies the business presets after Standard and publishes their files', () => {
    const manifest = JSON.parse(readFileSync(new URL('package.json', webApp), 'utf8')) as {
      files: string[]
      dsh: { bundle: { patch: string[] } }
    }
    const presets = manifest.dsh.bundle.patch.filter(file => file.startsWith('./presets/'))
    expect(presets.slice(0, 5)).toEqual(['standard', ...BUSINESS.map(preset => preset.id)].map(id => `./presets/${id}.patch.yml`))
    for (const file of presets) expect(manifest.files).toContain(file.slice(2))
  })

  it('orders every shipped preset uniquely with the business presets directly after Standard', () => {
    const ids = ['standard', ...BUSINESS.map(preset => preset.id), 'chat', 'ptc', 'minimal', 'cordis']
    expect(ids.map(id => declaration(id).order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
  })

  it.each(BUSINESS)('keeps $id on the $base composition with only its Skill scope roots', ({ id, base, name, order, scopes }) => {
    const preset = declaration(id)
    const basePreset = declaration(base)
    expect(preset).toMatchObject({ id, name, order })
    expect(preset.description).toEqual(expect.any(String))
    expect(withoutOwnedRows(preset.plugins)).toEqual(withoutOwnedRows(basePreset.plugins))

    const persona = findById(preset.plugins, 'persona')?.config as { prefix: string }
    expect(Object.keys(persona)).toEqual(['prefix'])
    expect(persona.prefix).toContain('{{model}}')
    expect(findById(preset.plugins, 'compaction-basic')?.config).toEqual({ headroomTokens: 8192, maxTokens: 2048, retainRatio: 0.1 })
    const skills = findById(preset.plugins, 'skill-filesystem')?.config as { includeDefaultRoots: boolean; customSkillDirs: { __jsExpr: string }[] }
    expect(skills.includeDefaultRoots).toBe(false)
    expect(skills.customSkillDirs.map(dir => dir.__jsExpr)).toEqual(scopes.map(scope =>
      `process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:os').userInfo().homedir, '.dsh', 'skill-scopes', '${scope}')`))
  })
})
