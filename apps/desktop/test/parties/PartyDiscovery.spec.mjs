import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import * as TestClock from 'effect/testing/TestClock'
import { page, requests } from '../../src/shared/Parties.model.js'
import { ReviewRow } from '../../src/shared/PartyDiscovery.model.js'
import { beforeDiscovery } from './before-discovery.mjs'
import { check, decision, failWith, fixture, proposed, start } from './discovery-fixture.mjs'

const first = 'https://x.com/rei'
const second = 'https://www.instagram.com/northline/'
const urls = [
  first,
  second,
  'https://x.com/maybe',
  'https://x.com/no',
  'bad',
  'https://x.com/sol',
  'https://x.com/Rei'
]
const review = (app, run) => app.discovery.review(1, check('run', { runId: run.id }))
const manual = Effect.fnUntraced(function* (app, input) {
  const result = yield* app.directory.preview(1, input)
  expect(result.token).toBeTypeOf('string')
  yield* app.apply(result.token)
})

it.effect(
  'keeps every position, accepts just the eligible selection and recovers a one-account correction',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const run = yield* app.discovery.discover(1, start(urls.slice(1), 'mixed', ['a']))
    expect(yield* app.discovery.discover(1, start(urls.slice(1), 'mixed', ['a']))).toEqual(run)
    yield* failWith(app.discovery.discover(1, start(urls, 'mixed')), 'conflict')
    const result = yield* review(app, run)
    expect(S.is(page(ReviewRow))(result)).toBe(true)
    expect(result.rows.map((row) => row.problem)).toEqual([
      'eligible',
      'eligible',
      'eligible',
      'eligible',
      'invalid',
      'owned',
      'duplicate'
    ])
    expect(result.rows[0]).toMatchObject({ source: 'saved', original: first, accountId: 'a' })
    expect(result.rows[5].ownerName).toBe('Sol')
    expect(result.rows[6]).toMatchObject({ duplicateOf: 1, position: 7, original: urls[6] })
    const [a, b, c, d, , other] = result.rows.map((row) => row.candidate)
    yield* failWith(app.discovery.preview(1, proposed([a, other])), 'conflict')
    yield* failWith(app.discovery.preview(1, proposed([a, a])), 'invalid')
    const defer = decision(c, 'defer')
    const deferred = yield* app.discovery.decide(1, defer)
    expect(yield* app.discovery.decide(1, defer)).toEqual(deferred)
    yield* failWith(app.discovery.decide(1, decision(d, 'reject', 'defer')), 'conflict')
    yield* app.discovery.decide(1, decision(d, 'reject'))
    const preview = yield* app.discovery.preview(1, proposed([a, b]))
    expect(preview.changes).toBe(2)
    yield* failWith(app.apply(preview.token, 2), 'stalePreview')
    const accepted = yield* app.apply(preview.token)
    expect((yield* app.directory.get('p')).accounts).toBe(2)
    const reopened = yield* app.open()
    expect(yield* reopened.apply(preview.token)).toEqual(accepted)
    yield* failWith(reopened.apply(preview.token, 2), 'stalePreview')
    const after = yield* review(reopened, run)
    expect(after.rows.slice(0, 4).map((row) => row.state)).toEqual([
      'accepted',
      'accepted',
      'deferred',
      'rejected'
    ])
    const undo = yield* reopened.discovery.preview(1, proposed([after.rows[0].candidate], 'unlink'))
    expect(undo.rows.map((row) => row.accountId)).toEqual(['a'])
    const unlinked = yield* reopened.apply(undo.token)
    const again = yield* app.open()
    expect(yield* again.apply(undo.token)).toEqual(unlinked)
    expect(yield* again.apply(preview.token)).toEqual(accepted)
    yield* again.discovery.discover(1, start(urls, 'repeat'))
    const queue = yield* again.discovery.review(1, check('queue'))
    expect(queue.rows.map((row) => row.account).sort()).toEqual(['maybe', 'sol'])
    const history = yield* again.discovery.review(1, check('history'))
    expect(history.rows.map((row) => row.state).sort()).toEqual([
      'accepted',
      'rejected',
      'withdrawn'
    ])
    expect(
      (yield* again.directory.profiles(1, { partyId: 'p' })).rows.map((row) => row.url)
    ).toEqual([second])
    const events = yield* again.discovery.history(1, { partyId: 'p', candidateId: a.id })
    expect(events.rows.map((row) => row.state).sort()).toEqual(['accepted', 'withdrawn'])
    expect(events.rows.every((row) => row.actor === 1 && row.runId === run.id)).toBe(true)
    const rejected = history.rows.find((row) => row.state === 'rejected')
    yield* again.discovery.decide(1, decision(rejected.candidate, 'reopen'))
    expect((yield* again.discovery.review(1, check('queue'))).total).toBe(3)
    yield* again.db.validate()
  })
)

it.effect(
  'reviews bare and wrapped profiles offline while leaving other websites out of ownership',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const run = yield* app.discovery.discover(
      1,
      start([
        'github.com/Quartz?token=secret',
        'https://l.instagram.com/?u=https%3A%2F%2Fx.com%2Frei%3Ftoken%3Dsecret',
        'discord.com/users/7123456789012345678',
        'github.com/quartz/demo',
        'https://discord.com/invite/a',
        'https://l.instagram.com/?u=https%3A%2F%2Fdemo%3Asecret%40x.com%2Frei'
      ])
    )
    const { rows } = yield* review(app, run)
    expect(rows.map((row) => row.problem)).toEqual([
      'eligible',
      'eligible',
      'eligible',
      'invalid',
      'invalid',
      'invalid'
    ])
    expect(rows.slice(0, 3).map((row) => row.url)).toEqual([
      'https://github.com/quartz',
      first,
      'https://discord.com/users/7123456789012345678'
    ])
    expect(
      yield* app.db.number("SELECT count(*) n FROM discovery_evidence WHERE data LIKE '%secret%'")
    ).toBe(0)
    const preview = yield* app.discovery.preview(
      1,
      proposed([rows[0].candidate, rows[2].candidate])
    )
    yield* app.apply(preview.token)
    expect(yield* app.directory.canMap('p', rows[0].url)).toBe(false)
    expect(yield* app.directory.canMap('p', rows[2].url)).toBe(false)
    expect(yield* app.db.number('SELECT count(*) n FROM party_website')).toBe(0)
  })
)

it.effect(
  'rolls back the claim and decision together when the receipt cannot be saved',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const run = yield* app.discovery.discover(1, start([first, second]))
    const { rows } = yield* review(app, run)
    const preview = yield* app.discovery.preview(1, proposed(rows.map((row) => row.candidate)))
    yield* app.db.exec(
      "CREATE TRIGGER interrupt_receipt BEFORE INSERT ON review_receipt BEGIN SELECT RAISE(ABORT,'fixture'); END"
    )
    yield* failWith(app.apply(preview.token), 'unavailable')
    expect((yield* app.db.metadata).revision).toBe(preview.revision)
    expect((yield* app.directory.get('p')).accounts).toBe(0)
    expect((yield* app.discovery.history(1, { partyId: 'p' })).total).toBe(0)
    yield* app.db.exec('DROP TRIGGER interrupt_receipt')
    yield* app.apply(preview.token)
    const accepted = (yield* review(app, run)).rows[0]
    const correction = yield* app.discovery.preview(1, proposed([accepted.candidate], 'unlink'))
    yield* app.db.exec(
      "CREATE TRIGGER interrupt_unlink BEFORE INSERT ON review_receipt BEGIN SELECT RAISE(ABORT,'fixture'); END"
    )
    yield* failWith(app.apply(correction.token), 'unavailable')
    expect((yield* app.directory.get('p')).accounts).toBe(2)
    expect((yield* review(app, run)).rows[0].state).toBe('accepted')
  })
)

it.effect(
  'rejects expired, stale, wrong-party and superseded evidence previews even without a library revision change',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const run = yield* app.discovery.discover(1, start([first]))
    const candidate = (yield* review(app, run)).rows[0].candidate
    const request = proposed([candidate])
    yield* failWith(app.discovery.preview(1, { ...request, partyId: 'q' }), 'missing')
    const old = yield* app.discovery.preview(1, request)
    yield* TestClock.adjust('121 seconds')
    yield* failWith(app.apply(old.token), 'stalePreview')
    const preview = yield* app.discovery.preview(1, request)
    yield* app.db.exec("UPDATE review_candidate SET evidence_id='moved' WHERE id=?", candidate.id)
    yield* failWith(app.apply(preview.token), 'stalePreview')
    yield* app.db.exec(
      'UPDATE review_candidate SET evidence_id=? WHERE id=?',
      candidate.evidenceId,
      candidate.id
    )
    yield* app.db.exec("INSERT INTO claim VALUES('a','q')")
    yield* failWith(app.apply(preview.token), 'conflict')
    yield* app.db.exec("DELETE FROM claim WHERE account_id='a'")
    yield* app.db.advance()
    yield* failWith(app.apply(preview.token), 'stalePreview')
    expect((yield* app.directory.get('p')).accounts).toBe(0)
  })
)

it.effect(
  'handles a former name outside the batch and preserves its separate restore Undo',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    yield* manual(app, {
      partyId: 'p',
      action: 'link',
      footprints: [{ site: 'instagram', handle: 'northline' }]
    })
    const run = yield* app.discovery.discover(1, start([first, second]))
    const [live, former] = (yield* review(app, run)).rows
    expect(former.problem).toBe('former')
    yield* failWith(
      app.discovery.preview(1, proposed([live.candidate, former.candidate])),
      'conflict'
    )
    expect(
      (yield* app.discovery.preview(1, proposed([former.candidate], 'separate'))).rows[0].accountId
    ).toBeNull()
    const one = yield* app.discovery.preview(1, proposed([live.candidate]))
    yield* app.apply(one.token)
    const restore = yield* app.discovery.preview(1, proposed([former.candidate], 'restore'))
    expect(restore.rows[0].accountId).toBe(former.formerId)
    yield* app.apply(restore.token)
    const undoId = (yield* app.directory.get('p')).undoId
    yield* manual(app, { partyId: 'p', action: 'undo', undoId })
    expect(
      (yield* app.directory.profiles(1, { partyId: 'p' })).rows.some(
        (row) => row.standing === 'historical'
      )
    ).toBe(true)
  })
)

it.effect(
  'keeps ambiguity visible and requires the saved ID separately, then prevents corrections after transfer',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    yield* app.db.exec(
      "INSERT INTO account(id,site,handle,url) VALUES('a2','x','rei','https://x.com/rei')"
    )
    const run = yield* app.discovery.discover(1, start([first, second], 'split', ['a2']))
    const [saved, ambiguous, other] = (yield* review(app, run)).rows
    expect([saved.problem, ambiguous.problem]).toEqual(['split', 'ambiguous'])
    yield* failWith(
      app.discovery.preview(1, proposed([saved.candidate, other.candidate])),
      'conflict'
    )
    const preview = yield* app.discovery.preview(1, proposed([saved.candidate]))
    yield* app.apply(preview.token)
    const accepted = (yield* review(app, run)).rows[0]
    expect(accepted.accountId).toBe('a2')
    const correction = yield* app.discovery.preview(1, proposed([accepted.candidate], 'unlink'))
    yield* manual(app, { partyId: 'q', action: 'transfer', accountId: 'a2' })
    yield* failWith(app.apply(correction.token), 'stalePreview')
    expect((yield* review(app, run)).rows[0]).toMatchObject({ state: 'withdrawn', owner: 'q' })
    expect((yield* app.directory.get('q')).accounts).toBe(2)
  })
)

it.effect(
  'upgrades v20 without losing websites or the last known caption and records later changes once',
  Effect.fnUntraced(function* () {
    const { db } = yield* fixture()
    yield* beforeDiscovery(db)
    yield* db.exec('DROP TABLE face_ignore')
    yield* db.exec(
      "INSERT INTO social_post(id,site,post,page,caption,hashtags) VALUES('x','x','1','url','old','[]')"
    )
    yield* db.exec(
      "INSERT INTO party_website VALUES('w','p','https://example.org/','example.org','Portfolio')"
    )
    yield* db.exec('PRAGMA user_version=20')
    yield* db.initialize(false)
    expect(yield* db.number('SELECT user_version n FROM pragma_user_version')).toBe(22)
    expect(
      yield* db.number(
        "SELECT count(*) n FROM party_website WHERE party_id='p' AND label='Portfolio'"
      )
    ).toBe(1)
    yield* db.exec("UPDATE social_post SET caption='new'")
    yield* db.exec("UPDATE social_post SET caption='new'")
    expect(yield* db.number('SELECT sum(legacy) n FROM social_post_history')).toBe(1)
    expect(yield* db.number('SELECT count(*) n FROM social_post_history')).toBe(2)
    yield* db.exec("DELETE FROM social_post WHERE id='x'")
    expect(yield* db.number('SELECT count(*) n FROM social_post_history')).toBe(0)
    expect(S.is(requests.DiscoverAccounts)(start(['u'.repeat(2049)]))).toBe(false)
    expect(S.is(requests.DiscoverAccounts)(start(new Array(101).fill('u')))).toBe(false)
  })
)

const field = {
  category: 'profile',
  group: 'Rei',
  position: 1,
  kind: 'account',
  origin: 'instagram/participant',
  original: 'northline',
  label: 'Profile',
  value: 'northline',
  url: second,
  observed: 1_700_000_000_000,
  namespace: 'instagram',
  native: '9007199254740993001'
}
const data = {
  parser: 'fixture/1',
  source: 'instagram',
  partial: false,
  rows: [
    field,
    {
      ...field,
      category: 'connections',
      position: 2,
      kind: 'follows',
      url: first,
      value: 'follows'
    },
    { ...field, category: 'media', position: 3, kind: 'media', url: '', value: 'image' },
    { ...field, position: 4, kind: 'fact', url: '', value: 'unselected email' }
  ]
}
it.effect(
  'reports gaps for this Party or input without borrowing unrelated scan failures',
  Effect.fnUntraced(function* () {
    const { discovery, connections, db } = yield* fixture()
    const party = { partyId: 'p' }
    yield* db.exec('UPDATE library SET partial=1, last_refresh=NULL')
    expect((yield* discovery.review(1, check('queue'))).partial).toBe(true)
    expect((yield* connections.list(1, party)).partial).toBe(true)
    yield* db.exec('UPDATE library SET last_refresh=1')
    expect((yield* discovery.review(1, check('queue'))).partial).toBe(false)
    expect((yield* connections.list(1, party)).partial).toBe(false)
    expect((yield* discovery.runs(1, party)).partial).toBe(false)
    expect((yield* discovery.history(1, party)).partial).toBe(false)
    for (const partial of [false, true]) {
      const { token } = yield* discovery.stage(1, 'p', { ...data, partial })
      const page = yield* discovery.participantRows(1, { ...party, token, category: 'profile' })
      expect(page.partial).toBe(partial)
    }
  })
)

it.effect(
  'stages local fields for one caller, imports only selected categories and preserves directed evidence',
  Effect.fnUntraced(function* () {
    const { discovery, db, directory } = yield* fixture()
    const staged = yield* discovery.stage(1, 'p', data)
    expect(staged.categories).toEqual([
      { category: 'profile', count: 2 },
      { category: 'connections', count: 1 },
      { category: 'media', count: 1 }
    ])
    const input = { token: staged.token, partyId: 'p', category: 'profile' }
    yield* failWith(discovery.participantRows(2, input), 'stalePreview')
    yield* failWith(discovery.participantRows(1, { ...input, partyId: 'q' }), 'stalePreview')
    expect(
      (yield* discovery.participantRows(1, { ...input, search: 'email' })).rows.map(
        (row) => row.position
      )
    ).toEqual([4])
    expect(yield* db.number('SELECT count(*) n FROM discovery_evidence')).toBe(0)
    const selected = { partyId: 'p', token: staged.token, positions: [1, 2, 3] }
    yield* failWith(discovery.importParticipant(1, { ...selected, positions: [1, 1] }), 'invalid')
    yield* failWith(discovery.importParticipant(1, { ...selected, positions: [7] }), 'invalid')
    const result = yield* discovery.importParticipant(1, selected)
    expect((yield* discovery.importParticipant(1, selected)).id).toBe(result.id)
    const another = yield* discovery.stage(-1, 'p', data)
    expect((yield* discovery.importParticipant(-1, { ...selected, token: another.token })).id).toBe(
      result.id
    )
    expect(yield* db.number('SELECT count(*) n FROM discovery_evidence')).toBe(3)
    expect(
      yield* db.number("SELECT count(*) n FROM discovery_evidence WHERE data LIKE '%unselected%'")
    ).toBe(0)
    const queue = yield* discovery.review(1, check('queue'))
    expect(queue.rows).toMatchObject([{ native: field.native, state: 'pending' }])
    expect((yield* directory.get('p')).accounts).toBe(0)
    yield* TestClock.adjust('16 minutes')
    yield* failWith(discovery.importParticipant(1, selected), 'stalePreview')
  })
)

it.effect(
  'reopens only for new identity evidence and ranks independent sources without copying support',
  Effect.fnUntraced(function* () {
    const { discovery, db } = yield* fixture()
    const submit = (requestId, native, origin, source = 'instagram') =>
      discovery.ingest(1, {
        partyId: 'p',
        requestId,
        source,
        parser: 'fixture/1',
        detail: '',
        status: 'complete',
        observations: [
          {
            ...field,
            native,
            source,
            origin,
            verified: null,
            visible: null,
            revoked: null,
            savedId: null
          }
        ]
      })
    const queue = () => discovery.review(1, check('queue'))
    const firstRun = yield* submit('first', '12', 'owner')
    const original = (yield* queue()).rows[0]
    yield* submit('copy', '12', 'owner')
    const copy = (yield* queue()).rows[0]
    expect(copy.score).toBe(original.score)
    expect(copy.origins).toBe(1)
    yield* discovery.decide(1, decision(copy.candidate, 'reject'))
    yield* submit('bio', '12', 'owner')
    expect((yield* queue()).total).toBe(0)
    const newer = yield* submit('new', '13', 'official', 'discord')
    const fresh = (yield* queue()).rows[0]
    expect(fresh).toMatchObject({
      state: 'pending',
      origins: 1,
      native: '13',
      previousNative: '12'
    })
    yield* discovery.decide(1, decision(fresh.candidate, 'reject', 'reject-new'))
    yield* submit('stale', '12', 'owner')
    expect((yield* queue()).total).toBe(0)
    const decisions = yield* discovery.history(1, { partyId: 'p' })
    expect(decisions.rows.filter((row) => row.reason === 'identityChanged')).toHaveLength(1)
    yield* discovery.withdraw({ partyId: 'p', runId: newer.id })
    expect((yield* discovery.review(1, check('history'))).rows[0].native).toBe('12')
    yield* discovery.withdraw({ partyId: 'p', runId: firstRun.id })
    expect(yield* db.number('SELECT count(*) n FROM review_candidate')).toBe(1)
  })
)

it.effect(
  'drops withdrawn support and never uses a proposed edge as a confirmed neighbor',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const a = yield* app.discovery.discover(1, start([first]))
    const b = yield* app.discovery.discover(1, start([], 'local', ['a']))
    const current = (yield* app.discovery.review(1, check('queue'))).rows[0]
    expect(current).toMatchObject({ origins: 2, neighbors: 0 })
    yield* app.discovery.withdraw({ partyId: 'p', runId: b.id })
    const active = (yield* app.discovery.review(1, check('queue'))).rows[0]
    expect(active.origins).toBe(1)
    expect(active.score).toBeLessThan(current.score)
    yield* app.discovery.withdraw({ partyId: 'p', runId: a.id })
    expect((yield* app.discovery.review(1, check('queue'))).rows).toEqual([])
    yield* failWith(app.discovery.preview(1, proposed([active.candidate])), 'stalePreview')
  })
)

it.effect(
  'ranks the whole queue before paging, counts distinct confirmed neighbors and removes their influence on unlink',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const { db, discovery } = app
    yield* db.exec("INSERT INTO claim VALUES('a','p')")
    yield* db.exec("INSERT INTO social_actor VALUES('who','x','x/who','who','101',NULL)")
    for (const id of ['f1', 'f2']) {
      yield* db.exec(
        `INSERT INTO social_run(id,request_id,account_id,site,handle,url,listing,tool,version,started,status)
      VALUES(?,?,'a','x','rei',?,'following','fixture','1',1,'observed')`,
        id,
        id,
        first
      )
      yield* db.exec("INSERT INTO social_follow VALUES(?,?,'who',10)", id, id)
    }
    yield* discovery.discover(1, start(['https://x.com/who']))
    yield* TestClock.adjust('1 minute')
    yield* discovery.discover(1, start(['https://x.com/newer', 'https://x.com/another'], 'newer'))
    const request = check('queue', { limit: 1 })
    const top = yield* discovery.review(1, request)
    expect(top.rows[0]).toMatchObject({ account: 'who', neighbors: 1 })
    const later = yield* discovery.review(1, { ...request, cursor: top.next })
    expect(later.rows[0].neighbors).toBe(0)
    expect(later.rows[0].score).toBeLessThan(top.rows[0].score)
    yield* manual(app, { partyId: 'p', action: 'unlink', accountId: 'a' })
    expect(
      (yield* discovery.review(1, check('queue'))).rows.every((row) => row.neighbors === 0)
    ).toBe(true)
  })
)

it.effect(
  'never persists query tokens or password-bearing input and keeps conflicts separate from bulk acceptance',
  Effect.fnUntraced(function* () {
    const { db, discovery } = yield* fixture()
    const run = yield* discovery.discover(
      1,
      start(['https://demo:secret@x.com/rei', 'https://x.com/user?access_token=secret#secret'])
    )
    const [invalid, good] = (yield* discovery.review(1, check('run', { runId: run.id }))).rows
    expect(invalid.problem).toBe('invalid')
    expect(good.problem).toBe('eligible')
    expect(
      yield* db.number("SELECT count(*) n FROM discovery_evidence WHERE data LIKE '%secret%'")
    ).toBe(0)
    for (const native of ['1', '2']) {
      yield* discovery.ingest(1, {
        partyId: 'p',
        source: 'github',
        parser: 'test',
        status: 'complete',
        detail: '',
        requestId: `id${native}`,
        observations: [
          {
            ...field,
            source: 'github',
            native,
            origin: native,
            verified: true,
            revoked: null,
            visible: true,
            savedId: null
          }
        ]
      })
    }
    const row = (yield* discovery.review(1, check('queue'))).rows.find(
      (item) => item.native === '2'
    )
    expect(row).toMatchObject({ contradictions: 1, score: 0 })
    yield* failWith(discovery.preview(1, proposed([good.candidate, row.candidate])), 'conflict')
    expect((yield* discovery.preview(1, proposed([row.candidate]))).changes).toBe(1)
  })
)

it.effect(
  'reuses each observation across overlapping participant selections and withdraws one source at a time',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const { discovery, connections, db } = app
    const run = Effect.fnUntraced(function* (positions, input = data) {
      const { token } = yield* discovery.stage(1, 'p', input)
      return yield* discovery.importParticipant(1, { partyId: 'p', token, positions })
    })
    const records = (kind) => connections.list(1, { partyId: 'p', kind })
    const old = yield* run([1, 2])
    const oldRows = (yield* review(app, old)).rows
    const follow = (yield* records('relationship')).rows[0].id
    yield* TestClock.adjust('1 hour')
    const current = yield* run([1, 2, 3])
    const newer = (yield* review(app, current)).rows
    expect(current.count).toBe(3)
    expect(newer.map((row) => row.position)).toEqual([1, 2, 3])
    expect(newer.slice(0, 2).map((row) => row.id)).toEqual(oldRows.map((row) => row.id))
    expect(yield* db.number('SELECT count(*) n FROM discovery_evidence')).toBe(3)
    expect((yield* records('relationship')).rows.map((row) => row.id)).toEqual([follow])
    expect((yield* records('suggestion')).total).toBe(1)
    yield* discovery.withdraw({ partyId: 'p', runId: old.id })
    expect((yield* review(app, old)).rows.every((row) => row.withdrawn)).toBe(true)
    expect((yield* review(app, current)).rows.every((row) => !row.withdrawn)).toBe(true)
    expect((yield* records('relationship')).rows).toMatchObject([{ id: follow, runId: current.id }])
    expect((yield* discovery.review(1, check('queue'))).rows).toMatchObject([
      { runId: current.id, origins: 1 }
    ])
    const revised = { ...data, rows: [{ ...field, native: '1002' }] }
    yield* run([1], revised)
    expect((yield* discovery.review(1, check('queue'))).rows[0]).toMatchObject({
      native: '1002',
      contradictions: 1
    })
    yield* discovery.withdraw({ partyId: 'p', runId: current.id })
    expect((yield* records('relationship')).total).toBe(0)
    expect((yield* records('media')).total).toBe(0)
    expect((yield* discovery.review(1, check('queue'))).rows[0]).toMatchObject({
      native: '1002',
      contradictions: 0
    })
    yield* db.validate()
  })
)

it.effect(
  'keeps actor URIs, DIDs and long scoped account identifiers as opaque strings',
  Effect.fnUntraced(function* () {
    const { discovery } = yield* fixture()
    const identifiers = [
      ['atproto', 'did:plc:abcdefghijklmnopqrstuvwx'],
      ['social.example', 'https://social.example/users/Case-Sensitive'],
      ['discord:app:123456789012345678', '9007199254740993123']
    ]
    const rows = identifiers.map(([namespace, native], index) => ({
      ...field,
      kind: 'fact',
      origin: `input/${index}`,
      url: '',
      position: index + 1,
      namespace,
      native
    }))
    const { token } = yield* discovery.stage(1, 'p', { ...data, rows })
    const batch = yield* discovery.importParticipant(1, {
      partyId: 'p',
      token,
      positions: [1, 2, 3]
    })
    const result = yield* discovery.review(1, check('run', { runId: batch.id }))
    expect(result.rows.map((row) => [row.namespace, row.native])).toEqual(identifiers)
    expect((yield* discovery.review(1, check('queue'))).total).toBe(0)
  })
)

const identityBatch = (discovery, requestId, native, revoked = false) =>
  discovery.ingest(1, {
    partyId: 'p',
    requestId,
    source: 'discord',
    parser: 'test/1',
    detail: '',
    status: 'complete',
    observations: [
      {
        ...field,
        native,
        source: 'discord',
        origin: requestId,
        verified: true,
        visible: true,
        revoked,
        savedId: null
      }
    ]
  })

it.effect(
  'keeps a later provider ID out of the original paste when reopening a decision',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const { discovery } = app
    const old = yield* discovery.discover(1, start([second]))
    const [paste] = (yield* review(app, old)).rows
    expect(paste.native).toBeNull()
    yield* discovery.decide(1, decision(paste.candidate, 'reject'))
    const firstId = yield* identityBatch(discovery, 'provider', '12')
    const current = (yield* discovery.review(1, check('queue'))).rows[0]
    expect(current).toMatchObject({ state: 'pending', native: '12', runId: firstId.id })
    yield* discovery.decide(1, decision(current.candidate, 'reject', 'reject-id'))
    yield* identityBatch(discovery, 'reused', '13')
    const view = (yield* discovery.review(
      1,
      check('evidence', { candidateId: paste.candidate.id })
    )).rows
    expect(view.find((row) => row.id === paste.id)).toMatchObject({
      native: null,
      namespace: null,
      previousNative: null
    })
    expect(view.find((row) => row.runId === firstId.id)).toMatchObject({
      native: '12',
      previousNative: null
    })
    expect((yield* review(app, old)).rows[0]).toMatchObject({
      native: null,
      namespace: null,
      previousNative: null
    })
    expect((yield* discovery.review(1, check('queue'))).rows[0]).toMatchObject({
      native: '13',
      previousNative: '12'
    })
    const decisions = (yield* discovery.history(1, { partyId: 'p' })).rows
    expect(decisions.find((row) => row.evidenceId === paste.id)).toMatchObject({
      state: 'rejected',
      native: null
    })
  })
)

for (const state of ['rejected', 'withdrawn']) {
  it.effect(
    `restores a ${state} decision only when all new identity support disappears`,
    Effect.fnUntraced(function* () {
      const { discovery, apply, db } = yield* fixture()
      const queue = () => discovery.review(1, check('queue'))
      const history = () => discovery.review(1, check('history'))
      const remove = (run) => discovery.withdraw({ partyId: 'p', runId: run.id })
      const old = yield* identityBatch(discovery, 'old', '12')
      const first = (yield* queue()).rows[0].candidate
      if (state === 'rejected') {
        yield* discovery.decide(1, decision(first, 'reject'))
      } else {
        const preview = yield* discovery.preview(1, proposed([first]))
        yield* apply(preview.token)
        const unlink = yield* discovery.preview(
          1,
          proposed([(yield* history()).rows[0].candidate], 'unlink')
        )
        yield* apply(unlink.token)
      }
      const revoked = yield* identityBatch(discovery, 'revoked', '13', true)
      expect((yield* queue()).total).toBe(0)
      const next = yield* identityBatch(discovery, 'next', '13')
      const copy = yield* identityBatch(discovery, 'copy', '13')
      const stale = yield* identityBatch(discovery, 'repeat-old', '12')
      yield* remove(next)
      expect((yield* queue()).rows[0]).toMatchObject({
        native: '13',
        previousNative: '12',
        runId: copy.id
      })
      yield* remove(copy)
      expect((yield* queue()).total).toBe(0)
      expect((yield* history()).rows[0]).toMatchObject({ native: '12', state })
      expect(
        (yield* discovery.history(1, { partyId: 'p' })).rows.filter(
          (row) => row.reason === 'identityWithdrawn'
        )
      ).toHaveLength(1)
      for (const run of [old, stale, revoked]) {
        yield* remove(run)
      }
      yield* identityBatch(discovery, 'reimport', '12')
      expect((yield* queue()).total).toBe(0)
      expect(
        yield* db.number(
          "SELECT count(*) n FROM review_candidate WHERE native='12' AND namespace='instagram'"
        )
      ).toBe(1)
      const third = yield* identityBatch(discovery, 'different', '14')
      const row = (yield* queue()).rows[0]
      expect(row).toMatchObject({ native: '14', previousNative: '12' })
      yield* discovery.decide(1, decision(row.candidate, 'defer'))
      yield* remove(third)
      expect((yield* queue()).rows[0]).toMatchObject({ native: '12', state: 'deferred' })
      yield* db.validate()
    })
  )
}

it.effect(
  'keeps per-import member origins across JSON and ZIP without persisting unselected names',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const { discovery, connections, db } = app
    const load = Effect.fnUntraced(function* (parser, member, group) {
      const row = { ...data.rows[1], position: 1, member, group }
      const { token } = yield* discovery.stage(1, 'p', { ...data, parser, rows: [row] })
      return yield* discovery.importParticipant(1, { partyId: 'p', token, positions: [1] })
    })
    const archive = yield* load('instagram-zip/1', 'followers_1.json', '@unchecked')
    const standalone = yield* load('instagram-json/1', 'followers_2.json', '@unchecked')
    expect((yield* review(app, archive)).rows[0].member).toBe('followers_1.json')
    expect((yield* review(app, standalone)).rows[0].member).toBe('followers_2.json')
    const list = () => connections.list(1, { partyId: 'p', kind: 'relationship' })
    expect((yield* list()).total).toBe(1)
    yield* discovery.withdraw({ partyId: 'p', runId: archive.id })
    expect((yield* list()).rows).toMatchObject([{ runId: standalone.id }])
    yield* load('instagram-zip/1', 'followers_1.json', '@different')
    expect((yield* list()).total).toBe(2)
    expect(
      yield* db.number(
        "SELECT count(*) n FROM discovery_evidence WHERE data LIKE '%@unchecked%' OR data LIKE '%@different%'"
      )
    ).toBe(0)
  })
)
