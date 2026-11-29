import assert from 'node:assert/strict'
import fs from 'node:fs'
import * as Exit from 'effect/Exit'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Stream from 'effect/Stream'
import { transformSync } from 'esbuild'
import { deferred, Effect, lib, loader, mutation, turns } from './continuation-harness.mjs'
import { recordRejectionError, rememberOriginalError } from './fix1-errors.mjs'

const allBaCases = {
  'B/current-mounted-capability-evidence'(mutant) {
    const load = loader({}, mutant),
      mounted = load('apps/desktop/src/shared/Desktop.rpc.ts').DesktopRpcs
    const census = load('apps/desktop/src/renderer/src/transport/census/Downloads.rpc.ts')
    const mountedNames = [...mounted.requests.keys()],
      declared = Object.values(census)
        .filter((v) => v?.requests)
        .flatMap((g) => [...g.requests.keys()])
    const absent = declared.filter((name) => !mounted.requests.has(name))
    return {
      mounted: mountedNames,
      declared,
      absent,
      needs: {
        IR1: 'Mounted Downloads/Files/History native handlers and DownloadsFailure completion adapters',
        IR2: 'Mounted Downloads/History/capture token-family adapters',
        IR3: 'Native queue attachment and C/H composition using one SourceAdmission',
        IR4: 'Mounted Downloads completion/cut adapter and renderer action consuming it'
      },
      sourceEvidence: {
        serverUsesDesktop: fs
          .readFileSync('apps/desktop/src/main/FoundationServer.entry.ts', 'utf8')
          .includes('RpcServer.make(DesktopRpcs'),
        composition: fs
          .readFileSync('apps/desktop/src/main/legacy/foundation-runtime.ts', 'utf8')
          .match(/(?:SettingsLive|AppLive|WindowLive)\.pipe/g)
      }
    }
  },
  async 'B/original-failure-and-syntax'(mutant) {
    const load = loader({}, mutant),
      api = load(`${lib}OriginalFailure.errors.ts`),
      syntax = load(`${lib}legacy/JsonSyntax.compat.ts`).NativeJsonSyntaxCompatibility
    const original = Object.assign(rememberOriginalError(new Error('filesystem original')), {
        code: 'EIO'
      }),
      wrapped = api.originalFailure({
        original,
        operation: 'file',
        legacyMessage: original.message
      })
    assert.equal(
      api.unwrapOriginal(wrapped),
      original,
      'Canonical original carrier preserves identity'
    )
    const impostor = { original, cause: original, _tag: 'unrelated' }
    assert.equal(api.unwrapOriginal(impostor), impostor)
    const out = []
    for (const text of ['null', '0', 'false', '"s"', '{"own":null}', '{bad']) {
      const result = await Effect.runPromise(Effect.exit(syntax.parse(text)))
      out.push({
        text,
        exit: Exit.isSuccess(result)
          ? { value: result.value }
          : {
              failure: result.cause.reasons.map((reason) => ({
                tag: reason._tag,
                message: reason.error?.legacyMessage,
                original: reason.error?.original?.message
              }))
            }
      })
    }
    return {
      original: { name: original.name, code: original.code, message: original.message },
      identity: api.unwrapOriginal(wrapped) === original,
      impostorRetained: api.unwrapOriginal(impostor) === impostor,
      parsing: out
    }
  },
  async 'B/subscription-barrier-replacement'(mutant) {
    const trace = [],
      load = loader({}, mutant),
      { makeSubscriptions } = load('apps/desktop/src/main/ipc/DocumentSubscriptions.service.ts')
    return Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const owner = makeSubscriptions({
            identity: { document: 'd', client: 'c', generation: 1, epoch: 'e' },
            onTerminal: (_token, error) => trace.push(['terminal', error.reason])
          })
          const first = yield* owner.acquire(
            'downloads',
            (publish, own) => {
              own(() => trace.push(['release', 'first']))
              publish(load.inRealm('({id:"first"})'))
            },
            (value) => ({ value, bytes: 20 })
          )
          assert.equal(
            first.sequence,
            1,
            'Installation observation must precede registration acknowledgement'
          )
          const events = yield* Stream.runCollect(owner.watch(first).pipe(Stream.take(2)))
          trace.push(['first', Array.from(events)])
          const binding = yield* owner.bind([first.token])
          const second = yield* owner.acquire(
            'downloads',
            (publish, own) => {
              own(() => trace.push(['release', 'second']))
              publish(load.inRealm('({id:"second"})'))
            },
            (value) => ({ value, bytes: 20 })
          )
          for (const [label, token] of [
            ['old', first.token],
            ['foreign', { ...second.token, client: 'other' }],
            ['stale', { ...second.token, generation: 0 }],
            ['unknown', { ...second.token, serial: 900 }]
          ]) {
            const result = yield* Effect.exit(owner.requireActive(token))
            trace.push([label, Exit.isSuccess(result) ? 'accepted' : 'rejected'])
          }
          trace.push(['old-capture', (yield* Effect.exit(binding.capture))._tag])
          yield* first.close
          trace.push([
            'replacement-active',
            (yield* Effect.exit(owner.requireActive(second.token)))._tag
          ])
          yield* owner.disconnect
          trace.push(['closed', (yield* Effect.exit(owner.requireActive(second.token)))._tag])
          return trace
        })
      )
    )
  },
  async 'A/census-full-producer-codec'(mutant) {
    const trace = []
    let promise
    const sourceAssert = Object.assign((...args) => assert(...args), assert, {
      deepEqual: (a, b, ...args) =>
        assert.deepEqual(structuredClone(a), structuredClone(b), ...args)
    })
    const load = loader(
      {
        'node:assert/strict': sourceAssert,
        bun: {
          Transpiler: class {
            transformSync(source) {
              return transformSync(source, { loader: 'ts', format: 'esm' }).code
            }
          }
        },
        '@effect/vitest': {
          it: (_name, body) => {
            promise = body()
          }
        },
        $console: { log() {}, error() {}, warn() {} }
      },
      mutant,
      (source, file) => {
        if (file === 'apps/desktop/test/transport-corpus/Downloads.spec.mjs') {
          return source.replace(
            'return E.runPromise(S.decodeUnknownEffect(codec)(parser.decode(frame)[0].value))',
            'const decoded=await E.runPromise(S.decodeUnknownEffect(codec)(parser.decode(frame)[0].value)); globalThis.__roundSink({frame,decoded});return decoded'
          )
        }
        return source
      }
    )
    load.inRealm('(sink=>{globalThis.__roundSink=sink})')((row) => trace.push(row))
    load('apps/desktop/test/transport-corpus/Downloads.spec.mjs')
    await promise
    assert(trace.length > 400, 'Full 77-member serialized corpus must execute')
    return { serializedCases: trace.length, trace }
  },
  async 'A/observations-exceptional-and-negative'(mutant) {
    const load = loader({}, mutant),
      api = load('apps/desktop/src/renderer/src/transport/RpcObservation.model.ts'),
      rows = []
    const samples = load.inRealm(
      '(()=>{const sparse=new Array(1);const decorated=[1];decorated.extra=1;const cycle={};cycle.self=cycle;return [undefined,null,false,"",-0,NaN,Infinity,-Infinity,9n,{u:undefined,n:null,marker:{t:"u"}},sparse,decorated,cycle,new Date(0)]})()'
    )
    for (const value of samples) {
      const result = await Effect.runPromise(Effect.exit(api.pack(value)))
      if (Exit.isSuccess(result)) {
        const wire = JSON.parse(JSON.stringify(result.value))
        rows.push({ wire, decoded: await Effect.runPromise(api.unpack(wire)) })
      } else {
        rows.push({ failure: result.cause.reasons.map((reason) => reason.error?.reason) })
      }
    }
    return rows
  }
}
export const baMutations = [
  mutation(
    'FIX1/candidate-mount-compatibility',
    'apps/desktop/src/shared/Desktop.rpc.ts',
    'SettingsRpcs.merge(AppRpcs, WindowRpcs)',
    'SettingsRpcs.merge(AppRpcs)',
    'omit mounted group'
  ),
  mutation(
    'B/original-failure-and-syntax',
    `${lib}OriginalFailure.errors.ts`,
    '? value.original : value',
    '? new Error(String(value.original)) : value',
    'map canonical original inside shared service'
  ),
  mutation(
    'B/subscription-barrier-replacement',
    'apps/desktop/src/main/ipc/DocumentSubscriptions.service.ts',
    'sameToken({ left: sub.value.token, right: token })',
    'true',
    'reuse foreign or stale token'
  ),
  mutation(
    'A/census-full-producer-codec',
    'apps/desktop/src/renderer/src/transport/RpcObservation.model.ts',
    'if (value === undefined) return { t: "u" };',
    'if (value === undefined) return { t: "null" };',
    'own undefined becomes null'
  ),
  mutation(
    'A/observations-exceptional-and-negative',
    'apps/desktop/src/renderer/src/transport/RpcObservation.model.ts',
    'if (P.isNumber(value)) return { t: "n", v: numericToken(value) };',
    'if (P.isNumber(value)) return { t: "null" };',
    'non-finite metadata lost'
  )
]

baMutations.push(
  mutation(
    'B/subscription-barrier-replacement',
    'apps/desktop/src/main/ipc/DocumentSubscriptions.service.ts',
    'install(',
    '((...args)=>queueMicrotask(()=>install(...args)))(',
    'acknowledge before installation'
  ),
  mutation(
    'B/subscription-barrier-replacement',
    'apps/desktop/src/main/ipc/DocumentSubscriptions.service.ts',
    '(sub) => !sub.active || !O.exists(HashMap.get(slots, sub.token.family), (current) => current === sub)',
    '(sub) => false',
    'lose replaced registration cut'
  )
)

allBaCases['B/invocation-result-isolation-and-departure'] = async (mutant) => {
  const trace = [],
    load = loader({}, mutant),
    runtime = ManagedRuntime.make(Layer.empty),
    owner = load(
      'apps/desktop/src/renderer/src/runtime/RendererInvocation.entry.ts'
    ).makeInvocationOwner({ runtime }),
    first = deferred(),
    second = deferred()
  const a = owner.invokePromise(Effect.promise(() => first.promise)),
    b = owner.invokePromise(Effect.promise(() => second.promise))
  a.catch(() => {})
  b.catch(() => {})
  try {
    assert.notEqual(a, b, 'Each invocation must own its result cell')
    a.then((value) => trace.push(['first', value]))
    b.then((value) => trace.push(['second', value]))
    second.resolve('B')
    await turns()
    trace.push(['after-B'])
    first.resolve('A')
    await Promise.all([a, b])
    const departed = owner.invokePromise(Effect.never).catch((error) => {
      recordRejectionError(error)
      trace.push(['departed', error.reason])
      return error.reason
    })
    owner.close(() => trace.push(['registry-disposed']))
    await departed
    owner.close(() => trace.push(['duplicate-dispose']))
    await runtime.dispose()
    return trace
  } finally {
    first.resolve('cleanup')
    second.resolve('cleanup')
    owner.close(() => {})
    await runtime.dispose()
  }
}
baMutations.push(
  mutation(
    'B/invocation-result-isolation-and-departure',
    'apps/desktop/src/renderer/src/runtime/RendererInvocation.entry.ts',
    'const result = Promise.withResolvers<A>();',
    'const result = globalThis.__sharedMutationResult ??= Promise.withResolvers<A>();',
    'share mutation result state'
  )
)
baMutations.push(
  mutation(
    'A/observations-exceptional-and-negative',
    'apps/desktop/src/renderer/src/transport/RpcObservation.model.ts',
    'if (P.isNumber(value)) return { t: "n", v: numericToken(value) };',
    'if (P.isNumber(value)) {if (!Number.isFinite(value)) return yield* failure("UnsupportedObservation");return {t:"n",v:numericToken(value)}}',
    'reject non-finite metadata'
  )
)

// Historical absence is provenance, never a parity requirement for a candidate.
export const baselineArchitectureEvidence = allBaCases['B/current-mounted-capability-evidence']
export const baCases = Object.fromEntries(
  Object.entries(allBaCases).filter(([name]) => name !== 'B/current-mounted-capability-evidence')
)
