import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as A from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as Record from 'effect/Record'
import * as S from 'effect/Schema'
import { vi } from 'vitest'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'

const instagram = (account) => ({
  site: 'instagram',
  account,
  url: `https://www.instagram.com/${account}/`
})
const x = (account) => ({ site: 'x', account, url: `https://x.com/${account}` })
const profiles = [instagram('northline'), instagram('northline.new'), x('northline'), x('quartz')]
const Text = S.Struct({ text: S.String })

/** The same numbers for the same seed, so a failure can be repeated. */
const random = (seed) => {
  let state = seed
  return (limit) => {
    state = (state * 48_271) % 2_147_483_647
    return state % limit
  }
}

/** Ids decide ties between equal accounts, so both libraries get theirs in the order of creation. */
const orderedIds = Effect.acquireRelease(
  Effect.sync(() => {
    let count = 0
    return vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation((bytes) => {
      count += 1
      new DataView(bytes.buffer, bytes.byteOffset).setUint32(0, count)
      return bytes
    })
  }),
  (spy) => Effect.sync(() => spy.mockRestore())
)

const library = Effect.fnUntraced(function* () {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-party-import-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const db = yield* storage.open
  const files = {
    inspect: () => Effect.succeed('stamp'),
    // The library stores only fingerprints of 64 hexadecimal digits.
    verify: (path) => Effect.succeed(path.replace(/\D/g, '').padStart(64, '0'))
  }
  const app = makePartyServices({ db, storage, files, liveTask: () => false })
  const parties = {}
  for (const name of ['Northline', 'Rei']) {
    parties[name] = (yield* app.directory.create({ name, kind: 'person', requestId: name })).id
  }
  return { app, db, parties }
})

const list = Effect.fnUntraced(function* (db, query, ...args) {
  return A.map(yield* db.rows(Text, query, ...args), ({ text }) => text)
})
const owner = '(SELECT name FROM party p JOIN claim c ON c.party_id=p.id WHERE c.account_id=a.id)'
/** Everything that an import can write or cause, without the random ids. */
const content = Effect.fnUntraced(function* ({ db }) {
  yield* db.write(db.advance())
  return {
    accounts: yield* list(
      db,
      `SELECT json_array(a.site,a.handle,a.url,a.standing,a.version,b.handle,${owner}) text
      FROM account a LEFT JOIN account b ON b.id=a.canonical ORDER BY text`
    ),
    posts: yield* list(
      db,
      `SELECT json_array(a.site,a.handle,a.standing,${owner},m.listing,m.post,m.url,m.expected,m.author,
        m.published,m.media,(SELECT json_group_array(member||listed ORDER BY member) FROM mapped_member
        WHERE mapped_id=m.id)) text
      FROM mapped_post m JOIN account a ON a.id=m.observed_id ORDER BY text`
    ),
    pages: yield* list(
      db,
      `SELECT json_array(p.name,a.site,a.handle,a.standing,m.listing,m.post,g.saved,g.coverage) text
      FROM mapped_page g JOIN mapped_post m ON m.id=g.mapped_id JOIN party p ON p.id=g.party_id
      LEFT JOIN account a ON a.id=g.account_id ORDER BY text`
    )
  }
})

const importAll = ({ app }, posts) => app.evidence.importInventory(profiles, posts)
const importChanged = Effect.fnUntraced(function* ({ app }, posts) {
  const changed = []
  for (const group of Record.values(
    A.groupBy(posts, ({ profile }) => `${profile.site}:${profile.account}`)
  )) {
    changed.push(...(yield* app.evidence.changedPosts(group[0].profile, group)))
  }
  yield* app.evidence.importInventory(profiles, changed)
  return changed.length
})

/** One listed post. Every optional field is sometimes missing, and an empty member list says nothing. */
const somePost = (pick) => {
  const choose = (...values) => values[pick(values.length)]
  const profile = choose(...profiles)
  const fields = {
    author: choose(undefined, 'northline', 'guest'),
    publishedAt: choose(undefined, 1000, 2000),
    media: choose(undefined, 'image', 'mixed'),
    members: choose(undefined, [], [''], ['a'], ['a', 'b'], ['b', 'a', 'a'], ['b', 'c', ''])
  }
  return {
    profile,
    listing: choose('posts', 'reels'),
    post: `p${pick(6)}`,
    url: choose(profile.url, `${profile.url}?again`),
    expected: choose(null, 1, 2, 3),
    ...Record.filter(fields, (value) => value !== undefined)
  }
}
const mutate = (pick, posts) => {
  const next = A.filter(posts, () => pick(12) !== 0)
  for (let count = pick(4); count > 0; count -= 1) {
    next.splice(pick(next.length + 1), 0, somePost(pick))
  }
  return next
}

/** One correction as a person can make it. The answer says how it ended, so both libraries can be compared. */
const correct = Effect.fnUntraced(function* ({ app, db, parties }, action, choice) {
  const partyId = Object.values(parties)[choice % 2]
  const accounts = yield* list(
    db,
    `SELECT a.id text FROM account a WHERE a.canonical IS NULL ORDER BY a.site,a.handle,a.standing,
    ${owner},(SELECT count(*) FROM mapped_post WHERE observed_id=a.id),
    (SELECT count(*) FROM observation WHERE account_id=a.id)`
  )
  const at = (index) => accounts[index % accounts.length]
  if (action === 'forget') {
    const { rows } = yield* app.library.gallery(1, { partyId }, 'library')
    const tile = A.sortWith(
      rows,
      ({ path }) => path,
      (a, b) => (a < b ? -1 : a > b ? 1 : 0)
    )[0]
    if (tile === undefined) {
      return 'nothing'
    }
    // Only a file with a known fingerprint can be forgotten.
    const known = yield* app.media.verify({ partyId, itemId: tile.id, version: tile.version })
    const { token } = yield* app.library.previewForget(1, {
      partyId,
      itemId: known.id,
      version: known.version
    })
    yield* app.recovery.forget(1, token)
    return 'done'
  }
  const { undoId } = yield* app.directory.get(partyId)
  // Two accounts of one site that belong to the same party are rare, so look for them.
  const pairs = yield* list(
    db,
    `SELECT a.id||' '||b.id text FROM claim c JOIN account a ON a.id=c.account_id
    JOIN claim d ON d.party_id=c.party_id JOIN account b ON b.id=d.account_id
    WHERE c.party_id=? AND a.site=b.site AND a.id<>b.id ORDER BY a.handle,b.handle`,
    partyId
  )
  const pair =
    pairs.length > 0 ? pairs[choice % pairs.length].split(' ') : [at(choice), at(choice + 1)]
  const drafts = {
    link: { urls: [profiles[Math.floor(choice / 2) % profiles.length].url] },
    undo: { undoId },
    retire: { accountId: at(choice) },
    restore: { accountId: at(choice) },
    transfer: { accountId: at(choice) },
    unlink: { accountId: at(choice) },
    join: { accountId: pair[0], targetId: pair[1] },
    split: {
      accountId: at(choice),
      observationIds: yield* list(
        db,
        'SELECT id text FROM observation WHERE account_id=? ORDER BY task_id LIMIT 1',
        at(choice)
      )
    }
  }
  const preview = yield* app.directory.preview(1, { partyId, action, ...drafts[action] })
  if (preview.token === null) {
    return 'refused'
  }
  yield* app.directory.apply(1, preview.token)
  return 'done'
})

const save = ({ app }, post, number) =>
  app.evidence.ingest([
    {
      source: {
        profile: post.profile,
        listing: post.listing,
        post: post.post,
        path: `/media/${number}.jpg`,
        reason: 'report',
        taskId: `task-${String(number).padStart(4, '0')}`,
        member: 'a',
        savedAt: 1000 + number,
        uncertain: false
      },
      stamp: 'stamp'
    }
  ])

const actions = [
  'link',
  'undo',
  'retire',
  'restore',
  'transfer',
  'unlink',
  'join',
  'split',
  'forget'
]

it.effect(
  'a compared import leaves the same library as a full import, whatever changed in between',
  () =>
    Effect.gen(function* () {
      yield* orderedIds
      const seen = { skipped: 0, written: 0 }
      const done = {}
      for (let seed = 1; seed <= 12; seed += 1) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const pick = random(seed)
            const both = [yield* library(), yield* library()]
            const [full, compared] = both
            for (const one of both) {
              yield* correct(one, 'link', 0)
              yield* correct(one, 'link', 3)
            }
            let posts = A.makeBy(14, () => somePost(pick))
            for (let step = 0; step < 24; step += 1) {
              const label = `seed ${seed}, step ${step}`
              posts = mutate(pick, posts)
              yield* importAll(full, posts)
              const written = yield* importChanged(compared, posts)
              seen.written += written
              seen.skipped += posts.length - written
              const revisions = yield* Effect.forEach(both, ({ db }) => db.metadata)
              expect(revisions[1].revision, label).toBe(revisions[0].revision)
              expect(yield* content(compared), label).toEqual(yield* content(full))
              if (posts.length > 0 && pick(2) === 0) {
                const post = posts[pick(posts.length)]
                yield* Effect.forEach(both, (one) => save(one, post, step))
              }
              const [action, choice] = [actions[pick(actions.length)], pick(12)]
              const ends = yield* Effect.forEach(both, (one) =>
                correct(one, action, choice).pipe(Effect.catch(({ code }) => Effect.succeed(code)))
              )
              expect(ends[1], `${label}, ${action}`).toBe(ends[0])
              if (ends[0] === 'done') {
                done[action] = (done[action] ?? 0) + 1
              }
            }
          })
        )
      }
      // The comparison proves something only if both paths and every correction were really used.
      expect(seen.skipped).toBeGreaterThan(500)
      expect(seen.written).toBeGreaterThan(100)
      expect(Object.keys(done).sort()).toEqual([...actions].sort())
    }),
  60_000
)
