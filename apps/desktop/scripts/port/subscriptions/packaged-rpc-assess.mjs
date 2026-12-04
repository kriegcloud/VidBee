import {
  assessReplacement,
  documentsOf,
  rpcChannels,
  sameToken
} from '../../../../../scripts/desktop-foundation/binding-trace.mjs'

const rpcValueIs = (field, expected) => field?._tag === 'RpcValue' && field.value === expected
const subscription = 'Subscriptions.'
const selected = [
  'List',
  'Resolve',
  'Create',
  'Update',
  'QueueItem',
  'Refresh',
  'Remove',
  'Changes'
]
const both = ['Create', 'QueueItem', 'Refresh', 'Remove']
const list = 'Subscriptions.List'
const stages = {
  'first-boot': [list],
  'first-page': [list],
  add: ['Files.SelectDirectory', 'Subscriptions.Resolve', 'Subscriptions.Create'],
  disable: ['Subscriptions.Update', 'Subscriptions.Refresh'],
  queue: ['Subscriptions.QueueItem'],
  home: [],
  profile: ['Files.SelectDirectory', 'Subscriptions.Resolve'],
  'second-boot': [list],
  'second-page': [list],
  refresh: ['Subscriptions.Refresh'],
  remove: ['Subscriptions.Remove'],
  done: []
}
const periodicStages = ['first-page', 'add', 'disable', 'queue', 'second-page', 'refresh', 'remove']

/** Assess one complete, marker-delimited trace from the visible production UI. */
export function assessSubscriptionJourney(trace, fixture) {
  const failures = []
  const require = (condition, message) => {
    if (!condition) {
      failures.push(message)
    }
  }
  const marks = trace.filter((event) => event.kind === 'mark')
  require(marks.map((event) => event.name).join(',') ===
    Object.keys(stages).join(','), 'Expected one ordered marker for each visible journey stage')
  const documents = documentsOf(trace)
  require(documents.length === 2, 'Expected exactly two visible documents')
  if (documents.length !== 2 || failures.length) {
    return failures
  }
  const [first, second] = documents
  require(documents.every(
    (doc) => doc.url?.startsWith('vidbee://renderer/index.html') && doc.role === 'visible'
  ), 'Unexpected renderer document')
  require(first.session !== second.session &&
    second.navigated > first.start &&
    first.end === second.navigated, 'Missing cross-document reload with a fresh session')
  failures.push(...assessReplacement(trace, first, second))
  require(!trace.some(
    (event) =>
      event.kind === 'observer-error' || event.kind === 'gone' || event.kind === 'connect-refused'
  ), 'Recorder or renderer failed')
  const request = (event) =>
    event.kind === 'send' && event.channel === rpcChannels.message && event.frame?.tag === 'Request'
  const selectedRequest = (event) =>
    request(event) &&
    (event.frame.procedure?.startsWith(subscription) || event.frame.procedure === 'Downloads.Watch')
  for (const event of trace.filter(selectedRequest)) {
    require(documents.some(
      (doc) =>
        event.sender === doc.sender &&
        event.frame.session === doc.session &&
        event.seq > doc.start &&
        event.seq < (doc.end ?? marks.at(-1).seq)
    ), 'Selected request outside either measured visible document')
  }
  const selectedLegacy = (channel) =>
    selected.some((tag) => channel === `subscriptions.${tag[0].toLowerCase()}${tag.slice(1)}`)
  require(!trace.some(
    (event) => event.kind === 'invoke' && selectedLegacy(event.channel)
  ), 'Selected operation fell back to a legacy subscription invoke')

  const registrations = []
  const secondBoot = marks.find(({ name }) => name === 'second-boot').seq
  for (const doc of documents) {
    const start = doc === first ? marks[0].seq : secondBoot
    const end = doc.end ?? marks.at(-1).seq
    const scoped = trace.filter((event) => event.seq > start && event.seq < end)
    const own = scoped.filter(
      (event) =>
        request(event) && event.sender === doc.sender && event.frame.session === doc.session
    )
    const delivered = scoped.filter(
      (event) =>
        event.kind === 'deliver' &&
        event.target === doc.sender &&
        event.channel === rpcChannels.message &&
        event.frame?.session === doc.session
    )
    const replyTo = (sent, reply) =>
      reply.frame.client === sent.frame.client &&
      reply.frame.requestId === sent.frame.id &&
      reply.seq > sent.seq
    const registration = (procedure, family) => {
      const streams = own.filter((event) => event.frame.procedure === procedure)
      require(streams.length === 1, `${doc.session}: expected exactly one ${procedure}`)
      if (streams.length !== 1) {
        return undefined
      }
      const [sent] = streams
      const messages = delivered.filter(
        (event) => replyTo(sent, event) && event.frame.values?.length
      )
      const [firstChunk] = messages
      const values = messages.flatMap((event) => event.frame.values)
      const token = values[0]?.token
      require(firstChunk?.frame.tag === 'Chunk' &&
        firstChunk.frame.values.length === 1 &&
        values[0]?.tag === 'Registered' &&
        values.filter((entry) => entry.tag === 'Registered').length === 1 &&
        token?.family === family &&
        token.document === doc.session &&
        token.client === String(sent.frame.client) &&
        Number.isSafeInteger(token.generation) &&
        Number.isSafeInteger(
          token.serial
        ), `${doc.session}: invalid or missing ${procedure} Registered`)
      return { sent, seq: firstChunk?.seq, token, epoch: values[0]?.epoch, messages }
    }
    const changes = registration('Subscriptions.Changes', 'subscriptions')
    const downloads = registration('Downloads.Watch', 'downloads')
    registrations.push({ changes, downloads })
    if (changes && downloads) {
      require(changes.token?.document === downloads.token?.document &&
        changes.token?.client === downloads.token?.client &&
        changes.token?.generation ===
          downloads.token
            ?.generation, `${doc.session}: Changes and Downloads.Watch have different owners`)
      for (const event of changes.messages.slice(1)) {
        require(event.frame.values.length === 1 &&
          event.frame.values.every(
            (value) =>
              value.tag === 'Observation' &&
              sameToken(value.token, changes.token) &&
              Array.isArray(value.rows)
          ), `${doc.session}: invalid Changes observation or token`)
      }
    }

    for (const event of scoped) {
      if (event.kind === 'invoke' && event.sender === doc.sender) {
        require(event.channel !==
          'fs.selectDirectory', `${doc.session}: directory picker used its legacy invoke`)
      }
    }
    require(scoped.some(
      (event) =>
        event.kind === 'invoke' &&
        event.sender === doc.sender &&
        event.channel === 'download.getActiveDownloads'
    ), `${doc.session}: retained legacy active-download invoke missing`)
    require(!own.some(
      (event) => event.frame.procedure === 'Downloads.GetActiveDownloads'
    ), `${doc.session}: retained active-download invoke was duplicated over RPC`)

    for (const event of own.filter((entry) => entry.frame.procedure?.startsWith(subscription))) {
      const tag = event.frame.procedure.slice(subscription.length)
      const payload = event.frame.subscription
      if (tag === 'Changes') {
        continue
      }
      if (tag === 'List') {
        require(event.seq > changes?.seq &&
          event.frame.client === changes.sent.frame.client &&
          sameToken(
            payload?.token,
            changes.token
          ), `${doc.session}: List did not wait for/use its Changes token`)
      } else if (tag === 'Update' || both.includes(tag)) {
        require(event.seq > changes?.seq &&
          event.frame.client === changes.sent.frame.client &&
          sameToken(
            payload?.subscriptions,
            changes.token
          ), `${doc.session}: ${tag} used the wrong subscriptions token`)
        if (both.includes(tag)) {
          require(event.seq > downloads?.seq &&
            event.frame.client === downloads.sent.frame.client &&
            sameToken(
              payload?.downloads,
              downloads.token
            ), `${doc.session}: ${tag} used the wrong downloads token`)
        } else {
          require(payload?.downloads ===
            undefined, `${doc.session}: Update carried an extra downloads token`)
        }
      }
      const replies = delivered.filter(
        (reply) => replyTo(event, reply) && reply.frame.tag === 'Exit'
      )
      require(replies.length === 1 &&
        replies[0].frame.exit === 'Success' &&
        replies[0].frame.completion?.exit === 'Success' &&
        (!['QueueItem', 'Remove'].includes(tag) ||
          replies[0].frame.completion?.result ===
            true), `${doc.session}: ${tag} has no unique successful operation completion`)
    }

    for (const [index, mark] of marks.entries()) {
      if (mark.seq < start || mark.seq >= (doc === first ? secondBoot : end)) {
        continue
      }
      const until = marks[index + 1]?.seq ?? end
      const stageRequests = own.filter(
        (event) =>
          event.seq > mark.seq &&
          event.seq < until &&
          ((event.frame.procedure?.startsWith(subscription) &&
            event.frame.procedure !== 'Subscriptions.Changes') ||
            event.frame.procedure === 'Files.SelectDirectory')
      )
      const expected = stages[mark.name]
      const isPage = mark.name.endsWith('-page')
      const canPoll = periodicStages.includes(mark.name)
      const work = canPoll
        ? stageRequests.filter((event) => event.frame.procedure !== list)
        : stageRequests
      const ops = canPoll ? expected.filter((tag) => tag !== list) : expected
      require(work
        .map((event) => event.frame.procedure)
        .sort()
        .join(',') ===
        [...ops]
          .sort()
          .join(
            ','
          ), `${mark.name}: expected ${ops.join(', ')}; saw ${work.map((event) => event.frame.procedure).join(', ')}`)
      if (isPage) {
        const mounted = stageRequests.find((event) => event.frame.procedure === list)
        require(mounted && mounted.at - mark.at < 4000, `${mark.name}: missing immediate page List`)
      }
      for (const event of work) {
        const payload = event.frame.subscription
        switch (event.frame.procedure) {
          case 'Subscriptions.Resolve':
            require(payload?.url ===
              (mark.name === 'profile'
                ? fixture.profileUrl
                : fixture.feedUrl), `${mark.name}: wrong Resolve URL`)
            break
          case 'Subscriptions.Create':
            require(payload?.url === fixture.feedUrl &&
              rpcValueIs(
                payload.autoDownload,
                false
              ), 'Create did not use the synthetic feed with manual queueing')
            break
          case 'Subscriptions.Update':
            require(payload?.id === fixture.id &&
              rpcValueIs(payload.enabled, false), 'Update did not disable the synthetic feed')
            break
          case 'Subscriptions.QueueItem':
            require(payload?.id === fixture.id &&
              payload.itemId ===
                fixture.itemId, 'QueueItem did not target the visible synthetic item')
            break
          case 'Subscriptions.Refresh':
            require(rpcValueIs(
              payload?.id,
              fixture.id
            ), `${mark.name}: operation targeted the wrong feed`)
            break
          case 'Subscriptions.Remove':
            require(payload?.id === fixture.id, `${mark.name}: operation targeted the wrong feed`)
            break
          default:
            break
        }
      }
    }

    const page = marks.find(
      (event) => event.name === (doc === first ? 'first-page' : 'second-page')
    )
    const leaves = marks.find((event) => event.name === (doc === first ? 'home' : 'done'))
    const pageReads = own.filter(
      (event) => event.frame.procedure === list && event.seq > page.seq && event.seq < leaves.seq
    )
    require(pageReads.length >= 2, `${doc.session}: missing periodic page List`)
    const clocks = doc === first ? fixture.firstPoll : fixture.secondPoll
    require(clocks?.length === 1, `${doc.session}: expected one five-second page timer`)
    const clock = clocks?.[0]
    if (clock) {
      const ticks = clock.ticks.filter((tick) => tick <= leaves.at)
      require(clock.delay === 5000 &&
        clock.start >= page.at &&
        clock.start <= leaves.at, `${doc.session}: invalid page polling interval`)
      require(pageReads.length ===
        ticks.length + 1, `${doc.session}: missing or duplicate List for page tick`)
      for (const [index, tick] of ticks.entries()) {
        require(tick >=
          clock.start +
            (index + 1) * 5000 -
            500, `${doc.session}: page timer ahead of its five-second schedule`)
        const read = pageReads[index + 1]
        require(read &&
          read.at >= tick &&
          (ticks[index + 1] === undefined ||
            read.at < ticks[index + 1]), `${doc.session}: poll List outside its renderer tick`)
      }
      require(pageReads[0] &&
        (ticks.length === 0 ||
          pageReads[0].at < ticks[0]), `${doc.session}: missing independent page mount List`)
    }
  }

  const stage = (name) => marks.find((event) => event.name === name).seq
  const evidence = (index, after, before, predicate, label) => {
    const { changes } = registrations[index]
    const observation = changes?.messages.find(
      (event) =>
        event.seq > stage(after) &&
        event.seq < stage(before) &&
        event.frame.values.some((value) => value.tag === 'Observation' && predicate(value.rows))
    )
    require(observation, `Missing Changes observation for ${label}`)
    const oldDelivery = trace.find(
      (event) =>
        event.kind === 'deliver' &&
        event.channel === 'subscriptions:updated' &&
        event.target === documents[index].sender &&
        event.seq > stage(after) &&
        event.seq < stage(before) &&
        predicate(event.rows)
    )
    require(oldDelivery, `Missing coexisting legacy publication for ${label}`)
    if (observation && changes) {
      const ack = trace.some(
        (event) =>
          event.kind === 'send' &&
          event.channel === rpcChannels.message &&
          event.sender === documents[index].sender &&
          event.frame?.session === documents[index].session &&
          event.frame.tag === 'Ack' &&
          event.frame.client === changes.sent.frame.client &&
          event.frame.requestId === changes.sent.frame.id &&
          event.seq > observation.seq &&
          event.seq < stage(before)
      )
      require(ack, `Missing renderer Ack for ${label}`)
    }
    return observation
  }
  const contains =
    (title, linked = false) =>
    (rows) =>
      rows?.some(
        (row) =>
          row.id === fixture.id &&
          row.items.some(
            (item) => item.title === title && (!linked || typeof item.downloadId === 'string')
          )
      )
  evidence(0, 'add', 'disable', contains(fixture.firstItem), 'created feed')
  const linked = evidence(0, 'queue', 'home', contains(fixture.firstItem, true), 'linked download')
  const linkedId = linked?.frame.values[0].rows
    .find((row) => row.id === fixture.id)
    ?.items.find((item) => item.id === fixture.itemId)?.downloadId
  const { downloads } = registrations[0]
  const queued = downloads?.messages
    .filter((event) => event.seq > stage('queue') && event.seq < stage('home'))
    .flatMap((event) => event.frame.values)
    .find(
      (value) =>
        value.tag === 'Observation' &&
        value.queuedDownloadId &&
        value.queuedDownloadId === linkedId &&
        sameToken(value.token, downloads.token) &&
        value.epoch === downloads.epoch
    )
  require(queued, 'QueueItem link has no matching native Downloads.Watch admission')
  const call = trace.find(
    (event) => event.kind === 'send' && event.frame?.procedure === 'Subscriptions.QueueItem'
  )
  const reply =
    call &&
    trace.find(
      (event) =>
        event.kind === 'deliver' &&
        event.target === first.sender &&
        event.frame?.session === first.session &&
        event.frame.client === call.frame.client &&
        event.frame.requestId === call.frame.id &&
        event.frame.tag === 'Exit'
    )
  require(queued &&
    reply?.frame.completion?.cuts?.some(
      (cut) =>
        sameToken(cut.token, downloads.token) &&
        cut.epoch === downloads.epoch &&
        Number.isSafeInteger(cut.through) &&
        cut.through >= queued.sequence
    ), 'QueueItem completion omitted the matching download delivery cut')
  evidence(1, 'refresh', 'remove', contains(fixture.nextItem), 'refreshed revision after reload')
  evidence(1, 'remove', 'done', (rows) => Array.isArray(rows) && rows.length === 0, 'removed feed')
  return failures
}
