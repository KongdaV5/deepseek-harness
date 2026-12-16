/** The Custom bundle composes over the shipped base and Web application bundles without dangling row targets. */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { EntryOptions } from '@deepseek-ai/cordis-plugin-loader'
import { applyEntryPatches, type PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import { bundlePatchPaths, loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'

interface BundleManifest {
  readonly dependencies?: Record<string, string>
  readonly dsh: { readonly bundle: { readonly patch: string | string[] } }
}

const PACKAGES = fileURLToPath(new URL('../..', import.meta.url))
const ROOT = fileURLToPath(new URL('..', import.meta.url))

function manifest(dir: string): BundleManifest {
  return JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8')) as BundleManifest
}

function bundlePatches(dir: string): PatchOptions[] {
  return bundlePatchPaths(dir, manifest(dir).dsh.bundle).flatMap(file => loadOverlayPatches('desktop-custom-test', file))
}

function compose(): EntryOptions[] {
  const layers = [resolve(PACKAGES, 'base'), resolve(PACKAGES, 'web-app'), ROOT].flatMap(bundlePatches)
  return applyEntryPatches([], layers, (message) => { throw new Error(message) }).data
}

function flatten(entries: readonly EntryOptions[]): EntryOptions[] {
  return entries.flatMap(entry => [entry, ...(entry.group && Array.isArray(entry.config) ? flatten(entry.config as EntryOptions[]) : [])])
}

describe('dsh-desktop-custom bundle', () => {
  it('applies every override to an existing row of the base and Web application layers', () => {
    const rows = new Map(flatten(compose()).filter(row => row.id !== undefined).map(row => [row.id, row]))
    expect(rows.get('agent-default-model')?.config).toMatchObject({ provider: 'dsh-local-unconfigured', model: 'select-local-huihui' })
    for (const id of ['deepseek-account', 'llm-deepseek', 'llm-deepseek-account', 'web-search-deepseek', 'session-title-llm', 'ui-settings-account', 'ui-account-notifications']) {
      expect(rows.get(id)?.disabled, id).toBe(true)
    }
    expect(rows.get('tool-web')?.config).toMatchObject({ search: false, fetch: true })
    expect(rows.get('ui-settings-models')?.config).toMatchObject({ credentialOnboarding: false })
    expect(rows.get('task-checkpoint')?.config).toMatchObject({ maxAutoContinuations: 5 })
  })

  it('mounts the Custom plugins from declared dependencies and keeps native Computer Use', () => {
    const rows = flatten(compose())
    const own = bundlePatches(ROOT).flatMap(patch => patch.insert ?? [])
    const dependencies = Object.keys(manifest(ROOT).dependencies ?? {})
    for (const row of own) {
      const name = row.name
      expect(dependencies.some(dependency => name === dependency || name.startsWith(`${dependency}/`)), name).toBe(true)
    }
    expect(own.map(row => row.id)).toEqual([
      'custom-foundation', 'local-model-runtime', 'agent-codex', 'run-details', 'ui-custom-runtime', 'task-aware-compaction', 'task-checkpoint',
    ])
    const names = rows.map(row => row.name)
    expect(names).not.toContain('@deepseek-ai/dsh-computer-use-bundle')
    expect(names).not.toContain('@deepseek-ai/dsh-experimental-agent-team-profile')
    const cua = rows.find(row => row.id === 'cua-runtime')
    expect(cua).toBeDefined()
    expect(cua?.disabled).not.toBe(true)
  })
})
