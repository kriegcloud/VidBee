// @vitest-environment happy-dom
import { it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { atom, createStore, Provider } from 'jotai'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, vi } from 'vitest'
import {
  applyAgentCatalogActivity,
  mergeAgentHistoryActivity
} from '../src/renderer/src/store/agent-tasks.js'
import { fromPromise } from './LegacyRejectionTest.driver.js'

it.live('the subscriptions page asks for the list only while it is visible', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const load = vi.fn()
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
      vi.stubGlobal('electron', { ipcRenderer: { invoke: () => Promise.resolve(null) } })
      vi.doMock('@renderer/composition/SubscriptionCapabilitiesProvider', () => ({
        useSubscriptionCapabilities: () => ({ openExternal: () => {} })
      }))
      vi.doMock('@renderer/runtime/SubscriptionProjection.atoms', () => {
        const command = () => atom(null, () => {})
        return {
          createSubscriptionAtom: command(),
          loadSubscriptionsAtom: atom(null, () => load()),
          queueSubscriptionItemAtom: command(),
          refreshSubscriptionAtom: command(),
          removeSubscriptionAtom: command(),
          resolveFeedAtom: command(),
          subscriptionLoadAtom: atom('ready'),
          subscriptionsAtom: atom([]),
          updateSubscriptionAtom: command()
        }
      })
      vi.doMock('@renderer/components/subscription/SubscriptionFormDialog', () => ({
        SubscriptionFormDialog: () => null
      }))
      let hidden = false
      const hiddenState = vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
      const setHidden = (value) => {
        hidden = value
        document.dispatchEvent(new Event('visibilitychange'))
      }
      const host = window.document.createElement('div')
      window.document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          act(() => root.unmount())
          host.remove()
          hiddenState.mockRestore()
          vi.useRealTimers()
          vi.doUnmock('@renderer/composition/SubscriptionCapabilitiesProvider')
          vi.doUnmock('@renderer/runtime/SubscriptionProjection.atoms')
          vi.doUnmock('@renderer/components/subscription/SubscriptionFormDialog')
          vi.unstubAllGlobals()
        })
      )
      const { Subscriptions } = yield* fromPromise(
        () => import('../src/renderer/src/pages/Subscriptions.js')
      )
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      act(() =>
        root.render(createElement(Provider, { store: createStore() }, createElement(Subscriptions)))
      )
      expect(load).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(10_000)
      expect(load).toHaveBeenCalledTimes(3)

      setHidden(true)
      vi.advanceTimersByTime(60_000)
      expect(load).toHaveBeenCalledTimes(3)
      setHidden(false)
      expect(load).toHaveBeenCalledTimes(4)
      vi.advanceTimersByTime(5000)
      expect(load).toHaveBeenCalledTimes(5)

      act(() => root.render(null))
      setHidden(false)
      vi.advanceTimersByTime(10_000)
      expect(load).toHaveBeenCalledTimes(5)
    })
  )
)

it('a repair or notice with the same agent results keeps the same map', () => {
  const row = (id, extra = {}) => ({
    id,
    downloadId: 'video',
    promptId: 'prompt',
    title: id,
    updatedAt: 1,
    running: false,
    status: 'completed',
    model: 'model',
    ...extra
  })
  const none = new Set()
  const rows = [row('a'), row('b', { running: true, approvalPending: true })]
  const map = mergeAgentHistoryActivity({}, rows, none)
  expect(mergeAgentHistoryActivity(map, structuredClone(rows), none)).toBe(map)
  expect(mergeAgentHistoryActivity(map, rows, new Set(['a']))).toBe(map)
  const notice = (summary) => applyAgentCatalogActivity(map, { kind: 'upsert', summary })
  expect(notice(structuredClone(rows[1]))).toBe(map)

  for (const change of [
    { downloadId: 'other' },
    { promptId: 'other' },
    { title: 'other' },
    { updatedAt: 2 },
    { status: 'error' },
    { model: 'other' }
  ]) {
    const next = mergeAgentHistoryActivity(map, [row('a', change), rows[1]], none)
    expect(next).not.toBe(map)
    expect(next.a).toMatchObject(change)
    expect(notice(row('a', change))).toEqual(next)
  }
  const answered = mergeAgentHistoryActivity(map, [rows[0], row('b', { running: true })], none)
  expect(answered.b.approvalPending).toBe(false)
  expect(Object.keys(mergeAgentHistoryActivity(map, [rows[0]], none))).toEqual(['a'])
  expect(Object.keys(mergeAgentHistoryActivity(map, [...rows, row('c')], none))).toHaveLength(3)
})
