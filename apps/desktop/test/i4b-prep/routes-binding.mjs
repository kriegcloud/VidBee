import { makeCapabilityFacade } from '@renderer/runtime/RendererCapabilities.entry'
import { makeRendererDocumentOwner } from '@renderer/runtime/RendererInvocation.entry'
import { makeResourceBudget, makeRetentionLedger } from '@renderer/transport/ElectronRpc.model'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import { createIpcProxy } from 'electron-ipc-decorator/client'
import { vi } from 'vitest'

let invokeLegacy = () => {
  throw new Error('No legacy route fixture owns the transport')
}
vi.stubGlobal('window', {
  electron: { ipcRenderer: { invoke: (...args) => invokeLegacy(...args) } }
})
const { ipcServices, publishVisibleIpc, visibleLegacyPorts } = await import('@renderer/lib/ipc')
vi.unstubAllGlobals()

export const bindRoutes = ({ legacyChannels, handlers, unexpected }) => {
  const legacyCalls = []
  const selectedCalls = []
  invokeLegacy = async (channel, ...args) => {
    legacyCalls.push([channel, ...args])
    const run = legacyChannels[channel] ?? unexpected
    return run(...args)
  }
  const legacy = createIpcProxy({ invoke: (...args) => invokeLegacy(...args) })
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
  const facade = makeCapabilityFacade({
    document,
    services: { client },
    legacy: visibleLegacyPorts()
  })
  const release = publishVisibleIpc(facade, () => undefined)
  const close = async () => {
    release()
    document.close()
    await runtime.dispose()
  }
  return { legacy, selected: ipcServices, legacyCalls, selectedCalls, close }
}
