// @vitest-environment jsdom
import { useSyncExternalStore } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { RuntimeCards } from '../src/client/cards.tsx'
import { RuntimeSettingsModel, type RuntimeOperations, type RuntimeSnapshot } from '../src/client/model.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)
function fixture() {
  const done = async () => undefined
  const operations: RuntimeOperations = {
    localStatus: async () => ({ enabled: true, available: true, state: 'stopped', canStop: false, profile: null,
      endpoint: 'http://127.0.0.1:1/v1', profiles: [{ id: 'huihui', name: 'Huihui', modality: 'text', manageable: true, available: true },
        { id: '38', name: 'Original Qwen', modality: 'text', manageable: true, available: false },
        { id: 'img21', name: 'Image inventory', modality: 'image', manageable: false, available: true }] }),
    start: vi.fn(done), restart: vi.fn(done), stop: vi.fn(done), addProfile: vi.fn(done),
  }
  const model = new RuntimeSettingsModel(operations)
  function useRuntime<T>(select: (state: RuntimeSnapshot) => T): T {
    return select(useSyncExternalStore(listener => model.subscribe(listener), () => model.getSnapshot()))
  }
  render(<RuntimeCards model={model} useRuntime={useRuntime} t={key => en[key]} />)
  return { operations, model }
}

it('registers a local model from its profile id, display name, local path, and modality', async () => {
  const { operations, model } = fixture()
  await screen.findByRole('button', { name: 'Add local model' })
  fireEvent.change(screen.getByLabelText('Profile ID'), { target: { value: 'qwen-image-q4' } })
  fireEvent.change(screen.getByLabelText('Model name'), { target: { value: 'Qwen Image 2.1 Q4' } })
  fireEvent.change(screen.getByLabelText('GGUF file or MFlux model directory'), { target: { value: '/Users/you/Models/qwen-image-q4' } })
  fireEvent.change(screen.getByLabelText('Model type'), { target: { value: 'image' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add local model' }))
  await waitFor(() => { expect(operations.addProfile).toHaveBeenCalledWith({ id: 'qwen-image-q4', name: 'Qwen Image 2.1 Q4', modality: 'image', modelId: '/Users/you/Models/qwen-image-q4' }) })
  expect(await screen.findByText('Model added. Use Start to load it.')).toBeTruthy()
  expect(operations.start).not.toHaveBeenCalled()
  model.dispose()
})

it('shows an inline profile ID error and disables registration for an unsupported ID', async () => {
  const { operations, model } = fixture()
  await screen.findByRole('button', { name: 'Add local model' })
  const id = screen.getByLabelText('Profile ID')
  fireEvent.change(id, { target: { value: 'Bad ID' } })
  fireEvent.blur(id)
  expect(await screen.findByText('Use 1–64 lowercase letters, numbers, underscores, or hyphens.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Add local model' }).hasAttribute('disabled')).toBe(true)
  expect(operations.addProfile).not.toHaveBeenCalled()
  model.dispose()
})

it('starts only an available, manageable local profile', async () => {
  const { operations, model } = fixture()
  const start = await screen.findByRole('button', { name: 'Start Huihui' })
  expect(screen.getByRole('button', { name: 'Start Original Qwen' }).hasAttribute('disabled')).toBe(true)
  expect(screen.getByText('Image inventory')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Start Image inventory' }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(start)
  await waitFor(() =>{  expect(operations.start).toHaveBeenCalledWith('huihui') })
  await waitFor(() =>{  expect(model.getSnapshot().loading).toBe(false) })
  model.dispose()
})

it('identifies the active Local profile and delegates its explicit restart to the Host', async () => {
  const { operations, model } = fixture()
  await screen.findByRole('button', { name: 'Start Huihui' })
  const status = await operations.localStatus()
  operations.localStatus = async () => ({ ...status, state: 'running', profile: 'huihui', canStop: true })
  fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }))
  await screen.findByText('Current profile')
  expect(screen.queryByRole('button', { name: 'Restart Original Qwen' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Restart Huihui' }))
  await waitFor(() => { expect(operations.restart).toHaveBeenCalledWith('huihui') })
  fireEvent.click(screen.getByRole('button', { name: 'Stop Huihui' }))
  await waitFor(() => { expect(operations.stop).toHaveBeenCalledOnce() })
  expect(operations.start).not.toHaveBeenCalled()
  model.dispose()
})

it('shows each canonical Local lifecycle and availability state with its active profile', async () => {
  const { operations, model } = fixture()
  const waitForLocalStatus = async (expected: string): Promise<void> => {
    await waitFor(() => { expect(screen.getAllByRole('status')[0]?.textContent).toBe(expected) })
  }
  await waitForLocalStatus('Local runtime · Stopped')
  const stopped = await operations.localStatus()
  const refreshAs = async (next: Awaited<ReturnType<RuntimeOperations['localStatus']>>, expected: string): Promise<void> => {
    operations.localStatus = async () => next
    fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }))
    await waitForLocalStatus(expected)
  }
  await refreshAs({ ...stopped, state: 'starting' }, 'Local runtime · Starting')
  await refreshAs({ ...stopped, state: 'running', profile: 'huihui' }, 'Local runtime · Ready')
  await refreshAs({ ...stopped, state: 'stopping', profile: 'huihui' }, 'Local runtime · Stopping')
  await refreshAs({ ...stopped, available: false, state: 'error', error: 'Manager unavailable' }, 'Local runtime · Unavailable')
  await refreshAs({ ...stopped, state: 'error', error: 'Health check failed' }, 'Local runtime · Error')
  await refreshAs({ ...stopped, enabled: false, available: false, state: 'stopped' }, 'Local runtime · Disabled in this profile')
  model.dispose()
})

it('replaces a stale runtime view with an alert and disables controls when the owner read fails', async () => {
  const { operations, model } = fixture()
  await screen.findByRole('button', { name: 'Start Huihui' })
  operations.localStatus = async () => { throw new Error('Host disconnected') }
  fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }))
  await screen.findByRole('alert')
  expect(screen.getByRole('alert').textContent).toBe('Host disconnected')
  expect(screen.queryByRole('button', { name: 'Start Huihui' })).toBeNull()
  expect(screen.getByText('Local models').closest('fieldset')?.disabled).toBe(true)
  model.dispose()
})
