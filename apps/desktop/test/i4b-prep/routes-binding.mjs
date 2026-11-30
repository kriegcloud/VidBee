import { makeCapabilityFacade } from '@renderer/runtime/RendererCapabilities.entry'
import { makeRendererDocumentOwner } from '@renderer/runtime/RendererInvocation.entry'
import { makeResourceBudget, makeRetentionLedger } from '@renderer/transport/ElectronRpc.model'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import { createIpcProxy } from 'electron-ipc-decorator/client'

// Keep the old proxy functional during the I4b port. Replace the candidate construction with
// the actual selector, preserving the legacy invoke and capability endpoint observations.
export const bindRoutes = ({ legacyChannels, handlers, unexpected }) => {
  const legacyCalls = []
  const selectedCalls = []
  const legacy = createIpcProxy({
    async invoke(channel, ...args) {
      legacyCalls.push([channel, ...args])
      const run = legacyChannels[channel] ?? unexpected
      return run(...args)
    }
  })
  const runtime = ManagedRuntime.make(Layer.empty)
  const ledger = makeRetentionLedger()
  ledger.connect('i4b-fixture', 'i4b-window')
  const resources = makeResourceBudget(ledger.document('i4b-fixture'))
  const document = makeRendererDocumentOwner({ runtime, resources, disposeRegistry: () => {} })
  const client = Object.fromEntries(
    Object.entries(handlers).map(([procedure, handle]) => [
      procedure,
      (payload) =>
        Effect.promise(async () => {
          selectedCalls.push([procedure, payload])
          return { exit: { _tag: 'Success', value: await handle(payload) }, cuts: [] }
        })
    ])
  )
  const selected = makeCapabilityFacade({
    document,
    services: { client },
    legacy: {
      openExternal: legacy.fs.openExternal,
      inspectCookieHealth: legacy.browserCookies.inspectCookieHealth,
      hiddenThumbnail: legacy.thumbnail.getThumbnailPath
    }
  })
  const close = async () => {
    document.close()
    await runtime.dispose()
  }
  return { legacy, selected, legacyCalls, selectedCalls, close }
}
