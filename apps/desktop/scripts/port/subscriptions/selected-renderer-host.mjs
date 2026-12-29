import assert from 'node:assert/strict'
import * as Effect from 'effect/Effect'
import * as Logger from 'effect/Logger'
import * as Queue from 'effect/Queue'
import * as AtomRegistry from 'effect/reactivity/AtomRegistry'
import * as Stream from 'effect/Stream'
import { renderer, retained, rule } from './harness.mjs'

export const projectionModule = '@renderer/runtime/SubscriptionProjection.atoms'
export const capabilitiesModule = '@renderer/composition/SubscriptionCapabilitiesProvider'
export const capabilitiesSource = `${renderer}composition/SubscriptionCapabilitiesProvider.tsx`
const projectionSource = `${renderer}runtime/SubscriptionProjection.atoms.ts`
const token = {
  document: 'fixture-document',
  client: '1',
  generation: 1,
  family: 'subscriptions',
  serial: 1
}
const epoch = 'fixture-epoch'
const unwrapArrays = (value) => (Array.isArray(value) ? value[1].map(unwrapArrays) : value)

const dialogCommandOrder = {
  page: {
    create:
      'downloadType downloadQuality downloadContainer url keywords tags onlyDownloadLatest autoDownload downloadDirectory namingTemplate categories enabled checkIntervalMs',
    update:
      'downloadType downloadQuality downloadContainer sourceUrl feedUrl platform keywords tags onlyDownloadLatest autoDownload enabled downloadDirectory namingTemplate categories checkIntervalMs'
  },
  download: {
    create:
      'url keywords tags onlyDownloadLatest autoDownload downloadDirectory categories downloadType downloadQuality downloadContainer namingTemplate enabled checkIntervalMs'
  }
}

function dialogExpectation(baseline) {
  const expected = structuredClone(baseline)
  for (const [, fields] of expected[1]) {
    const traceField = fields.find(([key]) => key === 'trace')
    if (!traceField) {
      continue
    }
    const parent = fields.find(([key]) => key === 'parent')[1]
    const [, trace] = unwrapArrays(traceField[1])
    for (const [, entry] of trace) {
      const order = dialogCommandOrder[parent][entry[0]]
      if (!order) {
        continue
      }
      const [, fields] = entry.at(-1)
      const names = order.split(' ')
      assert.deepEqual(new Set(names), new Set(fields.map(([key]) => key)))
      entry.at(-1)[1] = names.map((name) => fields.find(([key]) => key === name))
    }
    traceField[1] = retained(['array', trace])
  }
  return expected
}

export function selectedProjection(
  load,
  store,
  commands,
  { observe = () => {}, log = () => {} } = {}
) {
  const registry = AtomRegistry.make()
  const { makeSubscriptionAtoms, makeSubscriptionSession, subscriptionState } = load(
    `${renderer}runtime/Subscription.atoms.ts`
  )
  const projection = load(projectionSource)
  const atoms = makeSubscriptionAtoms()
  const state = subscriptionState({ registry, atoms })
  const changes = Effect.runSync(Queue.unbounded())
  let sequence = 0
  const logger = Logger.layer([Logger.make(({ message }) => log(...message))])
  const invoke = (effect) => Effect.runPromise(effect.pipe(Effect.provide(logger)))

  const complete = (name, ...args) =>
    Effect.tryPromise({ try: () => commands[name](...args), catch: (error) => error }).pipe(
      Effect.match({
        onSuccess: (value) => ({ cuts: [], exit: { _tag: 'Success', value } }),
        onFailure: (error) => ({ cuts: [], exit: { _tag: 'Failure', error } })
      })
    )
  const session = makeSubscriptionSession({
    state,
    client: {
      changes: Stream.fromQueue(changes).pipe(Stream.ensuring(Effect.sync(() => observe('close')))),
      list: () => complete('list'),
      resolve: (url) => complete('resolve', url),
      update: ({ id, updates }) => complete('update', id, updates),
      create: ({ payload }) => complete('create', payload),
      remove: ({ id }) => complete('remove', id),
      refresh: ({ id }) => complete('refresh', id),
      queueItem: ({ id, itemId }) => complete('queueItem', id, itemId)
    },
    delivery: {
      applied: (cut) => observe('applied', cut),
      end: (cut) => observe('end', cut),
      awaitCuts: () => Effect.void
    },
    downloads: { token: Effect.succeed(token) }
  })
  const unbind = projection.bindSubscriptionProjection({
    atoms,
    invoke,
    registry,
    session,
    state,
    store
  })
  return {
    load: () => invoke(session.load()),
    register: () => Queue.offerUnsafe(changes, { _tag: 'Registered', token, epoch }),
    publish: (value) =>
      Queue.offerUnsafe(changes, {
        _tag: 'Observation',
        token,
        epoch,
        value,
        sequence: ++sequence
      }),
    close: async (beforeShutdown = () => {}) => {
      try {
        await invoke(session.close())
        unbind()
        registry.dispose()
        beforeShutdown()
      } finally {
        Effect.runSync(Queue.shutdown(changes))
      }
    },
    projection
  }
}

// D7 adds the account read after URL validation and the corresponding private
// queue field. These fixtures deliberately exercise unknown category prefixes.
// Keep every previous read, argument, key order and Promise turn in the oracle.
const fixtureAccount = 'https://fixture.invalid/page'
const fieldValue = (object, key) => object[1].find(([name]) => name === key)[1]
function pinProfileSource(event, site, account, post = {}) {
  const [kind, payload] = event[1]
  const field = ['sourceContext', retained({ version: 1, site, account, ...post })]
  if (kind === 'social-enqueue') {
    const request = payload[0] === 'array' ? payload[1][0] : payload
    request[1].push(field)
  } else {
    assert.equal(kind, 'add')
    fieldValue(fieldValue(payload, 'input'), 'options')[1].unshift(field)
  }
}

function profileExpectation(baseline) {
  const expected = structuredClone(baseline)
  const events = fieldValue(expected, 'trace')[1].filter(([, [name]]) =>
    ['add', 'social-enqueue'].includes(name)
  )
  assert.equal(events.length, 4)
  pinProfileSource(events[0], 'x', fixtureAccount, { listing: 'tweets', post: 'post' })
  pinProfileSource(events[1], 'tiktok', fixtureAccount)
  pinProfileSource(events[2], 'threads', fixtureAccount)
  pinProfileSource(events[3], 'snapchat', fixtureAccount)
  // A scheduled check says that nobody asked for the item, so the queue renews no attempts.
  const instagram = fieldValue(expected, 'trace')[1].filter(
    ([, [name]]) => name === 'instagram-enqueue'
  )
  assert(instagram.length > 0)
  for (const [, [, request]] of instagram) {
    request[1].push(['automatic', retained(true)])
  }
  return expected
}

function expandedProfileExpectation(baseline) {
  const expected = structuredClone(baseline)
  let added = 0
  for (const row of expected[1]) {
    const fields = Object.fromEntries(row[1])
    if (fields.url !== 'post' || !['x', 'threads'].includes(fields.platform)) {
      continue
    }
    // This observer retained the trace before retaining the entire row.
    const trace = unwrapArrays(fields.trace)
    const event = trace[1].at(-1)
    assert.equal(event[1][0], fields.platform === 'x' ? 'social-enqueue' : 'add')
    pinProfileSource(event, fields.platform, fields.url)
    fields.trace[1] = retained(trace)[1]
    added++
  }
  assert.equal(added, 40)
  return expected
}

function admissionReadsExpectation(name, baseline) {
  const expected = structuredClone(baseline)
  let added = 0
  for (const row of expected[1]) {
    const fields = Object.fromEntries(row[1])
    if (!['x', 'tiktok', 'threads', 'snapchat'].includes(fields.platform)) {
      continue
    }
    if (name !== 'selection-order' && fields.operation !== 'enqueue') {
      continue
    }
    for (const field of ['immediate', 'completedTrace', 'reads']) {
      if (!fields[field]) {
        continue
      }
      const entries = fields[field][1]
      for (let i = entries.length - 1; i >= 0; i--) {
        const [, [kind, receiver, method]] = entries[i]
        const social = kind === 'social-enqueue'
        const queue = kind === 'read' && receiver === 'queue' && method === 'setMaxPerGroup'
        if (!(social || queue)) {
          continue
        }
        const at = social ? i - 1 : i
        assert.deepEqual(entries[at - 1], retained(['read', 'item', 'url']))
        entries.splice(at, 0, retained(['read', 'subscription', 'sourceUrl']))
        added++
      }
    }
    if (fields.completedTrace) {
      for (const entry of fields.completedTrace[1]) {
        if (entry[1][0] === 'add') {
          pinProfileSource(entry, fields.platform, fixtureAccount)
        }
      }
    }
  }
  assert.equal(added, { 'access-prefix': 8, 'access-completion': 24, 'selection-order': 12 }[name])
  return expected
}

// The badge of a feed card used to say "queued" for every queued item, even when its download had
// failed. It now names the status that the tooltip already had, and an item whose download record
// is gone counts as not queued. The card also has a Download button that names the same state, and
// its right-click actions are repeated behind a second button. The rest keeps its recorded text.
function feedCardExpectation(baseline) {
  const items = 'subscriptions.items'
  const pending = `${items}.status.queued${items}.tooltip.downloadPending`
  const gone = `${items}.status.notQueued${items}.tooltip.notQueued`
  const actions = ['queue', 'open', 'copyUrl'].map((name) => `${items}.actions.${name}`).join('')
  const card = new RegExp(`(${items}.status.([a-zA-Z]+?))(${items}.tooltip.*?)${actions}`, 'g')
  const buttonLabels = {
    completed: `${items}.actions.inLibrary`,
    notQueued: `${items}.actions.download`
  }
  // Dates follow the app language since 2026-12-25.
  const localDate = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' })
  const expected = structuredClone(baseline)
  let changed = 0
  for (const row of expected[1]) {
    const fields = Object.fromEntries(row[1])
    const answeredWithoutRecord = ['null', 'error'].includes(fields.outcome)
    const texts = row[1].filter(([key]) =>
      ['afterWindowCleanup', 'afterCleanup', 'live', 'afterRemount'].includes(key)
    )
    if (fields.back) {
      texts.push(fields.back[1].find(([key]) => key === 'text'))
    }
    for (const entry of texts) {
      const before = entry[1]
      entry[1] = before
        .replaceAll('1970-01-01 00:00', localDate.format(0))
        .replaceAll(
          /subscriptions\.items\.status\.queued(subscriptions\.items\.tooltip\.downloadStatus:(subscriptions\.items\.status\.(?:completed|downloading)))/g,
          '$2$1'
        )
      if (answeredWithoutRecord) {
        // The first answers arrive while only the last card is in the window.
        const from = entry[0] === 'afterWindowCleanup' ? entry[1].lastIndexOf(pending) : 0
        entry[1] = entry[1].slice(0, from) + entry[1].slice(from).replaceAll(pending, gone)
      }
      entry[1] = entry[1].replaceAll(
        card,
        (_match, badge, status, rest) =>
          `${badge}${rest}${buttonLabels[status] ?? badge}${actions}${actions}`
      )
      changed += entry[1] === before ? 0 : 1
    }
  }
  assert.equal(changed, 10)
  return expected
}

// Project the digest-checked legacy expectation across the explicit ownership
// changes. The candidate trace is compared in full, including every new marker.
const mcpSubscriptionDescriptions = {
  create_subscription:
    'Validate a feed then save a subscription. categories selects what to follow of a profile and checkIntervalMs how often to check it. autoDownload defaults false; enable it explicitly for automatic downloads.',
  update_subscription:
    'Patch a subscription, also its categories and checkIntervalMs; omitted preferences are retained and changed URLs are fetched before saving.',
  list_subscription_items:
    'Read paginated feed entries and download status, newest first, for one subscription, or without subscriptionId for all subscriptions together. In that list each entry has subscriptionId and subscriptionTitle; follow nextOffset. Pass subscriptionId and the id of an entry as itemId to queue_subscription_item.'
}
const mcpSubscriptionProperties = [
  [
    'categories',
    {
      description:
        'Only for a followed profile: the parts to follow. Instagram offers posts, reels, stories, highlights and tagged; TikTok posts and stories; Snapchat stories and spotlight; X posts-with-media and media; Threads media; Reddit posts for a community and submitted for a user; PimpBunny videos. test_subscription returns those of a URL as resolved.availableCategories, get_subscription the ones a saved subscription follows. Other names are refused. Omitted on create, or when an update moves the subscription to another site, all are followed; at least one is needed.',
      maxItems: 16,
      type: 'array',
      items: { type: 'string', pattern: '^[a-z][a-z-]*$' }
    }
  ],
  [
    'checkIntervalMs',
    {
      description:
        'Time between automatic checks in milliseconds, from 1800000 (30 minutes) to 604800000 (7 days). null returns to the default interval.',
      anyOf: [{ type: 'integer', minimum: 1_800_000, maximum: 604_800_000 }, { type: 'null' }]
    }
  ]
]

/** One page with the entry of each of the 23 subscriptions that the observer's host lists. */
function mcpAllItems() {
  const items = Array.from({ length: 23 }, (_, index) => {
    const { items: entries, title } = rule()
    return { ...entries[0], subscriptionId: `sub-${index}`, subscriptionTitle: title }
  })
  return retained({ items, total: items.length, nextOffset: null })
}

/**
 * The create and update tools gained two preferences, and list_subscription_items reads all
 * subscriptions when none is named; every other observation stays frozen.
 */
function mcpExpectation(baseline) {
  const expected = structuredClone(baseline)
  const field = (value, key) => value[1].find(([name]) => name === key)
  for (const definition of field(expected, 'definitions')[1][1]) {
    const name = field(definition, 'name')[1]
    const description = mcpSubscriptionDescriptions[name]
    if (!description) {
      continue
    }
    field(definition, 'description')[1] = description
    const inputSchema = field(definition, 'inputSchema')[1]
    if (name === 'list_subscription_items') {
      const required = field(inputSchema, 'required')
      assert.deepEqual(required[1], retained(['subscriptionId']))
      inputSchema[1].splice(inputSchema[1].indexOf(required), 1)
      continue
    }
    const properties = field(inputSchema, 'properties')[1][1]
    const position = properties.findIndex(([property]) => property === 'downloadContainer') + 1
    const added = mcpSubscriptionProperties.map(([property, schema]) => [
      property,
      retained(schema)
    ])
    properties.splice(position, 0, ...added)
  }
  // Only the call without arguments changed. The one with unknown keys is still refused.
  const calls = field(expected, 'rows')[1][1].filter(
    (row) =>
      field(row, 'tool')?.[1] === 'list_subscription_items' &&
      field(row, 'input')[1][1].length === 0
  )
  assert.equal(calls.length, 1)
  const outcome = field(calls[0], 'error')
  outcome.splice(0, 2, 'value', mcpAllItems())
  return expected
}

/**
 * list_subscription_items adds nextOffset to the host's page, which takes one more Promise turn,
 * and no longer names a missing subscriptionId next to the unknown key.
 */
function mcpItemsCallExpectation(baseline) {
  const expected = structuredClone(baseline)
  const rows = Object.fromEntries(
    expected[1]
      .filter((row) => row[1].some(([, value]) => value === 'list_subscription_items'))
      .map((row) => [fieldValue(row, 'mode'), row])
  )
  // The entry of the clock is [outcome, turn, value], with a value retained twice.
  const settled = (mode) => fieldValue(rows[mode], 'clock')[1][1][1]
  for (const mode of ['success', 'host-failure']) {
    assert.deepEqual(settled(mode)[1], retained(4))
    settled(mode)[1] = retained(5)
  }
  settled('success')[2][1][1][1].push(retained(['nextOffset', null]))

  const [, name, message] = settled('invalid')[2][1]
  const [missing, ...issues] = JSON.parse(message)
  assert.deepEqual(missing.path, ['subscriptionId'])
  const shorter = JSON.stringify(issues, null, 2)
  settled('invalid')[2] = retained([
    'error',
    name,
    shorter,
    Object.entries({ name, message: shorter })
  ])
  const error = fieldValue(rows.invalid, 'error')
  error[1].find(([key]) => key === 'message')[1] = shorter
  return expected
}

/** list_subscription_items without a subscriptionId answers now, so its error is gone. */
function mcpErrorsExpectation(baseline) {
  const expected = structuredClone(baseline)
  const mcp = expected[1].find((row) =>
    row[1].some(([key, value]) => key === 'case' && value === 'mcp')
  )
  const errors = fieldValue(mcp, 'errors')[1]
  const refused = errors.findIndex((error) => {
    const message = fieldValue(error, 'message')
    if (!message.startsWith('[')) {
      return false
    }
    // queue_subscription_item still needs the field, but it names itemId as well.
    const issues = JSON.parse(message)
    return issues.length === 1 && issues[0].path[0] === 'subscriptionId'
  })
  assert(refused >= 0)
  errors.splice(refused, 1)
  return expected
}

// One list is read at a time: a change during a read starts the next one when the first has been sent.
function publicationExpectation(baseline) {
  const [subscribed, first, second] = baseline.pending[1]
  const [, , , newest, older, ...rest] = baseline.complete[1]
  return {
    ...baseline,
    pending: ['array', [subscribed, first]],
    complete: ['array', [subscribed, first, older, second, newest, ...rest]]
  }
}

export function cutoverExpectation(name, baseline) {
  if (name === 'publication') {
    return publicationExpectation(baseline)
  }
  if (name === 'native-errors') {
    return mcpErrorsExpectation(baseline)
  }
  if (name === 'audit2-mcp') {
    return mcpItemsCallExpectation(baseline)
  }
  if (name === 'mcp') {
    return mcpExpectation(baseline)
  }
  if (name === 'profile') {
    return profileExpectation(baseline)
  }
  if (name === 'profile-expanded') {
    return expandedProfileExpectation(baseline)
  }
  if (['access-prefix', 'access-completion', 'selection-order'].includes(name)) {
    return admissionReadsExpectation(name, baseline)
  }
  if (name === 'dialog-parents') {
    return dialogExpectation(baseline)
  }
  if (name === 'renderer-react-cache') {
    return feedCardExpectation(baseline)
  }
  if (name === 'renderer-startup') {
    const [layout, _on, page, timer, _event, firstPoll, nextPoll, _off, clear] = baseline[1]
    // The page skips polls while the window is hidden and loads when it shows again.
    const mount = [layout, page, timer, retained(['document on', 'visibilitychange'])]
    const release = [clear, retained(['document off', 'visibilitychange'])]
    return {
      ordinary: ['array', [...mount, firstPoll, nextPoll, ...release]],
      developmentReplay: [
        'array',
        [...mount, ...release, ...mount, firstPoll, nextPoll, ...release]
      ]
    }
  }
  if (name !== 'renderer-react') {
    return baseline
  }

  const expected = structuredClone(baseline)
  const fields = (label) => expected[1].find(([, entries]) => entries[0][1] === label)[1]
  for (const [row, previous] of [
    ['strict-mount', 'subscriptionListeners'],
    ['failed-initial', 'listeners'],
    ['cleanup-pending', 'listeners'],
    ['remount', 'listeners']
  ]) {
    const old = fields(row).find(([key]) => key === previous)
    old.splice(0, 2, 'legacySubscriptionListeners', retained(0))
  }
  const mountCalls = fields('strict-mount').find(([name]) => name === 'calls')[1]
  const developmentMountReads = unwrapArrays(mountCalls)
  fields('strict-mount').splice(2, 0, ['layoutReads', retained(2)])
  fields('remount').splice(
    2,
    0,
    ['mountReads', retained(developmentMountReads)],
    ['layoutReads', retained(2)]
  )

  const traceField = fields('final-trace').find(([key]) => key === 'trace')
  // The outer retained value contains the inner retained trace.
  const [, oldTrace] = unwrapArrays(traceField[1])
  const chrome = (entry, action) =>
    entry[1][0] === action && entry[1][1] !== 'subscriptions:updated'
  const subscribe = oldTrace.filter((entry) => chrome(entry, 'on')).slice(0, 8)
  const unsubscribe = oldTrace.filter((entry) => chrome(entry, 'off')).slice(0, 8)
  // Since 2026-12-26 a video window can ask the main window for a transcript.
  const showTranscript = 'videos:show-transcript'
  subscribe.splice(2, 0, retained(['on', showTranscript]))
  unsubscribe.splice(2, 0, retained(['off', showTranscript, true]))
  const replay = [...subscribe, ...unsubscribe, ...subscribe]
  const [list] = oldTrace
  const failures = oldTrace
    .filter(([, parts]) => parts[0] === 'error')
    .slice(0, developmentMountReads.length)
  const views = oldTrace.filter(([, parts]) => parts[0] === 'view')
  const firstView = oldTrace.indexOf(views[0])
  const pendingView = oldTrace.indexOf(views.at(-2))
  const retainedBehavior = oldTrace
    .slice(firstView + 1, pendingView)
    .filter(([, parts]) => parts[0] !== 'on' && parts[0] !== 'off')
  const cut = (action, through) => retained(['changes', action, { token, epoch, through }])
  const empty = views.at(-1)
  traceField[1] = retained([
    'array',
    [
      ...replay,
      cut('applied', 0),
      ...developmentMountReads.map(() => list),
      ...failures,
      views[0],
      cut('applied', 1),
      ...retainedBehavior,
      ...unsubscribe,
      views.at(-2),
      list,
      ...subscribe,
      list,
      ...unsubscribe,
      list,
      ...subscribe,
      list,
      empty,
      ...unsubscribe,
      cut('end', 0),
      retained(['changes', 'close']),
      empty
    ]
  ])
  return expected
}
