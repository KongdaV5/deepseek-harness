/** Plugin activation must own the Remote event carrier as well as its namespaces. */
import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { TestRemote } from '@deepseek-ai/dsh-client-test-runtime'
import { expect, it, vi } from 'vitest'
import { apply, inject } from '../src/client/index.ts'

it('registers the brand name before localModels exists and mounts the runtime card once its generated Remote is mounted', async () => {
  const ctx = new Context()
  const errors: unknown[] = []
  ctx.logger.exporter({ export: (message) => { if (message.type === 'error') errors.push(message.args) } })
  await ctx.plugin(SlotRegistry).await()
  ctx.provide('locale', new LocaleRuntime(ctx))
  const status = vi.fn()
  const command = vi.fn()
  let remote: TestRemote | undefined
  await ctx.plugin({ apply: (owner) => { remote = new TestRemote(owner) } }).await()
  const mounted: string[] = []
  let releaseMount: () => void = () => {}
  remote!.$mount = (contribution?: { package: string }) => new Promise((resolve) => {
    mounted.push(contribution!.package)
    releaseMount = () => {
      remote!.provideNamespaces({ localModels: { status, start: command, restart: command, stop: command, addProfile: command } })
      resolve(() => Promise.resolve())
    }
  })
  const slots = ctx.get('slots') as SlotRegistry
  slots.register({ name: 'root', children: {
    'settings.models.footer': { kind: 'list', scope: 'root' },
    'sidebar.brand.name': { kind: 'single', scope: 'root' },
  } } as never, () => null)
  try {
    const fiber = ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(slots.entries('sidebar.brand.name')).toHaveLength(1)
    expect(slots.entries('settings.models.footer')).toEqual([])
    releaseMount()
    await vi.waitFor(() => { expect(slots.entries('settings.models.footer').map(entry => entry.options.id)).toEqual(['custom-runtime']) })
    expect(mounted).toEqual(['@deepseek-ai/dsh-custom-foundation'])
    expect(errors).toEqual([])
    expect(status).not.toHaveBeenCalled()
    expect(command).not.toHaveBeenCalled()
    await fiber.dispose()
    expect(slots.entries('settings.models.footer')).toEqual([])
    expect(slots.entries('sidebar.brand.name')).toEqual([])
  } finally {
    await ctx.fiber.dispose()
  }
})
