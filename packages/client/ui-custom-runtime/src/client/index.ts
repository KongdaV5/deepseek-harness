import localModelsRemote from '@deepseek-ai/dsh-custom-foundation/remote'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
/** Custom controls contributed through official Models extension slots. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings-models/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { RuntimeSettingsModel } from './model.ts'
import { RuntimeCards, type RuntimeCardsInjected } from './cards.tsx'
import { BrandName, type BrandNameInjected } from './brand.tsx'
import { en, zh, type CopyKey } from './locales.ts'
export type { RuntimeCardsInjected } from './cards.tsx'
declare module '@deepseek-ai/dsh-client-ui-slots/client' { interface LocaleNamespaceMap { 'custom.runtime': CopyKey } }
async function readResult<T>(operation: Promise<RemoteResult<T>>): Promise<T> {
  const result = await operation
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}

/** Services required before the brand name and the Remote mount register. */
export const inject = ['slots', 'locale', 'remote']
/** Register the brand name, mount the generated `localModels` Remote, and bind the runtime card once that namespace is ready.
 * @param ctx - Client plugin lifecycle and Remote capabilities.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('custom.runtime', { en, zh }), 'custom-runtime: copy')
  ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({ name: 'sidebar.brand.name',
    inject: (): BrandNameInjected => ({ t: ctx.locale.bind('custom.runtime') }),
  }, BrandName))
  ctx.plugin(async (owner) => { await owner.remote.$mount(localModelsRemote) })
  ctx.inject(['remote.localModels'], (scope) => {
    const localModels = scope.remote.localModels
    const model = new RuntimeSettingsModel({
      localStatus: () => readResult(localModels.status()),
      start: profile => readResult(localModels.start(profile)),
      restart: profile => readResult(localModels.restart(profile)),
      addProfile: profile => readResult(localModels.addProfile(profile)),
      stop: () => readResult(localModels.stop()),
    })
    scope.effect(() => {
      const refresh = () => { void model.refresh() }
      const disposers = [scope.remote.$on('llm/adapters-updated', refresh), scope.on('connection/reset', refresh)]
      return () => { model.dispose(); for (const dispose of disposers) dispose() }
    }, 'custom-runtime: lifecycle')
    scope.slots.inject('settings.models.footer', () => scope.slots.register({ name: 'settings.models.footer', id: 'custom-runtime', order: 10,
      inject: (): RuntimeCardsInjected => ({ hooks: { runtime: model }, model, t: scope.locale.bind('custom.runtime') }),
    }, RuntimeCards))
  })
}
