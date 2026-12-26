import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { vi } from 'vitest'
import { makeFriendPort } from '../../src/main/lib/legacy/PartyFriend.driver.js'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import {
  startPartyHost,
  stopPartyHost,
  withPartyHost
} from '../../src/main/lib/parties/PartyHost.entry.js'
import {
  friendMcpConfiguration,
  friendMcpGeneration,
  getMcpStatus,
  publishMcpEndpoint,
  rotateMcpToken,
  setMcpEnabled
} from '../../src/main/mcp/config.js'
import { handleMcpRequest, stopDesktopMcp } from '../../src/main/mcp/http.js'

vi.mock('../../src/main/lib/automation-descriptor.js', () => ({
  getAutomationDescriptorPath: () => {
    throw new Error('synthetic path required')
  }
}))
vi.mock('../../src/main/logging/ElectronLog.driver.js', () => ({
  electronLog: { info: vi.fn(), warn: vi.fn() }
}))
vi.mock('../../src/main/mcp/server.js', () => ({
  desktopMcpTools: [],
  createDesktopMcpServer: () => {
    throw new Error('unexpected owner request')
  }
}))

it.live(
  'isolates the stateless friend endpoint, changes the live selection and revokes old configurations',
  Effect.fnUntraced(function* () {
    const root = mkdtempSync(join(tmpdir(), 'vidbee-friend-mcp-'))
    vi.stubEnv('VIDBEE_MCP_CONFIG', join(root, 'test-mcp.json'))
    let config
    const server = createServer((req, res) => {
      void handleMcpRequest(req, res, req.url === '/mcp/parties')
    })
    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        try {
          await stopDesktopMcp()
          await new Promise((resolve) => server.close(resolve))
          await stopPartyHost()
        } finally {
          vi.unstubAllEnvs()
          rmSync(root, { recursive: true, force: true })
        }
      })
    )
    startPartyHost({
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
      friend: makeFriendPort(
        async () => {
          throw new Error('No file selected')
        },
        (token) => {
          config = JSON.parse(friendMcpConfiguration(token)).mcpServers['vidbeep-friend']
        },
        friendMcpGeneration
      )
    })
    yield* Effect.promise(() => new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)))
    publishMcpEndpoint('127.0.0.1', server.address().port)
    const owner = JSON.parse(getMcpStatus(0).httpConfig).mcpServers.vidbee
    const url = `${owner.url}/parties`
    const request = (endpoint, method = 'tools/list', params = {}) =>
      Effect.promise(async () => {
        const response = await fetch(endpoint.url, {
          method: 'POST',
          headers: {
            ...endpoint.headers,
            Accept: 'application/json, text/event-stream',
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
        })
        return {
          status: response.status,
          body: await response.json(),
          cache: response.headers.get('cache-control')
        }
      })
    expect((yield* request({ url, headers: owner.headers })).status).toBe(401)
    expect(
      (yield* request({ url, headers: { Authorization: `Bearer vbf_${'0'.repeat(72)}` } })).status
    ).toBe(401)
    expect(existsSync(join(root, 'parties.db'))).toBe(false)
    const partyId = 'local-id'
    const change = (run) => withPartyHost((host) => host.write((app) => run(app.connections)))
    yield* withPartyHost((host) =>
      host.write((app) => app.db.exec("INSERT INTO party VALUES('local-id','Solo','person','1')"))
    )
    // The host's initial offline scan advances the library revision and invalidates previews.
    yield* Effect.gen(function* () {
      while ((yield* withPartyHost((host) => host.currentStatus(-1))).scanning) {
        yield* Effect.sleep(10)
      }
    }).pipe(Effect.timeout(4000))
    const publish = (records, previous) =>
      Effect.gen(function* () {
        const choice = {
          partyId,
          name: 'private',
          records,
          ...(previous ? { id: previous.id, version: previous.version } : {})
        }
        const preview = yield* change((api) => api.preview(-1, choice))
        return yield* change((api) => api.publish(-1, { partyId, token: preview.token }))
      })
    const first = yield* publish(['name'])
    yield* change((api) => api.connect(first))
    const old = config
    expect(old.url).toBe(url)
    expect(old.headers.Authorization).not.toBe(owner.headers.Authorization)
    expect((yield* request({ url: owner.url, headers: old.headers })).status).toBe(401)
    const rawToken = old.headers.Authorization.slice(7)
    for (const malformed of [rawToken, `Basic ${rawToken}`, `Bearer  ${rawToken}`]) {
      expect((yield* request({ url, headers: { Authorization: malformed } })).status).toBe(401)
    }
    expect((yield* request({ url, headers: { Authorization: `bearer ${rawToken}` } })).status).toBe(
      200
    )
    // Closing while the credential is being resolved must not leak a request
    // slot. Simulate a close before any response listeners can be attached.
    for (let attempt = 0; attempt < 4; attempt++) {
      yield* Effect.promise(async () => {
        const incoming = Object.assign(new PassThrough(), {
          method: 'POST',
          headers: { authorization: old.headers.Authorization, 'content-type': 'application/json' }
        })
        const outgoing = Object.assign(new EventEmitter(), { setHeader: vi.fn(), destroyed: false })
        const pending = handleMcpRequest(incoming, outgoing, true)
        outgoing.destroyed = true
        outgoing.emit('close')
        incoming.end('{}')
        await pending
        expect(outgoing.listenerCount('close')).toBe(0)
      })
    }
    const listing = yield* request(old)
    expect(listing.status).toBe(200)
    expect(listing.cache).toBe('no-store')
    expect(listing.body.result.tools).toHaveLength(5)
    expect(listing.body.result.tools.every((row) => row.annotations.readOnlyHint)).toBe(true)
    const call = (name = 'get_shared_party', args = {}) =>
      request(old, 'tools/call', { name, arguments: args })
    const values = Effect.fnUntraced(function* () {
      const { status, body } = yield* call()
      expect(status).toBe(200)
      expect(body.error).toBeUndefined()
      const result = JSON.parse(body.result.content[0].text)
      expect(JSON.stringify(result)).not.toContain('local-id')
      return result.records.map((item) => item.value)
    })
    // A sequence longer than the in-flight cap must work over keep-alive.
    for (let read = 0; read < 8; read++) {
      expect(yield* values()).toEqual(['Solo'])
    }
    expect((yield* call('list_party_profiles')).body.error).toBeTruthy()
    expect((yield* call('get_shared_party', { partyId })).body.error).toBeTruthy()
    const second = yield* publish(['kind'], first)
    expect(yield* values()).toEqual(['person'])
    yield* change((api) => api.connect(second))
    expect((yield* request(old)).status).toBe(401)
    expect((yield* request(config)).status).toBe(200)
    setMcpEnabled(false)
    expect((yield* request(config)).status).toBe(503)
    setMcpEnabled(true)
    expect((yield* request(config)).status).toBe(401)
    expect((yield* change((api) => api.selections(partyId)))[0].live).toBe(false)
    yield* change((api) => api.connect(second))
    expect((yield* request(config)).status).toBe(200)
    rotateMcpToken()
    expect((yield* request(config)).status).toBe(401)
    yield* change((api) => api.connect(second))
    expect((yield* request(config)).status).toBe(200)
    yield* change((api) => api.stop(second))
    expect((yield* request(config)).status).toBe(401)
  })
)
