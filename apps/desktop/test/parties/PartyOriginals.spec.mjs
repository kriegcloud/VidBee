import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as S from 'effect/Schema'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { makePartyHost } from '../../src/main/lib/parties/PartyHost.entry.js'
import { OriginalCommand, OriginalReport } from '../../src/shared/Parties.model.js'
import { PartyRpcs } from '../../src/shared/Parties.rpc.js'

const report = {
  state: 'complete',
  files: 1,
  bytes: 2,
  linked: 1,
  unknown: 0,
  metadataGaps: 0,
  multiSource: 0,
  duplicateGroups: 0,
  derivativePairs: 0,
  review: 0,
  rows: [{ kind: 'match', path: 'a.jpg', other: '', source: 'https://example.test/a' }],
  token: 'reviewed'
}

const fixture = Effect.fnUntraced(function* (destinations) {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-party-originals-'))
  const host = makePartyHost({
    logging: Effect,
    userData: root,
    storage: makePartyStorage(root),
    files: { inspect: () => Effect.succeed(null), verify: () => Effect.never, close: Effect.void },
    ...(destinations ? { destinations } : {}),
    observeReports: () => () => undefined,
    queue: {
      get: () => undefined,
      starting: () => false,
      list: () => ({ tasks: [], nextCursor: null }),
      subscription: () => null,
      observe: () => () => undefined
    }
  })
  yield* Effect.addFinalizer(() =>
    host.stop.pipe(
      Effect.ensuring(Effect.sync(() => rmSync(root, { recursive: true, force: true })))
    )
  )
  return host
})

it.effect(
  'passes the request and the client to the desktop',
  Effect.fnUntraced(function* () {
    const calls = []
    const host = yield* fixture({
      originals: (input, client) => {
        calls.push([input, client])
        return Effect.succeed(report)
      }
    })
    const input = { partyId: 'p', action: 'preview' }
    expect(yield* host.originals(input, 7)).toEqual(report)
    expect(calls).toEqual([[input, 7]])
  })
)

it.effect(
  'is unavailable without a driver',
  Effect.fnUntraced(function* () {
    for (const destinations of [undefined, {}]) {
      const host = yield* fixture(destinations)
      const error = yield* Effect.flip(host.originals({ partyId: 'p', action: 'status' }, 1))
      expect(error.code).toBe('unavailable')
    }
  })
)

it.effect(
  'accepts no path and no unreviewed write',
  Effect.fnUntraced(function* () {
    expect(PartyRpcs.requests.get('Parties.Originals')?.payloadSchema).toBe(OriginalCommand)
    const decode = S.decodeUnknownEffect(OriginalCommand)
    for (const action of ['repair', 'restore']) {
      expect(Exit.isFailure(yield* Effect.exit(decode({ partyId: 'p', action })))).toBe(true)
      expect(yield* decode({ partyId: 'p', action, token: 'reviewed' })).toHaveProperty('token')
    }
    expect(yield* decode({ partyId: 'p', action: 'scan', path: '/etc' })).toEqual({
      partyId: 'p',
      action: 'scan'
    })
    expect(yield* S.decodeUnknownEffect(OriginalReport)(report)).toEqual(report)
  })
)
