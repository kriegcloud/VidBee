import { expect, it } from '@effect/vitest'
import { sourceLoader } from '../../../scripts/desktop-foundation/source-harness.mjs'

/** Runs the boot entry with recorded Electron calls. The app itself is one recorded `load`. */
const boot = ({ env = {}, lock }) => {
  const trace = []
  let userData = '/default'
  sourceLoader({
    $process: { env },
    './portable': {
      get default() {
        return undefined
      }
    },
    'node:module': { createRequire: () => (id) => trace.push(['load', id]) },
    electron: {
      app: {
        getPath: () => userData,
        setPath: (name, value) => {
          userData = value
          trace.push(['setPath', name, value])
        },
        setName: (name) => trace.push(['setName', name]),
        requestSingleInstanceLock: () => {
          trace.push(['lock'])
          return lock
        },
        exit: (code) => trace.push(['exit', code])
      }
    }
  })('apps/desktop/src/main/boot.ts')
  return trace
}

const pinned = [
  ['setPath', 'userData', '/default'],
  ['setName', 'VidBeep']
]

it('ends a second launch without loading the app', () => {
  expect(boot({ lock: false })).toEqual([...pinned, ['lock'], ['exit', 0]])
})

it('loads the app in the same turn once it holds the lock', () => {
  expect(boot({ lock: true })).toEqual([...pinned, ['lock'], ['load', './main.js']])
})

it('takes no lock when several instances are allowed', () => {
  expect(boot({ env: { VIDBEE_ALLOW_MULTIPLE_INSTANCES: '1' }, lock: false })).toEqual([
    ...pinned,
    ['load', './main.js']
  ])
})

it('reads only the portable paths before the lock', () => {
  const seen = []
  sourceLoader({
    $require: (id) => {
      seen.push(id)
      return id === 'electron'
        ? {
            app: {
              getPath: () => '',
              setPath: () => {},
              setName: () => {},
              requestSingleInstanceLock: () => false,
              exit: () => {}
            }
          }
        : {}
    }
  })('apps/desktop/src/main/boot.ts')
  expect(seen).toEqual(['node:module', './portable', 'electron'])
})
