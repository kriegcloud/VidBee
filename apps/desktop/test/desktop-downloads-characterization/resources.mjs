import assert from 'node:assert/strict'
import { sourceLoader } from '../../../../scripts/desktop-foundation/source-harness.mjs'
import { rememberOriginalError } from './fix1-errors.mjs'

const lib = 'apps/desktop/src/main/lib/'
const loadWith = (overrides, mutation) =>
  sourceLoader({
    ...overrides,
    $transform: (s, f) => (f === mutation?.file ? mutation.apply(s) : s)
  })
export const resourceCases = {
  'C-controls/coalescer'(mutation) {
    const trace = [],
      timers = []
    const load = loadWith(
      {
        $setTimeout: (fn, ms) => {
          const id = timers.length + 1
          timers.push(fn)
          trace.push(['timer', id, ms])
          return id
        }
      },
      mutation
    )
    load.inRealm('(host=>{globalThis.clearTimeout=host})')((id) => trace.push(['clear', id]))
    const api = load(`${lib}ipc-coalescer.ts`)
    const progress = api.createKeyedCoalescer({
      intervalMs: api.PROGRESS_IPC_INTERVAL_MS,
      merge: (_old, next) => next,
      emit: (...a) => trace.push(['progress', ...a])
    })
    const logs = api.createKeyedCoalescer({
      intervalMs: api.LOG_IPC_INTERVAL_MS,
      merge: (old, next) => (old ?? '') + next,
      emit: (...a) => trace.push(['log', ...a])
    })
    progress.push('a', 1)
    progress.push('a', 2)
    logs.push('a', 'one')
    logs.push('a', 'two')
    trace.push(['before-flush'])
    progress.flush('a')
    logs.flush('a')
    progress.push('b', 3)
    progress.clear('b')
    progress.flush('b')
    logs.push('c', 'lost')
    logs.dispose()
    logs.flush('c')
    progress.dispose()
    return trace
  },
  async 'C-images/atomic-publication'(mutation) {
    const out = []
    for (const fail of [false, true]) {
      const trace = [],
        original = Object.assign(rememberOriginalError(new Error('rename failed')), {
          code: 'ERENAME'
        })
      const load = loadWith(
        {
          'node:crypto': { randomUUID: () => 'fixture' },
          'node:fs/promises': {
            writeFile: async (...args) => trace.push(['write', args[0], [...args[1]], args[2]]),
            rename: async (...args) => {
              trace.push(['rename', ...args])
              if (fail) {
                throw original
              }
            },
            rm: async (...args) => trace.push(['rm', ...args])
          }
        },
        mutation
      )
      let error
      try {
        await load(`${lib}thumbnail-download.ts`).writeThumbnailAtomically(
          '/fixture/image',
          Buffer.from([1, 2])
        )
      } catch (caught) {
        assert.equal(caught, original)
        error = caught.message
      }
      out.push({ fail, error, trace })
    }
    return out
  },
  async 'C-library-import/grouping-compensation'(mutation) {
    const out = []
    for (const failRollback of [false, true]) {
      const trace = [],
        files = ['/fixture/a.mp4', '/fixture/a.srt'],
        directories = ['/fixture']
      const original = rememberOriginalError(new Error('reference failure')),
        rollback = rememberOriginalError(new Error('rollback failure'))
      const load = loadWith(
        {
          'node:fs': {
            existsSync: (p) => files.includes(p) || directories.includes(p),
            lstatSync: (p) => ({
              isFile: () => files.includes(p),
              isDirectory: () => directories.includes(p)
            }),
            readdirSync: () => ['a.mp4', 'a.srt', 'other.mp4'],
            mkdirSync: (p) => {
              trace.push(['mkdir', p])
              directories.push(p)
            },
            linkSync: (from, to) => {
              trace.push(['link', from, to])
              files.push(to)
            },
            unlinkSync: (p) => {
              trace.push(['unlink', p])
              files.splice(files.indexOf(p), 1)
            },
            rmdirSync: (p) => {
              trace.push(['rmdir', p])
              directories.splice(directories.indexOf(p), 1)
            }
          }
        },
        mutation
      )
      let error
      try {
        await load(`${lib}video-library-files.ts`).groupVideoFiles(
          '/fixture/a.mp4',
          async (from, to) => {
            trace.push(['reference', from, to])
            if (from === '/fixture/a.srt') {
              throw original
            }
            if (failRollback && from === '/fixture/a/a.mp4') {
              throw rollback
            }
          }
        )
      } catch (caught) {
        assert.equal(caught, failRollback ? rollback : original)
        error = caught.message
      }
      out.push({ failRollback, error, files: [...files], directories: [...directories], trace })
    }
    return out
  }
}
