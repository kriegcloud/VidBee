// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

const listeners = vi.hoisted(() => new Map<string, () => void>())
const getAiCredits = vi.hoisted(() => vi.fn())
vi.mock('@renderer/lib/ipc', () => ({
  ipcServices: { account: { getAiCredits } },
  ipcEvents: {
    on: (channel: string, listener: () => void) => {
      listeners.set(channel, listener)
      return listener
    },
    removeListener: (channel: string) => listeners.delete(channel)
  }
}))

import { useCloudAccount } from '../src/renderer/src/hooks/use-cloud-account'

function Balance() {
  return createElement('p', null, useCloudAccount().credits?.remainingCredits ?? 'none')
}

it('shows the new balance after an agent stopped a Cloud task', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.assign(window, { getUser: async () => ({ id: 'one', name: 'Mara Quill' }) })
  getAiCredits
    .mockResolvedValueOnce({ remainingCredits: 60 })
    .mockResolvedValueOnce({ remainingCredits: 100 })
  const container = document.createElement('div')
  const root = createRoot(container)
  await act(async () => root.render(createElement(Balance)))
  expect(container.textContent).toBe('60')
  await act(async () => listeners.get('account:tasks-changed')?.())
  expect(container.textContent).toBe('100')
  await act(async () => root.unmount())
  expect(listeners.size).toBe(0)
  vi.unstubAllGlobals()
})
