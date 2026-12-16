/** Custom profile bootstrap over official composition and profile files. */
import { isAbsolute, join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { z } from 'zod'
import { isDeepStrictEqual } from 'node:util'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'
import { initProfile } from '@deepseek-ai/dsh-app-boot'
import type { PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import { parse, stringify } from 'yaml'
import { importLegacyCustomSettings } from './legacy.ts'

/** Resolve explicit Local-first configuration with the qualified Huihui model identity.
 * @param userHome OS home supplied by the caller; tests supply an isolated fixture home.
 * @returns Profile patches sharing one exact Local model identity.
 */
export function customLocalPatches(userHome: string): PatchOptions[] {
  if (!isAbsolute(userHome)) throw new Error('Expected an absolute machine resource home')
  const model = join(userHome, 'Models', 'Huihui-Qwen3.8-27B-abliterated-GGUF', 'Huihui-Qwen3.8-27B-abliterated-GSQ-RCO-IQ3_S.gguf')
  const qwen = join(userHome, 'Models', 'Qwen3.8-27B-GSQ-RCO-GGUF', 'Qwen3.8-27B-GSQ-RCO-IQ3_S.gguf')
  const models = [
    { id: model, name: 'Huihui Qwen 27B', contextWindow: 65536, maxTokens: 8192 },
    { id: qwen, name: 'Qwen 27B IQ3', contextWindow: 32768, maxTokens: 8192 },
  ]
  const provider = 'dsh-local-huihui'
  const route = {
    displayName: '本地文本', api: 'openai-completions', baseURL: 'http://127.0.0.1:8080/v1',
    headers: { Authorization: 'Bearer local' },
    llamaCppContextAdmission: { safetyMarginTokens: 4096, minimumOutputTokens: 1024 },
    models,
  }
  return [
    { id: 'agent-default-model', config: { provider, model } },
    { id: 'llm-pi-ai', config: { providers: { [provider]: route } } },
    { id: 'custom-foundation', config: {
      localProfiles: models.map(({ id, name }) => ({
        id: id === model ? 'huihui' : '38', name, modality: 'text', engine: 'llama.cpp', modelId: id,
      })),
      selectedLocalProfile: 'huihui', localModelRuntime: true, codexSubscription: true,
    } },
    { id: 'local-model-runtime', config: { machineResourceHome: userHome } },
    { id: 'compaction-basic', config: {
      modelPolicies: models.map(({ id, maxTokens }) => ({ provider, model: id, headroomTokens: 4096, maxTokens })),
    } },
  ]
}

/** Initialize the reserved Custom composition and translate the legacy document before Loader mounts Settings.
 * @param home Explicit Custom data root; never inferred from the official home.
 * @param userHome Explicit model-path home, separately owned from Harness data.
 * @param bundles Bundle identifiers supplied by the desktop composition.
 * @returns The Custom profile directory after recoverable legacy import.
 */
export async function initializeCustomProfile(home: string, userHome?: string, bundles?: readonly string[]): Promise<string> {
  userHome = process.env.DSH_DESKTOP_MACHINE_RESOURCE_HOME ?? userHome ?? ''
  const defaults = customLocalPatches(userHome)
  const dir = join(home, 'profiles', 'desktop-custom')
  const web = PROFILE_TEMPLATES.web
  if (web === undefined) throw new Error('Missing Web profile template')
  initProfile(dir, bundles ?? [...web.bundles, '@deepseek-ai/dsh-desktop-custom'])
  await importLegacyCustomSettings(home, dir)
  await withFileLock(join(dir, 'package.json'), async () => {
    const path = join(dir, 'cordis.patch.yml')
    const before = await readFile(path, 'utf8')
    const imported = z.array(z.object({
      id: z.string(), config: z.record(z.string(), z.unknown()).optional(),
    }).loose()).parse(parse(before))
    for (const row of defaults) {
      const existing = imported.findLast(value => value.id === row.id)
      if (row.id === undefined) throw new Error('Custom defaults require an explicit plugin row ID')
      if (existing === undefined) imported.push({ id: row.id, config: row.config as Record<string, unknown> })
      else {
        const defaults = row.config as Record<string, unknown>
        const current = existing.config ?? {}
        existing.config = { ...defaults, ...current }
        // Launcher-owned machine resources cannot be redirected by a stale profile value.
        if (row.id === 'local-model-runtime') existing.config['machineResourceHome'] = userHome
        if (row.id === 'llm-pi-ai') {
          const providerDefaults = z.record(z.string(), z.unknown()).parse(defaults['providers'])
          const providers = {
            ...providerDefaults, ...z.record(z.string(), z.unknown()).parse(current['providers'] ?? {}),
          }
          const local = providers['dsh-local-huihui']
          const standard = providerDefaults['dsh-local-huihui']
          const routeSchema = z.object({
            api: z.string(),
            baseURL: z.string(),
            headers: z.record(z.string(), z.string()).optional(),
            models: z.array(z.object({ id: z.string() }).loose()),
          }).loose()
          const old = routeSchema.safeParse(local)
          const target = routeSchema.parse(standard)
          // The generated pre-0.2 Local alias lacks deployment headers and capacity.
          // Recognize its complete value, never overwrite a user-edited route.
          const legacy = {
            displayName: 'Local Huihui Qwen', api: target.api, baseURL: target.baseURL,
            models: target.models.map((model, index) => ({ id: model.id,
              name: index === 0 ? 'Huihui Qwen3.8 27B (Local)' : 'Qwen3.8 27B IQ3_S (Original, Local profile 38)' })),
          }
          const localAlias = providers['local-huihui-qwen']
          const localAliasConfig = typeof localAlias === 'object' && localAlias !== null
            ? localAlias as Record<string, unknown>
            : undefined
          const localAliasWithoutVisibility: unknown = localAliasConfig === undefined
            ? localAlias
            : Object.fromEntries(Object.entries(localAliasConfig).filter(([key]) => key !== 'selectable'))
          const generatedLegacyAlias = isDeepStrictEqual(localAlias, legacy)
          const generatedCanonicalAlias = isDeepStrictEqual(localAliasWithoutVisibility, target)
            && localAliasConfig?.['selectable'] !== true
          if (generatedLegacyAlias || generatedCanonicalAlias) {
            // Retain the alias for stored Session routes, but do not offer it as a second new choice.
            providers['local-huihui-qwen'] = { ...target, selectable: false }
            const selection = imported.findLast(value => value.id === 'agent-default-model')
            if (selection?.config?.['provider'] === 'local-huihui-qwen'
              && isDeepStrictEqual(local, standard)
              && target.models.some(model => model.id === selection.config?.['model'])) {
              selection.config['provider'] = 'dsh-local-huihui'
            }
          }
          // Normalize only the exact built-in Local route. Modified routes and inventories keep their owner values.
          if (old.success && old.data.api === target.api && old.data.baseURL === target.baseURL) {
            const isExactM1 = old.data.models.length === 1 && old.data.models[0]?.id === target.models[0]?.id
            const isExactCurrent = old.data.models.length === target.models.length
              && old.data.models.every((value, index) => value.id === target.models[index]?.id)
            if (isExactM1 || isExactCurrent) {
              providers['dsh-local-huihui'] = {
                ...target,
                ...old.data,
                headers: old.data.headers ?? target.headers,
                models: (isExactM1 ? [...old.data.models, ...target.models.slice(1)] : old.data.models).map((value, index) => {
                  const standard = target.models[index]
                  // Upgrade the unchanged generated Huihui declaration; explicit user capacities retain ownership.
                  if (standard !== undefined && Object.keys(value).length === 4 && index === 0 && value['contextWindow'] === 32768 && value['maxTokens'] === 8192
                    && (value['name'] === standard['name'] || value['name'] === 'Huihui Qwen3.8 27B')) return { ...value, contextWindow: standard['contextWindow'] }
                  return value
                }),
              }
            }
          }
          existing.config['providers'] = providers
        }
      }
    }
    const next = stringify(imported)
    if (next !== before) await writeFileAtomic(path, next, { mode: 0o600 })
  })
  return dir
}
