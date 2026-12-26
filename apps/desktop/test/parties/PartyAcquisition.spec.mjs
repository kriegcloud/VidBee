import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import { makeAcquisition } from '../../src/main/lib/legacy/PartyAcquisition.driver.js'
import { declaredProfiles } from '../../src/main/lib/legacy/PartyDeclarations.driver.js'
import { discordCode } from '../../src/main/lib/legacy/PartyDiscord.driver.js'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import { makePartyHost } from '../../src/main/lib/parties/PartyHost.entry.js'
import { parsePartyProfile } from '../../src/shared/PartySourceUrls.model.js'
import { check, decision, failWith, fixture, proposed, start } from './discovery-fixture.mjs'

const never = () => {
  throw new Error('unexpected adapter call')
}
const clientId = '123456789123456789'
const response = (data) => new Response(typeof data === 'string' ? data : JSON.stringify(data))
const setup = (answers = [], options = {}) => {
  const calls = []
  const driver = makeAcquisition({
    choose: never,
    code: never,
    clientId,
    declarations: declaredProfiles,
    sidecar: { ready: () => false, parse: never },
    fetch: async (url, init) => {
      calls.push({ url, ...init })
      const next = answers.shift()
      return next === undefined ? never() : next
    },
    ...options
  })
  return { calls, driver }
}
const job = (source, extra = {}) => ({ partyId: 'p', requestId: 'test', source, ...extra })

it('recognizes profile-only routes, not repositories, account settings or Discord channels', () => {
  expect(parsePartyProfile('https://github.com/Ex-Ample?tab=stars')).toEqual({
    site: 'github',
    account: 'ex-ample',
    url: 'https://github.com/ex-ample'
  })
  expect(parsePartyProfile('https://github.com/github')?.account).toBe('github')
  expect(parsePartyProfile('https://discord.com/users/123456789123456789')?.account).toBe(clientId)
  for (const address of [
    'github.com/a/b',
    'github.com/settings',
    'github.com/--x',
    'github.com/u--u',
    'github.com/login',
    'discord.com/channels/123456789123456789',
    'discord.com/users/1',
    'private:token@github.com/user',
    'github.com.example.org/user'
  ]) {
    expect(parsePartyProfile(`https://${address}`)).toBeNull()
  }
})

it.live(
  'reads only one public GitHub account and its declared links, keeping one origin and exact ids',
  Effect.fnUntraced(function* () {
    const { calls, driver } = setup([
      response('{"login":"Rei","id":9007199254740993123,"blog":"https://x.com/rei?token=secret"}'),
      response([
        { provider: 'instagram', url: 'https://instagram.com/leaf' },
        { provider: 'bad', url: 'https://secret@x.com/rei' }
      ])
    ])
    expect((yield* driver.tools).sites).toHaveLength(4)
    expect(calls).toHaveLength(0)
    const page = yield* driver.read(job('github', { handle: 'Rei' }), 'github')
    expect(page).toMatchObject({ status: 'complete', requests: 2 })
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.github.com/users/rei',
      'https://api.github.com/users/rei/social_accounts'
    ])
    expect(calls.every((c) => c.redirect === 'manual' && c.credentials === 'omit')).toBe(true)
    expect(page.observations.map((r) => r.kind)).toEqual(['account', 'declared', 'declared'])
    expect(page.observations.every((r) => r.origin === 'page/https://github.com/rei')).toBe(true)
    expect(page.observations[0].native).toBe('9007199254740993123')
    expect(JSON.stringify(page)).not.toContain('secret')
  })
)

it.live(
  'keeps the numeric Facebook profile in GitHub and rel=me without persisting query secrets',
  Effect.fnUntraced(function* () {
    const target = 'https://www.facebook.com/profile.php?id=61550000000000&token=secret#fragment'
    const { driver } = setup([
      response({ login: 'Rei', id: 137 }),
      response([{ provider: 'facebook', url: target }])
    ])
    const page = yield* driver.read(job('github', { handle: 'rei' }), 'github')
    const declared = yield* Effect.promise(() =>
      declaredProfiles(
        `<a rel="me" href="${target}">me</a><a rel="me" href="https://u:secret@github.com/fake">no</a>`,
        'https://example.com/profile'
      )
    )
    const url = 'https://www.facebook.com/61550000000000'
    for (const rows of [page.observations.slice(1), declared]) {
      expect(rows).toMatchObject([
        { kind: 'declared', url, original: url, value: '61550000000000' }
      ])
      expect(JSON.stringify(rows)).not.toMatch(/secret|fragment|fake/)
    }
  })
)

it.live(
  'does not retry blocked, private, redirected, missing, rate-limited or oversized endpoints',
  Effect.fnUntraced(function* () {
    for (const [status, expected] of [
      [401, 'private'],
      [403, 'blocked'],
      [404, 'empty'],
      [429, 'rateLimited'],
      [302, 'failed'],
      [503, 'failed']
    ]) {
      const { driver, calls } = setup([new Response(null, { status })])
      expect(yield* driver.read(job('github', { handle: 'test' }), 'github')).toMatchObject({
        status: expected,
        requests: 1,
        observations: []
      })
      expect(calls).toHaveLength(1)
    }
    const { driver } = setup([response('x'.repeat(524_289))])
    expect(yield* driver.read(job('github', { handle: 'test' }), 'github')).toMatchObject({
      status: 'partial',
      bytes: 524_288,
      observations: []
    })
    const { driver: incomplete } = setup([
      response({ login: 'test', id: 1 }),
      new Response(null, { status: 429 })
    ])
    const page = yield* incomplete.read(job('github', { handle: 'test' }), 'github')
    expect(page.status).toBe('partial')
    expect(page.observations).toHaveLength(1)
  })
)

it('pairs the Discord state and PKCE verifier and dismisses a forged callback', async () => {
  const seen = []
  const result = Promise.withResolvers()
  const messages = { invalid: 'Redirection invalide.', result: 'Revenez dans VidBeep.' }
  const form = await discordCode(
    clientId,
    async (address) => {
      const url = new URL(address)
      seen.push(url)
      const query = url.searchParams
      const callback = query.get('redirect_uri')
      const wrong = await fetch(`${callback}?state=other&code=wrong`)
      seen.push(wrong.status, await wrong.text())
      const correct = await fetch(`${callback}?state=${query.get('state')}&code=accepted`)
      result.resolve(correct.text())
    },
    AbortSignal.timeout(4500),
    messages
  )
  const params = seen[0].searchParams
  expect(seen[1]).toBe(400)
  expect(seen[2]).toBe(messages.invalid)
  expect(await result.promise).toBe(messages.result)
  expect(params.get('scope')).toBe('identify connections')
  expect(params.get('code_challenge_method')).toBe('S256')
  expect(form.get('code')).toBe('accepted')
  expect(form.has('client_secret')).toBe(false)
  expect(createHash('sha256').update(form.get('code_verifier')).digest('base64url')).toBe(
    params.get('code_challenge')
  )
})

it.live(
  'reads Discord connections without requesting friends or returning login secrets',
  Effect.fnUntraced(function* () {
    const { driver, calls } = setup(
      [
        response({
          token_type: 'Bearer',
          access_token: 'fixture-secret',
          refresh_token: 'fixture-refresh'
        }),
        response({ username: 'member', id: clientId }),
        response([
          {
            type: 'github',
            name: 'Rei',
            id: '2731',
            verified: true,
            visibility: 1,
            two_way_link: true
          },
          {
            type: 'twitter',
            name: '@rei',
            id: '321',
            verified: false,
            visibility: 0,
            revoked: true
          },
          { type: 'youtube', name: 'Display name', id: 'UC42' }
        ])
      ],
      { code: async () => new URLSearchParams({ code: 'fixture-code' }) }
    )
    const result = yield* driver.read(job('discord'), 'discord')
    expect(calls.map((c) => c.url)).toEqual([
      'https://discord.com/api/oauth2/token',
      'https://discord.com/api/v10/users/@me',
      'https://discord.com/api/v10/users/@me/connections'
    ])
    expect(calls[2].headers.Authorization).toBe('Bearer fixture-secret')
    expect(result.observations).toMatchObject([
      { kind: 'account', native: clientId, namespace: 'discord' },
      {
        kind: 'declared',
        native: '2731',
        namespace: 'github',
        verified: true,
        visible: true,
        twoWay: true,
        url: 'https://github.com/rei'
      },
      { kind: 'declared', revoked: true, visible: false },
      { kind: 'fact', native: 'UC42', url: '' }
    ])
    expect(JSON.stringify(result)).not.toContain('fixture-')
  })
)

for (const state of ['rejected', 'withdrawn']) {
  it.live(
    `keeps a ${state} Discord paste suppressed when the official reader confirms its exact ID`,
    Effect.fnUntraced(function* () {
      const app = yield* fixture()
      const native = '7123456789012345678'
      const url = `https://discord.com/users/${native}`
      const run = yield* app.discovery.discover(1, start([url]))
      const [paste] = (yield* app.discovery.review(1, check('run', { runId: run.id }))).rows
      if (state === 'rejected') {
        yield* app.discovery.decide(1, decision(paste.candidate, 'reject'))
      } else {
        const preview = yield* app.discovery.preview(1, proposed([paste.candidate]))
        yield* app.apply(preview.token)
        const accepted = (yield* app.discovery.review(1, check('history'))).rows[0]
        const unlink = yield* app.discovery.preview(1, proposed([accepted.candidate], 'unlink'))
        yield* app.apply(unlink.token)
      }
      const { driver } = setup(
        [
          response({ token_type: 'Bearer', access_token: 'fixture-secret' }),
          response({ username: 'member', id: native }),
          response([])
        ],
        { code: async () => new URLSearchParams({ code: 'fixture-code' }) }
      )
      const page = yield* driver.read(job('discord'), 'discord')
      expect(page.observations).toMatchObject([{ native, namespace: 'discord', url }])
      yield* app.discovery.ingest(1, {
        ...job('discord'),
        parser: 'discord/1',
        status: page.status,
        detail: '',
        observations: page.observations
      })
      const again = yield* app.open()
      expect((yield* again.discovery.review(1, check('queue'))).total).toBe(0)
      expect(paste).toMatchObject({ native, namespace: 'discord' })
      expect((yield* again.discovery.review(1, check('history'))).rows).toMatchObject([
        { state, native, namespace: 'discord' }
      ])
      const changes = yield* again.discovery.history(1, {
        partyId: 'p',
        candidateId: paste.candidate.id
      })
      expect(changes.rows.some((event) => event.reason === 'identityChanged')).toBe(false)
    })
  )
}

it.live(
  'never fetches the saved profile or follows its links, and rejects symlinks and oversized pages',
  Effect.fnUntraced(function* () {
    const dir = mkdtempSync(join(tmpdir(), 'party-html-'))
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => rmSync(dir, { recursive: true, force: true }))
    )
    const file = join(dir, 'source.html')
    const link = join(dir, 'symlink.html')
    const input = job('profile', { file, url: 'https://example.com/people/alex' })
    const { calls, driver } = setup()
    writeFileSync(
      file,
      '<a href="https://x.com/random">ordinary</a><a rel="me" href="https://github.com/Alex">me</a><div class="h-card"><a class="u-url" href="https://x.com/alex">me</a></div><script>throw 1</script>'
    )
    const result = yield* driver.read(input, 'profile')
    expect(result.observations.map((r) => r.url)).toEqual([
      'https://github.com/alex',
      'https://x.com/alex'
    ])
    expect(result.requests).toBe(0)
    expect(JSON.stringify(result)).not.toContain(dir)
    symlinkSync(file, link)
    expect((yield* driver.read({ ...input, file: link }, 'profile')).status).toBe('failed')
    writeFileSync(file, 'x'.repeat(524_289))
    expect((yield* driver.read(input, 'profile')).status).toBe('unsupported')
    expect(calls).toHaveLength(0)
  })
)

it.live(
  'refuses unsupported sites before selecting a file or fetching a handle',
  Effect.fnUntraced(function* () {
    const { driver, calls } = setup([], { sidecar: { ready: () => true, parse: never } })
    const url = 'https://vsco.co/rei/gallery'
    expect(parsePartyProfile(url)?.site).toBe('vsco')
    expect((yield* driver.tools).sites).toEqual(['github', 'pinterest', 'tiktok', 'vsco'])
    const unsupported = { status: 'unsupported', requests: 0, bytes: 0, observations: [] }
    expect(yield* driver.read(job('socid', { url }), 'socid')).toEqual(unsupported)
    expect(
      yield* driver.read(job('maigret', { handle: 'rei', sites: ['github'] }), 'instagram')
    ).toEqual(unsupported)
    expect(calls).toHaveLength(0)
  })
)

it.live(
  'sends only saved responses to the four supported socid-extractor sites without fetching them',
  Effect.fnUntraced(function* () {
    const dir = mkdtempSync(join(tmpdir(), 'party-saved-response-'))
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => rmSync(dir, { recursive: true, force: true }))
    )
    const file = join(dir, 'page.json')
    const body = '{"username":"rei"}'
    writeFileSync(file, body)
    const parsed = []
    const { driver, calls } = setup([], {
      sidecar: {
        ready: () => true,
        parse: async (input) => {
          parsed.push(input)
          return { status: 'complete', handle: 'rei', native: '951' }
        }
      }
    })
    for (const [site, url] of [
      ['github', 'https://github.com/rei'],
      ['pinterest', 'https://www.pinterest.com/rei/'],
      ['tiktok', 'https://www.tiktok.com/@rei'],
      ['instagram', 'https://www.instagram.com/rei/']
    ]) {
      const result = yield* driver.read(job('socid', { file, url }), 'socid')
      expect(result).toMatchObject({
        status: 'complete',
        requests: 0,
        observations: [{ namespace: site, native: '951' }]
      })
      expect(parsed.at(-1)).toMatchObject({ tool: 'socid', site, body, handle: 'rei' })
    }
    expect(parsed).toHaveLength(4)
    expect(calls).toHaveLength(0)
  })
)

it.live(
  'bounds a handle check to one site and rejects a mismatched result',
  Effect.fnUntraced(function* () {
    const inputs = []
    const { driver, calls } = setup([response({ login: 'rei' }), response('interstitial')], {
      sidecar: {
        ready: () => true,
        parse: async (input) => {
          inputs.push(input)
          return { status: 'complete', handle: inputs.length === 1 ? 'rei' : 'other', native: null }
        }
      }
    })
    const request = job('maigret', { handle: 'rei', sites: ['github', 'tiktok'] })
    const first = yield* driver.read(request, 'github')
    expect(first.status).toBe('complete')
    expect(first.observations[0].url).toBe('https://github.com/rei')
    const second = yield* driver.read(request, 'tiktok')
    expect(second).toMatchObject({ status: 'blocked', observations: [] })
    expect(inputs.map((i) => i.site)).toEqual(['github', 'tiktok'])
    expect(calls).toHaveLength(2)
    const absent = setup()
    expect((yield* absent.driver.read(request, 'github')).status).toBe('unsupported')
    expect(absent.calls).toHaveLength(0)
  })
)

const started = job('maigret', { sites: ['github', 'tiktok'], handle: 'rei' })
const page = { status: 'empty', requests: 1, bytes: 23, observations: [] }
it.live(
  'reserves once before I/O, saves each result, allows simultaneous reads and cancels the active request',
  Effect.fnUntraced(function* () {
    const root = mkdtempSync(join(tmpdir(), 'party-job-'))
    const second = yield* Deferred.make()
    const sites = []
    let cancelled = false
    const host = makePartyHost({
      userData: root,
      storage: makePartyStorage(root),
      logging: Effect,
      observeReports: () => () => undefined,
      queue: {
        get: () => undefined,
        starting: () => false,
        list: () => ({ tasks: [], nextCursor: null }),
        subscription: () => null,
        observe: () => () => undefined
      },
      files: {
        inspect: () => Effect.succeed(null),
        verify: () => Effect.never,
        close: Effect.void
      },
      discovery: {
        tools: Effect.succeed({ discord: false, sidecars: true, sites: ['github', 'tiktok'] }),
        version: () => 'test/1',
        read: (_, site) =>
          Effect.gen(function* () {
            sites.push(site)
            if (site === 'github') {
              return page
            }
            yield* Deferred.succeed(second, undefined)
            return yield* Effect.never.pipe(
              Effect.onInterrupt(() =>
                Effect.sync(() => {
                  cancelled = true
                })
              )
            )
          })
      }
    })
    yield* Effect.addFinalizer(() =>
      host.stop.pipe(
        Effect.ensuring(Effect.sync(() => rmSync(root, { recursive: true, force: true })))
      )
    )
    yield* host.write((app) => app.db.exec("INSERT INTO party VALUES('p','Alex','person','1')"))
    yield* failWith(
      host.startDiscoveryJob(-1, { ...started, sites: ['github', 'github'] }),
      'invalid'
    )
    yield* failWith(
      host.startDiscoveryJob(2, job('profile', { url: 'https://example.org/', file: '/file' })),
      'invalid'
    )
    const run = yield* host.startDiscoveryJob(-1, started)
    yield* Deferred.await(second).pipe(Effect.timeout(4000))
    const input = { partyId: 'p', runId: run.id }
    const current = yield* host.read((app) => app.directory.discovery.coverage(input))
    expect(current.run).toMatchObject({ status: 'running', checkpoint: 1 })
    expect(current.rows).toHaveLength(1)
    expect((yield* host.startDiscoveryJob(-1, started)).id).toBe(run.id)
    yield* failWith(host.startDiscoveryJob(-1, { ...started, requestId: 'other' }), 'collecting')
    yield* failWith(host.cancelDiscoveryJob({ ...input, partyId: 'other' }), 'missing')
    expect((yield* host.cancelDiscoveryJob(input)).status).toBe('cancelled')
    expect(cancelled).toBe(true)
    expect((yield* host.startDiscoveryJob(-1, started)).status).toBe('cancelled')
    expect(sites).toEqual(['github', 'tiktok'])
  })
)

it.effect(
  'retains checkpoints after restart and ignores late results without automatically resuming',
  Effect.fnUntraced(function* () {
    const app = yield* fixture()
    const { run } = yield* app.discovery.reserve(-1, started, 'fixture/1')
    yield* app.discovery.checkpoint(-1, run, 'github', page, false)
    const reopened = yield* app.open()
    yield* reopened.discovery.interrupted
    expect((yield* reopened.discovery.checkpoint(-1, run, 'tiktok', page, true)).status).toBe(
      'cancelled'
    )
    const result = yield* reopened.discovery.coverage({ partyId: 'p', runId: run.id })
    expect(result.rows.map((row) => row.site)).toEqual(['github'])
    expect((yield* reopened.discovery.reserve(-1, started, 'fixture/1')).created).toBe(false)
  })
)
