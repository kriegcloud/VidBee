import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'
import {
  decidePartyUpdate,
  partyUpdateFiles,
  planPartyUpdate,
  recordPartyUpdate
} from '../../src/main/lib/parties/PartyUpdateFiles.js'

const sha = (letter) => letter.repeat(64)
const ref = {
  ...{ version: 1, updateId: 'u', partyId: 'p', accountId: 'a', mappedId: 'm' },
  ...{ receipt: 'old', path: '/media', volume: '1' }
}
const fixture = Effect.fnUntraced(function* (expected = 3) {
  const root = mkdtempSync(join(tmpdir(), 'party-update-files-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const db = yield* storage.open
  yield* db.exec("INSERT INTO party VALUES('p','Rei','person','first')")
  yield* db.exec(
    "INSERT INTO account(id,site,handle,url) VALUES('a','x','rei','https://x.com/rei')"
  )
  yield* db.exec("INSERT INTO claim VALUES('a','p')")
  yield* db.exec(
    `INSERT INTO mapped_post(id,observed_id,listing,post,url,expected) VALUES('m','a','posts','1','url',${expected})`
  )
  yield* db.exec(`INSERT INTO party_update(id,party_id,request_id,started,body) VALUES('u','p','test',1,
    '{"generation":0,"links":[{"accountId":"a","accountVersion":1,"link":"1.0","site":"x","url":"https://x.com/rei","name":"rei"}]}')`)
  const app = makePartyServices({ db, storage, files: {}, liveTask: () => false })
  /** One saved file: its digest, member ID, whether it is still there, and the task that saved it. */
  const file = Effect.fnUntraced(function* (
    letter,
    member,
    here,
    task = 'old',
    state = 'supported'
  ) {
    yield* db.exec(`INSERT INTO content(id,kind,sha) VALUES('${letter}','image','${sha(letter)}')`)
    yield* db.exec(
      `INSERT INTO occurrence(id,item_id,path,stamp,saved,available)
      VALUES('${letter}','${letter}','/media/${letter}.jpg','1:1:${letter.charCodeAt(0)}:1:1:1',5,${here ? 1 : 0})`
    )
    yield* db.exec(
      `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
      VALUES('${letter}','${letter}','a','a','posts','1','${member}','${task}','test','${state}')`
    )
  })
  yield* db.advance()
  const decide = (files, target = ref) =>
    Effect.map(decidePartyUpdate(app, target, files), ({ decisions, missing }) => ({
      answers: decisions.map((decision) => decision.outcome ?? decision.reason),
      missing
    }))
  return { app, db, file, decide }
})

it.effect(
  'recognizes a lost file by its key or bytes, whatever its position is',
  Effect.fnUntraced(function* () {
    const { app, db, file, decide } = yield* fixture()
    yield* file('a', '1', true)
    yield* file('b', '2', false)
    yield* file('c', '3', false)
    yield* db.advance()
    expect(yield* planPartyUpdate(app, ref)).toEqual({ wanted: ['2', '3'] })
    expect(
      yield* decide([
        { sha: sha('c') },
        { sha: sha('9'), member: '2' },
        { sha: sha('8'), member: '1' }
      ])
    ).toEqual({ answers: ['restored', 'restored', 'present'], missing: [] })
    // Two files with one key: neither is proven.
    expect(
      yield* decide([
        { sha: sha('9'), member: '2' },
        { sha: sha('8'), member: '2' },
        { sha: sha('c') },
        { sha: sha('c') }
      ])
    ).toEqual({
      answers: ['unproven', 'unproven', 'restored', 'repeated'],
      missing: [{ member: '2' }]
    })
    expect(yield* decide([{ sha: sha('b'), member: '2', post: 'other' }])).toEqual({
      answers: ['unrelated'],
      missing: [{ member: '2' }, { member: '3' }]
    })
    // A different post can share both bytes and local member labels with this one.
    expect(
      yield* decide([
        { sha: sha('b'), member: '2', post: 'other' },
        { sha: sha('9'), member: '2', post: '1' }
      ])
    ).toEqual({ answers: ['unrelated', 'restored'], missing: [{ member: '3' }] })
  })
)

it.effect(
  'accepts a file without a key only as the last one of a complete post',
  Effect.fnUntraced(function* () {
    const { app, db, file, decide } = yield* fixture()
    yield* file('a', '', true)
    yield* file('b', '', false)
    yield* file('c', '', true)
    yield* db.advance()
    expect(yield* planPartyUpdate(app, ref)).toEqual({ wanted: [] })
    const [a, c, other] = [{ sha: sha('a') }, { sha: sha('c') }, { sha: sha('9') }]
    expect((yield* decide([other, c, a])).answers).toEqual(['restored', 'present', 'present'])
    expect((yield* decide([other, a])).answers).toEqual(['unproven', 'present'])
    expect((yield* decide([other, { sha: sha('8') }, a])).answers).toEqual([
      'unproven',
      'unproven',
      'present'
    ])
  })
)

it.effect(
  'takes no hidden file for the lost one because a file of another kind fills the count',
  Effect.fnUntraced(function* () {
    const { db, file, decide } = yield* fixture(2)
    yield* file('a', '', false)
    yield* file('b', '', false)
    yield* file('d', '7', true, 'old', 'dismissed')
    yield* db.exec("INSERT INTO exclusion VALUES('p','a')")
    yield* db.exec("INSERT INTO mapped_member VALUES('m','8',0)")
    yield* db.advance()
    // These bytes are new. They can be the hidden file as well as the lost one.
    const either = { sha: sha('9') }
    for (const [other, reason] of [
      [{ sha: sha('1'), post: 'other' }, 'unrelated'],
      // Even a byte-for-byte copy of the hidden photo from a different post proves nothing here.
      [{ sha: sha('a'), post: 'other' }, 'unrelated'],
      [{ sha: sha('d'), member: '7' }, 'dismissed'],
      [{ sha: sha('2'), member: '8' }, 'withdrawn']
    ]) {
      expect((yield* decide([other, either])).answers).toEqual([reason, 'unproven'])
    }
    // The hidden file came as it was, so only the lost one is left.
    expect((yield* decide([{ sha: sha('a') }, either])).answers).toEqual(['excluded', 'restored'])
  })
)

it.effect(
  'does not use one file as two companions when its bytes and key disagree',
  Effect.fnUntraced(function* () {
    const { db, file, decide } = yield* fixture()
    yield* file('a', '1', true)
    yield* file('b', '2', true)
    yield* file('c', '', false)
    yield* file('d', '4', true, 'old', 'dismissed')
    yield* db.advance()
    expect(
      yield* decide([
        { sha: sha('a'), member: '2' },
        { sha: sha('d'), member: '4' },
        { sha: sha('9') }
      ])
    ).toEqual({ answers: ['present', 'dismissed', 'unproven'], missing: [{}] })
  })
)

it.effect(
  'finds nothing missing when one picture stands for two members of a post',
  Effect.fnUntraced(function* () {
    const { app, db, file, decide } = yield* fixture(2)
    yield* file('b', '1', false)
    yield* db.exec(
      `INSERT INTO occurrence(id,item_id,path,stamp,saved,available)
      VALUES('c','b','/media/c.jpg','1:1:99:1:1:1',5,0)`
    )
    yield* db.exec(
      `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
      VALUES('c','c','a','a','posts','1','2','old','test','supported')`
    )
    yield* db.advance()
    expect(yield* planPartyUpdate(app, ref)).toEqual({ wanted: ['1', '2'] })
    const files = ['1', '2'].map((member) => ({ sha: sha('b'), member }))
    expect(yield* decide(files)).toEqual({ answers: ['restored', 'repeated'], missing: [] })
    // Either place is right for it.
    const { decisions } = yield* decidePartyUpdate(app, ref, files)
    expect(decisions[0].former.map(({ path }) => path)).toEqual(['/media/b.jpg', '/media/c.jpg'])
  })
)

it.effect(
  'takes no unknown file for the lost one because a picture with two members leaves room for a stray',
  Effect.fnUntraced(function* () {
    const { db, file, decide } = yield* fixture(3)
    yield* file('a', '1', true)
    yield* db.exec(
      `INSERT INTO occurrence(id,item_id,path,stamp,saved,available)
      VALUES('twin','a','/media/twin.jpg','1:1:99:1:1:1',5,1)`
    )
    yield* db.exec(
      `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
      VALUES('twin','twin','a','a','posts','1','2','old','test','supported')`
    )
    yield* file('b', '', false)
    yield* db.exec('INSERT INTO ignored VALUES(?)', sha('d'))
    yield* db.exec(
      "INSERT INTO forgotten_file(task_id,sha,files) VALUES('elsewhere',?,1)",
      sha('d')
    )
    yield* file('e', '7', true, 'old', 'dismissed')
    yield* db.advance()
    const either = { sha: sha('9') }
    for (const [stray, reason] of [
      [{ sha: sha('d') }, 'forgotten'],
      [{ sha: sha('e'), member: '7' }, 'dismissed']
    ]) {
      expect((yield* decide([{ sha: sha('a'), member: '1' }, stray, either])).answers).toEqual([
        'present',
        reason,
        'unproven'
      ])
    }
  })
)

it.effect(
  'respects hidden, forgotten, dismissed, withdrawn, changed and offline files',
  Effect.fnUntraced(function* () {
    const { app, db, file, decide } = yield* fixture(9)
    yield* file('a', '1', false)
    yield* file('b', '2', true)
    yield* file('c', '3', true)
    yield* file('d', '4', false, 'old', 'dismissed')
    yield* file('e', '5', false)
    yield* db.exec("INSERT INTO exclusion VALUES('p','a')")
    yield* db.exec("INSERT INTO health_probe VALUES('b','changed'),('c','unavailable')")
    yield* db.exec("INSERT INTO mapped_member VALUES('m','6',0)")
    yield* db.exec(`INSERT INTO ignored VALUES('${sha('f')}')`)
    yield* db.exec(`INSERT INTO forgotten_file(task_id,sha,files) VALUES('old','${sha('f')}',1)`)
    yield* db.advance()
    const files = ['1', '2', '3', '4', '6'].map((member) => ({ sha: sha(`${member}`), member }))
    expect((yield* decide(files)).answers).toEqual([
      'excluded',
      'changed',
      'offline',
      'dismissed',
      'withdrawn'
    ])
    // A new key can be the forgotten file with other bytes, until that one has come as it was.
    const fresh = { sha: sha('7'), member: '7' }
    expect((yield* decide([fresh])).answers).toEqual(['unproven'])
    expect((yield* decide([fresh, { sha: sha('f'), post: 'other' }])).answers).toEqual([
      'unproven',
      'unrelated'
    ])
    expect((yield* decide([fresh, { sha: sha('f') }])).answers).toEqual(['new', 'forgotten'])

    yield* db.exec("INSERT INTO exclusion VALUES('p','e')")
    yield* db.advance()
    expect(yield* planPartyUpdate(app, ref)).toEqual({ reason: 'excluded' })
    yield* db.exec('DELETE FROM claim')
    yield* db.advance()
    expect((yield* Effect.flip(planPartyUpdate(app, ref))).code).toBe('missing')
  })
)

it.effect(
  'requires each forgotten file of this download before admitting an unfamiliar member',
  Effect.fnUntraced(function* () {
    const { db, file, decide } = yield* fixture(4)
    yield* file('a', '1', true)
    for (const [task, letter] of [
      ['old', 'b'],
      ['old', 'c'],
      ['elsewhere', 'd']
    ]) {
      yield* db.exec('INSERT INTO ignored VALUES(?)', sha(letter))
      yield* db.exec(
        'INSERT INTO forgotten_file(task_id,sha,files) VALUES(?,?,1)',
        task,
        sha(letter)
      )
    }
    yield* db.advance()
    const fresh = { sha: sha('9'), member: '9' }
    const original = { sha: sha('b') }
    for (const other of [original, { sha: sha('d') }]) {
      expect((yield* decide([fresh, original, other])).answers).toEqual([
        'unproven',
        'forgotten',
        'forgotten'
      ])
    }
    expect((yield* decide([fresh, original, { sha: sha('c') }])).answers).toEqual([
      'new',
      'forgotten',
      'forgotten'
    ])
  })
)

/** Forget one photo as the owner does, after every download of the post has saved it. */
const forget = Effect.fnUntraced(function* ({ app, db }, letter) {
  yield* db.exec('INSERT INTO ignored VALUES(?)', sha(letter))
  yield* app.evidence.forgetContent(letter, sha(letter))
  yield* db.advance()
})

const downloadAgain = Effect.fnUntraced(function* (app, taskId, members, uncertain = false) {
  yield* app.evidence.ingest(
    members.map(([letter, member], i) => ({
      source: {
        profile: { site: 'x', account: 'rei', url: 'https://x.com/rei' },
        listing: 'posts',
        post: '1',
        member,
        path: `/media/${taskId}-${i}.jpg`,
        reason: 'test',
        taskId,
        savedAt: 42,
        uncertain
      },
      stamp: `1:1:${i + 102}:1:1:1`,
      digest: sha(letter)
    }))
  )
})

it.effect(
  'does not count a forgotten file twice if an ordinary download sees it again',
  Effect.fnUntraced(function* () {
    const { app, db, file, decide } = yield* fixture(2)
    yield* file('a', '1', true)
    yield* file('b', '2', true)
    yield* forget({ app, db }, 'b')
    for (const taskId of ['again', 'again', 'third']) {
      yield* downloadAgain(app, taskId, [
        ['a', '1'],
        ['b', '2']
      ])
    }
    yield* db.exec('UPDATE mapped_post SET expected=3')
    yield* db.advance()
    const partial = { ...ref, receipt: null }
    const kept = { sha: sha('a'), member: '1' }
    const forgotten = { sha: sha('b'), member: '2' }
    const fresh = { sha: sha('c'), member: '3' }
    expect(yield* db.number('SELECT sum(files) n FROM forgotten_file')).toBe(3)
    expect(yield* db.number('SELECT count(*) n FROM observation')).toBe(3)
    expect(yield* planPartyUpdate(app, partial)).toEqual({ wanted: [] })
    expect((yield* decide([kept, forgotten, fresh], partial)).answers).toEqual([
      'present',
      'forgotten',
      'new'
    ])
    expect((yield* decide([kept, fresh], partial)).answers[1]).toBe('unproven')
  })
)

it.effect(
  'uses the download receipt when no other photo identifies the old task, but not for an uncertain source',
  Effect.fnUntraced(function* () {
    const { app, db, file } = yield* fixture(3)
    yield* file('b', '2', true)
    yield* forget({ app, db }, 'b')
    expect(yield* db.number('SELECT count(*) n FROM observation')).toBe(0)
    yield* db.exec(
      `INSERT INTO download_batch(id,scope,created,phase) VALUES('batch','{}',1,'complete')`
    )
    yield* db.exec(
      `INSERT INTO download_item(batch,identity,party,round,candidate,target,task,state)
      VALUES('batch','i','p',1,'{"mappedId":"m"}','{}','old','completed')`
    )
    yield* downloadAgain(app, 'again', [
      ['b', '2'],
      ['a', '1']
    ])
    expect(
      yield* db.number("SELECT coalesce(copies,0) n FROM forgotten_file WHERE task_id='again'")
    ).toBe(1)
    expect(yield* planPartyUpdate(app, { ...ref, receipt: null })).toEqual({ wanted: [] })
    yield* downloadAgain(app, 'uncertain', [['b', '2']], true)
    expect(
      yield* db.number("SELECT copies IS NULL n FROM forgotten_file WHERE task_id='uncertain'")
    ).toBe(1)
  })
)

it.effect(
  'retains two forgotten members with identical bytes after a manual download replaces the old receipts',
  Effect.fnUntraced(function* () {
    const { app, db, file, decide } = yield* fixture(4)
    yield* file('a', '1', true)
    yield* file('b', '2', true)
    yield* db.exec(
      `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
      SELECT 'other',occurrence_id,observed_id,account_id,listing,post,'3',task_id,reason,state
      FROM observation WHERE id='b'`
    )
    yield* forget({ app, db }, 'b')
    yield* downloadAgain(app, 'again', [
      ['a', '1'],
      ['b', '2'],
      ['b', '3']
    ])
    yield* app.evidence.removeTask('old')
    expect(yield* db.number('SELECT coalesce(copies,0) n FROM forgotten_file')).toBe(2)
    const first = { sha: sha('b'), member: '2' }
    const second = { sha: sha('b'), member: '3' }
    const changed = { sha: sha('c'), member: '3' }
    const fresh = { sha: sha('d'), member: '4' }
    expect((yield* decide([first, first, changed])).answers[2]).toBe('unproven')
    expect((yield* decide([first, second, fresh])).answers[2]).toBe('new')
  })
)

it.effect(
  'keeps a replay separate when the earlier count is unknown or belongs to another post',
  Effect.fnUntraced(function* () {
    const { app, db, file, decide } = yield* fixture(3)
    yield* file('a', '1', true)
    yield* file('b', '2', true)
    yield* forget({ app, db }, 'b')
    yield* db.exec('UPDATE forgotten_file SET copies=NULL')
    yield* db.exec(
      `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
      SELECT 'other',occurrence_id,observed_id,account_id,listing,'another',member,'elsewhere',reason,state
      FROM observation WHERE id='a'`
    )
    yield* db.exec(
      "INSERT INTO forgotten_file(task_id,sha,files,copies) VALUES('elsewhere',?,1,1)",
      sha('b')
    )
    yield* downloadAgain(app, 'again', [
      ['a', '1'],
      ['b', '2']
    ])
    expect(yield* db.number('SELECT count(*) n FROM forgotten_file WHERE copies IS NULL')).toBe(2)
    expect(yield* planPartyUpdate(app, { ...ref, receipt: null })).toEqual({ reason: 'forgotten' })
    expect(
      (yield* decide([
        { sha: sha('b'), member: '2' },
        { sha: sha('c'), member: '3' }
      ])).answers[1]
    ).toBe('unproven')
  })
)

it.effect(
  'counts a forgotten photo once when several downloads of the post saved it',
  Effect.fnUntraced(function* () {
    const { app, db, file, decide } = yield* fixture(3)
    yield* file('a', '1', true)
    yield* file('b', '2', true)
    yield* db.exec(
      `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
      SELECT 'again-'||id,occurrence_id,observed_id,account_id,listing,post,member,'again',reason,state
      FROM observation`
    )
    yield* forget({ app, db }, 'b')
    expect(yield* db.number('SELECT sum(files) n FROM forgotten_file')).toBe(2)
    const [kept, gone, fresh] = ['a', 'b', '9'].map((letter, index) => ({
      sha: sha(letter),
      member: `${index + 1}`
    }))
    const partial = { ...ref, receipt: null }
    expect(yield* planPartyUpdate(app, partial)).toEqual({ wanted: [] })
    for (const target of [ref, partial]) {
      expect((yield* decide([kept, gone, fresh], target)).answers).toEqual([
        'present',
        'forgotten',
        'new'
      ])
      expect((yield* decide([kept, fresh], target)).answers).toEqual(['present', 'unproven'])
    }
    // In older libraries the two receipts give no proof that they saved the same member.
    yield* db.exec('UPDATE forgotten_file SET copies=NULL')
    expect(yield* planPartyUpdate(app, partial)).toEqual({ reason: 'forgotten' })
    expect((yield* decide([kept, gone, fresh])).answers[2]).toBe('unproven')
  })
)

it.effect(
  'keeps identical photos from different partial downloads separate when the owner forgets them',
  Effect.fnUntraced(function* () {
    const { app, db, file, decide } = yield* fixture(4)
    yield* file('a', '1', true)
    yield* file('b', '2', true)
    yield* db.exec(
      `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
      SELECT 'again-'||id,occurrence_id,observed_id,account_id,listing,post,
        CASE WHEN id='b' THEN '3' ELSE member END,'again',reason,state FROM observation`
    )
    yield* forget({ app, db }, 'b')
    const first = { sha: sha('b'), member: '2' }
    const second = { sha: sha('b'), member: '3' }
    const changed = { sha: sha('8'), member: '3' }
    const fresh = { sha: sha('9'), member: '4' }
    expect((yield* decide([first, changed])).answers).toEqual(['forgotten', 'unproven'])
    expect((yield* decide([first, first, changed])).answers[2]).toBe('unproven')
    const labelMissing = { sha: first.sha }
    expect((yield* decide([labelMissing, labelMissing, changed])).answers[2]).toBe('unproven')
    expect((yield* decide([first, second, fresh])).answers[2]).toBe('new')
    yield* db.exec('UPDATE mapped_post SET expected=3')
    expect(yield* planPartyUpdate(app, { ...ref, receipt: null })).toEqual({ reason: 'forgotten' })
  })
)

it.effect(
  'does not infer a lost photo from a replacement beside a forgotten one',
  Effect.fnUntraced(function* () {
    const { app, db, file, decide } = yield* fixture(2)
    yield* file('a', '', false)
    yield* file('b', '2', true)
    yield* forget({ app, db }, 'b')
    for (const gone of [{ sha: sha('b') }, { sha: sha('7'), version: sha('b') }]) {
      for (const uncertain of [{ sha: sha('8') }, { sha: sha('8'), member: '3' }]) {
        expect(yield* decide([gone, uncertain])).toEqual({
          answers: ['forgotten', 'unproven'],
          missing: [{}]
        })
      }
      expect((yield* decide([gone, { sha: sha('a') }])).answers).toEqual(['forgotten', 'restored'])
    }
  })
)

it.effect(
  'accounts for each copy of a forgotten photo and never for another photo',
  Effect.fnUntraced(function* () {
    const { app, db, file, decide } = yield* fixture(4)
    yield* file('a', '1', true)
    yield* file('b', '2', true)
    yield* db.exec(
      `INSERT INTO occurrence(id,item_id,path,stamp,saved,available)
      VALUES('copy','b','/media/copy.jpg','1:1:99:1:1:1',5,1)`
    )
    yield* db.exec(
      `INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
      VALUES('copy','copy','a','a','posts','1','3','old','test','supported')`
    )
    yield* forget({ app, db }, 'b')
    expect(yield* db.number('SELECT files n FROM forgotten_file')).toBe(2)
    const kept = { sha: sha('a'), member: '1' }
    const [first, second] = ['2', '3'].map((member) => ({ sha: sha('b'), member }))
    const fresh = { sha: sha('9'), member: '4' }
    const answer = Effect.fnUntraced(function* (...files) {
      return (yield* decide([fresh, kept, ...files])).answers[0]
    })
    expect(yield* answer(first, second)).toBe('new')
    // The new file can be the other copy with changed bytes.
    expect(yield* answer(first)).toBe('unproven')
    expect(yield* answer(first, { ...second, post: 'other' })).toBe('unproven')
    // Both copies together leave one file of the post open, so only that one is worth a transfer.
    const partial = { ...ref, receipt: null }
    expect(yield* planPartyUpdate(app, partial)).toEqual({ wanted: [] })
    yield* db.exec('UPDATE mapped_post SET expected=3')
    expect(yield* planPartyUpdate(app, partial)).toEqual({ reason: 'forgotten' })
    yield* db.exec('UPDATE mapped_post SET expected=5')

    yield* file('c', '5', true)
    yield* forget({ app, db }, 'c')
    const another = { sha: sha('c'), member: '5' }
    expect(yield* answer(first, second)).toBe('unproven')
    expect(yield* answer(first, second, { ...second, member: '6' })).toBe('unproven')
    expect(yield* answer(first, another, { ...another, member: '6' })).toBe('unproven')
    expect(yield* answer(first, second, another)).toBe('new')
  })
)

it.effect(
  'lets one file answer for one forgotten file, whichever of its versions the owner forgot',
  Effect.fnUntraced(function* () {
    const { app, db, file, decide } = yield* fixture(9)
    yield* file('a', '1', true)
    yield* file('b', '2', true)
    yield* file('c', '3', true)
    yield* forget({ app, db }, 'b')
    yield* forget({ app, db }, 'c')
    yield* db.exec('INSERT INTO ignored VALUES(?)', sha('d'))
    yield* db.exec(
      "INSERT INTO forgotten_file(task_id,sha,files) VALUES('elsewhere',?,1)",
      sha('d')
    )
    const [b, c, d] = ['b', 'c', 'd'].map((letter) => ({ sha: sha(letter) }))
    const tagged = { sha: sha('8'), version: sha('b') }
    const either = { sha: sha('b'), version: sha('c') }
    for (const [answer, files] of [
      ['new', [tagged, c]],
      ['unproven', [{ ...tagged, post: 'other' }, c]],
      ['unproven', [tagged, { sha: sha('7'), version: sha('b') }]],
      // This one file matches both, but there can have been two.
      ['unproven', [either]],
      ['unproven', [either, d]],
      ['unproven', [either, { sha: sha('7'), version: sha('d') }]],
      ['new', [either, b]],
      ['new', [b, either]],
      ['new', [either, c]]
    ]) {
      const fresh = { sha: sha('9'), member: '9' }
      const { answers } = yield* decide([{ sha: sha('a') }, fresh, ...files])
      expect(answers.slice(0, 2)).toEqual(['present', answer])
    }
  })
)

it.effect(
  'still knows a companion by its bytes when its other version was forgotten',
  Effect.fnUntraced(function* () {
    const { db, file, decide } = yield* fixture(3)
    yield* file('a', '', true)
    yield* file('b', '', true)
    yield* file('c', '', false)
    yield* db.exec("INSERT INTO exclusion VALUES('p','b')")
    yield* db.exec('INSERT INTO ignored VALUES(?)', sha('f'))
    yield* db.exec(
      "INSERT INTO forgotten_file(task_id,sha,files) VALUES('elsewhere',?,1)",
      sha('f')
    )
    yield* db.advance()
    const [a, b, last] = ['a', 'b', '9'].map((letter) => ({ sha: sha(letter) }))
    const version = sha('f')
    for (const files of [
      [a, b, last],
      [{ ...a, version }, b, last],
      [a, { ...b, version }, last]
    ]) {
      expect((yield* decide(files)).answers).toEqual(['present', 'excluded', 'restored'])
    }
    expect((yield* decide([a, b, { ...last, version }])).answers[2]).toBe('forgotten')

    // Now this post has a forgotten file as well. A companion cannot stand for that one too.
    yield* db.exec("INSERT INTO forgotten_file(task_id,sha,files) VALUES('old',?,1)", sha('f'))
    expect((yield* decide([{ ...a, version }, b, last])).answers[2]).toBe('unproven')
    yield* db.exec('UPDATE mapped_post SET expected=4')
    for (const gone of [{ sha: sha('f') }, { sha: sha('8'), version }]) {
      // The site's last file might be a replacement. Only the original bytes prove it here.
      expect((yield* decide([a, b, gone, last])).answers).toEqual([
        'present',
        'excluded',
        'forgotten',
        'unproven'
      ])
      expect((yield* decide([a, b, gone, { sha: sha('c') }])).answers[3]).toBe('restored')
    }
    // Nor does a file from a different download make up for it.
    yield* db.exec('INSERT INTO ignored VALUES(?)', sha('d'))
    yield* db.exec(
      "INSERT INTO forgotten_file(task_id,sha,files) VALUES('elsewhere',?,1)",
      sha('d')
    )
    expect((yield* decide([{ ...a, version }, b, { sha: sha('d') }, last])).answers).toEqual([
      'present',
      'excluded',
      'forgotten',
      'unproven'
    ])
  })
)

it.effect(
  'plans no transfer for a post whose open files are all forgotten',
  Effect.fnUntraced(function* () {
    const { app, db, file, decide } = yield* fixture(2)
    const partial = { ...ref, receipt: null }
    expect(yield* planPartyUpdate(app, partial)).toEqual({ wanted: [] })
    expect((yield* decide([{ sha: sha('1') }, { sha: sha('2') }], partial)).answers).toEqual([
      'new',
      'new'
    ])
    yield* file('a', '1', true)
    yield* db.exec("INSERT INTO mapped_member VALUES('m','1',1),('m','2',1)")
    yield* db.advance()
    expect(yield* planPartyUpdate(app, partial)).toEqual({ wanted: ['2'] })
    yield* db.exec(`INSERT INTO ignored VALUES('${sha('f')}')`)
    yield* db.exec(`INSERT INTO forgotten_file(task_id,sha,files) VALUES('old','${sha('f')}',1)`)
    expect(yield* planPartyUpdate(app, partial)).toEqual({ reason: 'forgotten' })
  })
)

it.effect(
  'counts a file only once its exact bytes are visible in the party',
  Effect.fnUntraced(function* () {
    const { app, db, file } = yield* fixture(1)
    const candidate = JSON.stringify({
      ...{ partyId: 'p', accountId: 'a', mappedId: 'm', site: 'x', listing: 'posts' },
      ...{ post: '1', url: 'url' }
    })
    yield* db.exec(
      `INSERT INTO download_batch(id,scope,created,phase) VALUES('b','{"partyUpdateId":"u"}',1,'running')`
    )
    yield* db.exec(
      `INSERT INTO download_item(batch,identity,party,round,candidate,target,task,state)
      VALUES('b','i','p',1,'${candidate}','{}','task','active')`
    )
    const status = () => 'session'
    const read = partyUpdateFiles(app, 'u', status)
    expect(yield* read).toMatchObject({ settled: false, files: [], items: [{ state: 'active' }] })
    yield* recordPartyUpdate(app, 'task', {
      files: [{ sha: sha('a'), member: '1', outcome: 'new' }],
      unresolved: []
    })
    yield* db.exec("UPDATE download_item SET state='completed'")
    expect(yield* read).toMatchObject({
      settled: false,
      files: [],
      items: [{ state: 'verifying' }]
    })
    yield* file('a', '1', true, 'other')
    yield* db.advance()
    expect((yield* read).files).toEqual([])
    yield* db.exec("UPDATE observation SET task_id='task'")
    yield* db.exec('UPDATE content SET sha=NULL')
    expect((yield* read).files).toEqual([])
    yield* db.exec(`UPDATE content SET sha='${sha('a')}'`)
    expect(yield* read).toMatchObject({
      settled: true,
      items: [{ state: 'verified' }],
      files: [{ itemId: 'a', member: '1', outcome: 'new', post: '1', taskId: 'task', batchId: 'b' }]
    })
    expect((yield* partyUpdateFiles(app, 'v', status)).items).toEqual([])
    yield* db.exec(
      "UPDATE download_item SET state='failed',candidate=json_remove(candidate,'$.update')"
    )
    expect(yield* read).toMatchObject({
      settled: true,
      items: [{ state: 'failed', reason: 'session' }]
    })
  })
)
