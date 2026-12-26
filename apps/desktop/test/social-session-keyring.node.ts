import assert from 'node:assert/strict'
import test from 'node:test'
import { sourceLoader } from '../../../scripts/desktop-foundation/source-harness.mjs'
import { resolveSocialSessionKeyring } from '../src/main/lib/social-session-keyring'

test('a Plasma session uses KWallet for its dedicated Chrome cookies', () => {
  assert.equal(resolveSocialSessionKeyring('KDE:Plasma', true), 'kwallet')
})

test('KWallet remains selected when the launcher omits desktop variables', () => {
  assert.equal(resolveSocialSessionKeyring('', true), 'kwallet')
})

test('known non-Plasma desktops retain their own keyring selection', () => {
  assert.equal(resolveSocialSessionKeyring('GNOME', true), null)
  assert.equal(resolveSocialSessionKeyring('', false), null)
})

const cookieArgsOnDesktop = (desktop: string | undefined, installed: boolean) => {
  const asked: string[] = []
  const load = sourceLoader({
    '@vidbee/browser-capture-legacy': { resolveBrowserExecutable: () => null },
    electron: { app: { getPath: () => '/fixture/user' } },
    'node:child_process': {
      spawn: () => assert.fail('no browser may start'),
      spawnSync: (command: string, args: string[]) => {
        asked.push([command, ...args].join(' '))
        return { status: installed ? 0 : 1 }
      }
    },
    'node:fs': { existsSync: () => true, mkdirSync() {} },
    $process: {
      env: desktop === undefined ? {} : { XDG_CURRENT_DESKTOP: desktop },
      platform: 'linux'
    }
  })
  const { socialSessionManager } = load('apps/desktop/src/main/lib/social-session-manager.ts')
  const args = [1, 2, 3].map(() => socialSessionManager.cookieArgs('https://x.com/fixture')[1])
  return { args: [...new Set(args)], asked }
}

test('a named desktop decides the keyring without starting a process', () => {
  const directory = '/fixture/user/social-sessions/x/browser-session'
  for (const installed of [true, false]) {
    assert.deepEqual(cookieArgsOnDesktop('KDE', installed), {
      args: [`chrome+kwallet:${directory}`],
      asked: []
    })
    assert.deepEqual(cookieArgsOnDesktop('GNOME', installed), {
      args: [`chrome:${directory}`],
      asked: []
    })
  }
})

test('without a desktop name kwallet-query is looked up once per run', () => {
  const directory = '/fixture/user/social-sessions/x/browser-session'
  for (const desktop of [undefined, ' ']) {
    assert.deepEqual(cookieArgsOnDesktop(desktop, true), {
      args: [`chrome+kwallet:${directory}`],
      asked: ['which kwallet-query']
    })
    assert.deepEqual(cookieArgsOnDesktop(desktop, false), {
      args: [`chrome:${directory}`],
      asked: ['which kwallet-query']
    })
  }
})
