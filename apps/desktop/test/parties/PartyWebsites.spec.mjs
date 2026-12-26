import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { makePartyServices } from '../../src/main/lib/parties/PartyServices.js'
import * as M from '../../src/shared/Parties.model.js'

const agent = -1
const fixture = Effect.fnUntraced(function* () {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-party-websites-'))
  const storage = makePartyStorage(root)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      storage.close()
      rmSync(root, { recursive: true, force: true })
    })
  )
  const app = makePartyServices({
    db: yield* storage.open,
    storage,
    files: {},
    liveTask: () => false
  })
  const party = (name) => app.directory.create({ name, kind: 'person', requestId: name })
  const { id: atlas } = yield* party('Atlas')
  const { id: quartz } = yield* party('Quartz Demo')
  const revision = Effect.map(app.db.metadata, (meta) => meta.revision)
  return { ...app, atlas, quartz, revision }
})
const code = (action) => Effect.map(Effect.flip(action), (failure) => failure.code)

it.effect('saves pages with a party once, however the address is written', () =>
  Effect.gen(function* () {
    const { websites, atlas, revision, db } = yield* fixture()
    const before = yield* revision
    const urls = [
      'imdb.com/name/nm0000001/',
      'https://www.imdb.com/name/nm0000001?ref_=fixture',
      'https://atlas-demo.example.org'
    ]
    const first = yield* websites.add({ partyId: atlas, urls })
    expect(S.is(M.AddWebsitesResult)(first)).toBe(true)
    expect(first).toMatchObject({
      added: [
        { partyId: atlas, url: 'https://imdb.com/name/nm0000001/', label: null },
        { partyId: atlas, url: 'https://atlas-demo.example.org/', label: null }
      ],
      existing: [],
      refused: []
    })
    expect(yield* revision).toBe(before + 1)
    const again = yield* websites.add({ partyId: atlas, urls })
    expect(again).toEqual({ added: [], existing: first.added, refused: [] })
    expect(yield* revision).toBe(before + 1)
    // A scan that could not read everything says nothing about the websites.
    yield* db.exec('UPDATE library SET partial=1')
    const page = yield* websites.list(1, { partyId: atlas })
    expect(S.is(M.page(M.PartyWebsite))(page)).toBe(true)
    expect(page).toMatchObject({
      rows: first.added,
      total: 2,
      next: null,
      revision: before + 1,
      partial: false
    })
  })
)

it.effect('lets several parties save the same page', () =>
  Effect.gen(function* () {
    const { websites, atlas, quartz, directory, db } = yield* fixture()
    const urls = ['https://studio.example.org/team']
    const { added: mine } = yield* websites.add({ partyId: atlas, urls })
    const { added: theirs } = yield* websites.add({ partyId: quartz, urls })
    expect(theirs).toHaveLength(1)
    expect(theirs[0].id).not.toBe(mine[0].id)
    yield* websites.remove({ partyId: quartz, id: theirs[0].id })
    expect((yield* websites.list(1, { partyId: atlas })).rows).toEqual(mine)
    // A website is no account: it neither counts as one nor makes the page a claim.
    expect((yield* directory.get(atlas)).accounts).toBe(0)
    expect(yield* db.number('SELECT count(*) n FROM claim')).toBe(0)
  })
)

it.effect('refuses profiles, posts and broken addresses, and still saves the rest', () =>
  Effect.gen(function* () {
    const { websites, atlas, revision } = yield* fixture()
    const refusals = [
      ['https://www.instagram.com/atlas_demo/', 'account'],
      ['https://www.instagram.com/p/Demo123/', 'post'],
      ['bad paste', 'invalid'],
      ['https://atlas:secret@example.org/', 'invalid'],
      ['javascript:alert(1)', 'invalid'],
      [`https://example.org/${'ü'.repeat(500)}`, 'long']
    ].map(([url, reason]) => ({ url, reason }))
    const result = yield* websites.add({
      partyId: atlas,
      urls: [...refusals.map(({ url }) => url), 'https://atlas-demo.example.org/work']
    })
    expect(result.refused).toEqual(refusals)
    expect(result.added.map(({ url }) => url)).toEqual(['https://atlas-demo.example.org/work'])
    const before = yield* revision
    expect(yield* websites.add({ partyId: atlas, urls: ['bad paste'] })).toMatchObject({
      added: [],
      existing: []
    })
    expect(yield* revision).toBe(before)
  })
)

it.effect('names and removes a website only in its own party', () =>
  Effect.gen(function* () {
    const { websites, atlas, quartz, revision } = yield* fixture()
    const { added } = yield* websites.add({ partyId: atlas, urls: ['https://example.org/atlas'] })
    const [{ id }] = added
    const named = yield* websites.rename({ partyId: atlas, id, label: 'Portfolio' })
    expect(named).toEqual({ ...added[0], label: 'Portfolio' })
    const before = yield* revision
    expect(yield* websites.rename({ partyId: atlas, id, label: 'Portfolio' })).toEqual(named)
    expect(yield* revision).toBe(before)
    expect(yield* websites.rename({ partyId: atlas, id, label: '' })).toEqual(added[0])
    expect(yield* code(websites.rename({ partyId: quartz, id, label: 'Mine' }))).toBe('missing')
    expect(yield* code(websites.remove({ partyId: quartz, id }))).toBe('missing')
    expect(yield* code(websites.add({ partyId: 'nobody', urls: ['example.org'] }))).toBe('missing')
    expect(yield* code(websites.list(1, { partyId: 'nobody' }))).toBe('missing')
    const delta = yield* websites.remove({ partyId: atlas, id })
    expect(delta).toEqual({ revision: yield* revision })
    expect((yield* websites.list(1, { partyId: atlas })).total).toBe(0)
    expect(yield* code(websites.remove({ partyId: atlas, id }))).toBe('missing')
  })
)

it.effect('pages through many websites in the order they were added', () =>
  Effect.gen(function* () {
    const { websites, atlas } = yield* fixture()
    const urls = Array.from({ length: 5 }, (_, index) => `https://example.org/${9 - index}`)
    yield* websites.add({ partyId: atlas, urls })
    const read = Effect.fnUntraced(function* (client) {
      const seen = []
      let cursor
      do {
        const page = yield* websites.list(client, {
          partyId: atlas,
          limit: 2,
          ...(cursor === undefined ? {} : { cursor })
        })
        expect(page.total).toBe(5)
        seen.push(...page.rows.map(({ url }) => url))
        cursor = page.next ?? undefined
      } while (cursor !== undefined)
      return seen
    })
    expect(yield* read(1)).toEqual(urls)
    const [window, tool] = [1, agent]
    const pages = []
    for (const client of [window, tool]) {
      pages.push(yield* websites.list(client, { partyId: atlas, limit: 2 }))
    }
    yield* websites.add({ partyId: atlas, urls: ['https://example.org/late'] })
    // A window starts again after a change. An agent goes on and is told about it.
    expect(
      yield* code(websites.list(window, { partyId: atlas, limit: 2, cursor: pages[0].next }))
    ).toBe('staleCursor')
    expect(
      yield* websites.list(tool, { partyId: atlas, limit: 2, cursor: pages[1].next })
    ).toMatchObject({ rows: [{ url: urls[2] }, { url: urls[3] }], total: 6, changed: true })
  })
)

it.effect('puts the websites of a party in its graph as pages about it', () =>
  Effect.gen(function* () {
    const { websites, atlas, db } = yield* fixture()
    const url = 'https://atlas-demo.example.org/'
    yield* websites.add({ partyId: atlas, urls: [url] })
    const nodes = yield* db.rows(
      S.Struct({ node: S.fromJsonString(S.Record(S.String, S.Unknown)) }),
      'SELECT node FROM party_graph'
    )
    const people = nodes.map(({ node }) => node).filter((node) => node.type === 'foaf:Person')
    expect(people).toHaveLength(2)
    expect(people.find((node) => node.name === 'Atlas')).toMatchObject({ page: [url] })
    expect(people.find((node) => node.name === 'Quartz Demo').page ?? null).toBeNull()
    expect(nodes).toContainEqual({ node: { id: url, type: 'foaf:Document' } })
  })
)
