// Pure assessment of a packaged binding trace. The trace is recorded in the
// owned main process (binding-observe.mjs) at the native IPC boundary: legacy
// invoke handlers, renderer sends, the three fixed RPC channels and every frame
// main delivers back. Nothing here talks to a process; it only decides whether a
// recorded document used the selected production bindings.

/** Legacy decorator channel -> selected RPC procedure, as published by the visible capability facade (RendererCapabilities.entry.ts `call(...)`). */
export const facadeRoutes = Object.freeze({
  'download.fanslyProfileCommand': 'Downloads.FanslyProfileCommand',
  'download.listFanslyProfiles': 'Downloads.ListFanslyProfiles',
  'download.downloadFanslyProfile': 'Downloads.DownloadFanslyProfile',
  'download.onlyFansProfileCommand': 'Downloads.OnlyFansProfileCommand',
  'download.listOnlyFansProfiles': 'Downloads.ListOnlyFansProfiles',
  'download.downloadOnlyFansProfile': 'Downloads.DownloadOnlyFansProfile',
  'download.inspectSocialMedia': 'Downloads.InspectSocialMedia',
  'download.openSocialProfileLogin': 'Downloads.OpenSocialProfileLogin',
  'download.getSocialProfile': 'Downloads.GetSocialProfile',
  'download.listSocialProfiles': 'Downloads.ListSocialProfiles',
  'download.mapSocialProfile': 'Downloads.MapSocialProfile',
  'download.stopSocialProfile': 'Downloads.StopSocialProfile',
  'download.downloadSocialProfileItems': 'Downloads.DownloadSocialProfileItems',
  'download.downloadSocialMedia': 'Downloads.DownloadSocialMedia',
  'download.getVideoInfo': 'Downloads.GetVideoInfo',
  'download.resolveUrl': 'Downloads.ResolveUrl',
  'download.getVideoInfoWithCommand': 'Downloads.GetVideoInfoWithCommand',
  'download.getPlaylistInfo': 'Downloads.GetPlaylistInfo',
  'download.listInstagramProfiles': 'Downloads.ListInstagramProfiles',
  'download.cancelInstagramProfileMapping': 'Downloads.CancelInstagramProfileMapping',
  'download.listMappingJobs': 'Downloads.ListMappingJobs',
  'download.cancelMappingJob': 'Downloads.CancelMappingJob',
  'download.inspectInstagramProfile': 'Downloads.InspectInstagramProfile',
  'download.startDownload': 'Downloads.StartDownload',
  'download.cancelDownload': 'Downloads.CancelDownload',
  'download.cancelAllDownloads': 'Downloads.CancelAllDownloads',
  'download.pauseDownload': 'Downloads.PauseDownload',
  'download.resumeDownload': 'Downloads.ResumeDownload',
  'download.retryDownload': 'Downloads.RetryDownload',
  'download.getQueueStatus': 'Downloads.GetQueueStatus',
  'download.getActiveDownloads': 'Downloads.GetActiveDownloads',
  'download.updateDownloadInfo': 'Downloads.UpdateDownloadInfo',
  'download.startPlaylistDownload': 'Downloads.StartPlaylistDownload',
  'download.startInstagramProfileDownload': 'Downloads.StartInstagramProfileDownload',
  'history.getHistory': 'History.GetHistory',
  'history.getHistoryById': 'History.GetHistoryById',
  'history.addHistoryItem': 'History.AddHistoryItem',
  'history.removeHistoryItem': 'History.RemoveHistoryItem',
  'history.removeHistoryItems': 'History.RemoveHistoryItems',
  'history.removeHistoryByPlaylistId': 'History.RemoveHistoryByPlaylistId',
  'history.clearHistory': 'History.ClearHistory',
  'history.getHistoryCount': 'History.GetHistoryCount',
  'fs.readClipboardFilePaths': 'Files.ReadClipboardFilePaths',
  'fs.selectDirectory': 'Files.SelectDirectory',
  'fs.selectFile': 'Files.SelectFile',
  'fs.selectMediaFiles': 'Files.SelectMediaFiles',
  'fs.saveTextFile': 'Files.SaveTextFile',
  'fs.saveMarkdownPdf': 'Files.SaveMarkdownPdf',
  'fs.saveBinaryFile': 'Files.SaveBinaryFile',
  'fs.saveImageCopy': 'Files.SaveImageCopy',
  'fs.saveSplitShareImage': 'Files.SaveSplitShareImage',
  'fs.shareFile': 'Files.ShareFile',
  'fs.validateCookiesFile': 'Files.ValidateCookiesFile',
  'fs.getDefaultDownloadPath': 'Files.GetDefaultDownloadPath',
  'fs.openFileLocation': 'Files.OpenFileLocation',
  'fs.openFile': 'Files.OpenFile',
  'fs.copyFileToClipboard': 'Files.CopyFileToClipboard',
  'fs.openMacFilesAndFoldersSettings': 'Files.OpenMacFilesAndFoldersSettings',
  'fs.showDownloadCompletedNotification': 'Files.ShowDownloadCompletedNotification',
  'fs.fileExists': 'Files.FileExists',
  'fs.deleteFile': 'Files.DeleteFile',
  'player.attach': 'Player.Attach',
  'player.detach': 'Player.Detach',
  'player.syncIconMenu': 'Player.SyncIconMenu',
  'browserCookies.listInstalledBrowsers': 'BrowserCookies.ListInstalledBrowsers',
  'browserCookies.getExtensionConnection': 'BrowserCookies.GetExtensionConnection',
  'browserCookies.setExtensionSourceOrder': 'BrowserCookies.SetExtensionSourceOrder',
  'browserCookies.removeExtensionSource': 'BrowserCookies.RemoveExtensionSource',
  'browserCookies.getBrowserProfilePath': 'BrowserCookies.GetBrowserProfilePath',
  'browserCookies.validateBrowserProfilePath': 'BrowserCookies.ValidateBrowserProfilePath',
  'thumbnail.getThumbnailPath': 'Thumbnail.GetThumbnailPath',
  'thumbnail.getLocalPoster': 'Thumbnail.GetLocalPoster'
})

/** Decorator methods the visible document keeps on their exact legacy route under I4b (lib/ipc.ts `captured`, rulings 1 and 2, route totality). */
export const visibleLegacyRetained = Object.freeze([
  'download.downloadFanslyProfile',
  'download.getVideoInfo',
  'download.getVideoInfoWithCommand',
  'download.getActiveDownloads',
  'history.getHistory',
  'history.getHistoryById'
])

/** Legacy channels whose selected twin must never be used by the visible document while it is selected. */
export const selectedLegacyChannels = Object.freeze(
  Object.keys(facadeRoutes).filter((channel) => !visibleLegacyRetained.includes(channel))
)

/** Channels and families of the hidden capture contract (I4c). */
export const capture = Object.freeze({
  legacyReady: 'share-capture:ready',
  card: 'ShareCapture.Watch',
  mermaid: 'ShareCapture.WatchMermaid',
  ready: 'ShareCapture.Ready',
  cardFamily: 'capture-card',
  mermaidFamily: 'capture-mermaid',
  hiddenLegacyRetained: Object.freeze(['thumbnail.getThumbnailPath'])
})

export const rpcChannels = Object.freeze({
  connect: 'vidbee:rpc:connect:v1',
  message: 'vidbee:rpc:message:v1',
  end: 'vidbee:rpc:end:v1'
})

/** Projects only the synthetic subscription fixture out of a legacy or packed snapshot. */
export function summarizeSubscriptionRows(snapshot) {
  const rows = (value) => Array.isArray(value) ? value : value?.t === 'a' ? value.v : []
  const field = (row, key) => {
    if (row?.t !== 'o') return row?.[key]
    const value = row.v.find((pair) => pair[0] === key)?.[1]
    return value?.t === 's' ? value.v : value
  }
  return rows(snapshot).filter((row) => field(row, 'title') === 'Packaged RPC feed').map((row) => ({
    id: field(row, 'id'),
    items: rows(field(row, 'items')).map((item) => ({
      id: field(item, 'id'),
      title: field(item, 'title'),
      downloadId: typeof field(item, 'downloadId') === 'string' ? field(item, 'downloadId') : undefined
    }))
  }))
}

/**
 * Reduces one raw RPC frame to the fields the assessment needs. It must stay
 * self-contained: the observer ships its source text into the main process.
 */
export function summarizeFrame(raw, subscriptionRows) {
  if (typeof raw !== 'string') return { invalid: 'not-a-string' }
  let value
  try {
    value = JSON.parse(raw)
  } catch {
    return { invalid: 'json', length: raw.length }
  }
  if (value === null || typeof value !== 'object' || typeof value.message !== 'object' || value.message === null)
    return { invalid: 'envelope' }
  const message = value.message
  const token = (t) =>
    t && typeof t === 'object'
      ? { document: t.document, client: t.client, generation: t.generation, family: t.family, serial: t.serial }
      : undefined
  // Observed values travel packed (RpcObservation WireValue): objects are
  // { t: 'o', v: [[key, node]] } and numbers { t: 'n' | 'i', v: string }.
  const observedRequestId = (observed) => {
    if (!observed || typeof observed !== 'object') return undefined
    if (observed.t === 'o' && Array.isArray(observed.v)) {
      const field = observed.v.find((pair) => Array.isArray(pair) && pair[0] === 'requestId')?.[1]
      return field && (field.t === 'n' || field.t === 'i') && typeof field.v === 'string' ? Number(field.v) : undefined
    }
    return 'requestId' in observed && typeof observed.requestId === 'number' ? observed.requestId : undefined
  }
  const packedField = (observed, field) => observed?.t === 'o' && Array.isArray(observed.v)
    ? observed.v.find((pair) => pair[0] === field)?.[1]
    : undefined
  const downloadObservation = (entry) => {
    if (entry.token?.family !== 'downloads' || entry._tag !== 'Observation') return {}
    const event = packedField(entry.value, '_tag')
    const id = packedField(packedField(entry.value, 'item'), 'id')
    return {
      sequence: entry.sequence,
      ...(event?.v === 'Queued' && id?.t === 's' ? { queuedDownloadId: id.v } : {})
    }
  }
  const out = { session: value.session, client: value.client, tag: message._tag }
  if (message._tag === 'Request') {
    out.id = String(message.id)
    out.procedure = message.tag
    const payload = message.payload
    if (payload && typeof payload === 'object' && Array.isArray(payload.tokens)) out.tokens = payload.tokens.map(token)
    if (typeof message.tag === 'string' && message.tag.startsWith('Subscriptions.')) {
      out.subscription = {
        token: token(payload?.token),
        subscriptions: token(payload?.delivery?.subscriptions),
        downloads: token(payload?.delivery?.downloads),
        url: payload?.url ?? payload?.input?.url,
        autoDownload: payload?.input?.autoDownload,
        id: payload?.id,
        itemId: payload?.itemId,
        enabled: payload?.updates?.enabled
      }
    }
    if (payload && typeof payload === 'object' && payload.message && typeof payload.message === 'object')
      out.readyRequestId = payload.message.requestId
  } else if (message._tag === 'Chunk') {
    out.requestId = String(message.requestId)
    out.values = (Array.isArray(message.values) ? message.values : []).map((entry) =>
      entry && typeof entry === 'object'
        ? {
            tag: entry._tag,
            token: token(entry.token),
            requestId: observedRequestId(entry.value),
            ...(entry.token?.family === 'downloads' || entry.token?.family === 'subscriptions'
              ? { epoch: entry.epoch }
              : {}),
            ...downloadObservation(entry),
            ...(entry.token?.family === 'subscriptions' && entry._tag === 'Observation'
              ? { rows: (subscriptionRows ?? summarizeSubscriptionRows)(entry.value), sequence: entry.sequence }
              : {})
          }
        : { tag: typeof entry }
    )
  } else if (message._tag === 'Exit') {
    out.requestId = String(message.requestId)
    out.exit = message.exit?._tag
    const completion = message.exit?.value
    if (completion?.exit && Array.isArray(completion.cuts)) {
      out.completion = {
        exit: completion.exit._tag,
        result: typeof completion.exit.value === 'boolean' ? completion.exit.value : undefined,
        cuts: completion.cuts.map((cut) => ({ token: token(cut.token), epoch: cut.epoch, through: cut.through }))
      }
    }
  } else if (message._tag === 'Terminal') {
    out.requestId = message.response?.requestId === undefined ? undefined : String(message.response.requestId)
    out.exit = message.response?.exit?._tag
    if (message.subscription) out.values = [{ tag: 'Registered', token: token(message.subscription.token) }]
  } else if ('requestId' in message) {
    out.requestId = String(message.requestId)
  }
  return out
}

export const sameToken = (a, b) =>
  a !== undefined &&
  b !== undefined &&
  a.document === b.document &&
  a.client === b.client &&
  a.generation === b.generation &&
  a.family === b.family &&
  a.serial === b.serial

const isCaptureUrl = (url) => typeof url === 'string' && url.split('?')[0].endsWith('#/share-capture')

/** Groups the trace into RPC document sessions with their owning webContents and lifetime. */
export function documentsOf(trace) {
  const documents = []
  // The first cross-document main-frame navigation since the sender's last
  // connect starts the next document; a reload can report more than one.
  const firstNavigation = new globalThis.Map()
  for (const event of trace) {
    if (event.kind === 'connect' && typeof event.session === 'string') {
      const navigated = firstNavigation.get(event.sender)
      for (const open of documents)
        if (open.sender === event.sender && open.end === undefined) open.end = navigated ?? event.seq
      documents.push({
        session: event.session,
        sender: event.sender,
        url: event.url,
        role: isCaptureUrl(event.url) ? 'capture' : 'visible',
        start: event.seq,
        navigated,
        end: undefined,
        destroyed: undefined
      })
      firstNavigation.delete(event.sender)
    }
    if (event.kind === 'navigate' && event.sameDocument !== true && !firstNavigation.has(event.target))
      firstNavigation.set(event.target, event.seq)
    if (event.kind === 'destroyed')
      for (const open of documents)
        if (open.sender === event.target && open.destroyed === undefined) {
          open.destroyed = event.seq
          if (open.end === undefined) open.end = event.seq
        }
  }
  return documents
}

const within = (document, event) => event.seq > document.start && (document.end === undefined || event.seq < document.end)
const requests = (trace, document) =>
  trace.filter(
    (event) => event.kind === 'send' && event.sender === document.sender && event.channel === rpcChannels.message && event.frame?.session === document.session && event.frame.tag === 'Request'
  )
const deliveries = (trace, document) =>
  trace.filter((event) => event.kind === 'deliver' && event.target === document.sender && event.channel === rpcChannels.message && event.frame?.session === document.session)
const invokes = (trace, document) =>
  trace.filter((event) => event.kind === 'invoke' && event.sender === document.sender && within(document, event))
/** Legacy invokes a document made after its main-frame navigation and before its RPC session connected. */
export const prePublication = (trace, document) =>
  document.navigated === undefined
    ? []
    : trace.filter((event) => event.kind === 'invoke' && event.sender === document.sender && event.seq > document.navigated && event.seq < document.start)
const registration = (trace, document, family, procedure) => {
  const watch = requests(trace, document).find((event) => within(document, event) && event.frame.procedure === procedure)
  if (!watch) return undefined
  for (const event of deliveries(trace, document)) {
    if (!within(document, event) || event.seq <= watch.seq || event.frame.client !== watch.frame.client || event.frame.requestId !== watch.frame.id) continue
    for (const value of event.frame.values ?? [])
      if (value.tag === 'Registered' && value.token?.family === family)
        return { seq: event.seq, token: value.token, watch: watch.frame }
  }
  return undefined
}

/**
 * Visible document rules: one Downloads.Watch, registered before any dependent
 * read, no legacy route for a selected capability, every required procedure on
 * the RPC path and every residual route on its exact legacy channel.
 */
export function assessVisible(trace, document, { required = [], legacyRequired = [], allowPrePublication = [] } = {}) {
  const failures = []
  const earlyInvokes = prePublication(trace, document)
  const remaining = new Set(allowPrePublication)
  for (const event of earlyInvokes)
    if (selectedLegacyChannels.includes(event.channel) && !remaining.delete(event.channel))
      failures.push(`visible ${document.session}: selected capability used the legacy route ${event.channel} before the binding was published`)
  const own = requests(trace, document)
  const watches = own.filter((event) => event.frame.procedure === 'Downloads.Watch')
  if (watches.length !== 1) failures.push(`visible ${document.session}: expected one Downloads.Watch, saw ${watches.length}`)
  const registered = registration(trace, document, 'downloads', 'Downloads.Watch')
  if (!registered) failures.push(`visible ${document.session}: Downloads.Watch never delivered Registered`)
  const gate = registered?.seq ?? Number.POSITIVE_INFINITY
  for (const event of own)
    if (['Downloads.GetActiveDownloads', 'History.GetHistory'].includes(event.frame.procedure) && event.seq < gate)
      failures.push(`visible ${document.session}: ${event.frame.procedure} sent before the Watch registered`)
  const legacy = invokes(trace, document)
  for (const event of [...earlyInvokes, ...legacy])
    if (['download.getActiveDownloads', 'history.getHistory'].includes(event.channel) && event.seq < gate)
      failures.push(`visible ${document.session}: legacy ${event.channel} read before the Watch registered`)
  for (const event of legacy) {
    if (selectedLegacyChannels.includes(event.channel))
      failures.push(`visible ${document.session}: selected capability used the legacy route ${event.channel}`)
  }
  for (const procedure of required)
    if (!own.some((event) => event.frame.procedure === procedure))
      failures.push(`visible ${document.session}: required selected procedure ${procedure} was not sent`)
  for (const channel of legacyRequired)
    if (!legacy.some((event) => event.channel === channel))
      failures.push(`visible ${document.session}: residual legacy route ${channel} was not used`)
  // Cookie health has a main-process RPC procedure but the renderer keeps the preload port.
  const cookieHealth = 'browserCookies.inspectCookieHealth'
  for (const channel of new Set([...legacyRequired, cookieHealth])) {
    const twin = channel === cookieHealth ? 'BrowserCookies.InspectCookieHealth' : facadeRoutes[channel]
    if (twin && own.some((event) => event.frame.procedure === twin))
      failures.push(`visible ${document.session}: residual route ${channel} went over ${twin}`)
  }
  return failures
}

/** A replaced visible document must stop receiving frames and leave exactly one Watch in its successor. */
export function assessReplacement(trace, previous, next) {
  const failures = []
  if (previous.sender !== next.sender) failures.push('replacement: documents belong to different windows')
  const replacedAt = previous.end ?? next.start
  for (const event of deliveries(trace, previous))
    if (event.seq >= replacedAt) failures.push(`replacement: frame delivered to replaced session ${previous.session}`)
  for (const event of requests(trace, previous))
    if (event.seq >= replacedAt) failures.push(`replacement: request sent from replaced session ${previous.session}`)
  const watches = requests(trace, next).filter((event) => event.frame.procedure === 'Downloads.Watch')
  if (watches.length !== 1) failures.push(`replacement: successor holds ${watches.length} Downloads.Watch requests`)
  return failures
}

/**
 * Hidden capture rules (I4c): one card and one Mermaid Watch, each registered,
 * every Ready after both registrations and carrying exactly those two tokens,
 * startup Ready, an observation on the expected family and a matching Ready
 * after each command (unless Mermaid was aborted), no legacy Ready
 * send, no legacy route for a selected capability, and the document destroyed
 * after its last Ready.
 */
export function assessCapture(trace, document, { aborted = false, family = aborted ? capture.mermaidFamily : capture.cardFamily } = {}) {
  const failures = []
  const id = `capture ${document.session}`
  const own = requests(trace, document)
  for (const procedure of [capture.card, capture.mermaid]) {
    const count = own.filter((event) => event.frame.procedure === procedure).length
    if (count !== 1) failures.push(`${id}: expected one ${procedure}, saw ${count}`)
  }
  const card = registration(trace, document, capture.cardFamily, capture.card)
  const mermaid = registration(trace, document, capture.mermaidFamily, capture.mermaid)
  if (!card) failures.push(`${id}: ${capture.card} never delivered Registered`)
  if (!mermaid) failures.push(`${id}: ${capture.mermaid} never delivered Registered`)
  const readies = own.filter((event) => event.frame.procedure === capture.ready)
  const startup = readies.find((event) => within(document, event) && event.frame.readyRequestId === 0)
  if (!startup)
    failures.push(`${id}: no startup ShareCapture.Ready (request 0) was sent`)
  for (const ready of readies) {
    if (!card || !mermaid || ready.seq < card.seq || ready.seq < mermaid.seq)
      failures.push(`${id}: Ready ${ready.frame.readyRequestId} sent before both capture streams registered`)
    if ((card && ready.frame.client !== card.watch.client) || (mermaid && ready.frame.client !== mermaid.watch.client))
      failures.push(`${id}: Ready ${ready.frame.readyRequestId} came from a different client than the registered capture streams`)
    const tokens = ready.frame.tokens ?? []
    if (
      tokens.length !== 2 ||
      !tokens.some((token) => sameToken(token, card?.token)) ||
      !tokens.some((token) => sameToken(token, mermaid?.token))
    )
      failures.push(`${id}: Ready ${ready.frame.readyRequestId} does not carry exactly the two registered capture tokens`)
  }
  const expected = family === capture.mermaidFamily ? mermaid : card
  let sawCommand = false
  for (const event of deliveries(trace, document)) {
    for (const value of event.frame.values ?? []) {
      if (value.tag !== 'Observation' || !Number.isSafeInteger(value.requestId) || value.requestId <= 0) continue
      const onExpectedWatch = expected && within(document, event) && event.seq > expected.seq &&
        event.frame.client === expected.watch.client && event.frame.requestId === expected.watch.id && sameToken(value.token, expected.token)
      if (startup && event.seq < startup.seq)
        failures.push(`${id}: render request ${value.requestId} was delivered before startup Ready`)
      if (onExpectedWatch) sawCommand = true
      else failures.push(`${id}: render request ${value.requestId} was not delivered on the registered ${family} Watch`)
      const answered = readies.some((ready) => within(document, ready) && ready.seq > event.seq &&
        ready.frame.client === event.frame.client && ready.frame.readyRequestId === value.requestId)
      if (!answered && !(aborted && family === capture.mermaidFamily && onExpectedWatch))
        failures.push(`${id}: render request ${value.requestId} was never answered by Ready`)
    }
  }
  if (!sawCommand) failures.push(`${id}: no ${family} command delivered on the registered Watch`)
  const lifetime = { ...document, start: document.navigated ?? document.start }
  for (const event of trace)
    if (event.kind === 'send' && event.channel === capture.legacyReady && event.sender === document.sender && within(lifetime, event))
      failures.push(`${id}: legacy ${capture.legacyReady} send`)
  for (const event of invokes(trace, lifetime))
    if (selectedLegacyChannels.includes(event.channel) && !capture.hiddenLegacyRetained.includes(event.channel))
      failures.push(`${id}: selected capability used the legacy route ${event.channel}`)
  if (document.destroyed === undefined) failures.push(`${id}: capture document was not torn down`)
  else
    for (const ready of readies)
      if (ready.seq > document.destroyed) failures.push(`${id}: Ready after teardown`)
  return failures
}

/**
 * Applies a plan to a whole trace. A plan names, by order of appearance, the
 * visible documents and their stage requirements, replacement pairs and the
 * number of capture documents with their expectations.
 */
export function assessBindingTrace(trace, plan) {
  const documents = documentsOf(trace)
  const visible = documents.filter((document) => document.role === 'visible')
  const captures = documents.filter((document) => document.role === 'capture')
  const failures = []
  const plannedVisible = plan.visible ?? []
  if (visible.length < plannedVisible.length)
    failures.push(`expected ${plannedVisible.length} visible documents, saw ${visible.length}`)
  plannedVisible.forEach((options, index) => {
    if (visible[index]) failures.push(...assessVisible(trace, visible[index], options))
  })
  for (const [a, b] of plan.replacements ?? [])
    if (visible[a] && visible[b]) failures.push(...assessReplacement(trace, visible[a], visible[b]))
  const plannedCapture = plan.capture ?? []
  if (plan.capture && captures.length !== plannedCapture.length)
    failures.push(`expected ${plannedCapture.length} capture documents, saw ${captures.length}`)
  plannedCapture.forEach((options, index) => {
    if (captures[index]) failures.push(...assessCapture(trace, captures[index], options))
  })
  if (plan.allVisibleSelected !== false)
    for (const document of visible.slice(plannedVisible.length)) failures.push(...assessVisible(trace, document))
  return {
    ok: failures.length === 0,
    failures,
    prePublication: visible.map((document) => ({ session: document.session, channels: prePublication(trace, document).map((event) => event.channel) })),
    documents: documents.map(({ session, sender, role, start, end, destroyed }) => ({ session, sender, role, start, end, destroyed }))
  }
}
