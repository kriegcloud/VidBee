import * as Result from 'effect/Result'
import * as RpcSchema from 'effect/rpc/RpcSchema'
import * as RpcSerialization from 'effect/rpc/RpcSerialization'
import * as S from 'effect/Schema'
import {
  baseInput,
  setup
} from '../../../../../packages/subscriptions-core-legacy/test/fixtures/store-scenario.ts'
import { invokeHarness, retained, rule, sourceLoader, transformer } from './harness.mjs'

const modelFile = 'apps/desktop/src/renderer/src/transport/census/Subscription.model.ts'
export async function observe(mutation) {
  const load = sourceLoader({ $transform: transformer(mutation) })
  const M = load(modelFile),
    census = load('apps/desktop/src/renderer/src/transport/census/Subscription.rpc.ts'),
    mounted = load('apps/desktop/src/shared/Desktop.rpc.ts')
  const rows = []
  // Boundary values come from a second VM. Rehome only data prototypes for the
  // codec realm; preserve every scalar, own key, order and undefined value.
  const rehome = load.inRealm(
    '(function copy(v){return Array.isArray(v)?Object.assign(Array(v.length),Object.fromEntries(Object.entries(v).map(([k,x])=>[k,copy(x)]))):v&&typeof v==="object"?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,copy(x)])):v})'
  )
  const { RpcObserved } = load('apps/desktop/src/renderer/src/transport/RpcObservation.model.ts')
  for (const directory of [undefined, null, '']) {
    const h = invokeHarness(mutation),
      raw = rule({
        downloadDirectory: directory,
        checkIntervalMs: -0,
        createdAt: -0,
        coverUrl: '123',
        lastError: undefined
      })
    h.api.update = async () => raw
    const result = await h.instance.update({}, 'sub', {})
    const typeAccepted = S.is(S.toType(M.DesktopLegacyMutation))(result)
    const encoded = S.decodeUnknownResult(M.DesktopLegacyMutation)(result)
    // A type-side predicate neither clones nor reconstructs projected fields.
    const validate = (value) => (S.is(S.toType(M.DesktopLegacyMutation))(value) ? value : undefined)
    const kept = validate(result)
    const narrowAccepted = S.is(S.toType(M.DesktopSubscription))(result)
    let roundtrip
    if (narrowAccepted) {
      const codec = RpcObserved(M.DesktopSubscription)
      roundtrip = S.decodeUnknownSync(codec)(
        JSON.parse(JSON.stringify(S.encodeSync(codec)(rehome(result))))
      )
    }
    rows.push({
      viewAccepted: S.is(S.toType(M.DesktopSubscriptionView))(result),
      narrowAccepted,
      roundtrip: retained(roundtrip),
      case: 'IR1-current-contract',
      directory: retained(directory),
      typeAccepted,
      identity: kept === result,
      encodedSideRejected: Result.isFailure(encoded),
      result: retained(result),
      trace: retained(h.trace)
    })
  }
  const sql = setup()
  try {
    const made = await sql.store.add({ ...baseInput, checkIntervalMs: -0 })
    await sql.store.replaceItems(made.id, [
      { id: 'i', url: 'url', title: 'Item', publishedAt: 0, thumbnail: 'thumb' }
    ])
    await sql.store.markItemQueued(made.id, 'i', 'task')
    const h = invokeHarness(mutation)
    h.api.update = (input) => sql.store.update(input.id, input)
    const result = await h.instance.update({}, made.id, { downloadDirectory: null })
    rows.push({
      case: 'IR1-committed-populated',
      result: retained(result),
      read: retained(await sql.store.get(made.id)),
      typeAccepted: S.is(S.toType(M.DesktopLegacyMutation))(result),
      encodedSideRejected: Result.isFailure(S.decodeUnknownResult(M.DesktopLegacyMutation)(result)),
      queries: sql.queries
    })
  } finally {
    sql.handle.close()
  }
  for (const [name, schema, base] of [
    ['create', M.CreateSubscription, { url: '' }],
    ['update', M.UpdateSubscription, {}]
  ]) {
    for (const field of Object.keys(schema.fields).filter((key) => key !== 'url')) {
      const value = rehome({ ...base, [field]: undefined })
      const encoded = S.encodeUnknownResult(schema)(value)
      if (Result.isFailure(encoded)) {
        rows.push({ case: 'authored-undefined', name, field, rejected: true })
      } else {
        const decoded = S.decodeUnknownSync(schema)(JSON.parse(JSON.stringify(encoded.success)))
        rows.push({
          case: 'authored-undefined',
          name,
          field,
          own: Object.hasOwn(decoded, field),
          value: retained(decoded)
        })
      }
    }
    const decoded = S.decodeUnknownSync(schema)(
      JSON.parse(JSON.stringify(S.encodeSync(schema)(rehome({ ...base, unknown: 'strip' }))))
    )
    rows.push({ case: 'unknown-authored-key', name, preserved: Object.hasOwn(decoded, 'unknown') })
  }
  for (const interval of [undefined, null, -0, 0, -1, Number.NaN]) {
    const result = S.encodeUnknownResult(M.UpdateSubscription)(
      rehome({ checkIntervalMs: interval })
    )
    rows.push({
      case: 'typed-interval',
      input: retained(interval),
      accepted: Result.isSuccess(result),
      roundtrip: Result.isSuccess(result)
        ? retained(
            S.decodeUnknownSync(M.UpdateSubscription)(JSON.parse(JSON.stringify(result.success)))
          )
        : undefined
    })
  }
  for (const values of [new Array(1), Object.assign(['x'], { extra: 1 }), ['x', undefined]]) {
    rows.push({
      case: 'dense-array',
      input: retained(Object.entries(values)),
      accepted: S.is(S.toType(M.UpdateSubscription))(rehome({ tags: values }))
    })
  }
  const token = {
    document: 'document',
    client: 'client',
    generation: 0,
    family: 'subscriptions',
    serial: 0
  }
  const downloadToken = { ...token, family: 'downloads' }
  const delivery = { subscriptions: token, downloads: downloadToken }
  const cut = { token, epoch: 'epoch', through: 1 }
  const input = {
    List: { token },
    Resolve: { url: '' },
    Create: { input: { url: '', enabled: false }, delivery },
    Update: {
      id: 'sub',
      updates: { downloadQuality: 'future-quality', checkIntervalMs: -0 },
      delivery: { subscriptions: token }
    },
    Remove: { id: 'sub', delivery },
    Refresh: { id: undefined, delivery },
    QueueItem: { id: 'sub', itemId: 'item', delivery },
    Changes: undefined
  }
  const h = invokeHarness(mutation)
  h.api.update = async () => rule({ createdAt: -0, checkIntervalMs: -0, coverUrl: '123' })
  const projected = await h.instance.update({}, 'sub', {})
  const success = {
    List: [projected],
    Resolve: {
      sourceUrl: 'source',
      feedUrl: 'feed',
      sourceKind: 'feed',
      platform: 'custom',
      availableCategories: []
    },
    Create: projected,
    Update: projected,
    Remove: true,
    Refresh: undefined,
    QueueItem: false
  }
  const { SubscriptionOperationError } = load(
    'apps/desktop/src/renderer/src/transport/census/Subscription.errors.ts'
  )
  const { DeliveryError } = load(
    'apps/desktop/src/renderer/src/transport/DocumentDelivery.errors.ts'
  )
  const codecCase = (name, position, declared, value) => {
    const schema = RpcSerialization.json.codecFor(declared)
    const encoded = S.encodeUnknownResult(schema)(value)
    if (Result.isFailure(encoded)) {
      rows.push({ case: 'declared-codec', name, position, accepted: false })
      return
    }
    const json = JSON.stringify(encoded.success)
    const decoded = S.decodeUnknownSync(schema)(json === undefined ? undefined : JSON.parse(json))
    rows.push({
      case: 'declared-codec',
      name,
      position,
      accepted: true,
      wire: retained(encoded.success),
      decoded: retained(decoded)
    })
  }
  for (const [name, rpc] of census.SubscriptionRpcs.requests) {
    const operation = name.split('.')[1]
    codecCase(name, 'payload', rpc.payloadSchema, rehome(input[operation]))
    rows.push({
      case: 'payload-refusal',
      name,
      rejected: Result.isFailure(S.decodeUnknownResult(rpc.payloadSchema)(Symbol('invalid')))
    })
    const stream = rpc.successSchema
    const error = SubscriptionOperationError.make({ operation, legacyMessage: 'owned message' })
    const outer = DeliveryError.make({ reason: 'NotRegistered', message: 'NotRegistered' })
    if (RpcSchema.isStreamSchema(stream)) {
      codecCase(
        name,
        'registered',
        stream.success,
        rehome({ _tag: 'Registered', token, epoch: 'epoch' })
      )
      codecCase(
        name,
        'observation',
        stream.success,
        rehome({ _tag: 'Observation', token, epoch: 'epoch', sequence: 1, value: [projected] })
      )
      codecCase(name, 'application-error', stream.error, error)
      codecCase(name, 'delivery-error', stream.error, outer)
    } else {
      codecCase(
        name,
        'success',
        rpc.successSchema,
        rehome({ exit: { _tag: 'Success', value: success[operation] }, cuts: [cut] })
      )
      codecCase(name, 'inner-failure', rpc.successSchema, {
        exit: { _tag: 'Failure', error },
        cuts: [cut]
      })
      codecCase(name, 'outer-error', rpc.errorSchema, outer)
    }
  }
  rows.push({ case: 'selected-model-exports', names: Object.keys(M) })
  const censusNames = Array.from(census.SubscriptionRpcs.requests.keys()).sort(),
    mountedNames = Array.from(mounted.DesktopRpcs.requests.keys()).sort()
  rows.push({
    case: 'current-mount-inventory',
    censusNames,
    mountedNames,
    subscriptionsMounted: censusNames.filter((name) => mountedNames.includes(name))
  })
  return rows
}
