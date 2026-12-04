import assert from 'node:assert/strict'
import { capture, rpcChannels, summarizeFrame, summarizeSubscriptionRows } from './binding-trace.mjs'

// Records, inside the owned main process, every native IPC event the renderer
// documents produce and every frame main delivers back. The recorder only reads
// and forwards: wrapped handlers call the original with the original receiver
// and arguments and return its result, so the application keeps its behavior.
// `main` is the namespace-local inspector from mainInspector(owned).
const recorder = `(()=>{
  if (globalThis.__bindingTrace) return globalThis.__bindingTrace.events.length
  const electron = process.mainModule?.require('electron') ??
    process.getBuiltinModule('module').createRequire(process.resourcesPath+'/app.asar/package.json')('electron')
  const ipc = electron.ipcMain
  const subscriptionRows = (${summarizeSubscriptionRows.toString()})
  const frameSummary = (${summarizeFrame.toString()})
  const summarize = (raw) => frameSummary(raw, subscriptionRows)
  const channels = ${JSON.stringify({ ...rpcChannels, legacyReady: capture.legacyReady })}
  const events = []
  let seq = 0
  const safeUrl = (contents) => { try { return contents.getURL() } catch { return undefined } }
  const push = (event) => { events.push({ seq: ++seq, at: Date.now(), ...event }) }
  const handlers = ipc._invokeHandlers
  if (!(handlers instanceof Map)) throw Error('Binding observer: ipcMain invoke table is unavailable')
  const wrap = (channel, handler) => {
    if (typeof handler !== 'function' || handler.__bindingWrapped) return handler
    const wrapped = function (event, ...args) {
      const sender = event?.sender?.id
      const url = event?.sender ? safeUrl(event.sender) : undefined
      if (channel === channels.connect) {
        const result = Reflect.apply(handler, this, [event, ...args])
        Promise.resolve(result).then(
          (value) => push({ kind: 'connect', sender, url, session: value?.session }),
          (error) => push({ kind: 'connect-refused', sender, url, error: String(error?.message ?? error) })
        )
        return result
      }
      push({ kind: 'invoke', channel, sender, url })
      return Reflect.apply(handler, this, [event, ...args])
    }
    wrapped.__bindingWrapped = true
    wrapped.__bindingOriginal = handler
    return wrapped
  }
  for (const [channel, handler] of [...handlers]) handlers.set(channel, wrap(channel, handler))
  const set = handlers.set
  handlers.set = function (channel, handler) { return Reflect.apply(set, this, [channel, wrap(channel, handler)]) }
  const emit = ipc.emit
  ipc.emit = function (channel, event, ...args) {
    if (typeof channel === 'string' && event?.sender) {
      const entry = { kind: 'send', channel, sender: event.sender.id, url: safeUrl(event.sender) }
      if (channel === channels.message) entry.frame = summarize(args[0])
      if (channel === channels.end) entry.session = typeof args[0] === 'string' ? args[0] : undefined
      push(entry)
    }
    return Reflect.apply(emit, this, [channel, event, ...args])
  }
  const contents = electron.webContents.getAllWebContents()[0]
  if (!contents) throw Error('Binding observer: no web contents to locate the delivery prototypes')
  const contentsProto = Object.getPrototypeOf(contents)
  const frameProto = Object.getPrototypeOf(contents.mainFrame)
  const patchSend = (proto, via, targetOf) => {
    const original = proto.send
    proto.send = function (channel, ...args) {
      try {
        const target = targetOf(this)
        const entry = { kind: 'deliver', via, channel, target: target?.id, url: target ? safeUrl(target) : undefined }
        if (channel === channels.message) entry.frame = summarize(args[0])
        if (channel === 'subscriptions:updated') entry.rows = subscriptionRows(args[0])
        push(entry)
      } catch (error) { push({ kind: 'observer-error', where: via, error: String(error?.message ?? error) }) }
      return Reflect.apply(original, this, [channel, ...args])
    }
    return original
  }
  const originals = {
    contents: patchSend(contentsProto, 'contents', (self) => self),
    frame: patchSend(frameProto, 'frame', (self) => electron.webContents.fromFrame?.(self) ?? electron.webContents.getAllWebContents().find((candidate) => candidate.mainFrame === self))
  }
  const watched = new Map()
  const watch = (target) => {
    if (watched.has(target)) return
    const id = target.id
    const listeners = {
      'did-start-navigation': (details, url, inPlace, mainFrame) => {
        if ((details?.isMainFrame ?? mainFrame) !== false)
          push({ kind: 'navigate', target: id, url: details?.url ?? url ?? safeUrl(target), sameDocument: (details?.isSameDocument ?? inPlace) === true })
      },
      'console-message': (details, level, message) => {
        const entry = typeof details === 'object' && details !== null && 'message' in details ? { level: details.level, message: details.message } : { level, message }
        push({ kind: 'console', target: id, url: safeUrl(target), ...entry })
      },
      'render-process-gone': (_event, details) => push({ kind: 'gone', target: id, reason: details?.reason })
    }
    const destroyed = () => {
      watched.delete(target)
      push({ kind: 'destroyed', target: id })
    }
    for (const [name, listener] of Object.entries(listeners)) target.on(name, listener)
    target.once('destroyed', destroyed)
    watched.set(target, () => {
      for (const [name, listener] of Object.entries(listeners)) target.removeListener(name, listener)
      target.removeListener('destroyed', destroyed)
    })
  }
  for (const target of electron.webContents.getAllWebContents()) watch(target)
  const created = (_event, target) => { watch(target); push({ kind: 'created', target: target.id }) }
  electron.app.on('web-contents-created', created)
  const remove = () => {
    electron.app.removeListener('web-contents-created', created)
    for (const unwatch of watched.values()) unwatch()
    watched.clear()
    contentsProto.send = originals.contents
    frameProto.send = originals.frame
    ipc.emit = emit
    delete handlers.set
    for (const [channel, handler] of [...handlers])
      handlers.set(channel, handler.__bindingWrapped ? handler.__bindingOriginal : handler)
    delete globalThis.__bindingTrace
    return true
  }
  globalThis.__bindingTrace = { events, remove, mark: (name) => { push({ kind: 'mark', name }); return seq } }
  push({ kind: 'installed' })
  return events.length
})()`

/** Installs the recorder once in the authenticated main process. */
export async function installBindingTrace(main) {
  const result = await main.evaluate(recorder)
  assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
  return result.result.value
}

/** Copies the recorded events out of the main process (paged, so large traces fit the inspector reply). */
export async function readBindingTrace(main) {
  const events = []
  for (;;) {
    const result = await main.evaluate(`JSON.stringify((globalThis.__bindingTrace?.events ?? []).slice(${events.length}, ${events.length + 500}))`, { awaitPromise: false })
    assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
    const page = JSON.parse(result.result.value)
    events.push(...page)
    if (page.length < 500) return events
  }
}

/** Removes every patch, leaving the main process as it was before installation. */
export async function removeBindingTrace(main) {
  const result = await main.evaluate('globalThis.__bindingTrace?.remove() ?? false', { awaitPromise: false })
  assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
  return result.result.value
}
