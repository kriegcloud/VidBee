import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import * as Effect from 'effect/Effect'
import * as Redacted from 'effect/Redacted'
import * as TestClock from 'effect/testing/TestClock'
import { makeFriendPort } from '../../src/main/lib/legacy/PartyFriend.driver.js'
import { namedStamp } from '../../src/main/lib/parties/PartyFilesNode.js'
import { createFriendServer, friendResult } from '../../src/main/mcp/friend-server.js'
import { check, failWith, fixture, proposed, start } from './discovery-fixture.mjs'

const image = 'data:image/jpeg;base64,/9j/2Q=='
const testParty = Effect.fnUntraced(function* (options = {}) {
  const tokens = []
  const files = []
  const app = yield* fixture({
    generation: () => 0,
    copy: (token) =>
      Effect.sync(() => {
        tokens.push(token)
      }),
    thumbnail: (file) =>
      Effect.sync(() => {
        files.push(file)
        return image
      }),
    ...options
  })
  const { connections, db, discovery } = app
  const page = (input = {}) => connections.list(1, { partyId: 'p', ...input })
  const batch = yield* discovery.discover(
    1,
    start(['https://x.com/rei', 'https://github.com/leaf'])
  )
  const rows = (yield* discovery.review(1, check('run', { runId: batch.id }))).rows
  const preview = yield* discovery.preview(1, proposed([rows[0].candidate]))
  yield* app.apply(preview.token)
  yield* db.exec("INSERT INTO social_assertion VALUES('family','q','p','motherOf',13)")
  yield* db.exec(
    "INSERT INTO content(id,kind,sha) VALUES('i','image',?),('hidden','image',?)",
    '0'.repeat(64),
    '1'.repeat(64)
  )
  yield* db.exec(
    "INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES('o','i','/demo/private-path.jpg','s',41),('x','hidden','/demo/other.jpg','z',42)"
  )
  yield* db.exec("INSERT INTO appearance VALUES('p','i','appears'),('q','hidden','appears')")
  yield* db.advance()
  const share = Effect.fnUntraced(function* (
    records,
    name = 'Private recipient',
    previous = undefined
  ) {
    const result = yield* connections.preview(1, {
      partyId: 'p',
      name,
      records,
      ...(previous ? { id: previous.id, version: previous.version } : {})
    })
    expect(result.omitted).toEqual([])
    const published = yield* connections.publish(1, { partyId: 'p', token: result.token })
    const connected = previous ? published : yield* connections.connect(published)
    const token = tokens.at(-1)
    const { client } = yield* connections.identify(token)
    const current = () => connections.friend(token, client)
    expect(yield* current()).toEqual(result.view)
    return { selection: connected, token, client, current, view: result.view }
  })
  return { ...app, page, rows, share, tokens, files, batch }
})

it.effect(
  'shows exactly one hop with real direction, independent peer facts and the current review candidate',
  Effect.fnUntraced(function* () {
    const app = yield* testParty()
    const result = yield* app.page()
    expect(result.rows.map((row) => row.kind)).toEqual(
      expect.arrayContaining([
        'source',
        'evidence',
        'fact',
        'relationship',
        'suggestion',
        'account',
        'media'
      ])
    )
    const [relationship] = (yield* app.page({ kind: 'relationship', search: 'Sol' })).rows
    expect(relationship).toMatchObject({
      direction: 'in',
      relation: 'motherOf',
      related: 'party/q',
      peerLabel: 'Sol',
      observed: 13
    })
    expect((yield* app.page({ kind: 'relationship', search: 'not-selected' })).rows).toEqual([])
    const candidateId = result.rows.find((row) => row.kind === 'suggestion').candidateId
    expect(
      (yield* app.discovery.review(1, check('candidate', { candidateId }))).rows[0]
    ).toMatchObject({ site: 'github', problem: 'eligible' })
    const mark = (yield* app.page({ limit: 1 })).next
    yield* failWith(
      app.connections.list(-1, { partyId: 'p', limit: 1, cursor: mark }),
      'staleCursor'
    )
    const seen = []
    let cursor
    do {
      const sub = yield* app.page({ limit: 2, cursor })
      seen.push(...sub.rows.map((r) => r.id))
      cursor = sub.next
    } while (cursor)
    expect(seen).toEqual(result.rows.map((r) => r.id))
  })
)

it.effect(
  'checks caller, revision and expiry, and refuses omitted endpoints, suggestions and cross-Party rows',
  Effect.fnUntraced(function* () {
    const { connections, db, rows } = yield* testParty()
    const args = { partyId: 'p', name: 'Friend', records: ['name'] }
    const missing = [
      'assert/family',
      'account/b',
      'media/hidden',
      `proposal/${rows[1].candidate.id}`
    ]
    const partial = yield* connections.preview(-1, { ...args, records: [...missing, 'name'] })
    expect(partial.omitted).toEqual(missing)
    expect(partial.view.records).toHaveLength(1)
    yield* failWith(connections.publish(-1, { partyId: 'p', token: partial.token }), 'stalePreview')
    const { token } = yield* connections.preview(-1, args)
    yield* failWith(connections.publish(1, { partyId: 'p', token }), 'stalePreview')
    yield* failWith(connections.publish(-1, { partyId: 'q', token }), 'stalePreview')
    yield* db.advance()
    yield* failWith(connections.publish(-1, { partyId: 'p', token }), 'stalePreview')
    const next = yield* connections.preview(1, args)
    yield* TestClock.adjust('3 minutes')
    yield* failWith(connections.publish(1, { partyId: 'p', token: next.token }), 'stalePreview')
    yield* failWith(connections.preview(1, { ...args, records: ['name', 'name'] }), 'invalid')
  })
)

it.effect(
  'uses only selected rows before search, totals, thumbnails, account explanations and revision',
  Effect.fnUntraced(function* () {
    const { db, connections, files, share, page } = yield* testParty()
    const reason = (yield* page({ kind: 'evidence' })).rows[0].id
    const empty = yield* connections.preview(1, { partyId: 'p', name: 'Friend', records: [reason] })
    expect(empty.omitted).toEqual([reason])
    const friend = yield* share(['account/a', reason, 'media/i'])
    expect(Redacted.isRedacted(friend.token)).toBe(true)
    expect(JSON.stringify(friend.token)).not.toContain(Redacted.value(friend.token))
    const raw = JSON.stringify(friend.view)
    for (const text of [
      'Sol',
      'leaf',
      'Private recipient',
      'private-path',
      '/demo/',
      'account/a',
      'hidden',
      '0'.repeat(64),
      Redacted.value(friend.token)
    ]) {
      expect(raw).not.toContain(text)
    }
    expect(files.every((file) => file.path === '/demo/private-path.jpg')).toBe(true)
    expect(friendResult(friend.view, 'get_shared_evidence', {}).endpoints).toHaveLength(1)
    expect(friendResult(friend.view, 'query_shared_neighborhood', { search: 'Sol' }).total).toBe(0)
    expect(friendResult(friend.view, 'list_shared_media', {}).records[0].preview).toBe(image)
    yield* db.exec("UPDATE party SET name='not-public' WHERE id='q'")
    yield* db.advance()
    expect(yield* friend.current()).toEqual(friend.view)
    const change = yield* share(['name'], 'Private recipient', friend.selection)
    expect(change.view.revision).not.toBe(friend.view.revision)
    expect((yield* friend.current()).records.map((r) => r.value)).toEqual(['Rei'])
    const reads = files.length
    yield* friend.current()
    expect(files).toHaveLength(reads)
    yield* failWith(connections.stop(friend.selection), 'stalePreview')
    yield* connections.stop(change.selection)
    yield* failWith(friend.current(), 'missing')
    expect(yield* connections.selections('p')).toEqual([])
  })
)

it.effect(
  'shares a group photo without its other Party and drops it when only that Party remains',
  Effect.fnUntraced(function* () {
    const { db, connections, files, share } = yield* testParty()
    const friend = yield* share(['media/i'])
    yield* db.exec("INSERT INTO appearance VALUES('q','i','appears')")
    yield* db.advance()
    const shared = yield* friend.current()
    expect(shared).toEqual(friend.view)
    expect(shared.records).toMatchObject([{ kind: 'media', preview: image, related: null }])
    expect(JSON.stringify(shared)).not.toContain('Sol')
    expect(friendResult(shared, 'list_shared_media', { search: 'Sol' }).total).toBe(0)
    expect(friendResult(shared, 'query_shared_neighborhood', {}).records).toEqual([])

    yield* db.exec("DELETE FROM appearance WHERE party_id='p' AND item_id='i'")
    yield* db.advance()
    const reads = files.length
    const removed = yield* friend.current()
    expect(removed.revision).not.toBe(shared.revision)
    expect(removed.records).toEqual([])
    expect(files).toHaveLength(reads)
    const other = yield* connections.list(1, { partyId: 'q', kind: 'media' })
    expect(other.rows.map((row) => row.id)).toContain('media/i')
  })
)

it.effect(
  'reflects unlinks and source withdrawal immediately without sharing independent evidence',
  Effect.fnUntraced(function* () {
    const { discovery, share, page, batch, apply, rows } = yield* testParty()
    const reason = (yield* page({ kind: 'evidence' })).rows[0].id
    const friend = yield* share(['account/a', reason, 'assert/family', 'party/q'])
    const walk = friendResult(friend.view, 'query_shared_neighborhood', { search: 'Sol' })
    expect(walk).toMatchObject({
      total: 1,
      records: [{ direction: 'in' }],
      endpoints: [{ value: 'Sol' }]
    })
    yield* discovery.withdraw({ partyId: 'p', runId: batch.id })
    const visible = yield* friend.current()
    expect(visible.records.some((item) => item.kind === 'evidence')).toBe(false)
    expect(visible.records.some((item) => item.kind === 'account')).toBe(true)
    const current = yield* discovery.review(
      1,
      check('candidate', { candidateId: rows[0].candidate.id })
    )
    const unlink = yield* discovery.preview(1, proposed([current.rows[0].candidate], 'unlink'))
    yield* apply(unlink.token)
    const corrected = yield* friend.current()
    expect(corrected.records.map((row) => row.kind)).toEqual(['relationship', 'fact'])
  })
)

it.effect(
  'uses separate friend identities, rotates only the intended credential and ends sessions on restart',
  Effect.fnUntraced(function* () {
    const { connections, share, open, tokens } = yield* testParty()
    const a = yield* share(['name'], 'One')
    const b = yield* share(['name'], 'Two')
    expect(a.client).not.toBe(-1)
    expect(a.client).not.toBe(b.client)
    expect(a.view.subject).not.toBe(b.view.subject)
    yield* failWith(connections.friend(b.token, a.client), 'missing')
    yield* failWith(connections.friend(a.token, -1), 'missing')
    yield* connections.connect(a.selection)
    yield* failWith(a.current(), 'missing')
    expect(yield* b.current()).toEqual(b.view)
    const again = yield* open()
    yield* failWith(again.connections.identify(tokens.at(-1)), 'missing')
    expect((yield* again.connections.selections('p')).map((item) => item.live)).toEqual([
      false,
      false
    ])
  })
)

it.effect(
  'keeps one library origin and distinguishes publishers when two copies diverge',
  Effect.fnUntraced(function* () {
    const original = yield* testParty()
    const other = yield* fixture()
    const { selection, view } = yield* original.share(['name'])
    original.storage.close()
    other.storage.close()
    // Both disposable libraries have the same recovery generation. Copy a closed database.
    copyFileSync(join(original.root, 'parties.db'), join(other.root, 'parties.db'))
    const first = yield* original.open()
    const second = yield* other.open()
    const request = {
      partyId: 'p',
      id: selection.id,
      name: selection.name,
      version: selection.version,
      records: ['name']
    }
    const project = (app) =>
      app.connections.preview(1, request).pipe(Effect.map((result) => result.view))
    const a = yield* project(first)
    const b = yield* project(second)
    expect(a.library).toBe(view.library)
    expect(b.library).toBe(a.library)
    expect(b.publisher).not.toBe(a.publisher)
    expect(b.subject).not.toBe(a.subject)
    expect(b.records[0].id).not.toBe(a.records[0].id)
    expect(b.revision).not.toBe(a.revision)
    yield* second.db.exec("UPDATE party SET name='Different' WHERE id='p'")
    yield* second.db.advance()
    const changed = yield* project(second)
    expect(changed.publisher).toBe(b.publisher)
    expect(changed.records[0].id).toBe(b.records[0].id)
    expect(changed.records[0].value).toBe('Different')
    expect(changed.revision).not.toBe(b.revision)
    expect(yield* project(first)).toEqual(a)
  })
)

it.live(
  'provides only the five read-only MCP tools and performs a fresh read on every call',
  Effect.fnUntraced(function* () {
    const { share } = yield* testParty()
    const { view } = yield* share(['name', 'media/i'])
    yield* Effect.promise(async () => {
      let available = true
      let reads = 0
      const server = createFriendServer(async () => {
        reads++
        if (!available) {
          throw new Error('detail hidden')
        }
        return view
      })
      const client = new Client({ name: 'test', version: '1' })
      const [left, right] = InMemoryTransport.createLinkedPair()
      try {
        await Promise.all([client.connect(left), server.connect(right)])
        const { tools } = await client.listTools()
        expect(tools.map((tool) => tool.name)).toEqual([
          'get_shared_party',
          'list_shared_accounts',
          'list_shared_media',
          'get_shared_evidence',
          'query_shared_neighborhood'
        ])
        expect(tools.every((tool) => tool.annotations.readOnlyHint)).toBe(true)
        expect((await client.callTool({ name: 'list_shared_media' })).content[1].type).toBe('image')
        await expect(client.callTool({ name: 'create_party' })).rejects.toThrow()
        await expect(
          client.callTool({ name: 'get_shared_party', arguments: { partyId: 'q' } })
        ).rejects.toThrow()
        expect(reads).toBe(1)
        available = false
        await expect(client.callTool({ name: 'get_shared_party' })).rejects.toThrow(
          /no longer available/
        )
        expect(reads).toBe(2)
      } finally {
        await Promise.all([client.close(), server.close()])
      }
    })
  })
)

it.live(
  'generates a re-encoded metadata-free preview and never serves replacement bytes',
  Effect.fnUntraced(function* () {
    const { root } = yield* fixture()
    const path = join(root, 'picture.png')
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64'
    )
    // Include a real tEXt chunk immediately before IEND.
    const { crc32 } = yield* Effect.promise(() => import('node:zlib'))
    const text = Buffer.from('tEXtComment\0GPS-hidden-place')
    const chunk = Buffer.alloc(text.length + 8)
    chunk.writeUInt32BE(text.length - 4, 0)
    chunk.set(text, 4)
    chunk.writeUInt32BE(crc32(text), text.length + 4)
    const bytes = Buffer.concat([png.subarray(0, -12), chunk, png.subarray(-12)])
    writeFileSync(path, bytes)
    const file = {
      path,
      kind: 'image',
      stamp: yield* Effect.promise(() => namedStamp(path)),
      sha: createHash('sha256').update(bytes).digest('hex')
    }
    const port = makeFriendPort(
      async () => 'ffmpeg',
      () => undefined,
      () => 0
    )
    const preview = yield* port.thumbnail(file)
    expect(preview.startsWith('data:image/jpeg;base64,')).toBe(true)
    expect(Buffer.from(preview.split(',')[1], 'base64').includes('GPS-hidden-place')).toBe(false)
    yield* failWith(port.thumbnail({ ...file, sha: 'a'.repeat(64) }), 'unavailable')
    writeFileSync(path, 'other')
    yield* failWith(port.thumbnail(file), 'unavailable')
  })
)

it.effect(
  'describes the selected evidence rather than the batch source and excludes private text and untrusted account URLs',
  Effect.fnUntraced(function* () {
    const { connections, discovery, apply, db } = yield* fixture()
    const partyId = 'p'
    const batch = yield* discovery.discover(1, start(['https://github.com/leaf'], 'mixed', ['a']))
    const { rows } = yield* discovery.review(1, check('run', { runId: batch.id }))
    const preview = yield* discovery.preview(1, proposed(rows.map((row) => row.candidate)))
    yield* apply(preview.token)
    const page = yield* connections.list(1, { partyId, kind: 'evidence', search: 'rei' })
    expect(page.rows).toMatchObject([
      { peerLabel: 'rei', site: 'x', source: 'saved', value: 'accept' }
    ])
    const reason = page.rows[0].id
    const records = ['account/a', reason]
    const valid = yield* connections.preview(1, { partyId, name: 'Friend', records })
    expect(valid.omitted).toEqual([])
    expect(valid.view.records.find((row) => row.kind === 'evidence')).toMatchObject({
      source: 'saved'
    })
    yield* db.exec("UPDATE account SET url='https://x.com/rei?session=hidden' WHERE id='a'")
    expect((yield* connections.preview(1, { partyId, name: 'Friend', records })).omitted).toEqual(
      records
    )
    for (const value of [
      'Photo (/home/demo/x)',
      'file:///local',
      'https://name:pass@example.invalid',
      'API_KEY = hidden',
      'Bearer token',
      'see C:\\private',
      `vbf_${'a'.repeat(72)}`,
      `Label VBF_${'a-b-c-'.repeat(12)} end`,
      'a'.repeat(64)
    ]) {
      yield* db.exec("UPDATE party SET name=? WHERE id='p'", value)
      const preview = yield* connections.preview(1, { partyId, name: 'Friend', records: ['name'] })
      expect(preview.omitted).toEqual(['name'])
      expect(preview.view.records).toEqual([])
    }
  })
)

it.live(
  'renders a video frame and an audio waveform from verified bytes without embedded tags',
  Effect.fnUntraced(function* () {
    const { root } = yield* fixture()
    const port = makeFriendPort(
      async () => 'ffmpeg',
      () => undefined,
      () => 0
    )
    for (const kind of ['audio', 'video']) {
      const path = join(root, `${kind}.mkv`)
      const media =
        kind === 'audio'
          ? ['-i', 'anullsrc=sample_rate=16000:channel_layout=mono', '-c:a', 'pcm_s16le']
          : ['-i', 'color=color=blue:size=80x50:rate=4', '-c:v', 'ffv1']
      const bytes = execFileSync('ffmpeg', [
        '-hide_banner',
        '-loglevel',
        'error',
        '-nostdin',
        '-filter_threads',
        '1',
        '-threads',
        '1',
        '-f',
        'lavfi',
        ...media,
        '-t',
        '0.5',
        '-threads',
        '1',
        '-metadata',
        'title=private-fixture-title',
        '-f',
        'matroska',
        'pipe:1'
      ])
      expect(bytes.includes('private-fixture-title')).toBe(true)
      writeFileSync(path, bytes)
      const input = {
        path,
        kind,
        stamp: yield* Effect.promise(() => namedStamp(path)),
        sha: createHash('sha256').update(bytes).digest('hex')
      }
      const output = yield* port.thumbnail(input)
      expect(output.startsWith('data:image/jpeg;base64,')).toBe(true)
      const frame = Buffer.from(output.split(',')[1], 'base64')
      expect(frame.includes('private-fixture-title')).toBe(false)
      expect(frame.length).toBeLessThanOrEqual(48_000)
      truncateSync(path, 128 * 1024 * 1024 + 1)
      yield* failWith(
        port.thumbnail({ ...input, stamp: yield* Effect.promise(() => namedStamp(path)) }),
        'unavailable'
      )
    }
  })
)
