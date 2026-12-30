import { once } from 'node:events'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { assert, expect, it } from '@effect/vitest'
import { Registered } from '@renderer/transport/DocumentDelivery.model'
import { Input, Output } from '@renderer/transport/ElectronRpc.model'
import { DesktopPartiesRpcs } from '@shared/Desktop.rpc'
import * as Exit from 'effect/Exit'
import * as Rpc from 'effect/rpc/Rpc'
import * as RpcSerialization from 'effect/rpc/RpcSerialization'
import * as S from 'effect/Schema'
import { createHost } from './bridge.mjs'
import { previewCommand, previewIsRunning } from './launch.mjs'
import { makeSamples } from './samples.mjs'

it('isolates Portless names and ignores inherited sharing options and fixed app ports', () => {
  const env = {
    PORT: '3333',
    PORTLESS_URL: 'https://example.invalid',
    PORTLESS_LAN: '1',
    PORTLESS_TAILSCALE: '1',
    PORTLESS_PREFIX: 'shared',
    PORTLESS_UNPRIVILEGED: '1',
    PORTLESS_PORT: '1357',
    T3CODE_THREAD_ID: 'review'
  }
  assert.throws(() => previewCommand('/one', { PORTLESS: '0' }, 'node', false, true), /Portless/)
  assert.include(previewCommand('/one', env, 'node', false, true).cmd, '--live')
  const first = previewCommand('/one/same name', env, 'node', true)
  const second = previewCommand('/two/same name', env, 'node', true)
  assert.deepStrictEqual(previewCommand('/one/same name', env, 'node', true), first)
  const prefix = first.cmd.indexOf('--prefix') + 1
  assert.match(first.cmd[prefix], /^same-name-[0-9a-f]{8}$/)
  assert.notEqual(first.cmd[prefix], second.cmd[prefix])
  assert.equal(first.address, `http://${first.cmd[prefix]}.vidbeep.localhost:1357`)
  assert.equal(first.cmd.at(-1), '--t3')
  assert.equal(first.env.PORTLESS_PORT, '1357')
  assert.equal(first.env.PORTLESS_LAN, '0')
  assert.equal(first.env.PORTLESS_HTTPS, '0')
  assert.equal(first.env.PORTLESS_SYNC_HOSTS, '0')
  assert.equal(first.env.T3CODE_THREAD_ID, 'review')
  for (const key of [
    'PORT',
    'PORTLESS_TAILSCALE',
    'PORTLESS_URL',
    'PORTLESS_PREFIX',
    'PORTLESS_UNPRIVILEGED'
  ]) {
    assert.notProperty(first.env, key)
  }
  assert.throws(() => previewCommand('/one', { PORTLESS_PORT: '443' }, 'node'), /PORTLESS_PORT/)
  const direct = previewCommand('/one', { ...env, PORTLESS: '0' }, 'node')
  assert.deepStrictEqual(direct.cmd, [
    'node',
    join('/one', 'apps/desktop/scripts/preview-ui/server.mjs')
  ])
  assert.deepStrictEqual(direct.env, { T3CODE_THREAD_ID: 'review' })
})

it('reuses only a preview that identifies itself as this checkout', async () => {
  const server = createServer((request, response) => {
    if (request.headers.host?.startsWith('match.')) {
      response.setHeader('X-VidBeep-Preview', `http://${request.headers.host}`)
    }
    response.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const port = server.address().port
    assert.isTrue(await previewIsRunning(`http://match.vidbeep.localhost:${port}`))
    assert.isFalse(await previewIsRunning(`http://other.vidbeep.localhost:${port}`))
  } finally {
    server.close()
  }
})

// Exercise the same codecs as the app, including the document handshake and registrations.
async function connect(scenario = 'library', live = undefined) {
  const notices = []
  const { vidbeeRpc, api } = createHost(
    scenario,
    (channel) => notices.push(channel),
    'http://ui.localhost',
    live
  )
  const { session, parties } = await vidbeeRpc.connect()
  assert.isTrue(parties)
  const frames = []
  const release = vidbeeRpc.subscribe((raw) =>
    frames.push(S.decodeUnknownSync(S.fromJsonString(Output))(raw))
  )
  let serial = 0
  const request = async (tag, value) => {
    const rpc = DesktopPartiesRpcs.requests.get(tag)
    const payload = S.encodeUnknownSync(RpcSerialization.json.codecFor(rpc.payloadSchema))(value)
    const id = ++serial
    const message = { _tag: 'Request', id, tag, headers: [], payload }
    await vidbeeRpc.send(S.encodeSync(S.fromJsonString(Input))({ client: 1, session, message }))
    await Promise.resolve()
    const frame = frames.shift()
    assert.equal(frame.client, 1)
    assert.equal(frame.session, session)
    assert.equal(frame.message.requestId, id)
    if (frame.message._tag === 'Chunk') {
      return S.decodeUnknownSync(Registered)(frame.message.values[0]).token
    }
    return S.decodeUnknownSync(RpcSerialization.json.codecFor(Rpc.exitSchema(rpc)))(
      frame.message.exit
    )
  }
  const read = async (tag, payload) => {
    const result = await request(tag, payload)
    assert.isTrue(Exit.isSuccess(result), tag)
    if (/^(Parties|LocalVideos)\./.test(tag)) {
      return result.value
    }
    assert.deepStrictEqual(result.value.cuts, [])
    assert.equal(result.value.exit._tag, 'Success')
    return result.value.exit.value
  }
  return { read, request, api, notices, release }
}

it('links directory search, accounts and thumbnails to the sample library', async () => {
  const { read, request, api, notices } = await connect()
  const token = await request('Downloads.Watch')
  assert.equal(token.family, 'downloads')
  const history = await read('History.GetHistory', { token })
  assert.lengthOf(history, 6)
  const directory = await read('Parties.Find', { limit: 1 })
  assert.equal(directory.total, 3)
  const next = await read('Parties.Find', { cursor: directory.next })
  assert.lengthOf(next.rows, 2)
  const match = await read('Parties.Find', { search: '@NORTHLOOP' })
  assert.equal(match.total, 1)
  assert.deepEqual(match.rows[0].matchedAccounts, [{ site: 'youtube', account: 'northloop' }])
  assert.deepEqual((await read('Parties.Find', { search: 'northloop' })).rows, match.rows)
  assert.deepEqual((await read('Parties.Find', { search: 'Studio' })).rows[0].matchedAccounts, [])
  assert.equal((await read('Parties.Find', { search: '@' })).total, 0)
  const partyId = match.rows[0].id
  const party = await read('Parties.Get', { partyId })
  const profiles = await read('Parties.Profiles', { partyId })
  assert.equal(profiles.rows[0].owner.name, party.name)
  const library = await read('Parties.Library', { partyId, kind: 'video' })
  assert.equal(library.total, party.items)
  const item = library.rows[0]
  const file = history.find((row) => row.id === item.id)
  assert.isTrue(await read('Files.FileExists', { filePath: item.path }))
  assert.isFalse(await read('Files.FileExists', { filePath: '/outside-the-sample' }))
  const cover = await read('Parties.TilePicture', { path: party.cover, width: 480, make: false })
  assert.equal(cover.url, file.thumbnail)
  assert.match(cover.url, /^data:image\/svg\+xml/)
  assert.equal((await api.invoke('transcript.getForDownload', item.id)).title, file.title)
  const feeds = await read('Subscriptions.List', { token: await request('Subscriptions.Changes') })
  assert.lengthOf(feeds, 2)
  assert.isEmpty(notices)
})

it('counts only active accounts when updating a sample party', async () => {
  const { read } = await connect()
  const partyId = 'northloop'
  const { accountId } = (await read('Parties.Profiles', { partyId })).rows[0]
  const start = (requestId) => read('Parties.UpdateParty', { partyId, action: 'start', requestId })
  await read('Parties.SetAccountUpdates', { partyId, accountId, stopped: true })
  expect(await start('stopped')).toMatchObject({ reason: 'empty', total: 0, checked: 0 })
  await read('Parties.SetAccountUpdates', { partyId, accountId, stopped: false })
  expect(await start('resumed')).toMatchObject({ reason: null, total: 1, checked: 1 })
})

it('opens only sample clips with consistent file details and no recognition work', async () => {
  const { read, request, notices } = await connect()
  const partyId = 'northloop'
  const { rows } = await read('Parties.Library', { partyId })
  const { id: itemId, version } = rows[0]
  const identity = { partyId, itemId, version }
  const media = await read('Parties.OpenMedia', identity)
  assert.equal(media.taskId, itemId)
  assert.match(media.path, /^http:\/\/ui\.localhost\/Preview\/Downloads\/.+\.webm$/)
  const attach = (filePath) => read('Player.Attach', { input: { filePath } })
  assert.equal((await attach(media.path)).playablePath, media.path)
  assert.equal((await attach('/outside-the-sample')).playablePath, '')
  const details = (section) => read('Parties.Details', { partyId, itemId, section })
  assert.equal(
    (await details('copies')).rows[0].path,
    media.path.slice('http://ui.localhost'.length)
  )
  assert.equal((await details('sources')).rows[0].source.account, '@northloop')
  assert.equal((await details('parties')).rows[0].party.id, partyId)
  assert.isFalse((await read('Parties.Faces', { action: 'status' })).enabled)
  assert.isEmpty(notices)
  assert.isTrue(
    Exit.isFailure(await request('Parties.OpenMedia', { ...identity, partyId: 'mararivera' }))
  )
  assert.isTrue(Exit.isFailure(await request('Parties.Faces', { action: 'enable' })))
  assert.deepStrictEqual(notices, ['Parties.Faces'])
})

it('lists the sample videos for the window that plays them', async () => {
  const { read, notices } = await connect('player')
  const source = { _tag: 'Folder', path: '/Preview/Downloads', recursive: false }
  const { videos } = await read('LocalVideos.List', source)
  assert.lengthOf(videos, 4)
  const [{ path }] = videos
  // The player asks for the video that somebody opened first.
  const asked = videos.toReversed().map(({ mtimeMs, path, size }) => ({ mtimeMs, path, size }))
  const facts = await read('LocalVideos.Probe', { videos: asked })
  assert.deepStrictEqual(
    facts.map((video) => [video._tag, video.path]),
    asked.map((video) => ['Known', video.path])
  )
  assert.match(await read('LocalVideos.Poster', { path }), /^data:image/)
  assert.isEmpty(notices)
})

it('changes sample data only for the current document and rejects desktop operations', async () => {
  const { read, request, api, notices, release } = await connect('empty')
  assert.equal((await read('Parties.Find', {})).total, 0)
  const created = await read('Parties.Create', {
    requestId: 'create-1',
    kind: 'person',
    name: 'Ada'
  })
  assert.equal((await read('Parties.Get', { partyId: created.id })).name, 'Ada')
  const greek = await read('Parties.Create', {
    requestId: 'create-2',
    kind: 'person',
    name: 'Οδυσσέας'
  })
  assert.deepEqual(
    (await read('Parties.Find', { search: 'ΟΔΥΣ' })).rows.map((row) => row.id),
    [greek.id]
  )
  const settings = await request('Settings.WatchChanged')
  await read('Settings.Set', { key: 'theme', value: 'light' })
  assert.equal((await read('Settings.GetAll', { settings })).theme, 'light')
  const fresh = await connect('empty')
  assert.equal((await fresh.read('Parties.Find', {})).total, 0)
  assert.equal(
    (
      await fresh.read('Settings.GetAll', {
        settings: await fresh.request('Settings.WatchChanged')
      })
    ).theme,
    'system'
  )
  assert.isTrue(Exit.isFailure(await request('History.ClearHistory')))
  await expect(api.invoke('ai.sendAgentMessage', 'private example')).rejects.toThrow(/desktop app/)
  assert.deepStrictEqual(notices, ['History.ClearHistory', 'ai.sendAgentMessage'])
  release()
})

it('renders distinct empty, downloading and failed states through the desktop contracts', async () => {
  for (const scenario of ['empty', 'downloading', 'failed']) {
    const { read, request, notices } = await connect(scenario)
    const token = await request('Downloads.Watch')
    const history = await read('History.GetHistory', { token })
    const active = await read('Downloads.GetActiveDownloads', { token })
    assert.equal(active.length, scenario === 'downloading' ? 1 : 0)
    if (scenario === 'downloading') {
      assert.equal(active[0].progress.percent, 62)
    }
    if (scenario === 'failed') {
      assert.equal(history[0].status, 'error')
    }
    if (scenario === 'empty') {
      assert.isEmpty(history)
    }
    assert.isEmpty(notices)
  }
})

it('loads live history once across both IPC surfaces and keeps mutations out of Desktop', async () => {
  const calls = []
  const path = 'http://ui.localhost/__vidbeep_live/example.png'
  const { read, request, api } = await connect('live', async (tag, args) => {
    calls.push(tag)
    assert.equal(tag, 'history')
    const item = {
      id: 'photo',
      filePath: path,
      status: 'completed',
      downloadedAt: 1,
      url: 'https://example.invalid',
      title: 'Photo',
      type: 'video',
      sourceMediaKind: 'image'
    }
    return { items: [item], nextOffset: args.offset === 0 ? 100 : null }
  })
  const token = await request('Downloads.Watch')
  const history = await read('History.GetHistory', { token })
  assert.lengthOf(history, 1)
  assert.equal((await api.invoke('history.getHistoryById', 'photo')).filePath, path)
  assert.isTrue(await read('Files.FileExists', { filePath: path }))
  assert.equal(
    (await read('Parties.TilePicture', { path, width: 480, make: false })).url,
    `${path}?poster`
  )
  assert.isTrue(Exit.isFailure(await request('History.RemoveHistoryItem', { id: 'photo' })))
  assert.deepEqual(calls, ['history', 'history'])
})

it('serves the Live queue and subscriptions through the desktop codecs', async () => {
  const { active, subscriptions } = makeSamples('downloading')
  const feeds = subscriptions.map((row) => ({ ...row, items: [] }))
  const entries = feeds.map(({ id }) => ({
    subscriptionId: id,
    id: 'shared',
    title: 'Episode',
    url: 'https://example.invalid',
    publishedAt: 20,
    addedToQueue: false
  }))
  const { read, request } = await connect('live', async (tag) => ({
    items: { active, subscriptions: feeds, entries }[tag],
    nextOffset: null
  }))
  const items = await read('Downloads.GetActiveDownloads', {
    token: await request('Downloads.Watch')
  })
  assert.equal(items[0].progress.percent, 62)
  const rows = await read('Subscriptions.List', { token: await request('Subscriptions.Changes') })
  assert.deepEqual(
    rows.map((row) => row.items.length),
    [1, 1]
  )
  assert.isTrue(Exit.isFailure(await request('History.RemoveHistoryItem', { id: 'shared' })))
})
