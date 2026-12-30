import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as S from 'effect/Schema'
import * as TestClock from 'effect/testing/TestClock'
import { declaredProfiles } from '../../src/main/lib/legacy/PartyDeclarations.driver.js'
import { parseParticipant } from '../../src/main/lib/legacy/PartyParticipant.driver.js'
import { makeDirectory } from '../../src/main/lib/parties/PartyDirectory.js'
import { page, requests } from '../../src/shared/Parties.model.js'
import { ReviewRow } from '../../src/shared/PartyDiscovery.model.js'
import { beforeDiscovery } from './before-discovery.mjs'
import { beforeVisits } from './before-visits.mjs'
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
  'keeps missing, retired and joined saved positions separate from eligible pasted profiles',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const current = 'https://x.com/new_rei'
    const old = 'https://x.com/retired'
    yield* manual(app, { partyId: 'p', action: 'link', urls: [first, current, old] })
    const [target, retired] = yield* app.directory.resolve([current, old])
    yield* manual(app, { partyId: 'p', action: 'join', accountId: 'a', targetId: target.accountId })
    yield* manual(app, { partyId: 'p', action: 'retire', accountId: retired.accountId })
    const ids = ['gone', retired.accountId, 'a']
    const run = yield* app.discovery.discover(1, start([second], 'stale-saved', ids))
    const { rows } = yield* review(app, run)
    expect(rows.slice(0, 3)).toMatchObject(
      ids.map((savedId, index) => ({
        savedId,
        position: index + 1,
        problem: 'changed',
        candidate: null,
        source: 'saved'
      }))
    )
    expect(rows.map((row) => row.original)).toEqual(['gone', old, first, second])
    expect(rows[3]).toMatchObject({ problem: 'eligible', position: 4 })
    const preview = yield* app.discovery.preview(1, proposed([rows[3].candidate]))
    yield* app.apply(preview.token)
    yield* manual(app, { partyId: 'p', action: 'restore', accountId: retired.accountId })
    expect((yield* review(app, run)).rows[1]).toMatchObject({ problem: 'changed', candidate: null })
    expect((yield* app.discovery.review(1, check('queue'))).total).toBe(0)
    yield* app.db.validate()
  })
)

const renamedRei = 'https://x.com/new_rei'
const joinRei = Effect.fnUntraced(function* (app) {
  yield* manual(app, { partyId: 'p', action: 'link', urls: [first, renamedRei] })
  const [{ accountId }] = yield* app.directory.resolve([renamedRei])
  yield* manual(app, { partyId: 'p', action: 'join', accountId: 'a', targetId: accountId })
  return accountId
})

for (const action of ['reject', 'unlink']) {
  it.effect(
    `shares a ${action} decision when both handles were candidates before joining`,
    Effect.fnUntraced(function* () {
      const app = yield* fixture()
      const batch = yield* app.discovery.discover(1, start([first, renamedRei]))
      const original = (yield* review(app, batch)).rows
      expect(original[0].candidate.id).not.toBe(original[1].candidate.id)
      const accountId = yield* joinRei(app)
      yield* manual(app, { partyId: 'p', action: 'unlink', accountId })
      const queue = yield* app.discovery.review(1, check('queue'))
      expect(queue.total).toBe(1)
      const candidate = queue.rows[0].candidate
      expect((yield* review(app, batch)).rows.map((row) => row.candidate)).toEqual([
        candidate,
        candidate
      ])
      expect((yield* app.connections.list(1, { partyId: 'p', kind: 'suggestion' })).total).toBe(1)
      const evidence = yield* app.discovery.review(
        1,
        check('evidence', { candidateId: candidate.id })
      )
      expect(evidence.rows.map((item) => item.original).sort()).toEqual([renamedRei, first])
      for (const { candidate: stale } of original) {
        yield* failWith(app.discovery.preview(1, proposed([stale])), 'stalePreview')
        yield* failWith(app.discovery.decide(1, decision(stale, 'reject', 'stale')), 'stalePreview')
      }
      if (action === 'reject') {
        yield* app.discovery.decide(1, decision(candidate, 'reject'))
      } else {
        const preview = yield* app.discovery.preview(1, proposed([candidate]))
        yield* app.apply(preview.token)
        const [accepted] = (yield* review(app, batch)).rows
        const unlink = yield* app.discovery.preview(1, proposed([accepted.candidate], 'unlink'))
        yield* app.apply(unlink.token)
      }
      const again = yield* app.open()
      for (const urls of [
        [first, renamedRei],
        [renamedRei, first]
      ]) {
        const replay = yield* again.discovery.discover(1, start(urls, urls[0]))
        const { rows } = yield* review(again, replay)
        expect(rows.map((row) => row.original)).toEqual(urls)
        expect(rows.map((row) => row.candidate.id)).toEqual([candidate.id, candidate.id])
        const state = action === 'reject' ? 'rejected' : 'withdrawn'
        expect(rows.map((row) => row.state)).toEqual([state, state])
        expect((yield* again.discovery.review(1, check('queue'))).total).toBe(0)
        expect((yield* again.connections.list(1, { partyId: 'p', kind: 'suggestion' })).total).toBe(
          0
        )
        yield* failWith(again.discovery.preview(1, proposed([rows[0].candidate])), 'conflict')
      }
      yield* manual(again, { partyId: 'p', action: 'link', accountId })
      yield* manual(again, { partyId: 'p', action: 'retire', accountId })
      const unused = original.find((row) => row.candidate.id !== candidate.id)
      const separate = yield* again.discovery.discover(1, start([unused.url], 'reuse'))
      expect((yield* review(again, separate)).rows[0]).toMatchObject({
        candidate: { id: unused.candidate.id },
        problem: 'former',
        state: 'pending'
      })
      yield* again.db.validate()
    })
  )
}

it.effect(
  'retains prior decisions per Party and restores independent candidates on Undo Join',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const batch = yield* app.discovery.discover(1, start([first, renamedRei]))
    const [old, current] = (yield* review(app, batch)).rows
    yield* app.discovery.decide(1, decision(current.candidate, 'defer'))
    yield* app.discovery.decide(1, decision(old.candidate, 'reject'))
    const other = yield* app.discovery.discover(1, { ...start([renamedRei, first]), partyId: 'q' })
    yield* joinRei(app)
    expect((yield* app.discovery.review(1, check('queue'))).total).toBe(0)
    const independent = yield* app.discovery.review(1, { partyId: 'q', view: 'queue' })
    expect(independent.rows).toMatchObject([{ state: 'pending', runId: other.id }])
    const grouped = yield* app.discovery.history(1, { partyId: 'p', candidateId: old.candidate.id })
    expect(grouped.rows.map((row) => row.reason).sort()).toEqual(['defer', 'reject'])
    const later = yield* app.discovery.discover(1, start([renamedRei], 'after-join'))
    expect((yield* review(app, later)).rows).toMatchObject([
      { state: 'rejected', candidate: { id: old.candidate.id } }
    ])
    const { undoId } = yield* app.directory.get('p')
    yield* manual(app, { partyId: 'p', action: 'undo', undoId })
    expect((yield* review(app, batch)).rows).toMatchObject([
      { state: 'rejected', candidate: { id: old.candidate.id } },
      { state: 'deferred', candidate: { id: current.candidate.id } }
    ])
    expect((yield* review(app, later)).rows).toMatchObject([
      { state: 'deferred', original: renamedRei, candidate: { id: current.candidate.id } }
    ])
    expect((yield* app.discovery.review(1, check('history'))).rows).toMatchObject([
      { url: first, state: 'rejected' }
    ])
    expect((yield* app.discovery.review(1, { partyId: 'q', view: 'queue' })).total).toBe(2)
    expect((yield* app.discovery.history(1, { partyId: 'p' })).total).toBe(2)
    yield* app.db.validate()
  })
)

it.effect(
  'separates a handle first discovered while joined from an earlier rejection on Undo Join',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const before = yield* app.discovery.discover(1, start([first]))
    const [old] = (yield* review(app, before)).rows
    yield* app.discovery.decide(1, decision(old.candidate, 'reject'))
    const target = yield* joinRei(app)
    const later = yield* app.discovery.discover(1, start([renamedRei], 'joined'))
    const [group] = (yield* review(app, later)).rows
    expect(group).toMatchObject({ state: 'rejected', candidate: { id: old.candidate.id } })
    const { undoId } = yield* app.directory.get('p')
    yield* manual(app, { partyId: 'p', action: 'undo', undoId })
    const again = yield* app.open()
    yield* failWith(again.discovery.decide(1, decision(group.candidate, 'reopen')), 'stalePreview')
    const [separate] = (yield* review(again, later)).rows
    expect(separate).toMatchObject({ state: 'pending', accountId: target, url: renamedRei })
    expect(separate.candidate.id).not.toBe(old.candidate.id)
    expect((yield* again.discovery.review(1, check('history'))).rows).toMatchObject([
      { account: 'rei', url: first, state: 'rejected' }
    ])
    expect((yield* again.discovery.review(1, check('queue'))).rows).toMatchObject([
      { account: 'new_rei', url: renamedRei, state: 'pending' }
    ])
    yield* manual(again, { partyId: 'p', action: 'unlink', accountId: target })
    const preview = yield* again.discovery.preview(1, proposed([separate.candidate]))
    expect(preview.rows).toMatchObject([{ accountId: target }])
    yield* again.apply(preview.token)
    expect((yield* review(again, before)).rows[0].state).toBe('rejected')
    yield* again.db.validate()
  })
)

it.effect(
  'keeps repeated positions with the right account when undoing a join after the first paste',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    yield* joinRei(app)
    const batch = yield* app.discovery.discover(1, start([first, renamedRei, renamedRei, first]))
    const joined = (yield* review(app, batch)).rows
    expect(joined.map((row) => row.duplicateOf)).toEqual([null, 1, 1, 1])
    expect((yield* app.discovery.review(1, check('queue'))).total).toBe(1)
    const { undoId } = yield* app.directory.get('p')
    yield* manual(app, { partyId: 'p', action: 'undo', undoId })
    const again = yield* app.open()
    const { rows } = yield* review(again, batch)
    expect(rows.map((row) => row.duplicateOf)).toEqual([null, null, 2, 1])
    expect(rows[0].candidate.id).not.toBe(rows[1].candidate.id)
    expect(rows[2].candidate).toEqual(rows[1].candidate)
    expect(rows[3].candidate).toEqual(rows[0].candidate)
    expect((yield* again.discovery.review(1, check('queue'))).total).toBe(2)
    expect((yield* again.connections.list(1, { partyId: 'p', kind: 'suggestion' })).total).toBe(2)
    yield* again.db.validate()
  })
)

it.effect(
  'seeks recorded candidates and evidence for a queue page and each explanation',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const statements = []
    const trace =
      (method) =>
      (schema, text, ...args) => {
        if (text.includes('WITH votes')) {
          statements.push([method, text, args])
        }
        return app.db[method](schema, text, ...args)
      }
    const { discovery } = makeDirectory({
      ...app,
      db: { ...app.db, first: trace('first'), rows: trace('rows') }
    })
    yield* discovery.discover(1, start([first]))
    expect((yield* discovery.review(1, check('queue'))).total).toBe(1)
    expect(statements.map(([method]) => method)).toEqual(['rows', 'first'])
    for (const [method, query, args] of statements) {
      const steps = yield* app.db.rows(
        S.Struct({ detail: S.String }),
        `EXPLAIN QUERY PLAN ${query}`,
        ...args
      )
      const plan = steps.map((row) => row.detail).join('\n')
      expect(plan).toContain(method === 'rows' ? 'review_by_party' : 'review_group')
      expect(plan).toContain('evidence_support (candidate_id=?)')
      expect(plan).not.toMatch(/SCAN (member|e)\b/)
    }
  })
)

it.effect(
  'combines conflicting identity evidence across candidates on join and rechecks it on withdrawal',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const records = []
    for (const [url, native] of [
      [first, '101'],
      [renamedRei, '202']
    ]) {
      const run = yield* app.discovery.ingest(1, {
        ...start([], native),
        source: 'discord',
        parser: 'fixture/1',
        detail: '',
        status: 'complete',
        observations: [
          {
            ...field,
            source: 'discord',
            origin: native,
            namespace: 'x',
            url,
            original: url,
            native,
            verified: true,
            visible: true,
            revoked: false,
            savedId: null
          }
        ]
      })
      records.push(run)
    }
    const accountId = yield* joinRei(app)
    yield* manual(app, { partyId: 'p', action: 'unlink', accountId })
    const { rows } = yield* app.discovery.review(1, check('queue'))
    expect(rows).toMatchObject([{ contradictions: 1, score: 0 }])
    const extra = yield* app.discovery.discover(1, start([second], 'extra'))
    const [other] = (yield* review(app, extra)).rows
    yield* failWith(
      app.discovery.preview(1, proposed([rows[0].candidate, other.candidate])),
      'conflict'
    )
    yield* app.discovery.withdraw({ partyId: 'p', runId: records[1].id })
    const remaining = (yield* review(app, records[0])).rows[0]
    expect(remaining).toMatchObject({ native: '101', contradictions: 0, problem: 'eligible' })
    const preview = yield* app.discovery.preview(
      1,
      proposed([remaining.candidate, other.candidate])
    )
    expect(preview.changes).toBe(2)
    yield* app.db.validate()
  })
)

it.effect(
  'accepts an unclaimed alias in a batch and corrects only its canonical account after restart',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const renamed = 'https://x.com/new_rei'
    yield* manual(app, { partyId: 'p', action: 'link', urls: [first, renamed] })
    const [{ accountId }] = yield* app.directory.resolve([renamed])
    yield* manual(app, { partyId: 'p', action: 'join', accountId: 'a', targetId: accountId })
    yield* manual(app, { partyId: 'p', action: 'unlink', accountId })
    const run = yield* app.discovery.discover(1, start([first, second, renamed]))
    const { rows } = yield* review(app, run)
    expect(rows[0]).toMatchObject({ accountId, problem: 'eligible' })
    expect(rows[2]).toMatchObject({
      accountId,
      problem: 'duplicate',
      duplicateOf: 1,
      original: renamed
    })
    expect((yield* app.discovery.review(1, check('queue'))).total).toBe(2)
    const preview = yield* app.discovery.preview(
      1,
      proposed(rows.slice(0, 2).map((row) => row.candidate))
    )
    expect(preview.changes).toBe(2)
    const accepted = yield* app.apply(preview.token)
    const again = yield* app.open()
    expect(yield* again.apply(preview.token)).toEqual(accepted)
    const [alias, other] = (yield* review(again, run)).rows
    expect(alias).toMatchObject({ state: 'accepted', owner: 'p', accountId })
    const unlink = yield* again.discovery.preview(1, proposed([alias.candidate], 'unlink'))
    expect(unlink.rows).toMatchObject([{ accountId }])
    yield* again.apply(unlink.token)
    expect(yield* again.directory.resolve([first, renamed, second])).toMatchObject([
      { accountId, owner: null },
      { accountId, owner: null },
      { accountId: other.accountId, owner: { id: 'p' } }
    ])
    expect((yield* review(again, run)).rows.map((row) => row.state)).toEqual([
      'withdrawn',
      'accepted',
      'withdrawn'
    ])
    const current = yield* again.discovery.discover(1, start([renamed], 'repeat-current'))
    expect((yield* review(again, current)).rows[0]).toMatchObject({
      accountId,
      state: 'withdrawn',
      candidate: { id: alias.candidate.id },
      original: renamed
    })
    expect((yield* again.discovery.review(1, check('queue'))).total).toBe(0)
    yield* manual(again, { partyId: 'p', action: 'link', accountId })
    yield* manual(again, { partyId: 'p', action: 'retire', accountId })
    const old = yield* again.discovery.discover(1, start([first], 'retired'))
    const [suppressed] = (yield* review(again, old)).rows
    expect(suppressed).toMatchObject({ state: 'withdrawn', problem: 'former', formerId: accountId })
    yield* again.discovery.decide(1, decision(suppressed.candidate, 'reopen'))
    const [former] = (yield* again.discovery.review(1, check('queue'))).rows
    const restore = yield* again.discovery.preview(1, proposed([former.candidate], 'restore'))
    expect(restore.rows).toMatchObject([{ accountId }])
    yield* again.db.validate()
  })
)

it.effect(
  'respects a rejection across a joined rename without extending it to a separate current account',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const renamed = 'https://x.com/new_rei'
    yield* manual(app, { partyId: 'p', action: 'link', urls: [first, renamed] })
    const [{ accountId }] = yield* app.directory.resolve([renamed])
    yield* manual(app, { partyId: 'p', action: 'join', accountId: 'a', targetId: accountId })
    yield* manual(app, { partyId: 'p', action: 'unlink', accountId })
    const run = yield* app.discovery.discover(1, start([renamed]))
    const [row] = (yield* review(app, run)).rows
    yield* app.discovery.decide(1, decision(row.candidate, 'reject'))
    const again = yield* app.open()
    const repeat = yield* again.discovery.discover(1, start([first], 'alias'))
    const [alias] = (yield* review(again, repeat)).rows
    expect(alias).toMatchObject({
      original: first,
      account: 'rei',
      state: 'rejected',
      candidate: { id: row.candidate.id }
    })
    expect((yield* again.discovery.review(1, check('queue'))).total).toBe(0)
    yield* manual(again, { partyId: 'p', action: 'link', accountId })
    yield* manual(again, { partyId: 'p', action: 'retire', accountId })
    const separate = yield* again.discovery.discover(1, start([first], 'former'))
    const [former] = (yield* review(again, separate)).rows
    expect(former).toMatchObject({ problem: 'former', state: 'pending', formerId: accountId })
    const preview = yield* again.discovery.preview(1, proposed([former.candidate], 'separate'))
    yield* again.apply(preview.token)
    expect((yield* review(again, separate)).rows[0].accountId).not.toBe(accountId)
    expect((yield* review(again, run)).rows[0].state).toBe('rejected')
    yield* again.db.validate()
  })
)

it.effect(
  'checks every joined identity for conflicts and excludes a follow from the account itself',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const { db, discovery } = app
    const renamed = 'https://x.com/new_rei'
    yield* manual(app, { partyId: 'p', action: 'link', urls: [first, renamed] })
    const [{ accountId }] = yield* app.directory.resolve([renamed])
    yield* db.exec("INSERT INTO social_actor VALUES('former','x','x/rei','rei','101','a')")
    yield* manual(app, { partyId: 'p', action: 'join', accountId: 'a', targetId: accountId })
    yield* db.exec(
      `INSERT INTO social_run(id,request_id,account_id,site,handle,url,listing,tool,version,started,status)
        VALUES('self','one',?,'x','new_rei',?,'following','fixture','1',1,'observed')`,
      accountId,
      renamed
    )
    yield* db.exec("INSERT INTO social_follow VALUES('follow','self','former',10)")
    const linked = yield* discovery.discover(1, start([first]))
    const [alias] = (yield* review(app, linked)).rows
    expect(alias).toMatchObject({ accountId, native: '101', neighbors: 0 })
    yield* manual(app, { partyId: 'p', action: 'unlink', accountId })
    yield* db.exec(
      "INSERT INTO social_actor VALUES('later','x','x/new_rei','new_rei','202',?)",
      accountId
    )
    const current = yield* discovery.discover(1, start([renamed], 'current'))
    const [conflict] = (yield* review(app, current)).rows
    expect(conflict).toMatchObject({ problem: 'conflict', score: 0 })
    yield* failWith(discovery.preview(1, proposed([conflict.candidate])), 'conflict')
    yield* db.validate()
  })
)

for (const ownId of [null, '202']) {
  it.effect(
    `keeps an identifier with its original handle after Undo Join (target ID ${ownId})`,
    Effect.fnUntraced(function* () {
      const app = yield* fixture()
      const before = yield* app.discovery.discover(1, start([renamedRei]))
      const [initial] = (yield* review(app, before)).rows
      yield* app.discovery.decide(1, decision(initial.candidate, 'reject'))
      yield* app.db.exec("INSERT INTO social_actor VALUES('former','x','x/rei','rei','101','a')")
      const target = yield* joinRei(app)
      if (ownId !== null) {
        yield* app.db.exec(
          "INSERT INTO social_actor VALUES('current','x','x/new_rei','new_rei',?,?)",
          ownId,
          target
        )
      }
      const during = yield* app.discovery.discover(1, start([renamedRei], 'during'))
      const { undoId } = yield* app.directory.get('p')
      yield* manual(app, { partyId: 'p', action: 'undo', undoId })
      const again = yield* app.open()
      const state = ownId === null ? 'rejected' : 'pending'
      const [current] = (yield* review(again, during)).rows
      expect(current).toMatchObject({
        accountId: target,
        native: ownId,
        state,
        score: initial.score + (ownId === null ? 0 : 2),
        contradictions: 0
      })
      expect((yield* again.discovery.review(1, check('queue'))).total).toBe(ownId === null ? 0 : 1)
      const former = yield* again.discovery.discover(1, start([first], 'after'))
      expect((yield* review(again, former)).rows[0]).toMatchObject({
        accountId: 'a',
        native: '101'
      })
      expect((yield* review(again, before)).rows[0]).toMatchObject({ native: null, state })
      yield* again.db.validate()
    })
  )
}

const withPhoto = Effect.fnUntraced(function* () {
  const app = yield* fixture()
  const path = join(app.root, 'photo.jpg')
  writeFileSync(path, 'fixture')
  yield* manual(app, { partyId: 'p', action: 'link', accountId: 'a' })
  yield* app.evidence.ingest([
    {
      stamp: 'stamp',
      digest: yield* app.db.digest('fixture'),
      source: {
        path,
        profile: { site: 'x', account: 'rei', url: first },
        listing: 'posts',
        post: '42',
        taskId: 'task',
        reason: 'publisher',
        uncertain: false,
        savedAt: 1
      }
    }
  ])
  yield* manual(app, { partyId: 'p', action: 'unlink', accountId: 'a' })
  return app
})
const splitRei = Effect.fnUntraced(function* (app) {
  const { id } = yield* app.db.one(
    S.Struct({ id: S.String }),
    "SELECT id FROM observation WHERE account_id='a'"
  )
  yield* manual(app, { partyId: 'p', action: 'split', accountId: 'a', observationIds: [id] })
  const { rows } = yield* app.directory.profiles(1, { partyId: 'p' })
  return rows.find((row) => row.accountId !== 'a').accountId
})

it.effect(
  'preserves the accepted claim, its explanation and Unlink after Undo Split and restart',
  Effect.fnUntraced(function* () {
    const app = yield* withPhoto()
    const run = yield* app.discovery.discover(1, start([first]))
    const [{ candidate }] = (yield* review(app, run)).rows
    const preview = yield* app.discovery.preview(1, proposed([candidate]))
    yield* app.apply(preview.token)
    const evidence = (store) => store.connections.list(1, { partyId: 'p', kind: 'evidence' })
    const [reason] = (yield* evidence(app)).rows
    yield* splitRei(app)
    const { undoId } = yield* app.directory.get('p')
    yield* manual(app, { partyId: 'p', action: 'undo', undoId })
    const again = yield* app.open()
    const [accepted] = (yield* review(again, run)).rows
    expect(accepted).toMatchObject({ accountId: 'a', owner: 'p', files: 1, state: 'accepted' })
    expect((yield* again.discovery.history(1, { partyId: 'p' })).rows).toMatchObject([
      { reason: 'accept', accountId: 'a' }
    ])
    expect((yield* evidence(again)).rows).toEqual([reason])
    const correction = yield* again.discovery.preview(1, proposed([accepted.candidate], 'unlink'))
    expect(correction.rows).toMatchObject([{ accountId: 'a', files: 1 }])
    yield* again.db.validate()
  })
)

for (const action of ['reject', 'unlink']) {
  for (const splitFirst of [true, false]) {
    it.effect(
      `retains a saved account's ${action} across ${splitFirst ? 'retiring a namesake' : 'splitting a handle'}`,
      Effect.fnUntraced(function* () {
        const app = yield* withPhoto()
        const link = () => manual(app, { partyId: 'p', action: 'link', accountId: 'a' })
        const unlink = () => manual(app, { partyId: 'p', action: 'unlink', accountId: 'a' })
        const split = Effect.fnUntraced(function* () {
          yield* link()
          const other = yield* splitRei(app)
          yield* unlink()
          return other
        })
        const namesake = splitFirst ? yield* split() : null
        const run = yield* app.discovery.discover(1, start([], 'saved', ['a']))
        const [{ candidate }] = (yield* review(app, run)).rows
        if (action === 'reject') {
          yield* app.discovery.decide(1, decision(candidate, 'reject'))
        } else {
          const preview = yield* app.discovery.preview(1, proposed([candidate]))
          yield* app.apply(preview.token)
          const [accepted] = (yield* review(app, run)).rows
          const undo = yield* app.discovery.preview(1, proposed([accepted.candidate], 'unlink'))
          yield* app.apply(undo.token)
        }
        const other = namesake ?? (yield* split())
        if (splitFirst) {
          yield* manual(app, { partyId: 'p', action: 'retire', accountId: other })
        }
        const again = yield* app.open()
        const replay = yield* again.discovery.discover(1, start([], 'replay', ['a']))
        const state = action === 'reject' ? 'rejected' : 'withdrawn'
        expect((yield* review(again, replay)).rows).toMatchObject([
          { accountId: 'a', state, candidate: { id: candidate.id } }
        ])
        expect((yield* again.discovery.review(1, check('queue'))).total).toBe(0)
        if (!splitFirst) {
          const separate = yield* again.discovery.discover(1, start([first], 'other', [other]))
          const [saved, bare] = (yield* review(again, separate)).rows
          expect(saved).toMatchObject({ state: 'pending', accountId: other })
          expect(saved.candidate.id).not.toBe(candidate.id)
          expect(bare).toMatchObject({ problem: 'ambiguous', accountId: null })
          expect(bare.candidate.id).not.toBe(candidate.id)
          yield* failWith(again.discovery.preview(1, proposed([bare.candidate])), 'conflict')
        }
        yield* again.db.exec("INSERT INTO social_actor VALUES('actor','x','x/rei','rei','101','a')")
        const novel = yield* again.discovery.discover(1, start([], 'new-id', ['a']))
        expect((yield* review(again, novel)).rows).toMatchObject([
          { native: '101', state: 'pending', candidate: { id: candidate.id } }
        ])
        yield* again.db.validate()
      })
    )
  }
}

for (const initial of ['rejected', 'withdrawn']) {
  it.effect(
    `keeps a ${initial} saved account separate from a later ambiguous Defer across repeated splits`,
    Effect.fnUntraced(function* () {
      const app = yield* withPhoto()
      const acceptAndUnlink = Effect.fnUntraced(function* (store, run) {
        for (const action of ['accept', 'unlink']) {
          const [current] = (yield* review(store, run)).rows
          const preview = yield* store.discovery.preview(1, proposed([current.candidate], action))
          yield* store.apply(preview.token)
        }
      })
      if (initial === 'withdrawn') {
        const before = yield* app.discovery.discover(1, start([], 'before', ['a']))
        yield* acceptAndUnlink(app, before)
      }
      yield* manual(app, { partyId: 'p', action: 'link', accountId: 'a' })
      yield* splitRei(app)
      const batch = yield* app.discovery.discover(1, start([first], 'together', ['a']))
      const [saved, bare] = (yield* review(app, batch)).rows
      if (initial === 'rejected') {
        yield* app.discovery.decide(1, decision(saved.candidate, 'reject'))
      }
      yield* app.discovery.decide(1, decision(bare.candidate, 'defer'))
      const { undoId } = yield* app.directory.get('p')
      yield* manual(app, { partyId: 'p', action: 'undo', undoId })
      const again = yield* app.open()
      const same = yield* again.discovery.discover(1, start([first], 'sole', ['a']))
      for (const run of [batch, same]) {
        const { rows } = yield* review(again, run)
        expect(rows.map((row) => row.candidate.id)).toEqual([
          saved.candidate.id,
          saved.candidate.id
        ])
        expect(rows.map((row) => row.state)).toEqual([initial, initial])
      }
      expect((yield* again.discovery.review(1, check('queue'))).total).toBe(0)
      const [sole] = (yield* review(again, same)).rows
      yield* again.discovery.decide(1, decision(sole.candidate, 'reopen'))
      const final = initial === 'rejected' ? 'withdrawn' : 'rejected'
      if (final === 'withdrawn') {
        yield* manual(again, { partyId: 'p', action: 'unlink', accountId: 'a' })
        yield* acceptAndUnlink(again, same)
        yield* manual(again, { partyId: 'p', action: 'link', accountId: 'a' })
      } else {
        const [current] = (yield* review(again, same)).rows
        yield* again.discovery.decide(1, decision(current.candidate, 'reject'))
      }
      yield* splitRei(again)
      const restored = yield* app.open()
      expect((yield* review(restored, batch)).rows).toMatchObject([
        { accountId: 'a', state: final, candidate: { id: saved.candidate.id } },
        {
          accountId: null,
          state: 'deferred',
          problem: 'ambiguous',
          candidate: { id: bare.candidate.id }
        }
      ])
      expect((yield* restored.discovery.review(1, check('queue'))).rows).toMatchObject([
        { state: 'deferred', candidate: { id: bare.candidate.id } }
      ])
      expect(
        (yield* restored.discovery.history(1, { partyId: 'p', candidateId: bare.candidate.id }))
          .rows
      ).toMatchObject([{ reason: 'defer' }])
      yield* restored.db.validate()
    })
  )
}

it.effect(
  'ranks split saved profiles independently when each has a different provider ID',
  Effect.fnUntraced(function* () {
    const app = yield* withPhoto()
    yield* manual(app, { partyId: 'p', action: 'link', accountId: 'a' })
    const other = yield* splitRei(app)
    yield* manual(app, { partyId: 'p', action: 'unlink', accountId: 'a' })
    yield* app.db.exec(
      `INSERT INTO social_actor VALUES('old','x','native:101','rei','101','a'),
        ('new','x','native:202','rei','202',?)`,
      other
    )
    const run = yield* app.discovery.discover(1, start([], 'split', ['a', other]))
    expect((yield* review(app, run)).rows).toMatchObject([
      { native: '101', score: 6, accountId: 'a', problem: 'split' },
      { native: '202', score: 6, accountId: other, problem: 'linked' }
    ])
  })
)

it.effect(
  'keeps a retired acceptance and its file separate from a new account at the same address',
  Effect.fnUntraced(function* () {
    const app = yield* withPhoto()
    const run = yield* app.discovery.discover(1, start([first]))
    const [{ candidate }] = (yield* review(app, run)).rows
    const preview = yield* app.discovery.preview(1, proposed([candidate]))
    yield* app.apply(preview.token)
    yield* manual(app, { partyId: 'p', action: 'retire', accountId: 'a' })
    const again = yield* app.open()
    const repeat = yield* again.discovery.discover(1, start([first, second], 'repeat'))
    const [former, other] = (yield* review(again, repeat)).rows
    expect(former).toMatchObject({ state: 'pending', problem: 'former', formerId: 'a' })
    expect(former.candidate.id).not.toBe(candidate.id)
    yield* failWith(
      again.discovery.preview(1, proposed([former.candidate, other.candidate])),
      'conflict'
    )
    const restore = yield* again.discovery.preview(1, proposed([former.candidate], 'restore'))
    expect(restore.rows).toMatchObject([{ accountId: 'a', files: 1 }])
    const separate = yield* again.discovery.preview(1, proposed([former.candidate], 'separate'))
    expect(separate.rows).toMatchObject([{ accountId: null, files: 0 }])
    yield* again.apply(separate.token)
    const reopened = yield* app.open()
    const [old] = (yield* review(reopened, run)).rows
    expect(old).toMatchObject({ accountId: 'a', owner: 'p', files: 1, state: 'accepted' })
    const [current] = (yield* review(reopened, repeat)).rows
    expect(current).toMatchObject({ owner: 'p', files: 0, state: 'accepted' })
    expect(current.accountId).not.toBe('a')
    expect((yield* reopened.discovery.review(1, check('history'))).total).toBe(2)
    const undo = yield* reopened.discovery.preview(1, proposed([current.candidate], 'unlink'))
    yield* reopened.apply(undo.token)
    expect((yield* review(reopened, run)).rows[0]).toMatchObject({ owner: 'p', files: 1 })
    yield* reopened.db.validate()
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
    const again = yield* app.open()
    const repeat = yield* again.discovery.discover(1, start([second], 'after-undo'))
    const [next] = (yield* review(again, repeat)).rows
    expect(next).toMatchObject({ problem: 'former', state: 'pending', formerId: former.formerId })
    expect(next.candidate.id).not.toBe(former.candidate.id)
    expect((yield* review(again, run)).rows[1]).toMatchObject({
      state: 'accepted',
      accountId: former.formerId,
      owner: 'p'
    })
    const separate = yield* again.discovery.preview(1, proposed([next.candidate], 'separate'))
    expect(separate.rows[0].accountId).toBeNull()
    const retry = yield* again.discovery.preview(1, proposed([next.candidate], 'restore'))
    expect(retry.rows[0].accountId).toBe(former.formerId)
    yield* again.apply(retry.token)
    expect((yield* again.directory.resolve([second]))[0].owner.id).toBe('p')
    yield* again.db.validate()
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
    yield* beforeVisits(db)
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
    expect(yield* db.number('SELECT user_version n FROM pragma_user_version')).toBe(27)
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
  sections: ['profile', 'connections', 'media'].map((category) => ({ category, partial: false })),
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
      { category: 'profile', count: 2, status: 'complete' },
      { category: 'connections', count: 1, status: 'complete' },
      { category: 'media', count: 1, status: 'complete' }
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
  'leaves the database available while fingerprinting a participant observation',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const started = yield* Deferred.make()
    const release = yield* Deferred.make()
    const digest = Effect.fnUntraced(function* (text) {
      if (text.startsWith('["p","fixture/1",')) {
        yield* Deferred.succeed(started, undefined)
        yield* Deferred.await(release)
      }
      return yield* app.db.digest(text)
    })
    const { discovery } = makeDirectory({ ...app, db: { ...app.db, digest } })
    const before = yield* app.db.metadata
    const { token } = yield* discovery.stage(1, 'p', data)
    const input = { partyId: 'p', token, positions: [1, 2] }
    const pending = yield* Effect.forkChild(discovery.importParticipant(1, input))
    yield* Deferred.await(started)
    const concurrent = yield* app.db.metadata.pipe(
      Effect.ensuring(Deferred.succeed(release, undefined))
    )
    expect(concurrent).toEqual(before)
    const result = yield* Fiber.join(pending)
    expect(result.count).toBe(2)
    expect(yield* discovery.importParticipant(1, input)).toEqual(result)
    expect((yield* app.db.metadata).revision).toBe(before.revision + 1)
  })
)

const parsedPreview = Effect.fnUntraced(function* (app, name, content) {
  const parsed = parseParticipant(name, Buffer.from(content))
  const rows = parsed.rows.map((row, index) => ({ ...row, position: index + 1 }))
  const preview = yield* app.discovery.stage(1, 'p', { ...parsed, rows })
  return { ...preview, rows }
})

it.effect(
  'previews missing, empty and incomplete Instagram sections before selecting any fields',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const profile = { profile_user: [{ string_map_data: { Username: { value: 'rei' } } }] }
    for (const [section, status] of [
      [{}, 'missing'],
      [{ relationships_following: [] }, 'empty'],
      [{ relationships_following: [{}] }, 'partial']
    ]) {
      const preview = yield* parsedPreview(
        app,
        'file.json',
        JSON.stringify({ ...profile, ...section })
      )
      expect(preview.categories).toEqual([
        { category: 'profile', count: 1, status: 'complete' },
        { category: 'connections', count: 0, status },
        { category: 'media', count: 0, status: 'missing' }
      ])
    }
    expect(yield* app.db.number('SELECT count(*) n FROM discovery_evidence')).toBe(0)
  })
)

const parsedImport = Effect.fnUntraced(function* (app, name, content) {
  const { token, rows } = yield* parsedPreview(app, name, content)
  const positions = rows.filter((row) => row.kind === 'declared').map((row) => row.position)
  return yield* app.discovery.importParticipant(1, { partyId: 'p', token, positions })
})

const xCard = (app, fields, format = 'vcard') => {
  const body =
    format === 'vcard'
      ? [
          'BEGIN:VCARD',
          'VERSION:4.0',
          'FN:Example',
          ...fields.map(([type, id]) => `X-SOCIALPROFILE;TYPE=${type};X-USERID=${id}:${first}`),
          'END:VCARD',
          ''
        ].join('\r\n')
      : JSON.stringify([
          'vcard',
          [
            ['version', {}, 'text', '4.0'],
            ['fn', {}, 'text', 'Example'],
            ...fields.map(([type, id]) => [
              'x-socialprofile',
              { type, 'x-userid': id },
              'uri',
              first
            ])
          ]
        ])
  return parsedImport(app, format === 'vcard' ? 'person.vcf' : 'person.json', body)
}

for (const format of ['vcard', 'jcard']) {
  it.effect(
    `checks both Twitter and X id orders in ${format} before a bulk preview`,
    Effect.fnUntraced(function* () {
      for (const [a, b] of [
        ['twitter', 'x'],
        ['X', 'Twitter']
      ]) {
        const app = yield* fixture()
        const run = yield* xCard(
          app,
          [
            [a, '101'],
            [b, '101'],
            [b, '202']
          ],
          format
        )
        const { rows } = yield* review(app, run)
        expect(rows.map((row) => [row.namespace, row.native])).toEqual([
          ['x', '101'],
          ['x', '202']
        ])
        expect(rows[0].label).toContain(a)
        const [conflict] = (yield* app.discovery.review(1, check('queue'))).rows
        expect(conflict).toMatchObject({ contradictions: 1, score: 0 })
        const other = yield* app.discovery.discover(1, start([second]))
        const [row] = (yield* review(app, other)).rows
        yield* failWith(
          app.discovery.preview(1, proposed([conflict.candidate, row.candidate])),
          'conflict'
        )
      }
    })
  )
}

it.effect(
  'keeps incompatible service IDs visible as problems without treating them as X identities',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const run = yield* xCard(app, [['instagram', '101']])
    expect((yield* review(app, run)).rows).toMatchObject([
      { url: first, native: '101', namespace: 'instagram', candidate: null, problem: 'invalid' }
    ])
    expect((yield* app.discovery.review(1, check('queue'))).total).toBe(0)
  })
)

for (const contactFirst of [true, false]) {
  it.effect(
    `reopens only on a changed X ID across ${contactFirst ? 'contact then Discord' : 'Discord then contact'} and restart`,
    Effect.fnUntraced(function* () {
      const app = yield* fixture()
      const offer = (context, contact, id) =>
        contact
          ? xCard(context, [['twitter', id]])
          : context.discovery.ingest(1, {
              partyId: 'p',
              source: 'discord',
              parser: 'fixture/1',
              requestId: `discord-${id}`,
              detail: '',
              status: 'complete',
              observations: [
                {
                  ...field,
                  kind: 'declared',
                  original: first,
                  url: first,
                  native: id,
                  namespace: 'x',
                  source: 'discord',
                  origin: 'another',
                  visible: true,
                  verified: true,
                  revoked: false,
                  savedId: null
                }
              ]
            })
      const initial = yield* offer(app, contactFirst, '101')
      const [row] = (yield* review(app, initial)).rows
      if (contactFirst) {
        yield* app.discovery.decide(1, decision(row.candidate, 'reject'))
      } else {
        const preview = yield* app.discovery.preview(1, proposed([row.candidate]))
        yield* app.apply(preview.token)
        yield* manual(app, { partyId: 'p', action: 'unlink', accountId: 'a' })
      }
      const again = yield* app.open()
      const queue = () => again.discovery.review(1, check('queue'))
      yield* offer(again, !contactFirst, '101')
      expect((yield* queue()).total).toBe(0)
      const newer = yield* offer(again, !contactFirst, '202')
      // Both the contact and Discord still report 101 independently.
      expect((yield* queue()).rows).toMatchObject([
        { native: '202', previousNative: '101', contradictions: 2, score: 0 }
      ])
      yield* again.discovery.withdraw({ partyId: 'p', runId: newer.id })
      expect((yield* queue()).total).toBe(0)
    })
  )
}

it.effect(
  'keeps a mismatched Discord field out of the queue and preserves both identifiers in the run',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const url = 'https://discord.com/users/7123456789012345678'
    const native = '6123456789012345678'
    const card = [
      'BEGIN:VCARD',
      'VERSION:4.0',
      'FN:Example',
      `X-SOCIALPROFILE;X-USERID=${native}:${url}`,
      'END:VCARD',
      ''
    ].join('\r\n')
    const run = yield* parsedImport(app, 'person.vcf', card)
    expect((yield* review(app, run)).rows).toMatchObject([
      { url, native, namespace: 'discord', problem: 'invalid', candidate: null }
    ])
    expect((yield* app.discovery.review(1, check('queue'))).total).toBe(0)
  })
)

for (const format of ['vcard', 'jcard']) {
  it.effect(
    `retains conflicting identities and collapses exact copies of a ${format} profile`,
    Effect.fnUntraced(function* () {
      const app = yield* fixture()
      const ids = ['101', '101', '202']
      const card =
        format === 'vcard'
          ? [
              'BEGIN:VCARD',
              'VERSION:4.0',
              'FN:Example',
              ...ids.map((id) => `X-SOCIALPROFILE;TYPE=instagram;X-USERID=${id}:${second}`),
              'END:VCARD',
              ''
            ].join('\r\n')
          : JSON.stringify([
              'vcard',
              [
                ['version', {}, 'text', '4.0'],
                ['fn', {}, 'text', 'Example'],
                ...ids.map((id) => [
                  'x-socialprofile',
                  { type: 'instagram', 'x-userid': id },
                  'uri',
                  second
                ])
              ]
            ])
      const run = yield* parsedImport(app, format === 'vcard' ? 'person.vcf' : 'person.json', card)
      const { rows } = yield* review(app, run)
      expect(rows.map((row) => row.native)).toEqual(['101', '202'])
      expect(rows[0].candidate.id).toBe(rows[1].candidate.id)
      expect(rows[0].origin).toBe(rows[1].origin)
      const [conflict] = (yield* app.discovery.review(1, check('queue'))).rows
      expect(conflict).toMatchObject({ origins: 1, contradictions: 1, score: 0 })
      const paste = yield* app.discovery.discover(1, start([first]))
      const [other] = (yield* review(app, paste)).rows
      yield* failWith(
        app.discovery.preview(1, proposed([other.candidate, conflict.candidate])),
        'conflict'
      )
    })
  )
}

it.live(
  'counts one Instagram declaration once across JSON and saved HTML and withdraws copies independently',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const profile = (username, target) =>
      parsedImport(
        app,
        'profile.json',
        JSON.stringify({
          profile_user: [
            {
              string_map_data: {
                Username: { value: username },
                Website: { value: target }
              }
            }
          ]
        })
      )
    const queue = Effect.fnUntraced(function* () {
      const { rows } = yield* app.discovery.review(1, check('queue'))
      expect(rows).toHaveLength(1)
      return rows[0]
    })
    const target = 'https://github.com/leaf'
    const original = yield* profile('Private_Declarer', target)
    const score = (yield* queue()).score
    const copy = yield* profile('private_declarer', 'https://github.com/Leaf')
    expect(copy.id).not.toBe(original.id)
    expect(
      yield* app.db.number(
        "SELECT count(*) n FROM discovery_evidence WHERE data LIKE '%private_declarer%' OR origin LIKE '%private_declarer%'"
      )
    ).toBe(0)
    const observations = yield* Effect.promise(() =>
      declaredProfiles(
        '<a rel="me" href="https://github.com/Leaf">profile</a>',
        'https://instagram.com/PRIVATE_DECLARER'
      )
    )
    const saved = yield* app.discovery.ingest(1, {
      partyId: 'p',
      requestId: 'html',
      source: 'profile',
      parser: 'saved-html/1',
      status: 'complete',
      detail: '',
      observations
    })
    expect(yield* queue()).toMatchObject({ score, origins: 1 })
    const independent = yield* profile('Different_Declarer', target)
    expect(yield* queue()).toMatchObject({ score: score + 3, origins: 2 })
    for (const run of [original, saved]) {
      yield* app.discovery.withdraw({ partyId: 'p', runId: run.id })
      expect(yield* queue()).toMatchObject({ score: score + 3, origins: 2 })
    }
    yield* app.discovery.withdraw({ partyId: 'p', runId: copy.id })
    expect(yield* queue()).toMatchObject({ score, origins: 1, runId: independent.id })
    const again = yield* app.open()
    expect((yield* again.discovery.review(1, check('queue'))).rows[0]).toMatchObject({
      score,
      origins: 1
    })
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

const importRows = (discovery) =>
  Effect.fnUntraced(function* (member, positions) {
    const rows = [
      { ...field, kind: 'fact', url: '', native: null, namespace: null, value: 'Name' },
      { ...field, position: 2, member }
    ]
    const { token } = yield* discovery.stage(1, 'p', { ...data, rows })
    return yield* discovery.importParticipant(1, { partyId: 'p', token, positions })
  })

it.effect(
  'removes a selected explanation on the next friend read when its original import is withdrawn',
  Effect.fnUntraced(function* () {
    const copied = []
    const app = yield* fixture({
      generation: () => 0,
      copy: (token) => Effect.sync(() => copied.push(token))
    })
    const { discovery, connections } = app
    const load = importRows(discovery)
    const first = yield* load('original.json', [1, 2])
    const [, row] = (yield* review(app, first)).rows
    const preview = yield* discovery.preview(1, proposed([row.candidate]))
    yield* app.apply(preview.token)
    const { accountId } = (yield* review(app, first)).rows[1]
    const [reason] = (yield* connections.list(1, { partyId: 'p', kind: 'evidence' })).rows
    const { token } = yield* connections.preview(1, {
      partyId: 'p',
      name: 'Friend',
      records: [`account/${accountId}`, reason.id]
    })
    const published = yield* connections.publish(1, { partyId: 'p', token })
    yield* connections.connect(published)
    const { client } = yield* connections.identify(copied[0])
    const read = () => connections.friend(copied[0], client)
    const earlier = yield* read()
    expect(earlier.records.map((record) => record.kind)).toEqual(['account', 'evidence'])
    const later = yield* load('later.json', [2])
    expect(yield* read()).toEqual(earlier)
    yield* discovery.withdraw({ partyId: 'p', runId: first.id })
    expect((yield* read()).records).toMatchObject([{ kind: 'account' }])
    expect((yield* review(app, later)).rows[0]).toMatchObject({ accountId, state: 'accepted' })
    expect((yield* discovery.history(1, { partyId: 'p' })).rows).toMatchObject([
      { reason: 'accept', runId: first.id }
    ])
  })
)

for (const removeChosenFirst of [true, false]) {
  it.effect(
    `binds acceptance to the second active import when withdrawing it ${removeChosenFirst ? 'first' : 'last'}`,
    Effect.fnUntraced(function* () {
      const copied = []
      const app = yield* fixture({
        generation: () => 0,
        copy: (token) => Effect.sync(() => copied.push(token))
      })
      const { discovery, connections } = app
      const load = importRows(discovery)
      const earlier = yield* load('original.json', [1, 2])
      yield* TestClock.adjust('1 hour')
      const chosen = yield* load('later.json', [2])
      const [, original] = (yield* review(app, earlier)).rows
      const [later] = (yield* review(app, chosen)).rows
      expect(later).toMatchObject({
        id: original.id,
        runId: chosen.id,
        acquired: chosen.started,
        member: 'later.json',
        position: 1,
        origins: 1
      })
      const preview = yield* discovery.preview(1, proposed([later.candidate]))
      yield* app.apply(preview.token)
      const history = (store) => store.discovery.history(1, { partyId: 'p' })
      const expected = [{ reason: 'accept', evidenceId: original.id, runId: chosen.id }]
      expect((yield* history(app)).rows).toMatchObject(expected)
      const reasons = (store) => store.connections.list(1, { partyId: 'p', kind: 'evidence' })
      const { rows } = yield* reasons(app)
      expect(rows).toMatchObject([{ runId: chosen.id, value: 'accept' }])
      const { accountId } = (yield* review(app, chosen)).rows[0]
      const { token } = yield* connections.preview(1, {
        partyId: 'p',
        name: 'Friend',
        records: [`account/${accountId}`, rows[0].id]
      })
      const published = yield* connections.publish(1, { partyId: 'p', token })
      yield* connections.connect(published)
      const { client } = yield* connections.identify(copied[0])
      const read = () => connections.friend(copied[0], client)
      const visible = yield* read()
      expect(visible.records.map((row) => row.kind)).toEqual(['account', 'evidence'])
      const order = removeChosenFirst ? [chosen, earlier] : [earlier, chosen]
      for (const run of order) {
        yield* discovery.withdraw({ partyId: 'p', runId: run.id })
        if (run === chosen || removeChosenFirst) {
          expect((yield* read()).records).toMatchObject([{ kind: 'account' }])
          expect((yield* reasons(app)).total).toBe(0)
        } else {
          expect(yield* read()).toEqual(visible)
          expect((yield* reasons(app)).rows).toEqual(rows)
        }
      }
      const again = yield* app.open()
      expect((yield* history(again)).rows).toMatchObject(expected)
      expect((yield* reasons(again)).total).toBe(0)
      const [accepted] = (yield* again.discovery.review(1, check('history'))).rows
      expect(accepted).toMatchObject({ accountId, state: 'accepted', withdrawn: true })
      const undo = yield* again.discovery.preview(1, proposed([accepted.candidate], 'unlink'))
      yield* again.apply(undo.token)
      expect((yield* again.directory.get('p')).accounts).toBe(0)
      yield* again.db.validate()
    })
  )
}

it.effect(
  'requires the reviewed run for decisions, retries and the ownership transaction',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const { discovery, db } = app
    const load = importRows(discovery)
    const earlier = yield* load('original.json', [1, 2])
    const chosen = yield* load('later.json', [2])
    const other = yield* discovery.discover(1, start([first], 'other'))
    const foreign = yield* discovery.discover(1, { ...start([first]), partyId: 'q' })
    const [, original] = (yield* review(app, earlier)).rows
    const [later] = (yield* review(app, chosen)).rows
    expect(later.candidate).toEqual({ ...original.candidate, runId: chosen.id })
    const missing = { ...later.candidate, runId: undefined }
    expect(S.is(requests.DecideAccount)(decision(missing, 'reject'))).toBe(false)
    expect(S.is(requests.PreviewReview)(proposed([missing]))).toBe(false)
    for (const runId of ['missing', other.id, foreign.id]) {
      const wrong = { ...later.candidate, runId }
      yield* failWith(discovery.preview(1, proposed([wrong])), 'stalePreview')
      yield* failWith(discovery.decide(1, decision(wrong, 'defer')), 'stalePreview')
    }
    const defer = decision(later.candidate, 'defer')
    const result = yield* discovery.decide(1, defer)
    expect(yield* discovery.decide(1, defer)).toEqual(result)
    yield* failWith(discovery.decide(1, decision(original.candidate, 'defer')), 'conflict')
    const [deferred] = (yield* review(app, chosen)).rows
    const preview = yield* discovery.preview(1, proposed([deferred.candidate]))
    // The worker must recheck the source even if the library revision is unchanged.
    yield* db.exec('UPDATE discovery_run SET withdrawn=1 WHERE id=?', chosen.id)
    yield* failWith(app.apply(preview.token), 'stalePreview')
    yield* failWith(discovery.preview(1, proposed([deferred.candidate])), 'stalePreview')
    yield* failWith(discovery.decide(1, decision(deferred.candidate, 'reject')), 'stalePreview')
    const again = yield* app.open()
    expect(yield* again.discovery.decide(1, defer)).toEqual(result)
    expect((yield* again.discovery.history(1, { partyId: 'p' })).rows).toMatchObject([
      { reason: 'defer', runId: chosen.id, evidenceId: original.id }
    ])
    expect((yield* again.directory.get('p')).accounts).toBe(0)
    yield* again.db.validate()
  })
)

it.effect(
  'keeps positions and decisions with their supporting import when a repeated row moves',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const { discovery } = app
    const load = importRows(discovery)
    const first = yield* load('original.json', [1, 2])
    const [, original] = (yield* review(app, first)).rows
    const { id: candidateId } = original.candidate
    expect(original).toMatchObject({
      position: 2,
      acquired: first.started,
      member: 'original.json'
    })
    yield* discovery.decide(1, decision(original.candidate, 'defer'))
    yield* TestClock.adjust('1 hour')
    const later = yield* load('later.json', [2])
    yield* discovery.withdraw({ partyId: 'p', runId: first.id })
    const expected = {
      id: original.id,
      position: 1,
      runId: later.id,
      acquired: later.started,
      member: 'later.json',
      origins: 1,
      state: 'deferred'
    }
    expect((yield* review(app, later)).rows).toMatchObject([expected])
    for (const args of [
      check('queue'),
      check('candidate', { candidateId }),
      check('evidence', { candidateId })
    ]) {
      expect((yield* discovery.review(1, args)).rows).toMatchObject([expected])
    }
    const [row] = (yield* discovery.review(1, check('queue'))).rows
    const preview = yield* discovery.preview(1, proposed([row.candidate]))
    yield* app.apply(preview.token)
    const { rows } = yield* app.connections.list(1, { partyId: 'p', kind: 'evidence' })
    expect(rows).toMatchObject([{ runId: later.id, value: 'accept' }])
    const { accountId } = (yield* review(app, later)).rows[0]
    yield* manual(app, { partyId: 'p', action: 'unlink', accountId })
    yield* discovery.withdraw({ partyId: 'p', runId: later.id })
    const again = yield* app.open()
    const history = yield* again.discovery.history(1, { partyId: 'p', candidateId })
    expect(history.rows.toSorted((a, b) => a.version - b.version)).toMatchObject([
      { reason: 'defer', evidenceId: original.id, runId: first.id },
      { reason: 'accept', evidenceId: original.id, runId: later.id },
      { reason: 'ownershipChanged', evidenceId: original.id, runId: later.id }
    ])
    yield* again.db.validate()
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
