import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, it } from '@effect/vitest'
import Database from 'better-sqlite3'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { namedStamp } from '../../src/main/lib/parties/PartyFilesNode.js'
import { leadsTo } from '../../src/main/lib/parties/PartyMedia.js'
import { scanLibrary } from '../../src/main/lib/parties/PartyScan.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'
import { fail } from '../../src/main/lib/parties/PartyStore.js'

const profile = {
  site: 'instagram',
  account: 'northline',
  url: 'https://www.instagram.com/northline/'
}
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const Text = S.Struct({ text: S.NullOr(S.String) })
const live = (name, body) => it.live(name, body, 20_000)

/** With `linked`, the library knows its files through a symbolic link to the folder that the editor names. */
const fixture = Effect.fnUntraced(function* ({ linked = false } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vidbee-party-edits-')))
  const folder = linked ? join(root, 'party') : root
  if (linked) {
    mkdirSync(join(root, 'volume'))
    symlinkSync(join(root, 'volume'), folder)
  }
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const hashed = []
  const reading = { fails: false }
  const files = {
    inspect: (path) => Effect.promise(() => namedStamp(path).catch(() => null)),
    verify: (path) =>
      Effect.suspend(() => {
        hashed.push(path)
        return reading.fails ? fail('unavailable') : Effect.succeed(sha(readFileSync(path)))
      })
  }
  const db = yield* storage.open
  const app = makePartyServices({ db, storage, files, liveTask: () => false })
  const party = Effect.fnUntraced(function* (name) {
    return (yield* app.directory.create({ name, kind: 'person', requestId: name })).id
  })
  const partyId = yield* party('Northline')
  const guest = yield* party('Rei')
  const preview = yield* app.directory.preview(1, { partyId, action: 'link', urls: [profile.url] })
  yield* app.directory.apply(1, preview.token)

  const tasks = []
  const queue = {
    get: (id) => tasks.find((task) => task.id === id),
    list: () => ({ tasks, nextCursor: null }),
    subscription: () => null
  }
  const save = Effect.fnUntraced(function* (name, bytes = name) {
    const path = join(folder, name)
    writeFileSync(path, bytes)
    tasks.push({
      id: `task-${name}`,
      kind: 'social-media',
      parentId: null,
      input: {
        kind: 'social-media',
        url: `https://www.instagram.com/northline/p/${basename(name, '.jpg')}/`,
        options: { socialProfile: profile.url }
      },
      status: 'completed',
      enteredStatusAt: 1234,
      createdAt: 1,
      updatedAt: 1234,
      output: { filePath: path, size: 1, durationMs: null, sha256: null }
    })
    const source = {
      profile,
      post: name,
      listing: 'posts',
      url: profile.url,
      path,
      reason: 'report',
      taskId: `task-${name}`,
      member: '0',
      savedAt: 1234,
      uncertain: false
    }
    yield* app.evidence.importInventory([profile], [{ ...source, expected: 1 }])
    yield* app.evidence.ingest([{ source, stamp: yield* files.inspect(path) }])
    return path
  })
  const scan = () => scanLibrary({ services: app, files, queue, userData: root })
  const receipts = (rows) => {
    const file = new Database(join(root, 'party-originals.sqlite'))
    try {
      file.exec(
        'CREATE TABLE IF NOT EXISTS edits(path TEXT,before TEXT,after TEXT,size INTEGER,source TEXT)'
      )
      const insert = file.prepare('INSERT INTO edits VALUES(?,?,?,?,?)')
      for (const { path, before, after } of rows) {
        insert.run(path, sha(before), sha(after), after.length, 'fixture')
      }
    } finally {
      file.close()
    }
  }
  /** Replace the file as the metadata editor does: write a staged copy and rename it. */
  const write = (path, bytes) => {
    writeFileSync(`${path}.staged`, bytes)
    renameSync(`${path}.staged`, path)
  }
  const edit = (path, bytes) => {
    receipts([{ path: realpathSync(path), before: readFileSync(path), after: bytes }])
    write(path, bytes)
  }
  const at = (path) => app.evidence.location(path)
  const judge = Effect.fnUntraced(function* (path, verdict = 'appears', expected = 'unjudged') {
    const { itemId } = yield* at(path)
    const { version } = yield* app.library.tile(partyId, itemId)
    yield* app.media.judge({
      partyId,
      itemId,
      version,
      targetId: partyId,
      expected,
      verdict,
      expectedVersion: yield* db.number(
        'SELECT coalesce(max(version),0) n FROM answer_version WHERE party_id=? AND item_id=?',
        partyId,
        itemId
      )
    })
  })
  const cover = Effect.fnUntraced(function* (path) {
    const { itemId, version } = yield* at(path)
    yield* app.media.reference({ partyId, itemId, version, action: 'cover' })
  })
  /** What the owner decided about the item that now stands for this path. */
  const decided = Effect.fnUntraced(function* (path) {
    const { itemId } = yield* at(path)
    const text = (query, ...args) =>
      db.first(Text, query, ...args).pipe(Effect.map((row) => row?.text ?? null))
    return {
      verdict: yield* text('SELECT verdict text FROM appearance WHERE item_id=?', itemId),
      cover: yield* db.number(
        'SELECT count(*) n FROM reference WHERE item_id=? AND cover=1',
        itemId
      ),
      guests: yield* db.number(
        'SELECT count(*) n FROM party_item WHERE item_id=? AND party_id=?',
        itemId,
        guest
      )
    }
  })
  const shareWithGuest = (path) =>
    app.links.link({ partyIds: [guest], taskIds: [`task-${basename(path)}`], linked: true }, queue)
  const forget = Effect.fnUntraced(function* (path) {
    const { itemId } = yield* at(path)
    const { version } = yield* app.library.tile(partyId, itemId)
    const { token } = yield* app.library.previewForget(1, { partyId, itemId, version })
    yield* app.recovery.forget(1, token)
  })
  /** Clear the only entry of the ignore list, as the owner does in the list of forgotten files. */
  const clear = Effect.fnUntraced(function* () {
    const { revision, rows, total } = yield* app.recovery.list(1, {})
    expect(total).toBe(1)
    yield* app.recovery.clear(1, { id: rows[0].id, revision })
  })
  return {
    app,
    at,
    clear,
    cover,
    db,
    decided,
    edit,
    forget,
    guest,
    hashed,
    judge,
    partyId,
    queue,
    reading,
    receipts,
    root,
    save,
    scan,
    shareWithGuest,
    write
  }
})

const all = { verdict: 'appears', cover: 1, guests: 1 }
const none = { verdict: null, cover: 0 }

/** One image with a judgment, a cover, a hand link and evidence of its post. */
const decidedImage = Effect.fnUntraced(function* (options) {
  const f = yield* fixture(options)
  const path = yield* f.save('one.jpg')
  yield* f.scan()
  yield* f.shareWithGuest(path)
  yield* f.scan()
  yield* f.judge(path)
  yield* f.cover(path)
  const file = yield* f.at(path)
  yield* f.db.exec(
    "INSERT INTO social_post(id,site,post,page,caption,hashtags) VALUES('post','instagram','one','','','[]')"
  )
  yield* f.db.exec(
    "INSERT INTO social_member(id,post_id,occurrence_id,member,embedding) VALUES('member','post',?,'0','unknown')",
    file.id
  )
  expect(yield* f.decided(path)).toEqual(all)
  return { ...f, path, file }
})

it('follows receipts only forwards, through several edits and around a cycle', () => {
  const edits = [
    { before: 'a', after: 'b' },
    { before: 'b', after: 'a' },
    { before: 'b', after: 'c' }
  ]
  expect(leadsTo({ edits, before: 'a', after: 'c' })).toBe(true)
  expect(leadsTo({ edits, before: 'c', after: 'a' })).toBe(false)
  expect(leadsTo({ edits, before: 'a', after: 'd' })).toBe(false)
})

live('keeps the item, its decisions and its evidence through a verified metadata edit', () =>
  Effect.gen(function* () {
    const { app, at, db, decided, edit, file, partyId, path, scan } = yield* decidedImage()
    const observations = db.rows(
      Text,
      'SELECT id text FROM observation WHERE occurrence_id=? ORDER BY id',
      file.id
    )
    const sources = yield* observations
    expect(sources.length).toBeGreaterThan(0)
    edit(path, 'one.jpg with a source')
    yield* scan()
    const next = yield* at(path)
    expect(next).toMatchObject({
      id: file.id,
      itemId: file.itemId,
      version: file.version,
      available: 1,
      sha: sha('one.jpg with a source')
    })
    expect(next.stamp).not.toBe(file.stamp)
    expect(yield* decided(path)).toEqual(all)
    expect(yield* observations).toEqual(sources)
    expect(
      yield* db.number('SELECT count(*) n FROM social_member WHERE occurrence_id=?', file.id)
    ).toBe(1)
    expect(yield* db.number('SELECT count(*) n FROM content')).toBe(1)
    expect((yield* app.library.gallery(1, { partyId }, 'unavailable')).total).toBe(0)
    expect(yield* db.number('SELECT partial n FROM library')).toBe(0)
  })
)

live('follows several edits between two scans', () =>
  Effect.gen(function* () {
    const { at, decided, edit, file, path, scan } = yield* decidedImage()
    edit(path, 'first edit')
    edit(path, 'second edit')
    yield* scan()
    expect(yield* at(path)).toMatchObject({ itemId: file.itemId, sha: sha('second edit') })
    expect(yield* decided(path)).toEqual(all)
  })
)

live('treats a file without a fitting receipt as a different picture', () =>
  Effect.gen(function* () {
    const { at, decided, file, path, receipts, root, scan, write } = yield* decidedImage()
    receipts([
      // Prepared, but the file got other bytes.
      { path, before: 'one.jpg', after: 'prepared' },
      // The same bytes at another path, and a transition from bytes that the library never had here.
      { path: join(root, 'two.jpg'), before: 'one.jpg', after: 'repainted' },
      { path, before: 'other', after: 'repainted' }
    ])
    write(path, 'repainted')
    yield* scan()
    const next = yield* at(path)
    expect(next.itemId).not.toBe(file.itemId)
    expect(next.sha).toBe(sha('repainted'))
    // A usual edit keeps the source and the hand link only.
    expect(yield* decided(path)).toEqual({ ...none, guests: 1 })
  })
)

live('does not read a file whose edit was prepared and never applied', () =>
  Effect.gen(function* () {
    const { at, decided, file, hashed, path, receipts, scan } = yield* decidedImage()
    receipts([{ path, before: 'one.jpg', after: 'prepared' }])
    hashed.length = 0
    yield* scan()
    expect(hashed).toEqual([])
    expect(yield* at(path)).toEqual(file)
    expect(yield* decided(path)).toEqual(all)
  })
)

live('leaves the record alone while the edited file or the receipts cannot be read', () =>
  Effect.gen(function* () {
    const { at, db, decided, edit, file, path, reading, root, scan } = yield* decidedImage()
    edit(path, 'edited')
    reading.fails = true
    yield* scan()
    expect(yield* at(path)).toMatchObject({ itemId: file.itemId, sha: file.sha })
    expect(yield* db.number('SELECT partial n FROM library')).toBe(1)
    reading.fails = false

    const receipts = join(root, 'party-originals.sqlite')
    const saved = readFileSync(receipts)
    writeFileSync(receipts, 'not a database, and long enough to be refused'.repeat(20))
    yield* scan()
    expect(yield* at(path)).toMatchObject({ itemId: file.itemId, sha: file.sha })

    writeFileSync(receipts, saved)
    yield* scan()
    expect(yield* at(path)).toMatchObject({ itemId: file.itemId, sha: sha('edited') })
    expect(yield* decided(path)).toEqual(all)
    expect(yield* db.number('SELECT partial n FROM library')).toBe(0)
  })
)

live('never writes the receipts and works before the editor has saved any', () =>
  Effect.gen(function* () {
    const { at, file, path, root, scan, write } = yield* decidedImage()
    const receipts = join(root, 'party-originals.sqlite')
    write(path, 'edited')
    yield* scan()
    expect(existsSync(receipts)).toBe(false)
    expect((yield* at(path)).itemId).not.toBe(file.itemId)
    new Database(receipts).exec('CREATE TABLE other(id)').close()
    write(path, 'edited again')
    yield* scan()
    expect((yield* at(path)).sha).toBe(sha('edited again'))
  })
)

live('splits an edited copy from the others and joins them when all were edited', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const one = yield* f.save('one.jpg', 'same picture')
    const two = yield* f.save('two.jpg', 'same picture')
    yield* f.scan()
    yield* f.shareWithGuest(one)
    yield* f.scan()
    yield* f.judge(one)
    yield* f.cover(one)
    const before = yield* f.at(two)
    expect((yield* f.at(one)).itemId).toBe(before.itemId)

    f.edit(one, 'same picture with a source')
    yield* f.scan()
    const split = yield* f.at(one)
    expect(split.itemId).not.toBe(before.itemId)
    expect(yield* f.at(two)).toEqual(before)
    expect(yield* f.decided(one)).toEqual({ ...all, cover: 0 })
    // The unedited copy keeps the only cover of the party.
    expect(yield* f.decided(two)).toMatchObject({ verdict: 'appears', cover: 1 })

    f.edit(two, 'same picture with a source')
    yield* f.scan()
    expect((yield* f.at(one)).itemId).toBe(before.itemId)
    expect((yield* f.at(two)).itemId).toBe(before.itemId)
    expect(yield* f.decided(two)).toEqual(all)
    expect(yield* f.db.number('SELECT count(*) n FROM content')).toBe(1)
    expect((yield* f.app.library.gallery(1, { partyId: f.partyId }, 'library')).total).toBe(1)
  })
)

live('keeps the later answer when edited copies join again', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const one = yield* f.save('one.jpg', 'same picture')
    const two = yield* f.save('two.jpg', 'same picture')
    yield* f.scan()
    yield* f.judge(one)
    f.edit(one, 'edited')
    yield* f.scan()
    yield* f.judge(one, 'absent', 'appears')
    f.edit(two, 'edited')
    yield* f.scan()
    expect((yield* f.at(one)).itemId).toBe((yield* f.at(two)).itemId)
    expect((yield* f.decided(two)).verdict).toBe('absent')
  })
)

live('joins edited copies in the item whose faces were named', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const one = yield* f.save('one.jpg', 'same picture')
    const two = yield* f.save('two.jpg', 'same picture')
    yield* f.scan()
    yield* f.judge(one)
    yield* f.cover(one)
    f.edit(one, 'edited')
    yield* f.scan()
    const { itemId } = yield* f.at(one)
    yield* f.db.exec("INSERT INTO face_job(item_id,state,ticket) VALUES(?,'complete','t')", itemId)
    yield* f.db.exec(
      `INSERT INTO face_sample(id,item_id,seconds,box,score,cluster,party_id,moment)
      VALUES('face',?,0,'[]',1,'face',?,'face')`,
      itemId,
      f.partyId
    )
    f.edit(two, 'edited')
    yield* f.scan()
    expect((yield* f.at(one)).itemId).toBe(itemId)
    expect((yield* f.at(two)).itemId).toBe(itemId)
    expect(yield* f.db.number('SELECT count(*) n FROM face_sample')).toBe(1)
    expect(yield* f.decided(two)).toMatchObject({ verdict: 'appears', cover: 1 })
  })
)

live('moves the cover to the edited copy when every other copy is gone', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const one = yield* f.save('one.jpg', 'same picture')
    const two = yield* f.save('two.jpg', 'same picture')
    yield* f.scan()
    yield* f.judge(one)
    yield* f.cover(one)
    rmSync(two)
    yield* f.scan()
    f.edit(one, 'edited')
    yield* f.scan()
    expect(yield* f.decided(one)).toMatchObject({ verdict: 'appears', cover: 1 })
  })
)

live('opens an edited file before the next scan with the same item', () =>
  Effect.gen(function* () {
    const { app, at, decided, edit, file, partyId, path } = yield* decidedImage()
    edit(path, 'edited')
    const opened = yield* app.media.open({ partyId, itemId: file.itemId, version: file.version })
    expect(opened).toMatchObject({ id: file.itemId, path, verdict: 'appears' })
    expect((yield* at(path)).sha).toBe(sha('edited'))
    expect(yield* decided(path)).toEqual(all)
  })
)

live('keeps the item when a link settles ahead of the scan', () =>
  Effect.gen(function* () {
    const { app, at, db, decided, edit, file, path, queue } = yield* decidedImage()
    // The download finished again, so its links settle once more.
    yield* db.exec('UPDATE party_link SET completed=NULL')
    edit(path, 'edited')
    yield* app.links.settle({ get: queue.get, thorough: false })
    expect(yield* at(path)).toMatchObject({ itemId: file.itemId, sha: sha('edited') })
    expect(yield* decided(path)).toEqual(all)
  })
)

live('links a verified original only after its exact source is mapped without queue history', () =>
  Effect.gen(function* () {
    const { app, at, db, root, scan, partyId } = yield* fixture()
    const page = 'https://www.instagram.com/p/ABC123/'
    const path = join(root, 'old.jpg')
    const changed = join(root, 'changed.jpg')
    writeFileSync(path, 'verified')
    writeFileSync(changed, 'other')
    const file = new Database(join(root, 'party-originals.sqlite'))
    try {
      file.exec('CREATE TABLE sources(path TEXT, source TEXT, tagged TEXT)')
      for (const name of [path, changed]) {
        file.prepare('INSERT INTO sources VALUES(?,?,?)').run(name, page, sha('verified'))
      }
    } finally {
      file.close()
    }
    yield* scan()
    expect(yield* at(path)).toBeUndefined()
    yield* app.evidence.importInventory(
      [profile],
      ['posts', 'photos'].map((listing) => ({
        profile,
        post: 'ABC123',
        listing,
        url: page,
        expected: 1
      }))
    )
    yield* scan()
    yield* scan()
    expect(yield* at(changed)).toBeUndefined()
    const saved = yield* at(path)
    expect(saved?.sha).toBe(sha('verified'))
    expect((yield* app.library.tile(partyId, saved.itemId)).id).toBe(saved.itemId)
    expect(
      yield* db.number("SELECT count(*) n FROM observation WHERE reason='verified-original'")
    ).toBe(2)
  })
)

live('keeps the decisions when the library knows the edited file through a symbolic link', () =>
  Effect.gen(function* () {
    const f = yield* decidedImage({ linked: true })
    const { at, decided, edit, file, path, scan } = f
    expect(realpathSync(path)).not.toBe(path)
    edit(path, 'first edit')
    yield* scan()
    expect(yield* at(path)).toMatchObject({
      id: file.id,
      itemId: file.itemId,
      sha: sha('first edit')
    })
    expect(yield* decided(path)).toEqual(all)

    // The viewer and a link can both meet the edited file ahead of the next scan.
    edit(path, 'second edit')
    const opened = yield* f.app.media.open({
      partyId: f.partyId,
      itemId: file.itemId,
      version: file.version
    })
    expect(opened).toMatchObject({ id: file.itemId, path, verdict: 'appears' })
    yield* f.db.exec('UPDATE party_link SET completed=NULL')
    edit(path, 'third edit')
    yield* f.app.links.settle({ get: f.queue.get, thorough: false })
    expect(yield* at(path)).toMatchObject({ itemId: file.itemId, sha: sha('third edit') })
    expect(yield* decided(path)).toEqual(all)
  })
)

live('treats an edit without a receipt behind a symbolic link as a different picture', () =>
  Effect.gen(function* () {
    const { at, file, path, receipts, scan, write } = yield* decidedImage({ linked: true })
    receipts([{ path: realpathSync(path), before: 'one.jpg', after: 'prepared' }])
    write(path, 'repainted')
    yield* scan()
    expect((yield* at(path)).itemId).not.toBe(file.itemId)
  })
)

live('keeps a forgotten file away after its metadata was edited until its entry is cleared', () =>
  Effect.gen(function* () {
    const { at, clear, db, edit, forget, path, scan } = yield* decidedImage()
    yield* forget(path)
    edit(path, 'first edit')
    edit(path, 'second edit')
    yield* scan()
    yield* scan()
    expect(yield* at(path)).toBeUndefined()
    expect(yield* db.number('SELECT count(*) n FROM content')).toBe(0)
    expect(yield* db.number('SELECT partial n FROM library')).toBe(0)
    // Only the version that the owner chose is in the list, also for the count of the download.
    expect(yield* db.rows(Text, 'SELECT sha text FROM ignored')).toEqual([{ text: sha('one.jpg') }])
    expect(yield* db.rows(Text, 'SELECT DISTINCT sha text FROM forgotten_file')).toEqual([
      { text: sha('one.jpg') }
    ])

    yield* clear()
    yield* scan()
    expect(yield* at(path)).toMatchObject({ available: 1, sha: sha('second edit') })
    expect(yield* db.number('SELECT count(*) n FROM forgotten_file')).toBe(0)
  })
)

live('recognizes a forgotten picture that is downloaded and tagged at another path', () =>
  Effect.gen(function* () {
    const f = yield* decidedImage()
    yield* f.forget(f.path)
    f.edit(f.path, 'edited')
    const two = yield* f.save('two.jpg', 'edited')
    yield* f.shareWithGuest(two)
    yield* f.scan()
    expect(yield* f.at(two)).toBeUndefined()
    expect(yield* f.db.number('SELECT count(*) n FROM content')).toBe(0)
    yield* f.clear()
    yield* f.scan()
    expect(yield* f.at(two)).toMatchObject({ available: 1, sha: sha('edited') })
  })
)

live('keeps a forgotten edit away after the original was restored', () =>
  Effect.gen(function* () {
    const { app, at, clear, edit, forget, path, scan } = yield* decidedImage()
    edit(path, 'edited')
    yield* scan()
    yield* forget(path)
    // The way back is a receipt too, so the receipts now form a cycle.
    edit(path, 'one.jpg')
    yield* scan()
    expect(yield* at(path)).toBeUndefined()
    expect(yield* app.evidence.ignored(sha('one.jpg'))).toBe(1)
    expect(yield* app.evidence.ignored(sha('edited'))).toBe(1)
    yield* clear()
    yield* scan()
    expect(yield* at(path)).toMatchObject({ sha: sha('one.jpg') })
  })
)

live('shows a file that no receipt leads to from the forgotten one', () =>
  Effect.gen(function* () {
    const { app, at, forget, path, receipts, scan, write } = yield* decidedImage()
    yield* forget(path)
    receipts([
      { path, before: 'one.jpg', after: 'prepared' },
      { path, before: 'other', after: 'repainted' },
      // The forgotten version came out of this one. That does not forget the former picture.
      { path, before: 'source', after: 'one.jpg' }
    ])
    expect(yield* app.evidence.ignored(sha('source'))).toBe(0)
    write(path, 'repainted')
    yield* scan()
    expect(yield* at(path)).toMatchObject({ available: 1, sha: sha('repainted') })
  })
)

live('hides a possibly forgotten file while the receipts cannot be read', () =>
  Effect.gen(function* () {
    const f = yield* decidedImage()
    yield* f.forget(f.path)
    f.edit(f.path, 'edited')
    const file = join(f.root, 'party-originals.sqlite')
    const saved = readFileSync(file)
    writeFileSync(file, 'not a database, and long enough to be refused'.repeat(20))
    const two = yield* f.save('two.jpg', 'another picture')
    yield* f.shareWithGuest(two)
    yield* f.scan()
    expect(yield* f.at(f.path)).toBeUndefined()
    expect(yield* f.at(two)).toBeUndefined()
    expect(yield* f.db.number('SELECT partial n FROM library')).toBe(1)

    writeFileSync(file, saved)
    yield* f.scan()
    expect(yield* f.at(f.path)).toBeUndefined()
    expect(yield* f.at(two)).toMatchObject({ available: 1, sha: sha('another picture') })
    expect(yield* f.db.number('SELECT partial n FROM library')).toBe(0)
  })
)

live('keeps an edited copy that the owner did not forget with the former version', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const one = yield* f.save('one.jpg', 'same picture')
    const two = yield* f.save('two.jpg', 'same picture')
    yield* f.scan()
    yield* f.judge(one)
    f.edit(one, 'edited')
    yield* f.scan()
    const kept = yield* f.at(one)
    yield* f.forget(two)
    yield* f.scan()
    expect(yield* f.at(one)).toEqual(kept)
    expect(yield* f.at(two)).toBeUndefined()
    for (const bytes of ['edited again', 'edited']) {
      f.edit(one, bytes)
      yield* f.scan()
      expect(yield* f.at(one)).toMatchObject({ itemId: kept.itemId, available: 1, sha: sha(bytes) })
      expect((yield* f.decided(one)).verdict).toBe('appears')
    }
  })
)

live('does not carry a record through a version that was forgotten', () =>
  Effect.gen(function* () {
    const f = yield* fixture()
    const one = yield* f.save('one.jpg', 'source')
    const two = yield* f.save('two.jpg', 'forgotten')
    yield* f.scan()
    yield* f.forget(two)
    f.edit(one, 'forgotten')
    f.edit(one, 'edited')
    yield* f.scan()
    expect(yield* f.at(one)).toMatchObject({ available: 0, sha: sha('source') })
  })
)

live('refuses a collected file whose former version was forgotten', () =>
  Effect.gen(function* () {
    const f = yield* decidedImage()
    yield* f.forget(f.path)
    f.edit(f.path, 'edited')
    const [{ accountId }] = yield* f.app.directory.resolve([profile.url])
    const { collections } = f.app
    yield* collections.enqueue({
      partyId: f.partyId,
      accountId,
      requestId: 'collect',
      listings: ['posts']
    })
    const job = yield* collections.start((yield* collections.next).id)
    const collect = Effect.fnUntraced(function* (name, bytes) {
      const path = join(f.root, name)
      writeFileSync(path, bytes)
      yield* collections.receive(job, {
        type: 'member',
        metadata: {
          site: 'instagram',
          page: `https://www.instagram.com/p/${name}/`,
          post: name,
          nativePost: null,
          member: '1',
          ordinal: 1,
          expected: 1,
          publishedAt: 1000,
          author: { handle: 'northline', native: '1' },
          caption: '',
          commentCount: null,
          hashtags: [],
          coauthors: [],
          fileTags: [],
          postTags: [],
          embedding: 'sidecar'
        },
        path,
        stamp: yield* Effect.promise(() => namedStamp(path)),
        sha256: sha(bytes),
        bytes: bytes.length,
        savedAt: 2000
      })
      return path
    })
    expect(yield* f.at(yield* collect('hidden.jpg', 'edited'))).toBeUndefined()
    expect(yield* f.at(yield* collect('shown.jpg', 'unrelated'))).toMatchObject({ available: 1 })
  })
)
