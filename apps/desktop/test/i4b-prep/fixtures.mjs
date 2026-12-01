import assert from 'node:assert/strict'
import { createStore, Provider } from 'jotai'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'

export const deferred = () => Promise.withResolvers()

export const row = (id, title = id, status = 'completed') => ({
  id,
  title,
  status,
  type: 'video',
  url: 'https://example.test/watch',
  downloadPath: '/downloads',
  downloadedAt: 1_740_000_000_000,
  savedFileName: 'clip.MKV'
})

export const connection = (browser, overrides = {}) => ({
  browser,
  connected: true,
  sites: ['example.test'],
  sources: [],
  ...overrides
})

export const makeBridge = () => {
  const listeners = new Map()
  const handlers = new Map()
  const calls = []
  return {
    calls,
    handle: (channel, handler) => handlers.set(channel, handler),
    invoke: (channel, ...args) => {
      calls.push([channel, ...args])
      const handler = handlers.get(channel)
      assert.ok(handler, `No fixture for ${channel}`)
      return handler(...args)
    },
    on: (channel, callback) => {
      const wrapper = (...args) => callback(...args)
      listeners.set(channel, [...(listeners.get(channel) ?? []), wrapper])
      return wrapper
    },
    removeListener: (channel, wrapper) => {
      listeners.set(
        channel,
        (listeners.get(channel) ?? []).filter((listener) => listener !== wrapper)
      )
    },
    send: () => {},
    count: (channel) => listeners.get(channel)?.length ?? 0,
    emit: (channel, ...args) => {
      for (const callback of listeners.get(channel) ?? []) {
        callback(...args)
      }
    },
    clear: () => {
      calls.length = 0
      handlers.clear()
      listeners.clear()
    }
  }
}

export const makeMount = () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const store = createStore()
  return {
    host,
    store,
    render: (node) => act(() => root.render(createElement(Provider, { store }, node))),
    dispose: async () => {
      await act(() => root.unmount())
      host.remove()
    }
  }
}
