import vm from 'node:vm'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, it } from '@effect/vitest'
import * as Cause from 'effect/Cause'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Fiber from 'effect/Fiber'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import * as Scope from 'effect/Scope'
import { transformSync } from 'esbuild'
import { makeLegacyVideoChains } from '../src/main/lib/legacy/VideoLibraryChains.entry'
import { carry, unwrapLegacy } from '../src/main/lib/MediaFiles.driver'
import { makeVideoChains } from '../src/main/lib/VideoLibraryChains.program'

const absent = (): never => {
  throw new Error('Unexpected immutable dependency invocation')
}
const outcome = <A, E>(exit: Exit.Exit<A, E>): unknown =>
  Exit.isFailure(exit) ? unwrapLegacy(Cause.squash(exit.cause)) : exit.value

it.layer(NodeServices.layer)((it) => {
  for (const scenario of [
    'success',
    'action-failure',
    'warning-once',
    'warning-always',
    'sync-failure'
  ]) {
    it.effect(`per-download chains preserve ordered admissions and cleanup: ${scenario}`, () =>
      Effect.fnUntraced(function* () {
        const spawner = yield* ChildProcessSpawner
        const source = yield* spawner.string(
          ChildProcess.make('git', [
            'show',
            '1427e7aa:apps/desktop/src/main/lib/video-library-host.ts'
          ])
        )
        const original = new Error(`action:${scenario}`)
        const warning = new Error(`warning:${scenario}`)
        const fixture = () => {
          const trace: unknown[] = []
          let warnings = 0
          return {
            trace,
            begin: (name: string) => {
              trace.push(['begin', name])
              if (scenario === 'sync-failure' && name === 'first') {
                throw original
              }
            },
            end: (name: string) => {
              trace.push(['end', name])
              if (scenario !== 'success' && scenario !== 'sync-failure' && name === 'first') {
                throw original
              }
            },
            warn: (message: string, meta: { downloadId: string; error: unknown }) => {
              trace.push(['warn', message, meta])
              warnings++
              if (
                scenario === 'warning-always' ||
                (scenario === 'warning-once' && warnings === 1)
              ) {
                throw warning
              }
            }
          }
        }
        const before = fixture()
        const base: {
          exports: { schedule: (id: string, action: () => Promise<void>) => Promise<void> }
        } = { exports: { schedule: absent } }
        vm.runInNewContext(
          transformSync(`${source}\nexport { schedule }`, { loader: 'ts', format: 'cjs' }).code,
          {
            module: base,
            exports: base.exports,
            Map,
            Promise,
            require: (id: string) => {
              if (id === '../utils/logger') {
                return { scopedLoggers: { ai: { warn: before.warn } } }
              }
              return new Proxy({}, { get: () => absent })
            }
          }
        )
        const expected = yield* Effect.tryPromise({
          try: async () => {
            let release = () => {}
            let started = () => {}
            const hold = new Promise<void>((resolve) => {
              release = resolve
            })
            const start = new Promise<void>((resolve) => {
              started = resolve
            })
            const action = (name: string) => () => {
              started()
              before.begin(name)
              return (
                name === 'first' && scenario !== 'sync-failure' ? hold : Promise.resolve()
              ).then(() => before.end(name))
            }
            const first = base.exports.schedule('video', action('first'))
            const second = base.exports.schedule('video', action('second'))
            // Observe failures immediately; logger failures must not become unhandled rejections.
            const observe = (work: Promise<void>) =>
              work.then(
                () => undefined,
                (error: unknown) => error
              )
            const firstExit = observe(first)
            const secondExit = observe(second)
            await start
            if (scenario === 'sync-failure') {
              await firstExit
              await secondExit
            }
            await base.exports.schedule('other', action('other'))
            release()
            const exits = [await firstExit, await secondExit]
            exits.push(await observe(base.exports.schedule('video', action('after-cleanup'))))
            return exits
          },
          catch: (error) => carry('base.chains', error)
        })
        const after = fixture()
        const actual = yield* Effect.scoped(
          Effect.fnUntraced(function* () {
            const schedule = yield* makeVideoChains({
              warn: (id, failure) =>
                Effect.try({
                  try: () =>
                    after.warn('Video folder/Markdown save failed; retrying on next startup', {
                      downloadId: id,
                      error: failure.original
                    }),
                  catch: (error) => carry('warn', error)
                })
            })
            const hold = yield* Deferred.make<void>()
            const started = yield* Deferred.make<void>()
            const observe = (read: () => void) =>
              Effect.try({ try: read, catch: (error) => carry('action', error) })
            const action = (name: string) =>
              Effect.fnUntraced(function* () {
                yield* Deferred.succeed(started, undefined)
                yield* observe(() => after.begin(name))
                if (name === 'first' && scenario !== 'sync-failure') {
                  yield* Deferred.await(hold)
                }
                yield* observe(() => after.end(name))
              })()
            const first = yield* Effect.forkChild(schedule('video', action('first')), {
              startImmediately: true
            })
            const second = yield* Effect.forkChild(schedule('video', action('second')), {
              startImmediately: true
            })
            yield* Deferred.await(started)
            if (scenario === 'sync-failure') {
              yield* Fiber.await(first)
              yield* Fiber.await(second)
            }
            yield* schedule('other', action('other'))
            yield* Deferred.succeed(hold, undefined)
            const firstExit = yield* Fiber.await(first)
            const secondExit = yield* Fiber.await(second)
            const lastExit = yield* Effect.exit(schedule('video', action('after-cleanup')))
            return [outcome(firstExit), outcome(secondExit), outcome(lastExit)]
          })()
        )
        expect(actual).toEqual(expected)
        expect(after.trace).toEqual(before.trace)
      })()
    )
  }
  it.effect('retiring an older admission cannot detach a held replacement chain', () =>
    Effect.fnUntraced(function* () {
      const spawner = yield* ChildProcessSpawner
      const source = yield* spawner.string(
        ChildProcess.make('git', [
          'show',
          '1427e7aa:apps/desktop/src/main/lib/video-library-host.ts'
        ])
      )
      const trace: string[] = []
      const base: {
        exports: { schedule: (id: string, action: () => Promise<void>) => Promise<void> }
      } = { exports: { schedule: absent } }
      vm.runInNewContext(
        transformSync(`${source}\nexport { schedule }`, { loader: 'ts', format: 'cjs' }).code,
        {
          module: base,
          exports: base.exports,
          Map,
          Promise,
          require: (id: string) =>
            id === '../utils/logger'
              ? { scopedLoggers: { ai: { warn: absent } } }
              : new Proxy({}, { get: () => absent })
        }
      )
      const prefix = yield* Effect.tryPromise({
        try: async () => {
          let release = () => {}
          let started = () => {}
          const held = new Promise<void>((resolve) => {
            release = resolve
          })
          const entered = new Promise<void>((resolve) => {
            started = resolve
          })
          const first = base.exports.schedule('video', async () => {
            trace.push('first')
          })
          const second = base.exports.schedule('video', async () => {
            trace.push('second-start')
            started()
            await held
            trace.push('second-end')
          })
          await entered
          await first
          const third = base.exports.schedule('video', async () => {
            trace.push('third')
          })
          await Promise.resolve()
          const prefix = [...trace]
          release()
          await second
          await third
          return prefix
        },
        catch: (error) => carry('base.chains', error)
      })
      const actual: string[] = []
      yield* Effect.scoped(
        Effect.fnUntraced(function* () {
          const schedule = yield* makeVideoChains({ warn: () => Effect.die('Unexpected warning') })
          const held = yield* Deferred.make<void>()
          const entered = yield* Deferred.make<void>()
          const first = yield* Effect.forkChild(
            schedule(
              'video',
              Effect.sync(() => {
                actual.push('first')
              })
            ),
            { startImmediately: true }
          )
          const second = yield* Effect.forkChild(
            schedule(
              'video',
              Effect.fnUntraced(function* () {
                actual.push('second-start')
                yield* Deferred.succeed(entered, undefined)
                yield* Deferred.await(held)
                actual.push('second-end')
              })()
            ),
            { startImmediately: true }
          )
          yield* Deferred.await(entered)
          yield* Fiber.join(first)
          const third = yield* Effect.forkChild(
            schedule(
              'video',
              Effect.sync(() => {
                actual.push('third')
              })
            ),
            { startImmediately: true }
          )
          yield* Effect.yieldNow
          expect(actual).toEqual(prefix)
          yield* Deferred.succeed(held, undefined)
          yield* Fiber.join(second)
          yield* Fiber.join(third)
        })()
      )
      expect(actual).toEqual(trace)
    })()
  )
  for (const scenario of [
    'immediate',
    'failure',
    'warning-failure',
    'async-failure',
    'async-warning-failure',
    'held',
    'held-rejection',
    'reentry'
  ]) {
    it.effect(`Promise chain boundary preserves every microtask observation: ${scenario}`, () =>
      Effect.fnUntraced(function* () {
        const spawner = yield* ChildProcessSpawner
        const source = yield* spawner.string(
          ChildProcess.make('git', [
            'show',
            '1427e7aa:apps/desktop/src/main/lib/video-library-host.ts'
          ])
        )
        const original = new Error('chain action')
        const warning = new Error('chain warning')
        const fixture = () => {
          const trace: unknown[] = []
          let nested: Promise<void> | undefined
          let schedule = (_id: string, _name: string): Promise<void> =>
            Promise.reject(new Error('Unbound schedule'))
          let release = () => {}
          const held = new Promise<void>((resolve, reject) => {
            release = scenario === 'held-rejection' ? () => reject(original) : resolve
          })
          const action = (name: string) => {
            trace.push(['action', name])
            if (name === 'first' && scenario === 'reentry') {
              nested = schedule('video', 'nested')
            }
            if (name === 'first' && (scenario === 'failure' || scenario === 'warning-failure')) {
              throw original
            }
          }
          const warn = (id: string, error: unknown) => {
            trace.push(['warn', id, error])
            if (scenario === 'warning-failure' || scenario === 'async-warning-failure') {
              throw warning
            }
          }
          return {
            trace,
            action,
            warn,
            held,
            release,
            bind: (value: typeof schedule) => {
              schedule = value
            },
            nested: () => nested
          }
        }
        const compare = Effect.fnUntraced(function* (native: boolean) {
          const f = fixture()
          const base: {
            exports: { schedule: (id: string, action: () => Promise<void>) => Promise<void> }
          } = { exports: { schedule: absent } }
          vm.runInNewContext(
            transformSync(`${source}\nexport { schedule }`, { loader: 'ts', format: 'cjs' }).code,
            {
              module: base,
              exports: base.exports,
              Map,
              Promise,
              require: (id: string) =>
                id === '../utils/logger'
                  ? {
                      scopedLoggers: {
                        ai: {
                          warn: (_message: string, meta: { downloadId: string; error: unknown }) =>
                            f.warn(meta.downloadId, meta.error)
                        }
                      }
                    }
                  : new Proxy({}, { get: () => absent })
            }
          )
          const port = makeLegacyVideoChains(f.warn)
          const schedule = (id: string, name: string) => {
            const body = () => f.action(name)
            const wait = name === 'first' && (scenario === 'held' || scenario === 'held-rejection')
            const action = () => {
              body()
              if (
                name === 'first' &&
                (scenario === 'async-failure' || scenario === 'async-warning-failure')
              ) {
                return Promise.reject(original)
              }
              return wait ? f.held : Promise.resolve()
            }
            return native ? port(id, action) : base.exports.schedule(id, action)
          }
          f.bind(schedule)
          return yield* Effect.tryPromise({
            try: async () => {
              const observe = (name: string, work: Promise<void>) =>
                work.then(
                  () => {
                    f.trace.push(['settled', name])
                  },
                  (error: unknown) => {
                    f.trace.push(['rejected', name, error])
                  }
                )
              const first = observe('first', schedule('video', 'first'))
              const second = observe('second', schedule('video', 'second'))
              const other = observe('other', schedule('other', 'other'))
              f.trace.push('returned')
              for (let turn = 0; turn < 64; turn++) {
                f.trace.push(['microtask', turn])
                if (turn === 12) {
                  f.release()
                }
                await Promise.resolve()
              }
              await first
              await second
              await other
              await f.nested()
              await observe('after-cleanup', schedule('video', 'after-cleanup'))
              return f.trace
            },
            catch: (error) => carry('chain.timeline', error)
          })
        })
        const expected = yield* compare(false)
        const actual = yield* compare(true)
        expect(actual).toEqual(expected)
        for (let index = 0; index < expected.length; index++) {
          const before = expected[index]
          const after = actual[index]
          if (
            Array.isArray(before) &&
            Array.isArray(after) &&
            (before[0] === 'warn' || before[0] === 'rejected')
          ) {
            expect(after[2]).toBe(before[2])
          }
        }
      })()
    )
  }
  it.effect('caller interruption retains admitted work; closing the owner scope finalizes it', () =>
    Effect.fnUntraced(function* () {
      const entered = yield* Deferred.make<void>()
      const released = yield* Deferred.make<void>()
      const caller = yield* Effect.forkChild(
        Effect.scoped(
          Effect.fnUntraced(function* () {
            const schedule = yield* makeVideoChains({
              warn: () => Effect.die('Interruption must not publish a warning')
            })
            const waiter = yield* Effect.forkChild(
              schedule(
                'video',
                Effect.fnUntraced(function* () {
                  yield* Deferred.succeed(entered, undefined)
                  yield* Effect.never
                })().pipe(Effect.ensuring(Deferred.succeed(released, undefined)))
              ),
              { startImmediately: true }
            )
            yield* Deferred.await(entered)
            yield* Fiber.interrupt(waiter)
            expect(yield* Deferred.isDone(released)).toBe(false)
          })()
        ),
        { startImmediately: true }
      )
      yield* Fiber.join(caller)
      expect(yield* Deferred.isDone(released)).toBe(true)
    })()
  )
  it.effect('closing the owner releases every queued caller without starting queued actions', () =>
    Effect.fnUntraced(function* () {
      const entered = yield* Deferred.make<void>()
      const scope = yield* Scope.make()
      const schedule = yield* makeVideoChains({
        warn: () => Effect.die('Interruption must not publish a warning')
      }).pipe(Effect.provideService(Scope.Scope, scope))
      const started: string[] = []
      const first = yield* Effect.forkChild(
        schedule(
          'video',
          Effect.fnUntraced(function* () {
            started.push('first')
            yield* Deferred.succeed(entered, undefined)
            yield* Effect.never
          })()
        ),
        { startImmediately: true }
      )
      yield* Deferred.await(entered)
      const second = yield* Effect.forkChild(
        schedule(
          'video',
          Effect.sync(() => {
            started.push('second')
          })
        ),
        { startImmediately: true }
      )
      const third = yield* Effect.forkChild(
        schedule(
          'video',
          Effect.sync(() => {
            started.push('third')
          })
        ),
        { startImmediately: true }
      )
      yield* Scope.close(scope, Exit.succeed(undefined))
      for (let turn = 0; turn < 64; turn++) {
        yield* Effect.yieldNow
      }
      expect(started).toEqual(['first'])
      for (const caller of [first, second, third]) {
        const exit = caller.pollUnsafe()
        expect(exit, 'owner closure releases each admitted caller').toBeDefined()
        expect(exit !== undefined && Exit.isFailure(exit)).toBe(true)
      }
    })()
  )
})
