import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { runInNewContext } from 'node:vm'
import { afterAll, beforeEach, expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import { afterEach, vi } from 'vitest'

// The real session manager and adapter run. Only Chrome, the settings and the user folder are synthetic.
const native = vi.hoisted(() => ({
  root: '',
  settings: {},
  children: [],
  launchCreator: vi.fn(),
  chrome: '/fixture/chrome'
}))
vi.mock('electron', () => ({ app: { getPath: () => native.root } }))
vi.mock('playwright-core', () => ({ chromium: { launchPersistentContext: native.launchCreator } }))
vi.mock('@vidbee/browser-capture-legacy', () => ({
  resolveBrowserExecutable: () => native.chrome
}))
vi.mock('../../src/main/settings.compatibility', () => ({
  settingsManager: { get: (key) => native.settings[key] }
}))
vi.mock('node:child_process', () => ({
  spawnSync: () => ({ status: 1 }),
  spawn: (executable, args, options) => {
    const child = Object.assign(new EventEmitter(), {
      executable,
      args,
      options,
      exitCode: null,
      signalCode: null,
      asked: [],
      page: 'signed-out',
      stdio: Array.isArray(options.stdio)
        ? options.stdio.map((kind) => (kind === 'pipe' ? new PassThrough() : null))
        : [],
      exit: (code = 0) => {
        child.exitCode = code
        child.emit('exit', code)
      },
      kill: vi.fn(() => child.exit(1))
    })
    native.children.push(child)
    if (child.stdio[3]) {
      answer(child)
    }
    queueMicrotask(() => child.emit('spawn'))
    return child
  }
}))

const { partyTikTokSignIn, signInQuestion } = await import(
  '../../src/main/lib/legacy/PartySignIn.driver.js'
)
const { socialSessionManager } = await import('../../src/main/lib/social-session-manager.js')

let nextPage = 'signed-in'
/** A minimal Chrome on the DevTools pipe. Replies arrive in two pieces, with an unrelated event between. */
function answer(child) {
  child.page = nextPage
  child.stdio[3].on('data', (chunk) => {
    for (const line of chunk.toString().split('\0').filter(Boolean)) {
      const { id, method, params, sessionId } = JSON.parse(line)
      child.asked.push(method)
      if (method === 'Browser.close') {
        child.exit()
        return
      }
      const result = {
        'Target.createTarget': { targetId: 'tab' },
        'Target.attachToTarget': { sessionId: 'page' },
        'Runtime.evaluate': { result: { type: 'string', value: child.page } }
      }[method]
      expect(method === 'Runtime.evaluate' ? sessionId : 'page').toBe('page')
      if (method === 'Runtime.evaluate') {
        expect(params).toEqual({ expression: signInQuestion, returnByValue: true })
      }
      const bytes = `{"method":"Target.targetCreated"}\0${JSON.stringify({ id, result })}\0`
      child.stdio[4].write(bytes.slice(0, 50))
      child.stdio[4].write(bytes.slice(50))
    }
  })
}

const url = 'https://www.tiktok.com/@fixture'
const x = 'https://x.com/fixture'
const session = () => join(native.root, 'social-sessions/tiktok/browser-session')
const until = (assertion) => Effect.promise(() => vi.waitFor(assertion, { timeout: 3000 }))
const opened = (count) => until(() => expect(native.children).toHaveLength(count))
/** Start an attempt and wait for its sign-in window. */
const begin = Effect.gen(function* () {
  const fiber = yield* Effect.forkChild(partyTikTokSignIn.confirm(url))
  yield* opened(1)
  yield* until(() => expect(native.children[0].listenerCount('exit')).toBe(1))
  return { fiber, login: native.children[0] }
})

const roots = []
afterEach(() => {
  vi.unstubAllEnvs()
})
beforeEach(() => {
  // Keep the default launch independent of the desktop running the suite.
  vi.stubEnv('XDG_CURRENT_DESKTOP', 'GNOME')
  vi.stubEnv('XDG_SESSION_DESKTOP', '')
  vi.stubEnv('DESKTOP_SESSION', '')
  vi.stubEnv('KDE_FULL_SESSION', '')
  for (const child of native.children) {
    child.exitCode ??= 0
  }
  native.root = mkdtempSync(join(tmpdir(), 'party-sign-in-'))
  roots.push(native.root)
  native.children = []
  native.settings = { tiktokSignIn: 'dedicated' }
  native.chrome = '/fixture/chrome'
  nextPage = 'signed-in'
})
afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true })
  }
})

it('names the source that TikTok work uses now, without the settings', () => {
  expect(partyTikTokSignIn.source()).toBe('dedicated')
  native.settings = { tiktokSignIn: 'settings' }
  expect(partyTikTokSignIn.source()).toBe('settings')
  native.settings = {}
  expect(partyTikTokSignIn.source()).toBe('dedicated')
  native.settings = { tiktokSignIn: 'auto', browserForCookies: 'chrome:Private' }
  expect(partyTikTokSignIn.source()).toBe('settings')
  native.settings = { browserForCookies: 'none', cookiesPath: '/fixture/cookies.txt' }
  expect(partyTikTokSignIn.source()).toBe('settings')
  mkdirSync(session(), { recursive: true })
  expect(partyTikTokSignIn.source()).toBe('dedicated')
  native.settings = {
    get tiktokSignIn() {
      throw new Error('private')
    }
  }
  expect(partyTikTokSignIn.source()).toBeNull()
})

it.live('confirms only after the window closed, TikTok answered and the profile is free', () =>
  Effect.gen(function* () {
    const { fiber, login } = yield* begin
    // The sign-in window is the same as before: no pipe, no extra switch.
    expect(login.options).toEqual({ stdio: 'ignore' })
    expect(login.args).toEqual([
      `--user-data-dir=${session()}`,
      '--no-first-run',
      'https://www.tiktok.com/'
    ])
    yield* Effect.sleep('50 millis')
    expect(native.children).toHaveLength(1)
    expect(fiber.pollUnsafe()).toBeUndefined()
    login.exit()
    expect(yield* Fiber.join(fiber)).toBe(true)
    const check = native.children[1]
    expect(check.args).toContain('--remote-debugging-pipe')
    expect(check.args[0]).toBe(login.args[0])
    expect(check.asked.at(-1)).toBe('Browser.close')
    expect(check.exitCode).toBe(0)
    expect(check.kill).not.toHaveBeenCalled()
    expect(socialSessionManager.isReleased(url)).toBe(true)
    expect(native.settings).toEqual({ tiktokSignIn: 'dedicated' })
  })
)

it.live('waits for a page that is still loading', () =>
  Effect.gen(function* () {
    nextPage = 'wait'
    const { fiber, login } = yield* begin
    login.exit()
    yield* opened(2)
    const check = native.children[1]
    yield* until(() => expect(check.asked).toContain('Runtime.evaluate'))
    check.page = 'signed-in'
    expect(yield* Fiber.join(fiber)).toBe(true)
  })
)

it.live('does not take a closed window, a visitor or a closed check for a sign-in', () =>
  Effect.gen(function* () {
    nextPage = 'signed-out'
    const first = yield* begin
    first.login.exit()
    expect(yield* Fiber.join(first.fiber)).toBe(false)
    expect(native.children[1].exitCode).toBe(0)

    native.children = []
    nextPage = 'wait'
    const second = yield* begin
    second.login.exit()
    yield* opened(2)
    yield* until(() => expect(native.children[1].asked).toContain('Runtime.evaluate'))
    native.children[1].exit()
    expect(yield* Fiber.join(second.fiber)).toBe(false)
  })
)

it.live('opens nothing for a sign-in from Settings', () =>
  Effect.gen(function* () {
    native.settings = { tiktokSignIn: 'settings', browserForCookies: 'chrome' }
    expect(yield* partyTikTokSignIn.confirm(url)).toBe(false)
    native.settings = { browserForCookies: 'chrome' }
    expect(yield* partyTikTokSignIn.confirm(url)).toBe(false)
    expect(native.children).toEqual([])
  })
)

it.live('rejects a source that changed while the window was open', () =>
  Effect.gen(function* () {
    const { fiber, login } = yield* begin
    native.settings = { tiktokSignIn: 'settings' }
    login.exit()
    expect(yield* Fiber.join(fiber)).toBe(false)
    expect(native.children).toHaveLength(1)
  })
)

it.live('does not check while another Chrome still holds the profile', () =>
  Effect.gen(function* () {
    const { fiber, login } = yield* begin
    symlinkSync('fixture-host-1', join(session(), 'SingletonLock'))
    login.exit()
    expect(yield* Fiber.join(fiber)).toBe(false)
    expect(native.children).toHaveLength(1)
    // A lock that a crash left behind must not block the next attempt. Chrome replaces it.
    native.children = []
    const next = yield* begin
    rmSync(join(session(), 'SingletonLock'))
    next.login.exit()
    expect(yield* Fiber.join(next.fiber)).toBe(true)
  })
)

it.live('an interruption leaves the window open and checks nothing later', () =>
  Effect.gen(function* () {
    const { fiber, login } = yield* begin
    yield* Fiber.interrupt(fiber)
    expect(login.kill).not.toHaveBeenCalled()
    expect(login.exitCode).toBeNull()
    expect(login.listenerCount('exit')).toBe(0)
    // The window of the ended attempt cannot confirm a new one.
    expect(partyTikTokSignIn.busy()).toBe(true)
    const failure = yield* Effect.flip(partyTikTokSignIn.confirm(url))
    expect(failure.code).toBe('pending')
    login.exit()
    expect(partyTikTokSignIn.busy()).toBe(false)
    yield* Effect.sleep('50 millis')
    expect(native.children).toHaveLength(1)
  })
)

it.live('an interruption during the check closes only the check', () =>
  Effect.gen(function* () {
    nextPage = 'wait'
    const { fiber, login } = yield* begin
    login.exit()
    yield* opened(2)
    yield* until(() => expect(native.children[1].asked).toContain('Runtime.evaluate'))
    yield* Fiber.interrupt(fiber)
    expect(native.children[1].asked.at(-1)).toBe('Browser.close')
    expect(socialSessionManager.isReleased(url)).toBe(true)
  })
)

it.live('keeps the window of X and a manual TikTok window apart', () =>
  Effect.gen(function* () {
    yield* Effect.promise(() => socialSessionManager.open(x))
    expect(partyTikTokSignIn.busy()).toBe(false)
    const other = native.children.pop()
    const { fiber, login } = yield* begin
    other.exit()
    yield* Effect.sleep('50 millis')
    expect(fiber.pollUnsafe()).toBeUndefined()
    login.exit()
    expect(yield* Fiber.join(fiber)).toBe(true)
    yield* Effect.promise(() => socialSessionManager.open(url))
    const count = native.children.length
    expect((yield* Effect.flip(partyTikTokSignIn.confirm(url))).code).toBe('pending')
    expect(native.children).toHaveLength(count)
  })
)

it.live('reports another site and a missing Chrome as failures without details', () =>
  Effect.gen(function* () {
    expect((yield* Effect.flip(partyTikTokSignIn.confirm(x))).code).toBe('invalid')
    native.chrome = null
    const failure = yield* Effect.flip(partyTikTokSignIn.confirm(url))
    expect(JSON.stringify(failure)).not.toContain('Chrome')
    expect(failure.code).toBe('unavailable')
    expect(native.children).toEqual([])
  })
)

it('reads only a named account in the page state of TikTok as signed in', () => {
  const ask = (user, page = {}) =>
    runInNewContext(signInQuestion, {
      location: { origin: page.origin ?? 'https://www.tiktok.com' },
      document: {
        readyState: page.readyState ?? 'complete',
        getElementById: (id) => {
          expect(id).toBe('__UNIVERSAL_DATA_FOR_REHYDRATION__')
          return page.missing
            ? null
            : {
                textContent:
                  page.text ??
                  JSON.stringify({ __DEFAULT_SCOPE__: { 'webapp.app-context': { user } } })
              }
        }
      }
    })
  const account = { uid: '900000000000000001', uniqueId: 'fixture' }
  expect(ask(account)).toBe('signed-in')
  for (const user of [
    undefined,
    null,
    {},
    { uid: '0', uniqueId: 'fixture' },
    { uid: '900', uniqueId: ' ' },
    { uid: 900, uniqueId: 'fixture' },
    { uniqueId: 'fixture' }
  ]) {
    expect(ask(user)).toBe('signed-out')
  }
  expect(ask(account, { origin: 'https://example.invalid' })).toBe('wait')
  expect(ask(account, { readyState: 'loading' })).toBe('wait')
  expect(ask(account, { missing: true })).toBe('wait')
  expect(ask(account, { text: '{' })).toBe('wait')
})

it('reserves a login window before Chrome answers and releases a failed launch', async () => {
  const opening = socialSessionManager.open(url)
  const first = native.children[0]
  const conflict = socialSessionManager.open(url)
  expect(native.children).toHaveLength(1)
  first.emit('error', new Error('Test launch failure'))
  await expect(conflict).rejects.toThrow('already open')
  await expect(opening).rejects.toThrow('Test launch failure')
  expect(socialSessionManager.browser(url)).toBeUndefined()
  await socialSessionManager.open(url)
  expect(socialSessionManager.browser(url)).toBe(native.children[1])
})

it('opens the login destination of each mapper without the separate check arguments', async () => {
  const creator = 'https://pimpbunny.com/onlyfans-creators/atlas/'
  for (const [profile, platform, target] of [
    [x, 'x', 'https://x.com/home'],
    [url, 'tiktok', 'https://www.tiktok.com/'],
    ['https://www.reddit.com/r/atlas', 'reddit', 'https://www.reddit.com/'],
    [creator, 'pimpbunny', creator]
  ]) {
    await socialSessionManager.open(profile)
    const login = native.children.at(-1)
    expect(login.options).toEqual({ stdio: 'ignore' })
    expect(login.args).toEqual([
      `--user-data-dir=${join(native.root, 'social-sessions', platform, 'browser-session')}`,
      '--no-first-run',
      target
    ])
    login.exit()
  }
  await expect(socialSessionManager.open('https://example.invalid/')).rejects.toThrow(
    'A dedicated browser session is available'
  )
  expect(native.children).toHaveLength(4)
})

it('keeps a creator map and manual sign-in from using the same profile together', async () => {
  const creator = 'https://pimpbunny.com/onlyfans-creators/atlas/'
  const { signal } = new AbortController()
  const browser = { close: vi.fn(async () => undefined) }
  native.launchCreator.mockResolvedValueOnce(browser)
  await socialSessionManager.withCreatorBrowser(creator, signal, async () => {
    await expect(socialSessionManager.open(creator)).rejects.toThrow(
      'Wait for the PimpBunny browser'
    )
    expect(native.children).toHaveLength(0)
  })
  expect(browser.close).toHaveBeenCalledOnce()
  await socialSessionManager.open(creator)
  const work = vi.fn()
  await expect(socialSessionManager.withCreatorBrowser(creator, signal, work)).rejects.toThrow(
    'Close the dedicated login window'
  )
  expect(work).not.toHaveBeenCalled()
  expect(native.launchCreator).toHaveBeenCalledOnce()
  native.children[0].exit()
})

it('selects KWallet for the dedicated Reddit browser on Linux KDE', async () => {
  vi.stubEnv('XDG_CURRENT_DESKTOP', 'KDE')
  await socialSessionManager.open('https://www.reddit.com/r/atlas')
  const login = native.children.at(-1)
  expect(login.args).toEqual([
    `--user-data-dir=${join(native.root, 'social-sessions', 'reddit', 'browser-session')}`,
    '--no-first-run',
    ...(process.platform === 'linux' ? ['--password-store=kwallet'] : []),
    'https://www.reddit.com/'
  ])
  login.exit()
})
