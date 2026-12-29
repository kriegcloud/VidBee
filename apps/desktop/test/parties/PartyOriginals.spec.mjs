import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import Database from 'better-sqlite3'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as S from 'effect/Schema'
import { vi } from 'vitest'
import { makeMediaDestinations } from '../../src/main/lib/legacy/PartyDestinations.driver.js'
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

it.skipIf(process.platform !== 'linux')(
  'binds a real scan and a single repair to the configured folder and window',
  async () => {
    const root = mkdtempSync('/tmp/party-originals-')
    const profile = mkdtempSync('/dev/shm/party-profile-')
    const file = join(root, 'one.mp4')
    const source = 'https://onlyfans.com/42/fixture'
    const cwd = process.cwd()
    try {
      vi.spyOn(process, 'cwd').mockReturnValue(join(cwd, 'apps', 'desktop'))
      writeFileSync(join(profile, 'party-destinations.json'), JSON.stringify({ 'party:p': root }))
      writeFileSync(file, 'one')
      const db = new Database(join(profile, 'party-originals.sqlite'))
      try {
        db.exec(
          'CREATE TABLE originals(root TEXT,origin TEXT,path TEXT,tagged TEXT,PRIMARY KEY(root,origin))'
        )
        db.exec('CREATE TABLE sources(path TEXT,source TEXT,tagged TEXT,PRIMARY KEY(path,source))')
        db.prepare('INSERT INTO sources VALUES(?,?,?)').run(
          file,
          source,
          createHash('sha256').update('one').digest('hex')
        )
      } finally {
        db.close()
      }
      const port = makeMediaDestinations(
        profile,
        async () => root,
        () => undefined,
        async () => {},
        () => root
      )
      const run = (action, token, client = 1) =>
        port.originals({ partyId: 'p', action, token }, client)
      expect(await Effect.runPromise(run('scan'))).toMatchObject({
        state: 'complete',
        files: 1,
        linked: 1
      })
      const { token } = await Effect.runPromise(run('preview'))
      expect(token).toBeTruthy()
      expect((await Effect.runPromise(Effect.flip(run('repair', token, 2)))).code).toBe(
        'stalePreview'
      )
      expect(await Effect.runPromise(run('repair', token))).toMatchObject({
        repaired: 0,
        linked: 1
      })
      expect((await Effect.runPromise(Effect.flip(run('repair', token)))).code).toBe('stalePreview')
    } finally {
      vi.restoreAllMocks()
      rmSync(root, { recursive: true, force: true })
      rmSync(profile, { recursive: true, force: true })
    }
  },
  20_000
)
