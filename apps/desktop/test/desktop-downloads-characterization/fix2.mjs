import assert from 'node:assert/strict'
import * as Exit from 'effect/Exit'
import { hostHarness } from './continuation-h.mjs'
import { Effect, lib, loader, turns } from './continuation-harness.mjs'
import { errorShape } from './fix1-errors.mjs'
import { collectNativeDiagnostics } from './fix2-diagnostics.mjs'
import { observed } from './observe.mjs'

let registry
export const installFix2Registry = (cases) => {
  registry = cases
}
export const fix2Cases = {
  async 'FIX2/native-parser-original-consumer'(mutant) {
    const load = loader({}, mutant),
      caught = []
    load.inRealm(
      'tap=>{const parse=JSON.parse;JSON.parse=function(...args){try{return parse(...args)}catch(error){tap(error);throw error}}}'
    )((error) => caught.push(error))
    const syntax = load(`${lib}legacy/JsonSyntax.compat.ts`).NativeJsonSyntaxCompatibility
    const rows = []
    for (const source of ['{bad', '[1,', 'undefined', 'null']) {
      const before = caught.length
      const result = await Effect.runPromise(Effect.exit(syntax.parse(source)))
      if (Exit.isSuccess(result)) {
        rows.push({ source, value: result.value, parserExceptions: caught.length - before })
      } else {
        const failures = result.cause.reasons.map((reason) => {
          assert.equal(
            reason.error.original,
            caught.at(-1),
            'Parser consumer must receive the actual caught exception'
          )
          return {
            tag: reason.error._tag,
            legacyMessage: reason.error.legacyMessage,
            sameOriginal: true,
            original: errorShape(reason.error.original)
          }
        })
        rows.push({ source, parserExceptions: caught.length - before, failures })
      }
    }
    return rows
  },
  'FIX2/native-settings-read-order'(mutant) {
    const rows = []
    for (const downloadPath of [' /fixture/downloads ', '', '   ', undefined, null, 7]) {
      const reads = [],
        h = hostHarness(
          mutant,
          'persistent',
          (key) => {
            reads.push(['settings', key])
            return key === 'downloadPath' ? downloadPath : key === 'maxConcurrentDownloads' ? 3 : 2
          },
          (key) => reads.push(['app-path', key])
        )
      const first = h.api.resolveDesktopDownloadDir(),
        second = h.api.resolveDesktopDownloadDir()
      h.api.getDesktopTaskQueue()
      rows.push({ downloadPath, first, second, reads, host: h.trace })
    }
    return rows
  },
  'FIX2/coalescer-reentrant-rapid-delivery'(mutant) {
    const rows = []
    for (const mergeMode of ['latest', 'append']) {
      for (const delivery of ['flush', 'timer', 'recursive', 'clear']) {
        const trace = [],
          timers = new Map()
        let next = 0,
          sent = 0
        const load = loader(
          {
            $setTimeout: (fn, ms) => {
              const id = ++next
              timers.set(id, fn)
              trace.push(['timer', id, ms])
              return id
            }
          },
          mutant
        )
        load.inRealm('clear=>{globalThis.clearTimeout=clear}')((id) => {
          trace.push(['clear', id])
          timers.delete(id)
        })
        const coalescer = load(`${lib}ipc-coalescer.ts`).createKeyedCoalescer({
          intervalMs: 250,
          merge: (old, next) => (mergeMode === 'append' ? (old ?? '') + next : next),
          emit: (key, value) => {
            trace.push(['emit', key, value])
            sent++
            if (sent === 1) {
              coalescer.push(key, mergeMode === 'append' ? 'b' : 2)
              coalescer.push(key, mergeMode === 'append' ? 'c' : 3)
              coalescer.push('other', mergeMode === 'append' ? 'x' : 9)
              if (delivery === 'recursive') {
                coalescer.flush(key)
              }
              if (delivery === 'clear') {
                coalescer.clear(key)
              }
            }
          }
        })
        coalescer.push('a', mergeMode === 'append' ? 'a' : 1)
        if (delivery === 'timer') {
          const [id, fn] = timers.entries().next().value
          timers.delete(id)
          fn()
        } else {
          coalescer.flush('a')
        }
        trace.push(['after-first', timers.size])
        coalescer.flush('a')
        while (timers.size) {
          const [id, fn] = timers.entries().next().value
          timers.delete(id)
          fn()
        }
        coalescer.push('a', mergeMode === 'append' ? 'd' : 4)
        coalescer.push('a', mergeMode === 'append' ? 'e' : 5)
        coalescer.flush('a')
        coalescer.dispose()
        coalescer.flush('a')
        trace.push(['disposed', timers.size])
        rows.push({ mergeMode, delivery, trace })
      }
    }
    return rows
  },
  async 'FIX2/all-source-native-diagnostics'(mutant) {
    const rows = []
    for (const [name, run] of Object.entries(registry)) {
      if (name === 'FIX2/all-source-native-diagnostics') {
        continue
      }
      const native = await collectNativeDiagnostics(async () => {
        await run(mutant)
        await turns()
      })
      rows.push({ name, native })
    }
    assert(
      rows.some((row) => row.native.some((line) => line[0] === 'effect-log')),
      'Native Effect log delivery must be recorded'
    )
    assert(
      rows.some((row) =>
        row.native.some((line) => line[0] === 'span-start' && line[2] === 'TaskStore.get')
      ),
      'Native store spans must be recorded'
    )
    return rows.map(({ name, native }) => ({
      name,
      encoding: 'JSON of observed lossless tag tree',
      trace: JSON.stringify(observed(native))
    }))
  }
}
