import type { ChildProcess } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import { hasConfiguredCookieSettings } from '@vidbee/downloader-core/cookie-setup'
import { resolveSocialSource, type TikTokSignIn } from '@vidbee/downloader-core/social-media'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import { PartyFailure } from '../../../shared/Parties.model'
import { settingsManager } from '../../settings.compatibility'
import { socialSessionManager } from '../social-session-manager'

const home = 'https://www.tiktok.com/'
const profile = 'https://www.tiktok.com/@tiktok'
const unavailable = () => PartyFailure.make({ code: 'unavailable' })

interface SignInHost {
  readonly settings: () => {
    readonly mode: TikTokSignIn | undefined
    readonly browser: string | undefined
    readonly file: string | undefined
  }
  readonly sessions: Pick<
    typeof socialSessionManager,
    'browser' | 'hasSession' | 'isReleased' | 'open' | 'openCheck'
  >
}

/**
 * Runs in TikTok's own page and answers with one word. The page state of TikTok names the signed-in
 * account in its app context and has no account there for a visitor. No name, id, cookie or token
 * leaves the page. Anything unknown is never read as signed in.
 */
export const signInQuestion = `(() => {
  if (location.origin !== 'https://www.tiktok.com' || document.readyState === 'loading') return 'wait'
  const state = document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__')
  if (!state) return 'wait'
  try {
    const user = JSON.parse(state.textContent)?.__DEFAULT_SCOPE__?.['webapp.app-context']?.user
    return typeof user?.uid === 'string' && /^[1-9][0-9]*$/.test(user.uid) &&
      typeof user.uniqueId === 'string' && user.uniqueId.trim() !== '' ? 'signed-in' : 'signed-out'
  } catch {
    return 'wait'
  }
})()`

const Reply = S.Struct({ id: S.Finite, result: S.optionalKey(S.Unknown) })
const readReply = S.decodeUnknownOption(S.fromJsonString(Reply))
const readTarget = S.decodeUnknownOption(S.Struct({ targetId: S.String }))
const readSession = S.decodeUnknownOption(S.Struct({ sessionId: S.String }))
const readAnswer = S.decodeUnknownOption(S.Struct({ result: S.Struct({ value: S.String }) }))

const running = (child: ChildProcess) => child.exitCode === null && child.signalCode === null

const exited = (child: ChildProcess) =>
  Effect.callback<void>((resume) => {
    if (!running(child)) {
      resume(Effect.void)
      return
    }
    const done = () => resume(Effect.void)
    child.once('exit', done)
    return Effect.sync(() => child.off('exit', done))
  })

/** Ask one DevTools question at a time over the private pipe of the check browser. */
const connect = (child: ChildProcess) => {
  const input = child.stdio[3] as Writable
  const output = child.stdio[4] as Readable
  const decoder = new StringDecoder('utf8')
  let text = ''
  let id = 0
  let answer: ((reply: typeof Reply.Type) => void) | undefined
  // A closed browser ends the wait through its exit.
  input.on('error', () => undefined)
  output.on('error', () => undefined)
  output.on('data', (chunk: Buffer) => {
    const parts = (text + decoder.write(chunk)).split('\0')
    text = parts.pop() ?? ''
    for (const part of parts) {
      const reply = Option.getOrUndefined(readReply(part))
      if (reply?.id === id) {
        answer?.(reply)
      }
    }
  })
  return (method: string, params: Record<string, unknown> = {}, sessionId?: string) =>
    Effect.callback<unknown>((resume) => {
      id += 1
      answer = (reply) => resume(Effect.succeed(reply.result))
      input.write(`${JSON.stringify({ id, method, params, sessionId })}\0`)
      return Effect.sync(() => {
        answer = undefined
      })
    })
}

const observe = Effect.fnUntraced(function* (ask: ReturnType<typeof connect>) {
  const target = readTarget(yield* ask('Target.createTarget', { url: home }))
  if (Option.isNone(target)) {
    return false
  }
  const session = readSession(
    yield* ask('Target.attachToTarget', { targetId: target.value.targetId, flatten: true })
  )
  if (Option.isNone(session)) {
    return false
  }
  while (true) {
    const reply = readAnswer(
      yield* ask(
        'Runtime.evaluate',
        { expression: signInQuestion, returnByValue: true },
        session.value.sessionId
      )
    )
    const value = Option.isSome(reply) ? reply.value.result.value : 'wait'
    if (value === 'signed-in' || value === 'signed-out') {
      return value === 'signed-in'
    }
    yield* Effect.sleep('500 millis')
  }
})

/** Close only the check browser of this attempt and wait until it has let go of the profile. */
const closeCheck = ({ child, ask }: { child: ChildProcess; ask: ReturnType<typeof connect> }) =>
  Effect.gen(function* () {
    // The browser may exit before it answers.
    yield* Effect.raceFirst(Effect.andThen(ask('Browser.close'), Effect.never), exited(child)).pipe(
      Effect.timeoutOption('5 seconds')
    )
    if (running(child)) {
      child.kill()
      yield* exited(child).pipe(Effect.timeoutOption('5 seconds'))
    }
  })

/** Build the sign-in port on the given settings and browser sessions. Tests give synthetic ones. */
export const makePartyTikTokSignIn = ({ settings, sessions }: SignInHost) => {
  const source = (): 'dedicated' | 'settings' | null => {
    try {
      const { mode, browser, file } = settings()
      if (mode === 'dedicated' || mode === 'settings') {
        return mode
      }
      // Automatic uses the dedicated profile as soon as it exists, as Gallery.service does.
      return !sessions.hasSession(profile) && hasConfiguredCookieSettings(browser, file)
        ? 'settings'
        : 'dedicated'
    } catch {
      return null
    }
  }
  const check = Effect.acquireUseRelease(
    Effect.map(
      Effect.tryPromise({ try: () => sessions.openCheck(profile), catch: unavailable }),
      (child) => ({ child, ask: connect(child) })
    ),
    ({ child, ask }) =>
      Effect.raceFirst(observe(ask), Effect.as(exited(child), false)).pipe(
        Effect.timeoutOrElse({ duration: '30 seconds', orElse: () => Effect.succeed(false) })
      ),
    closeCheck
  )
  /** A window from an earlier attempt or from Settings is still open. It cannot confirm a new sign-in. */
  const busy = (): boolean => {
    const open = sessions.browser(profile)
    return open !== undefined && running(open)
  }
  const released = Effect.try({ try: () => sessions.isReleased(profile), catch: unavailable })
  /**
   * Open the sign-in window, wait until the user closed it, then ask TikTok on the same profile.
   * An interruption leaves the sign-in window open and starts no check. A sign-in from Settings
   * belongs to a browser or file that this app cannot ask, so it is false and nothing opens.
   */
  const confirm = Effect.fn('PartyTikTokSignIn.confirm')(function* (url: string) {
    if (resolveSocialSource(url)?.platform !== 'tiktok') {
      return yield* PartyFailure.make({ code: 'invalid' })
    }
    if (source() !== 'dedicated') {
      return false
    }
    if (busy()) {
      return yield* PartyFailure.make({ code: 'pending' })
    }
    const login = yield* Effect.tryPromise({
      try: async () => {
        await sessions.open(profile)
        return sessions.browser(profile)
      },
      catch: unavailable
    })
    if (!login) {
      return false
    }
    yield* exited(login)
    // Another window, a remaining lock or a new choice belongs to somebody else's sign-in.
    if (
      sessions.browser(profile) !== login ||
      source() !== 'dedicated' ||
      !(yield* released) ||
      !(yield* check)
    ) {
      return false
    }
    return source() === 'dedicated' && (yield* released)
  })
  return { source, busy, confirm }
}

export const partyTikTokSignIn = makePartyTikTokSignIn({
  settings: () => ({
    mode: settingsManager.get('tiktokSignIn'),
    browser: settingsManager.get('browserForCookies'),
    file: settingsManager.get('cookiesPath')
  }),
  sessions: socialSessionManager
})
