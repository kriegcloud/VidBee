import { describe, expect, it } from '@effect/vitest'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import { runInNewContext } from 'node:vm'
import { installBindingTrace, readBindingTrace, removeBindingTrace } from './binding-observe.mjs'
import {
  assessBindingTrace,
  capture,
  documentsOf,
  facadeRoutes,
  rpcChannels,
  selectedLegacyChannels,
  summarizeFrame,
  visibleLegacyRetained
} from './binding-trace.mjs'

const source = (file) => fs.readFileSync(new URL(`../../apps/desktop/src/renderer/src/${file}`, import.meta.url), 'utf8')

describe('route tables follow the shipped renderer source', () => {
  it('names every visible facade call with the procedure it sends', () => {
    const text = source('runtime/RendererCapabilities.entry.ts')
    const derived = {}
    for (const segment of text.split('call("').slice(1)) {
      const channel = segment.slice(0, segment.indexOf('"'))
      const procedure = /client\["([A-Za-z]+\.[A-Za-z]+)"\]/.exec(segment)?.[1]
      if (procedure) derived[channel] = procedure
    }
    expect(derived).toEqual(facadeRoutes)
  })
  it('keeps exactly the decorator methods lib/ipc.ts captures on their legacy route', () => {
    const text = source('lib/ipc.ts')
    const block = (name) => {
      const start = text.indexOf(`  ${name}: {`, text.indexOf('const captured'))
      return text.slice(start, text.indexOf('  }', start))
    }
    const retained = [
      ...[...block('download').matchAll(/rawServices\.download\.([A-Za-z]+)/g)].map((m) => `download.${m[1]}`),
      ...[...block('history').matchAll(/rawServices\.history\.([A-Za-z]+)/g)].map((m) => `history.${m[1]}`)
    ]
    expect([...retained].sort()).toEqual([...visibleLegacyRetained].sort())
    expect(text).toContain('fs: { ...facade.fs, openExternal: ports.openExternal }')
    expect(text).toContain('inspectCookieHealth: ports.inspectCookieHealth')
    expect(Object.keys(facadeRoutes)).not.toContain('fs.openExternal')
    expect(Object.keys(facadeRoutes)).not.toContain('browserCookies.inspectCookieHealth')
    for (const channel of visibleLegacyRetained) expect(selectedLegacyChannels).not.toContain(channel)
  })
})

describe('summarizeFrame', () => {
  it('keeps request identity, Ready tokens and registered tokens', () => {
    const token = { document: 'd', client: '1', generation: 2, family: 'capture-card', serial: 3 }
    expect(
      summarizeFrame(
        JSON.stringify({ version: 1, session: '5/1', client: 1, message: { _tag: 'Request', id: 9, tag: capture.ready, payload: { message: { requestId: 4, width: 1 }, tokens: [token] }, headers: [] } })
      )
    ).toEqual({ session: '5/1', client: 1, tag: 'Request', id: '9', procedure: capture.ready, tokens: [token], readyRequestId: 4 })
    expect(
      summarizeFrame(
        JSON.stringify({ session: '5/1', client: 1, message: { _tag: 'Chunk', requestId: '9', values: [{ _tag: 'Registered', token, epoch: 'e' }, { _tag: 'Observation', token, epoch: 'e', sequence: 1, value: { requestId: 7, payload: {} } }] } })
      ).values
    ).toEqual([
      { tag: 'Registered', token, requestId: undefined },
      { tag: 'Observation', token, requestId: 7 }
    ])
    // The shipped transport packs observed values (RpcObservation WireValue).
    const packed = { t: 'o', v: [['requestId', { t: 'n', v: '12' }], ['payload', { t: 'o', v: [] }]] }
    expect(
      summarizeFrame(JSON.stringify({ session: '5/1', client: 1, message: { _tag: 'Chunk', requestId: '2', values: [{ _tag: 'Observation', token, epoch: 'e', sequence: '1', value: packed }] } })).values
    ).toEqual([{ tag: 'Observation', token, requestId: 12 }])
    expect(summarizeFrame('{')).toEqual({ invalid: 'json', length: 1 })
    expect(summarizeFrame(7)).toEqual({ invalid: 'not-a-string' })
  })
  it('is self-contained, so the observer can ship its source text', () => {
    const rebuilt = new Function(`return (${summarizeFrame.toString()})`)()
    expect(rebuilt(JSON.stringify({ session: 's', client: 1, message: { _tag: 'Exit', requestId: 3, exit: { _tag: 'Success' } } }))).toEqual({
      session: 's',
      client: 1,
      tag: 'Exit',
      requestId: '3',
      exit: 'Success'
    })
  })
})

// A synthetic trace in the observer's event format.
const tokenOf = (family, serial) => ({ document: 'doc', client: '1', generation: 1, family, serial })
const fixture = () => {
  let seq = 0
  const trace = []
  const add = (event) => trace.push({ seq: ++seq, ...event })
  const request = (sender, session, id, procedure, extra = {}) =>
    add({ kind: 'send', channel: rpcChannels.message, sender, frame: { session, client: 1, tag: 'Request', id, procedure, ...extra } })
  const chunk = (target, session, requestId, values) =>
    add({ kind: 'deliver', via: 'frame', channel: rpcChannels.message, target, frame: { session, client: 1, tag: 'Chunk', requestId, values } })
  // Visible document 1, then its reload (document 2).
  add({ kind: 'navigate', target: 1, url: 'vidbee://renderer/index.html' })
  add({ kind: 'invoke', channel: 'player.detach', sender: 1 })
  add({ kind: 'connect', sender: 1, url: 'vidbee://renderer/index.html#/', session: '1/1' })
  request(1, '1/1', '1', 'Downloads.Watch')
  chunk(1, '1/1', '1', [{ tag: 'Registered', token: tokenOf('downloads', 1) }])
  add({ kind: 'invoke', channel: 'download.getActiveDownloads', sender: 1 })
  request(1, '1/1', '2', 'History.GetHistory')
  add({ kind: 'invoke', channel: 'download.getVideoInfoWithCommand', sender: 1 })
  request(1, '1/1', '3', 'Downloads.StartDownload')
  add({ kind: 'navigate', target: 1, url: 'vidbee://renderer/index.html#/settings', sameDocument: true })
  // A reload reports two cross-document navigations around its first legacy call.
  add({ kind: 'navigate', target: 1, url: 'vidbee://renderer/index.html#/' })
  add({ kind: 'invoke', channel: 'player.detach', sender: 1 })
  add({ kind: 'navigate', target: 1, url: 'vidbee://renderer/index.html#/' })
  add({ kind: 'connect', sender: 1, url: 'vidbee://renderer/index.html#/', session: '1/2' })
  request(1, '1/2', '1', 'Downloads.Watch')
  chunk(1, '1/2', '1', [{ tag: 'Registered', token: tokenOf('downloads', 2) }])
  // Hidden capture document.
  add({ kind: 'connect', sender: 7, url: 'vidbee://renderer/index.html#/share-capture', session: '7/3' })
  request(7, '7/3', '1', capture.card)
  request(7, '7/3', '2', capture.mermaid)
  chunk(7, '7/3', '1', [{ tag: 'Registered', token: tokenOf(capture.cardFamily, 4) }])
  chunk(7, '7/3', '2', [{ tag: 'Registered', token: tokenOf(capture.mermaidFamily, 5) }])
  request(7, '7/3', '3', capture.ready, { readyRequestId: 0, tokens: [tokenOf(capture.cardFamily, 4), tokenOf(capture.mermaidFamily, 5)] })
  chunk(7, '7/3', '1', [{ tag: 'Observation', token: tokenOf(capture.cardFamily, 4), requestId: 1 }])
  add({ kind: 'invoke', channel: 'thumbnail.getThumbnailPath', sender: 7 })
  request(7, '7/3', '4', capture.ready, { readyRequestId: 1, tokens: [tokenOf(capture.mermaidFamily, 5), tokenOf(capture.cardFamily, 4)] })
  add({ kind: 'destroyed', target: 7 })
  return trace
}
const plan = {
  visible: [{ required: ['Downloads.StartDownload', 'History.GetHistory'], legacyRequired: ['download.getVideoInfoWithCommand'], allowPrePublication: ['player.detach'] }, { allowPrePublication: ['player.detach'] }],
  replacements: [[0, 1]],
  capture: [{}]
}
const mutate = (edit) => {
  const trace = fixture()
  edit(trace)
  return assessBindingTrace(trace, plan)
}
const at = (trace, predicate) => trace.findIndex(predicate)
const beforeTeardown = (trace, event) => {
  const index = at(trace, (entry) => entry.kind === 'destroyed')
  trace.splice(index, 0, { ...event, seq: trace[index].seq - 0.5 })
}

describe('assessBindingTrace', () => {
  it('accepts the selected visible and hidden bindings', () => {
    const result = assessBindingTrace(fixture(), plan)
    expect(result.failures).toEqual([])
    expect(result.ok).toBe(true)
    expect(documentsOf(fixture()).map((document) => document.role)).toEqual(['visible', 'visible', 'capture'])
  })
  it('starts a reloaded document at its first cross-document navigation', () => {
    const [first, second] = documentsOf(fixture())
    const reload = fixture().filter((event) => event.kind === 'navigate' && event.sameDocument !== true)[1]
    expect(second.navigated).toBe(reload.seq)
    expect(first.end).toBe(reload.seq)
    expect(assessBindingTrace(fixture(), { visible: [{ allowPrePublication: ['player.detach'] }, {}] }).failures).toEqual([
      'visible 1/2: selected capability used the legacy route player.detach before the binding was published'
    ])
  })
  it('reports pre-publication legacy calls and rejects any the plan does not name', () => {
    expect(assessBindingTrace(fixture(), plan).prePublication).toEqual([
      { session: '1/1', channels: ['player.detach'] },
      { session: '1/2', channels: ['player.detach'] }
    ])
    expect(
      mutate((trace) => {
        trace.find((event) => event.channel === 'player.detach').channel = 'download.startDownload'
        trace.findLast((event) => event.channel === 'player.detach').channel = 'player.detach'
      }).failures
    ).toEqual(['visible 1/1: selected capability used the legacy route download.startDownload before the binding was published'])
  })
  it('permits at most one selected legacy detach per document before publication', () => {
    const result = mutate((trace) => {
      const index = trace.findIndex((event) => event.channel === 'player.detach')
      trace.splice(index + 1, 0, { ...trace[index], seq: trace[index].seq + 0.1 })
    })
    expect(result.failures).toContain('visible 1/1: selected capability used the legacy route player.detach before the binding was published')
  })
  it.each(['download.getActiveDownloads', 'history.getHistory'])('gates %s across RPC connection', (channel) => {
    for (const offset of [-0.1, 0.1]) {
      const result = mutate((trace) => {
        const index = trace.findIndex((event) => event.kind === 'connect')
        trace.splice(offset < 0 ? index : index + 1, 0, { seq: trace[index].seq + offset, sender: 1, kind: 'invoke', channel })
      })
      expect(result.failures).toContain(`visible 1/1: legacy ${channel} read before the Watch registered`)
    }
  })
  it('rejects a selected capability on its legacy route (selection reverted)', () => {
    const result = mutate((trace) => {
      const index = at(trace, (event) => event.frame?.procedure === 'Downloads.StartDownload')
      trace[index] = { seq: trace[index].seq, kind: 'invoke', channel: 'download.startDownload', sender: 1 }
    })
    expect(result.failures).toContain('visible 1/1: selected capability used the legacy route download.startDownload')
    expect(result.failures).toContain('visible 1/1: required selected procedure Downloads.StartDownload was not sent')
  })
  it('rejects a document with no Watch, a duplicate Watch, and reads before registration', () => {
    expect(mutate((trace) => trace.splice(at(trace, (event) => event.frame?.procedure === 'Downloads.Watch'), 1)).failures).toContain(
      'visible 1/1: expected one Downloads.Watch, saw 0'
    )
    expect(
      mutate((trace) => trace.push({ seq: 99, kind: 'send', channel: rpcChannels.message, sender: 1, frame: { session: '1/2', tag: 'Request', id: '9', procedure: 'Downloads.Watch' } })).failures
    ).toContain('replacement: successor holds 2 Downloads.Watch requests')
    const early = mutate((trace) => {
      const registered = at(trace, (event) => event.frame?.values?.[0]?.token?.family === 'downloads')
      trace[registered].seq = 50
    })
    expect(early.failures).toContain('visible 1/1: legacy download.getActiveDownloads read before the Watch registered')
    expect(early.failures).toContain('visible 1/1: History.GetHistory sent before the Watch registered')
  })
  it('rejects a residual route moved onto RPC and a replaced session that still receives frames', () => {
    expect(
      mutate((trace) => {
        const index = at(trace, (event) => event.channel === 'download.getVideoInfoWithCommand')
        trace[index] = { seq: trace[index].seq, kind: 'send', channel: rpcChannels.message, sender: 1, frame: { session: '1/1', tag: 'Request', id: '8', procedure: 'Downloads.GetVideoInfoWithCommand' } }
      }).failures
    ).toEqual([
      'visible 1/1: residual legacy route download.getVideoInfoWithCommand was not used',
      'visible 1/1: residual route download.getVideoInfoWithCommand went over Downloads.GetVideoInfoWithCommand'
    ])
    expect(
      mutate((trace) => trace.push({ seq: 99, kind: 'deliver', channel: rpcChannels.message, target: 1, frame: { session: '1/1', tag: 'Chunk', requestId: '1', values: [] } })).failures
    ).toContain('replacement: frame delivered to replaced session 1/1')
  })
  it('requires registration on the Watch request and its target', () => {
    for (const misplaced of [{ target: 999 }, { frame: { requestId: 'unrelated' } }]) {
      const result = mutate((trace) => {
        const event = trace.find((entry) => entry.frame?.values?.some((v) => v.token?.family === capture.mermaidFamily))
        if ('target' in misplaced) event.target = misplaced.target
        else Object.assign(event.frame, misplaced.frame)
      })
      expect(result.failures).toContain('capture 7/3: ShareCapture.WatchMermaid never delivered Registered')
    }
  })
  it('rejects a hidden legacy Ready before RPC connection and an extra hidden document', () => {
    const result = mutate((trace) => {
      const index = trace.findIndex((event) => event.kind === 'connect' && event.sender === 7)
      const { seq, url } = trace[index]
      trace.splice(index, 0, { seq: seq - 0.2, kind: 'navigate', target: 7, url },
        { seq: seq - 0.1, kind: 'send', sender: 7, channel: capture.legacyReady })
      trace.push({ seq: 100, kind: 'connect', sender: 9, session: '9/4', url })
    })
    expect(result.failures).toContain(`capture 7/3: legacy ${capture.legacyReady} send`)
    expect(result.failures).toContain('expected 1 capture documents, saw 2')
  })
  it('rejects old session traffic between navigation and successor connection', () => {
    const result = mutate((trace) => {
      const index = trace.findIndex((event) => event.kind === 'connect' && event.session === '1/2')
      const seq = trace[index].seq
      const request = trace.find((event) => event.frame?.procedure === 'Downloads.StartDownload')
      const delivery = trace.find((event) => event.kind === 'deliver' && event.target === 1)
      trace.splice(index, 0, { ...request, seq: seq - 0.2 }, { ...delivery, seq: seq - 0.1 })
    })
    expect(result.failures).toContain('replacement: request sent from replaced session 1/1')
    expect(result.failures).toContain('replacement: frame delivered to replaced session 1/1')
  })
  it('rejects the cookie health RPC twin even when the retained legacy route was used', () => {
    const trace = fixture()
    const index = trace.findIndex((event) => event.frame?.procedure === 'Downloads.StartDownload')
    const { seq } = trace[index]
    trace.splice(index, 0,
      { seq: seq - 0.2, kind: 'invoke', sender: 1, channel: 'browserCookies.inspectCookieHealth' },
      { seq: seq - 0.1, kind: 'send', channel: rpcChannels.message, sender: 1, frame: { session: '1/1', client: 1, id: '8', tag: 'Request', procedure: 'BrowserCookies.InspectCookieHealth' } }
    )
    const legacyRequired = [...plan.visible[0].legacyRequired, 'browserCookies.inspectCookieHealth']
    const result = assessBindingTrace(trace, { ...plan, visible: [{ ...plan.visible[0], legacyRequired }, plan.visible[1]] })
    expect(result.failures).toEqual(['visible 1/1: residual route browserCookies.inspectCookieHealth went over BrowserCookies.InspectCookieHealth'])
  })
  it('requires startup Ready independently of the command response', () => {
    const result = mutate((trace) => trace.splice(at(trace, (event) => event.frame?.readyRequestId === 0), 1))
    expect(result.failures).toEqual(['capture 7/3: no startup ShareCapture.Ready (request 0) was sent'])
  })
  it('requires startup Ready before a render command', () => {
    const result = mutate((trace) => {
      const startup = trace.find((event) => event.frame?.readyRequestId === 0)
      const command = trace.find((event) => event.frame?.values?.[0]?.tag === 'Observation')
      startup.seq = command.seq + 0.1
    })
    expect(result.failures).toEqual(['capture 7/3: render request 1 was delivered before startup Ready'])
  })
  it('rejects a completed capture with only startup Ready and no command delivery', () => {
    const result = mutate((trace) => {
      trace.splice(at(trace, (event) => event.frame?.readyRequestId === 1), 1)
      trace.splice(at(trace, (event) => event.frame?.values?.[0]?.tag === 'Observation'), 1)
    })
    expect(result.failures).toEqual(['capture 7/3: no capture-card command delivered on the registered Watch'])
  })
  it.each([
    ['another family', { requestId: '2', values: [{ tag: 'Observation', token: tokenOf(capture.mermaidFamily, 5), requestId: 1 }] }],
    ['another stream', { requestId: '9' }],
    ['another client', { client: 2 }],
    ['another token', { values: [{ tag: 'Observation', token: tokenOf(capture.cardFamily, 9), requestId: 1 }] }]
  ])('rejects a command on %s', (_, frame) => {
    const result = mutate((trace) => {
      const command = trace.find((event) => event.frame?.values?.[0]?.tag === 'Observation')
      Object.assign(command.frame, frame)
    })
    expect(result.failures).toContain('capture 7/3: render request 1 was not delivered on the registered capture-card Watch')
    expect(result.failures).toContain('capture 7/3: no capture-card command delivered on the registered Watch')
  })
  it('requires a matching Ready from the watch client for each command', () => {
    const result = mutate((trace) => {
      trace.find((event) => event.frame?.readyRequestId === 1).frame.client = 2
    })
    expect(result.failures).toContain('capture 7/3: Ready 1 came from a different client than the registered capture streams')
    expect(result.failures).toContain('capture 7/3: render request 1 was never answered by Ready')
  })
  it('does not let an answered command stand in for a different command with no Ready', () => {
    const result = mutate((trace) => {
      const first = trace.find((event) => event.frame?.values?.[0]?.tag === 'Observation')
      beforeTeardown(trace, { ...first, frame: {
        ...first.frame, values: [{ ...first.frame.values[0], requestId: 8 }]
      } })
    })
    expect(result.failures).toEqual(['capture 7/3: render request 8 was never answered by Ready'])
  })
  it('allows an unanswered expected command only in the aborted Mermaid capture', () => {
    const trace = fixture()
    const mermaidPlan = { ...plan, capture: [{ family: capture.mermaidFamily }] }
    const abortedPlan = { ...plan, capture: [{ family: capture.mermaidFamily, aborted: true }] }
    expect(assessBindingTrace(trace, abortedPlan).failures).toContain('capture 7/3: no capture-mermaid command delivered on the registered Watch')
    const command = trace.find((event) => event.frame?.values?.[0]?.tag === 'Observation')
    command.frame.requestId = '2'
    command.frame.values[0].token = tokenOf(capture.mermaidFamily, 5)
    expect(assessBindingTrace(trace, mermaidPlan).failures).toEqual([])
    trace.splice(at(trace, (event) => event.frame?.readyRequestId === 1), 1)
    expect(assessBindingTrace(trace, mermaidPlan).failures).toEqual(['capture 7/3: render request 1 was never answered by Ready'])
    expect(assessBindingTrace(trace, abortedPlan).failures).toEqual([])
    beforeTeardown(trace, { kind: 'deliver', channel: rpcChannels.message, target: 7, frame: {
      session: '7/3', client: 1, tag: 'Chunk', requestId: '1',
      values: [{ tag: 'Observation', token: tokenOf(capture.cardFamily, 4), requestId: 8 }]
    } })
    expect(assessBindingTrace(trace, abortedPlan).failures).toContain('capture 7/3: render request 8 was never answered by Ready')
  })
  it('rejects Ready sent before both capture streams registered', () => {
    const result = mutate((trace) => {
      const mermaid = at(trace, (event) => event.frame?.values?.[0]?.token?.family === capture.mermaidFamily)
      trace.splice(mermaid, 1)
      const readyIndex = at(trace, (event) => event.frame?.procedure === capture.ready)
      trace[readyIndex].frame.tokens = [tokenOf(capture.cardFamily, 4), tokenOf(capture.mermaidFamily, 99)]
    })
    expect(result.failures).toContain('capture 7/3: ShareCapture.WatchMermaid never delivered Registered')
    expect(result.failures).toContain('capture 7/3: Ready 0 sent before both capture streams registered')
    expect(result.failures).toContain('capture 7/3: Ready 0 does not carry exactly the two registered capture tokens')
  })
  it('rejects Ready ahead of a registration, wrong tokens, missing answers, legacy Ready and missing teardown', () => {
    expect(
      mutate((trace) => {
        trace.find((event) => event.frame?.values?.[0]?.token?.family === capture.mermaidFamily).seq = 60
      }).failures
    ).toContain('capture 7/3: Ready 0 sent before both capture streams registered')
    expect(
      mutate((trace) => {
        trace.find((event) => event.frame?.procedure === capture.ready).frame.tokens = [tokenOf(capture.cardFamily, 4), tokenOf(capture.cardFamily, 4)]
      }).failures
    ).toContain('capture 7/3: Ready 0 does not carry exactly the two registered capture tokens')
    expect(mutate((trace) => trace.splice(at(trace, (event) => event.frame?.readyRequestId === 1), 1)).failures).toContain(
      'capture 7/3: render request 1 was never answered by Ready'
    )
    expect(
      mutate((trace) => beforeTeardown(trace, { kind: 'send', channel: capture.legacyReady, sender: 7 })).failures
    ).toContain(`capture 7/3: legacy ${capture.legacyReady} send`)
    expect(mutate((trace) => trace.splice(at(trace, (event) => event.kind === 'destroyed'), 1)).failures).toContain(
      'capture 7/3: capture document was not torn down'
    )
    expect(mutate((trace) => trace.push({ seq: 90, kind: 'invoke', channel: 'player.attach', sender: 7 })).failures).toEqual([])
    expect(
      mutate((trace) => beforeTeardown(trace, { kind: 'invoke', channel: 'player.attach', sender: 7 })).failures
    ).toContain('capture 7/3: selected capability used the legacy route player.attach')
  })
})

describe('binding recorder removal', () => {
  it('restores listener counts for existing and newly created surviving web contents', async () => {
    class WebFrame {
      send() {}
    }
    class WebContents extends EventEmitter {
      constructor(id) {
        super()
        this.id = id
        this.mainFrame = new WebFrame()
      }
      getURL() { return 'vidbee://renderer/index.html' }
      send() {}
    }
    const existing = new WebContents(1)
    const created = new WebContents(2)
    const closed = new WebContents(3)
    const app = new EventEmitter()
    const ipcMain = new EventEmitter()
    ipcMain._invokeHandlers = new Map()
    const electron = { app, ipcMain, webContents: { getAllWebContents: () => [existing] } }
    const context = { Map, process: { mainModule: { require: () => electron } } }
    const main = { evaluate: async (expression) => ({ result: { value: runInNewContext(expression, context) } }) }
    const names = ['did-start-navigation', 'console-message', 'render-process-gone', 'destroyed']
    const ownListener = () => {}
    for (const target of [existing, created])
      for (const name of names) target.on(name, ownListener)
    app.on('web-contents-created', ownListener)
    const counts = (target) => names.map((name) => target.listenerCount(name))

    expect(await installBindingTrace(main)).toBe(1)
    app.emit('web-contents-created', {}, created)
    app.emit('web-contents-created', {}, created)
    app.emit('web-contents-created', {}, closed)
    closed.emit('destroyed')
    expect((await readBindingTrace(main)).some((event) => event.kind === 'destroyed' && event.target === closed.id)).toBe(true)
    expect(counts(existing)).toEqual([2, 2, 2, 2])
    expect(counts(created)).toEqual([2, 2, 2, 2])
    expect(app.listenerCount('web-contents-created')).toBe(2)

    expect(await removeBindingTrace(main)).toBe(true)
    expect(counts(existing)).toEqual([1, 1, 1, 1])
    expect(counts(created)).toEqual([1, 1, 1, 1])
    for (const target of [existing, created])
      for (const name of names) expect(target.listeners(name)).toEqual([ownListener])
    expect(app.listeners('web-contents-created')).toEqual([ownListener])
    expect(await readBindingTrace(main)).toEqual([])
    expect(await removeBindingTrace(main)).toBe(false)
  })
})
