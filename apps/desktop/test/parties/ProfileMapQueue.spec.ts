import { mkdir, mkdtemp, readdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from '@effect/vitest'
import type { OnlyFansCommand } from '@vidbee/downloader-core/onlyfans-profile'
import * as Effect from 'effect/Effect'
import * as HashSet from 'effect/HashSet'
import * as Logger from 'effect/Logger'
import * as Stream from 'effect/Stream'
import { vi } from 'vitest'
import {
  linkedMapAccounts,
  type MapEngine,
  makeMapQueuePort
} from '../../src/main/lib/legacy/PartyMapQueue.driver'
import {
  type MapQueuePort,
  type MapSource,
  makePartyMapQueue,
  type PartyMapQueue
} from '../../src/main/lib/parties/PartyMapQueue'
import {
  CheckpointProblem,
  type MapAccount,
  type MapOutcome,
  MapProblem
} from '../../src/main/lib/parties/PartyMapQueue.model'
import {
  browserStartName,
  startName,
  withDownloads
} from '../../src/renderer/src/lib/StartFailures.model'
import type { MapQueueChange } from '../../src/shared/PartyMapQueue.model'

const party = vi.hoisted(() => ({ profiles: vi.fn(), requireParty: vi.fn() }))
vi.mock('../../src/main/lib/download-facade', () => ({ downloadEngine: {} }))
vi.mock('../../src/main/lib/parties/PartyHost.entry', () => ({
  withPartyHost: (run: (host: unknown) => unknown) =>
    run({ read: (use: (app: unknown) => unknown) => use({ directory: party }) })
}))

const accounts: MapAccount[] = Array.from({ length: 250 }, (_, index) => ({
  url: `https://www.instagram.com/user.${index}/`,
  name: `user ${index}`,
  site: 'instagram'
}))
const failed = (message: string) => MapProblem.make({ code: 'failed', state: null, message })

type Step = (account: MapAccount, wanted: () => Promise<boolean>) => Promise<unknown>
/** A category of every account. A step returning true asks for a download after all maps, any other is done. */
const step = (key: string, run: Step) => ({ key, run })
const outcome = (answer: unknown): MapOutcome => {
  if (answer === true) {
    return 'later'
  }
  return answer === 'skipped' ? 'skipped' : 'started'
}

const memory = (value: string | null = null) => {
  const file = {
    value,
    aside: null as string | null,
    broken: false,
    unreadable: false,
    /** Holds writes back until it resolves. */
    slow: undefined as Promise<void> | undefined
  }
  const store: MapQueuePort['store'] = {
    read: Effect.suspend(() =>
      file.unreadable ? Effect.fail(CheckpointProblem.make({})) : Effect.succeed(file.value)
    ),
    setAside: Effect.sync(() => {
      file.aside = file.value
      file.value = null
    }),
    write: (text) =>
      Effect.gen(function* () {
        const { slow } = file
        if (slow !== undefined) {
          yield* Effect.promise(() => slow)
        }
        if (file.broken) {
          return yield* CheckpointProblem.make({})
        }
        file.value = text
      })
  }
  return { file, store }
}
const saved = (file: { value: string | null }) => JSON.parse(file.value ?? 'null')

const open = (
  steps: ReturnType<typeof step>[],
  options: Partial<MapQueuePort> & { readonly linked?: MapAccount[] } = {}
) =>
  makePartyMapQueue({
    attempts: memory().store,
    canMap: () => Effect.succeed(true),
    accounts: () => Effect.succeed(options.linked ?? accounts.slice(0, 1)),
    closing: () => false,
    describe: (_url, key) => ({ category: key, labelKey: `label.${key}` }),
    download: () => Effect.succeed(true),
    sources: (account) =>
      Stream.fromIterable(
        steps.map(
          ({ key, run }): MapSource => ({
            category: key,
            key,
            labelKey: `label.${key}`,
            map: (wanted) =>
              Effect.callback((resume) => {
                const settled = run(account, () => Effect.runPromise(wanted)).then(
                  (answer) => resume(Effect.succeed(outcome(answer))),
                  (error: unknown) =>
                    resume(Effect.fail(error instanceof MapProblem ? error : failed(String(error))))
                )
                return Effect.promise(() => settled)
              })
          })
        )
      ),
    store: memory().store,
    ...options
  })
const send = (queue: PartyMapQueue, input: MapQueueChange) =>
  Effect.runPromise(queue.control(input))
/** Collects what the queue logs while it answers a request and during the run that follows. */
const logging = () => {
  const entries: unknown[][] = []
  const logger = Logger.make(({ logLevel, message }) => {
    entries.push([logLevel, ...(Array.isArray(message) ? message : [message])])
  })
  const answer = <A, E>(request: Effect.Effect<A, E>) =>
    Effect.runPromise(Effect.provide(request, Logger.layer([logger])))
  return { answer, entries }
}
const read = (queue: PartyMapQueue, after?: number) =>
  Effect.runPromise(queue.status(after === undefined ? {} : { after }))
const view = async (queue: PartyMapQueue) => (await read(queue)).queue
/** What the queue tells about downloads since then: the account, its category, and why they did not start. */
const downloadsOf = async (queue: PartyMapQueue, after = 0) =>
  ((await read(queue, after)).downloads ?? []).map(({ label, message, url }) => [
    url,
    label.category,
    message
  ])
const reaches = (queue: PartyMapQueue, phase: string) =>
  vi.waitFor(async () => expect((await view(queue))?.phase).toBe(phase), {
    interval: 5,
    timeout: 5000
  })
/** Hundreds of failures take a while on a busy machine, and reading all of them often would add to that. */
const endsLarge = (queue: PartyMapQueue) =>
  vi.waitFor(async () => expect((await view(queue))?.phase).toBe('finished'), {
    interval: 100,
    timeout: 50_000
  })
const startParty = { action: 'start', partyId: 'party-1' } as const

describe('mapping for a party update', () => {
  const linked = [
    {
      name: 'moth_studio',
      site: 'x',
      url: 'https://x.com/moth_studio',
      accountId: 'a',
      accountVersion: 4,
      link: '4.0'
    },
    {
      name: 'moth.clips',
      site: 'tiktok',
      url: 'https://www.tiktok.com/@moth.clips',
      accountId: 'b',
      accountVersion: 3,
      link: '3.0'
    }
  ]
  const update = (queue: PartyMapQueue) =>
    Effect.runPromise(queue.startUpdate('moth', 'update', linked))
  it('maps the exact snapshot without enabling a second writer or changing the shared choice', async () => {
    const check = vi.fn(() => Effect.succeed(true))
    const map = vi.fn(async (_: MapAccount, wanted: () => Promise<boolean>) => {
      expect(await wanted()).toBe(false)
      return 'skipped'
    })
    const download = vi.fn(() => Effect.succeed(true))
    const queue = open([step('posts', map)], { canMap: check, download })
    expect((await Effect.runPromise(queue.startUpdate('moth', 'empty', []))).accepted).toBe(false)
    expect((await Effect.runPromise(queue.startUpdate('moth', 'unbound', accounts))).accepted).toBe(
      false
    )
    expect((await update(queue)).accepted).toBe(true)
    await reaches(queue, 'finished')
    expect(map).toHaveBeenCalledTimes(2)
    expect(check).toHaveBeenCalledWith('moth', linked[1].url, { id: 'b', version: 3, link: '3.0' })
    expect(download).not.toHaveBeenCalled()
    expect((await read(queue)).autoDownload).toBe(true)
    expect(await view(queue)).toMatchObject({
      partyId: 'moth',
      partyUpdateId: 'update',
      processed: 2,
      errorCount: 0
    })
  })
  it('preserves a previous failure, stops at login and retries only unfinished listings on a current checkpoint', async () => {
    const records: string[] = []
    let signedIn = false
    const queue = open(
      ['posts', 'likes', 'saved'].map((key) =>
        step(key, async (account) => {
          records.push(`${account.name}/${key}`)
          if (account.site === 'x' && key === 'posts') {
            throw failed('failed')
          }
          if (account.site === 'tiktok' && key === 'likes' && !signedIn) {
            throw failed('Login required')
          }
          return 'skipped'
        })
      )
    )
    await update(queue)
    await reaches(queue, 'finished')
    const state = await view(queue)
    expect(state?.errors).toHaveLength(2)
    expect(records).toEqual([
      'moth_studio/posts',
      'moth_studio/likes',
      'moth_studio/saved',
      'moth.clips/posts',
      'moth.clips/likes'
    ])
    expect((await update(queue)).accepted).toBe(false)
    const stepId = state?.errors.find(
      (e) => e.code === 'authRequired' && e.label?.accountId === 'b'
    )?.stepId
    if (!(stepId && state?.checkpointId)) {
      throw new Error('Missing login checkpoint')
    }
    const retry = {
      action: 'retry',
      stepIds: [stepId],
      runId: state.runId,
      checkpointId: state.checkpointId
    } as const
    expect((await send(queue, { ...retry, stepIds: [] })).accepted).toBe(false)
    expect((await send(queue, retry)).accepted).toBe(true)
    await reaches(queue, 'finished')
    expect((await send(queue, retry)).accepted).toBe(false)
    const next = await view(queue)
    if (!next?.checkpointId) {
      throw new Error('Missing next login checkpoint')
    }
    signedIn = true
    expect((await send(queue, { ...retry, checkpointId: next.checkpointId })).accepted).toBe(true)
    await reaches(queue, 'finished')
    expect(records.slice(5)).toEqual(['moth.clips/likes', 'moth.clips/likes', 'moth.clips/saved'])
    expect((await view(queue))?.errors.map((e) => e.label?.accountId)).toEqual(['a'])
  })
  it('retains paused work, and restores the owner with a fresh checkpoint after restart', async () => {
    const { store, file } = memory()
    let release = () => {}
    const stalled = new Promise<void>((resolve) => {
      release = resolve
    })
    const queue = open(
      [
        step('posts', async () => {
          await stalled
          return 'skipped'
        })
      ],
      { store }
    )
    await update(queue)
    const state = await view(queue)
    await send(queue, { action: 'pause' })
    release()
    await reaches(queue, 'paused')
    const stopped = saved(file)
    expect(stopped.batch).toMatchObject({ enabled: false, partyUpdateId: 'update' })
    const next = open([], { store })
    expect((await update(next)).accepted).toBe(false)
    expect(await view(next)).toMatchObject({ partyUpdateId: 'update', phase: 'paused' })
    expect((await view(next))?.checkpointId).not.toBe(state?.checkpointId)
  })
})

describe('one shared mapping queue', () => {
  it('checks retirement between mapping, automatic downloads and later categories', async () => {
    let live = true
    const answers: boolean[] = []
    const later = vi.fn(async () => true)
    const download = vi.fn(() => Effect.succeed(true))
    const queue = open(
      [
        step('posts', async (_account, wanted) => {
          answers.push(await wanted())
          live = false
          answers.push(await wanted())
          return true
        }),
        step('stories', later)
      ],
      { canMap: () => Effect.succeed(live), download }
    )
    await send(queue, startParty)
    await reaches(queue, 'finished')
    expect(answers).toEqual([true, false])
    expect(later).not.toHaveBeenCalled()
    expect(download).not.toHaveBeenCalled()
  })

  it.each(['inline', 'pending'])('retries a failed %s eligibility check', async (phase) => {
    let fail = true
    let mapped = false
    const download = vi.fn(() => Effect.succeed(true))
    const map = vi.fn(async (_account: MapAccount, wanted: () => Promise<boolean>) => {
      mapped = true
      return phase === 'pending' || (await wanted())
    })
    const queue = open([step('posts', map)], {
      canMap: () => (fail && mapped ? Effect.fail(failed('library busy')) : Effect.succeed(true)),
      download
    })
    await send(queue, startParty)
    await reaches(queue, 'finished')
    expect((await view(queue))?.errorCount).toBe(1)
    expect(download).not.toHaveBeenCalled()
    fail = false
    await send(queue, { action: 'retry' })
    await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(1))
    await reaches(queue, 'finished')
    expect((await view(queue))?.errorCount).toBe(0)
    expect(map).toHaveBeenCalledTimes(phase === 'pending' ? 1 : 2)
  })

  it('maps a large party one source at a time and keeps going after a failure', async () => {
    let active = 0
    let peak = 0
    const map = vi.fn(async () => {
      active += 1
      peak = Math.max(peak, active)
      await Promise.resolve()
      active -= 1
    })
    const queue = open(
      [
        step('posts', async (account) => {
          await map()
          if (account.name === 'user 5') {
            throw failed('403 for https://example.test/api?token=abc123')
          }
        }),
        step('stories', map)
      ],
      { linked: accounts }
    )
    expect(await send(queue, startParty)).toMatchObject({
      accepted: true,
      queue: { partyId: 'party-1', url: null, phase: 'loading' }
    })
    // Nothing follows the run here, just like after the window is closed.
    await reaches(queue, 'finished')
    expect(await view(queue)).toMatchObject({
      total: 250,
      processed: 250,
      current: null,
      errorCount: 1,
      errors: [
        {
          code: 'failed',
          message: '403 for https://example.test/api?token: <redacted>',
          label: {
            account: 'user 5',
            site: 'instagram',
            category: 'posts',
            labelKey: 'label.posts'
          }
        }
      ]
    })
    expect(peak).toBe(1)
    expect(map).toHaveBeenCalledTimes(500)
  })

  it('logs which step failed and why, without the account, its address or the site text', async () => {
    const { answer, entries } = logging()
    const text = 'user 0 is private: https://www.instagram.com/user.0/'
    const queue = open(
      [
        step('posts', () =>
          Promise.reject(MapProblem.make({ code: 'incomplete', state: 'network', message: text }))
        ),
        step('stories', async () => true)
      ],
      {
        download: () => Effect.die(new TypeError(text)),
        accounts: (partyId) =>
          partyId === 'party-1'
            ? Effect.succeed(accounts.slice(0, 1))
            : Effect.fail(MapProblem.make({ code: 'failed', state: 'missing', message: null }))
      }
    )
    await answer(queue.control(startParty))
    await reaches(queue, 'finished')
    expect(entries).toEqual([
      [
        'Warn',
        'A mapping step failed',
        { category: 'posts', code: 'incomplete', state: 'network' }
      ],
      ['Warn', 'A mapping step ended unexpectedly', { code: 'TypeError' }],
      [
        'Warn',
        'A mapping step failed',
        { category: 'stories', code: 'downloadFailed', state: null }
      ]
    ])
    await answer(queue.control({ action: 'start', partyId: 'party-404' }))
    await reaches(queue, 'paused')
    await vi.waitFor(() => expect(entries).toHaveLength(5))
    expect(entries.slice(3)).toEqual([
      ['Warn', 'A mapping step failed', { category: null, code: 'failed', state: 'missing' }],
      ['Warn', 'The mapping queue is waiting', { code: 'failed' }]
    ])
  })

  it('accepts one of two starts that arrive together and refuses others while it runs', async () => {
    const release = Promise.withResolvers<void>()
    const map = vi.fn(() => release.promise)
    const queue = open([step('posts', map)])
    const url = 'https://www.instagram.com/another/'
    const answers = await Promise.all([
      send(queue, startParty),
      send(queue, { action: 'start', url })
    ])
    expect(answers.map(({ accepted }) => accepted)).toEqual([true, false])
    expect(answers[1].queue).toMatchObject({ partyId: 'party-1', url: null })
    await vi.waitFor(() => expect(map).toHaveBeenCalledOnce())
    expect((await send(queue, { action: 'resume' })).accepted).toBe(false)
    expect((await send(queue, { action: 'retry' })).accepted).toBe(false)

    const pauses = await Promise.all([
      send(queue, { action: 'pause' }),
      send(queue, { action: 'pause' })
    ])
    expect(pauses.map(({ accepted }) => accepted)).toEqual([true, false])
    expect(pauses[0].queue?.stopping).toBe(true)
    release.resolve()
    await reaches(queue, 'paused')
    // A paused run keeps its place until someone resumes or discards it.
    expect((await send(queue, { action: 'start', url })).accepted).toBe(false)
    expect((await send(queue, { action: 'cancel' })).queue).toBeNull()
    expect((await send(queue, { action: 'start', url })).queue).toMatchObject({ url })
    await reaches(queue, 'finished')
  })

  it('tells a listener how every run starts and ends', async () => {
    const release = Promise.withResolvers<void>()
    const heard: string[] = []
    const queue = open([step('posts', () => release.promise)], {
      changed: ({ phase }) => heard.push(phase)
    })
    await send(queue, startParty)
    expect(heard).toEqual(['loading'])
    await send(queue, { action: 'pause' })
    release.resolve()
    await reaches(queue, 'paused')
    await send(queue, { action: 'cancel' })
    await send(queue, startParty)
    await reaches(queue, 'finished')
    expect(heard).toEqual(['loading', 'paused', 'cancelled', 'loading', 'finished'])
    // Discarding a run that has ended is no news.
    await send(queue, { action: 'cancel' })
    expect(heard).toHaveLength(5)
  })

  it('changes only the run that a request names', async () => {
    const release = Promise.withResolvers<void>()
    const url = 'https://www.instagram.com/another/'
    const { file, store } = memory()
    const map = vi.fn(async (account: MapAccount) => {
      if (account.url !== url) {
        throw failed('Login required')
      }
      await release.promise
    })
    const queue = open([step('posts', map), step('stories', map)], { store })
    const first = (await send(queue, startParty)).queue?.runId
    await reaches(queue, 'finished')
    // The window still shows the first run when an agent starts another one.
    const second = (await send(queue, { action: 'start', url })).queue?.runId
    expect(second).not.toBe(first)
    await vi.waitFor(() => expect(map).toHaveBeenCalledTimes(3))
    const refused = async (action: 'pause' | 'resume' | 'retry' | 'cancel') =>
      expect(await send(queue, { action, runId: first })).toMatchObject({
        accepted: false,
        queue: { runId: second, url, stopping: false }
      })
    await refused('pause')
    await refused('cancel')
    expect(saved(file).batch).toMatchObject({ url })

    expect((await send(queue, { action: 'pause', runId: second })).accepted).toBe(true)
    release.resolve()
    await reaches(queue, 'paused')
    await refused('resume')
    await refused('cancel')
    expect((await send(queue, { action: 'resume', runId: second })).queue?.runId).toBe(second)
    await reaches(queue, 'finished')
    expect(await send(queue, { action: 'cancel', runId: second })).toMatchObject({
      accepted: true,
      queue: null
    })
    expect((await send(queue, { action: 'cancel', runId: second })).accepted).toBe(false)
  })

  it('refuses a cancel that waits behind the start of another run', async () => {
    const { file, store } = memory()
    const release = Promise.withResolvers<void>()
    const map = vi.fn().mockRejectedValueOnce(failed('Offline')).mockReturnValue(release.promise)
    const queue = open([step('posts', map)], { store })
    const first = (await send(queue, startParty)).queue?.runId
    await reaches(queue, 'finished')
    const write = Promise.withResolvers<void>()
    file.slow = write.promise
    // The slow write of the choice keeps both later requests waiting.
    const answers = Promise.all([
      send(queue, { action: 'autoDownload', enabled: false }),
      send(queue, { action: 'start', partyId: 'party-2' }),
      send(queue, { action: 'cancel', runId: first })
    ])
    write.resolve()
    const [, started, cancelled] = await answers
    expect(started).toMatchObject({ accepted: true, queue: { partyId: 'party-2' } })
    expect(cancelled).toMatchObject({
      accepted: false,
      queue: { runId: started.queue?.runId, stopping: false }
    })
    release.resolve()
    await reaches(queue, 'finished')
  })

  it('settles a run that is paused before its first step', async () => {
    const map = vi.fn(async () => undefined)
    const queue = open([step('posts', map)])
    await Promise.all([send(queue, startParty), send(queue, { action: 'pause' })])
    await reaches(queue, 'paused')
    expect(map).not.toHaveBeenCalled()
    expect((await send(queue, { action: 'resume' })).accepted).toBe(true)
    await reaches(queue, 'finished')
    expect(map).toHaveBeenCalledOnce()
  })

  it('keeps its slot during cancellation and drops the remaining work', async () => {
    const release = Promise.withResolvers<void>()
    const map = vi.fn(() => release.promise)
    const { file, store } = memory()
    const queue = open([step('posts', map)], { linked: accounts, store })
    await send(queue, startParty)
    await vi.waitFor(() => expect(map).toHaveBeenCalledOnce())
    await send(queue, { action: 'cancel' })
    // A restart from here on no longer brings the run back.
    expect(saved(file).batch).toBeNull()
    expect((await send(queue, { action: 'start', partyId: 'party-2' })).accepted).toBe(false)
    expect((await view(queue))?.stopping).toBe(true)
    release.resolve()
    await reaches(queue, 'cancelled')
    expect(await view(queue)).toMatchObject({ partyId: 'party-1', errorCount: 0, stopping: false })
    expect(map).toHaveBeenCalledOnce()
    expect(await view(open([], { store }))).toBeNull()
  })

  it('discards a run that was cancelled after a failure, but does not retry it', async () => {
    const release = Promise.withResolvers<void>()
    const held = vi.fn(() => release.promise)
    const queue = open([
      step('posts', () =>
        Promise.reject(failed('Failed to parse: http://alice:s3cr/et@media.example.test:99999'))
      ),
      step('stories', held)
    ])
    await send(queue, startParty)
    await vi.waitFor(() => expect(held).toHaveBeenCalledOnce())
    await send(queue, { action: 'cancel' })
    release.resolve()
    await reaches(queue, 'cancelled')
    expect(await view(queue)).toMatchObject({
      stopping: false,
      errorCount: 1,
      errors: [{ message: 'Failed to parse: http://<redacted>@media.example.test:99999' }]
    })
    expect(await send(queue, { action: 'retry' })).toMatchObject({
      accepted: false,
      queue: { phase: 'cancelled' }
    })
    expect(await send(queue, { action: 'cancel' })).toMatchObject({ accepted: true, queue: null })
  })

  it('reads the shared download choice while a run is active', async () => {
    const release = Promise.withResolvers<void>()
    const download = vi.fn(() => Effect.succeed(true))
    const map = vi.fn(async () => {
      await release.promise
      return true
    })
    const { file, store } = memory()
    const queue = open([step('posts', map)], { download, store })
    await send(queue, startParty)
    await vi.waitFor(() => expect(map).toHaveBeenCalledOnce())
    expect(await send(queue, { action: 'autoDownload', enabled: false })).toMatchObject({
      accepted: true,
      autoDownload: false
    })
    release.resolve()
    await reaches(queue, 'finished')
    expect(download).not.toHaveBeenCalled()
    expect(saved(file)).toMatchObject({ autoDownload: false, batch: null })
    expect((await read(open([], { store }))).autoDownload).toBe(false)
  })

  it('names the reason when the accounts of a party cannot be read, and forgets it once they can', async () => {
    let broken = true
    const map = vi.fn(async () => undefined)
    const { file, store } = memory()
    const queue = open([step('posts', map)], {
      store,
      accounts: () =>
        broken
          ? Effect.fail(MapProblem.make({ code: 'failed', state: 'recovery', message: null }))
          : Effect.succeed(accounts.slice(0, 1))
    })
    await send(queue, startParty)
    await reaches(queue, 'paused')
    expect((await view(queue))?.errors).toMatchObject([
      { label: null, code: 'failed', state: 'recovery' }
    ])
    await send(queue, { action: 'resume' })
    await reaches(queue, 'paused')
    expect((await view(queue))?.errorCount).toBe(1)
    broken = false
    await send(queue, { action: 'resume' })
    await reaches(queue, 'finished')
    expect(map).toHaveBeenCalledOnce()
    expect(await view(queue)).toMatchObject({ processed: 1, errorCount: 0, errors: [] })
    expect(saved(file).batch).toBeNull()
    expect(await view(open([], { store }))).toBeNull()
  })

  it('cancels a run that ends while the cancellation is being saved', async () => {
    const { file, store } = memory()
    const map = vi.fn(async () => undefined)
    const write = Promise.withResolvers<void>()
    const queue = open([step('posts', map)], {
      store: {
        ...store,
        write: (text) => {
          // The last write of a run drops its batch.
          if (saved({ value: text }).batch === null) {
            file.slow = write.promise
          }
          return store.write(text)
        }
      }
    })
    await send(queue, startParty)
    await vi.waitFor(() => expect(file.slow).toBeDefined())
    const cancelled = send(queue, { action: 'cancel' })
    write.resolve()
    expect(await cancelled).toMatchObject({ accepted: true, queue: null })
    expect(saved(file).batch).toBeNull()
    expect((await send(queue, startParty)).accepted).toBe(true)
    await reaches(queue, 'finished')
  })

  it('says when the download choice could not be saved, and uses it until then', async () => {
    const { file, store } = memory()
    const queue = open([], { store })
    file.broken = true
    await expect(send(queue, { action: 'autoDownload', enabled: false })).rejects.toMatchObject({
      code: 'unavailable'
    })
    expect((await read(queue)).autoDownload).toBe(false)
    file.broken = false
    expect(await send(queue, { action: 'autoDownload', enabled: false })).toMatchObject({
      accepted: true,
      autoDownload: false
    })
    expect(saved(file).autoDownload).toBe(false)
  })
})

describe('the downloads after a map', () => {
  const { url } = accounts[0]
  const noStart = (message: string | null) =>
    MapProblem.make({ code: 'downloadFailed', state: null, message })

  it('tells a reader which parts started or failed since it last asked', async () => {
    const answers: unknown[] = [undefined, noStart('The folder is gone'), 'skipped', failed('Late')]
    const posts = vi.fn(async () => {
      const answer = answers.shift()
      if (answer instanceof MapProblem) {
        throw answer
      }
      return answer
    })
    const queue = open([step('posts', posts), step('reels', async () => undefined)])
    const run = async () => {
      expect((await send(queue, startParty)).accepted).toBe(true)
      await reaches(queue, 'finished')
    }
    expect(await read(queue)).toEqual({ autoDownload: true, queue: null })
    expect(await read(queue, 0)).toMatchObject({ downloads: [] })
    await run()
    const first = (await read(queue, 0)).downloads ?? []
    expect(first).toMatchObject([
      {
        label: { account: 'user 0', category: 'posts', labelKey: 'label.posts', site: 'instagram' },
        message: null,
        url
      },
      { label: { category: 'reels' }, message: null, url }
    ])
    expect(first[1].at).toBeGreaterThan(first[0].at)
    expect(await downloadsOf(queue, first[0].at)).toEqual([[url, 'reels', null]])
    await run()
    // Each part is there once, with what happened last.
    expect(await downloadsOf(queue)).toEqual([
      [url, 'posts', 'The folder is gone'],
      [url, 'reels', null]
    ])
    // A map that left its media, or did not get that far, says nothing about downloads.
    await run()
    await run()
    expect(await downloadsOf(queue)).toEqual([
      [url, 'posts', 'The folder is gone'],
      [url, 'reels', null]
    ])
    expect(posts).toHaveBeenCalledTimes(4)
  })

  it('still knows them after the run was cancelled, discarded and followed by another', async () => {
    const release = Promise.withResolvers<void>()
    const held = vi.fn(() => release.promise)
    const queue = open([step('posts', () => Promise.reject(noStart(null))), step('reels', held)])
    await send(queue, startParty)
    await vi.waitFor(() => expect(held).toHaveBeenCalledOnce())
    await send(queue, { action: 'cancel' })
    release.resolve()
    await reaches(queue, 'cancelled')
    expect((await send(queue, { action: 'cancel' })).queue).toBeNull()
    expect(await downloadsOf(queue)).toContainEqual([url, 'posts', ''])
  })

  it('tells every failure of a large party and also what did not start', async () => {
    const queue = open(
      [
        step('posts', ({ name }) =>
          Promise.reject(name === 'user 249' ? noStart('The folder is gone') : failed('Offline'))
        )
      ],
      { linked: accounts }
    )
    await send(queue, startParty)
    await endsLarge(queue)
    expect(await view(queue)).toMatchObject({ errorCount: 250 })
    expect((await view(queue))?.errors.map(({ code }) => code)).toEqual([
      ...Array.from({ length: 249 }, () => 'failed'),
      'downloadFailed'
    ])
    expect(await downloadsOf(queue)).toEqual([[accounts[249].url, 'posts', 'The folder is gone']])
  }, 60_000)

  it('answers with at most 500 at once and gives the others next', async () => {
    const keys = ['highlights', 'posts', 'reels']
    const queue = open(
      keys.map((key) => step(key, async () => undefined)),
      { linked: accounts }
    )
    await send(queue, startParty)
    await reaches(queue, 'finished')
    const { downloads = [] } = await read(queue, 0)
    expect(downloads).toHaveLength(500)
    expect(await downloadsOf(queue, downloads[499].at)).toHaveLength(250)
  })

  it('waits for downloads that come after all maps, and passes on what was not wanted', async () => {
    const chat = 'https://onlyfans.com/my/chats/chat/7'
    const answers = [
      Effect.succeed(false),
      Effect.fail(failed('busy')),
      Effect.succeed(false),
      Effect.succeed(true)
    ]
    const download = vi.fn(() => answers.shift() ?? Effect.succeed(true))
    const queue = open([step(chat, async () => true)], { download })
    await send(queue, startParty)
    await reaches(queue, 'finished')
    // Its map asked for the downloads, which is not yet a start.
    expect(await downloadsOf(queue)).toEqual([])
    await send(queue, startParty)
    await reaches(queue, 'finished')
    // This part has a page of its own, so its address is not the one of the account.
    expect(await downloadsOf(queue)).toEqual([[chat, chat, 'busy']])
    await send(queue, { action: 'retry' })
    await vi.waitFor(async () => expect((await view(queue))?.errorCount).toBe(0))
    await reaches(queue, 'finished')
    expect(await downloadsOf(queue)).toEqual([[chat, chat, 'busy']])
    await send(queue, startParty)
    await reaches(queue, 'finished')
    expect(await downloadsOf(queue)).toEqual([[chat, chat, null]])
    expect(download).toHaveBeenCalledTimes(4)
  })

  it('tells what a party page started under the names of the maps that failed', async () => {
    const creator = 'https://onlyfans.com/rei'
    const chat = 'https://onlyfans.com/my/chats/chat/7'
    const purchases = 'https://onlyfans.com/my/collections/user-lists/purchased/posts/7'
    const fansly = 'https://fansly.com/rei'
    const vsco = { site: 'vsco', profile: 'https://vsco.co/rei/gallery', listing: 'media' }
    const page = (site: string, profile: string, listing: string, ...names: string[]) => ({
      part: { site, profile, listing },
      names
    })
    const parts = [
      {
        part: vsco,
        names: [startName({ site: 'vsco', account: 'Rei', category: 'media' })]
      },
      page('onlyfans', creator, 'photos', browserStartName(creator)),
      page('onlyfans', creator, 'chat:7:messages:photos', browserStartName(chat)),
      page('onlyfans', creator, 'chat:7:gallery:videos', browserStartName(`${chat}/gallery`)),
      page('onlyfans', creator, 'purchased:7:all:photos', browserStartName(purchases)),
      page(
        'onlyfans',
        creator,
        'purchased:7:photos:photos',
        browserStartName(`${purchases}?postType=photos`)
      ),
      page(
        'fansly',
        fansly,
        'videos',
        browserStartName(`${fansly}/posts`),
        browserStartName(`${fansly}/media`)
      )
    ]
    const all = parts.flatMap(({ names }) => names)
    expect(HashSet.size(HashSet.fromIterable(all))).toBe(8)
    const failures = all.map((name) => ({ at: 1, message: 'The folder is gone', name, owner: '' }))
    for (const { names, part } of parts) {
      const queue = open([])
      await Effect.runPromise(queue.started(part))
      const { downloads = [], queue: run } = await read(queue, 0)
      expect(run).toBeNull()
      const left = withDownloads({ downloads, notices: { failures, seen: 0 } }).failures
      expect(all.filter((name) => !left.some((failure) => failure.name === name))).toEqual(names)
    }
    // The same part again is there once, and a reader that knew the first start sees the second.
    const queue = open([])
    await Effect.runPromise(queue.started(vsco))
    const [first] = (await read(queue, 0)).downloads ?? []
    expect(first.label).toEqual({ account: 'rei', category: 'media', labelKey: null, site: 'vsco' })
    await Effect.runPromise(queue.started(vsco))
    expect(await downloadsOf(queue, first.at)).toEqual([[vsco.profile, 'media', null]])
    expect(await downloadsOf(queue)).toHaveLength(1)
  })

  it('forgets why a browser page did not start, whatever its category is called', async () => {
    const chat = 'https://onlyfans.com/my/chats/chat/7'
    const fansly = 'https://fansly.com/rei'
    const gone = () => Promise.reject(noStart('The folder is gone'))
    const queue = open([step(chat, gone), step(`${fansly}/posts`, gone), step('posts', gone)])
    await send(queue, startParty)
    await reaches(queue, 'finished')
    expect(await downloadsOf(queue)).toHaveLength(3)
    // An agent that downloads from such a page names the whole of it.
    for (const [site, profile] of [
      ['onlyfans', chat],
      ['fansly', fansly]
    ]) {
      await Effect.runPromise(queue.started({ site, profile, listing: 'profile' }))
    }
    expect(await downloadsOf(queue)).toEqual([
      [url, 'posts', 'The folder is gone'],
      [chat, 'profile', null],
      [`${fansly}/posts`, 'profile', null],
      [`${fansly}/media`, 'profile', null]
    ])
  })

  it('tells a window what is new when its time comes from a clock that was ahead', async () => {
    const queue = open([])
    const part = (listing: string) => ({ site: 'vsco', profile: 'https://vsco.co/rei', listing })
    const categories = async (after: number) =>
      ((await read(queue, after)).downloads ?? []).map(({ label }) => label.category)
    const ahead = Date.now() + 3_600_000
    // Nothing has started since the application did.
    expect(await categories(ahead)).toEqual([])
    await Effect.runPromise(queue.started(part('media')))
    await Effect.runPromise(queue.started(part('journal')))
    expect(await categories(ahead)).toEqual(['media', 'journal'])
    // An answer that was lost is given again.
    const { downloads = [] } = await read(queue, ahead)
    expect(downloads.map(({ label }) => label.category)).toEqual(['media', 'journal'])
    const { seen } = withDownloads({ downloads, notices: { failures: [], seen: ahead } })
    expect(await categories(seen)).toEqual([])
    await Effect.runPromise(queue.started(part('media')))
    expect(await categories(seen)).toEqual(['media'])
  })
})

describe('the checkpoint of a run', () => {
  it('restores a 63-account run as paused and resumes inside the third account', async () => {
    const { file, store } = memory()
    const calls: string[] = []
    const release = Promise.withResolvers<void>()
    const run =
      (key: string): Step =>
      async ({ name }, wanted) => {
        calls.push(name + key)
        expect(await wanted()).toBe(false)
        if (calls.length === 6) {
          await release.promise
        }
      }
    const make = () =>
      open([step('posts', run('posts')), step('stories', run('stories'))], {
        linked: accounts.slice(0, 63),
        store
      })
    const first = make()
    await send(first, { action: 'autoDownload', enabled: false })
    await send(first, startParty)
    await vi.waitFor(() => expect(calls).toHaveLength(6))
    const checkpoint = file.value
    await send(first, { action: 'pause' })
    release.resolve()
    await reaches(first, 'paused')
    file.value = checkpoint
    const next = make()
    expect(await view(next)).toMatchObject({
      partyId: 'party-1',
      phase: 'paused',
      processed: 2,
      total: 63
    })
    expect(calls).toHaveLength(6)
    expect((await send(next, { action: 'resume' })).accepted).toBe(true)
    await reaches(next, 'finished')
    expect(calls.slice(4, 8)).toEqual([
      'user 2posts',
      'user 2stories',
      'user 2stories',
      'user 3posts'
    ])
    expect(calls).toHaveLength(127)
    expect(saved(file).batch).toBeNull()
  })

  it('gives a restored run a new id and refuses the one from before the restart', async () => {
    const { file, store } = memory()
    let broken = true
    const map = vi.fn(async () => {
      if (broken) {
        throw failed('Login required')
      }
    })
    const make = () => open([step('posts', map)], { store })
    const first = make()
    const before = (await send(first, startParty)).queue?.runId
    await reaches(first, 'finished')
    broken = false
    const checkpoint = file.value
    expect(checkpoint).not.toContain(before)

    // The old id is refused also when it arrives before anything else has read the checkpoint.
    const second = make()
    const answer = await send(second, { action: 'cancel', runId: before })
    expect(answer).toMatchObject({ accepted: false, queue: { partyId: 'party-1', errorCount: 1 } })
    expect(file.value).toBe(checkpoint)
    const after = answer.queue?.runId
    expect((await view(second))?.runId).toBe(after)
    expect((await send(second, { action: 'retry', runId: after })).accepted).toBe(true)
    await vi.waitFor(async () =>
      expect(await view(second)).toMatchObject({ runId: after, phase: 'finished', errorCount: 0 })
    )
  })

  it('leaves a paused run behind when the application quits during a map', async () => {
    const { store } = memory()
    let closing = false
    let hold = true
    const blocked = Promise.withResolvers<void>()
    const map = vi.fn(async () => {
      if (hold) {
        await blocked.promise
        // The mapper was stopped by the shutdown, so its answer is no result.
        throw failed('Mapper stopped')
      }
    })
    const make = () =>
      open([step('posts', map), step('stories', map)], { closing: () => closing, store })
    const first = make()
    await send(first, startParty)
    await vi.waitFor(() => expect(map).toHaveBeenCalledOnce())
    closing = true
    blocked.resolve()
    await Effect.runPromise(first.stop)
    expect((await send(first, { action: 'resume' })).accepted).toBe(false)
    closing = false
    hold = false
    const second = make()
    expect(await view(second)).toMatchObject({ phase: 'paused', processed: 0, errorCount: 0 })
    await send(second, { action: 'resume' })
    await reaches(second, 'finished')
    expect(map).toHaveBeenCalledTimes(3)
    expect((await view(second))?.errorCount).toBe(0)
  })

  it('does not hold up a quit when a mapper keeps its profile', async () => {
    const { file, store } = memory()
    const map = vi.fn(() => new Promise(() => undefined))
    const queue = open([step('posts', map)], { store })
    await send(queue, startParty)
    await vi.waitFor(() => expect(map).toHaveBeenCalledOnce())
    const since = Date.now()
    await Effect.runPromise(queue.stop)
    expect(Date.now() - since).toBeLessThan(5000)
    expect(saved(file).batch.entries).toHaveLength(1)
  })

  it('retries only failed sources after a restart and keeps the original download choice', async () => {
    const { file, store } = memory()
    const calls: string[] = []
    const run =
      (key: string): Step =>
      async (_account, wanted) => {
        calls.push(key)
        expect(await wanted()).toBe(false)
        if (calls.length === 1) {
          throw failed('private provider detail')
        }
      }
    const make = () =>
      open([step('posts', run('posts')), step('stories', run('stories'))], { store })
    const first = make()
    await send(first, { action: 'autoDownload', enabled: false })
    await send(first, startParty)
    await reaches(first, 'finished')
    expect(file.value).not.toContain('private provider detail')
    const stepId = (await view(first))?.errors[0]?.stepId
    expect(stepId).toBeDefined()
    const second = make()
    expect(await view(second)).toMatchObject({
      phase: 'finished',
      errors: [
        { code: 'failed', label: { account: 'user 0', category: 'posts' }, message: null, stepId }
      ]
    })
    await send(second, { action: 'autoDownload', enabled: true })
    expect((await send(second, { action: 'retry' })).accepted).toBe(true)
    await vi.waitFor(async () =>
      expect(await view(second)).toMatchObject({ phase: 'finished', errorCount: 0 })
    )
    expect(calls).toEqual(['posts', 'stories', 'posts'])
    expect(saved(file).batch).toBeNull()
  })

  it('keeps waiting downloads across restarts and retries them without mapping again', async () => {
    const { file, store } = memory()
    const release = Promise.withResolvers<void>()
    const map = vi.fn(async () => true)
    const attempts: unknown[][] = []
    const download: MapQueuePort['download'] = (account, key) =>
      Effect.callback((resume) => {
        attempts.push([account, key])
        if (attempts.length === 1) {
          const settled = release.promise.then(() => resume(Effect.succeed(true)))
          return Effect.promise(() => settled)
        }
        resume(attempts.length === 2 ? Effect.fail(failed('busy')) : Effect.succeed(true))
        return undefined
      })
    const make = () => open([step('chat', map)], { download, store })
    const url = 'https://onlyfans.com/fixture'
    const first = make()
    await send(first, { action: 'start', url, destination: '/fixture' })
    await vi.waitFor(() => expect(attempts).toHaveLength(1))
    expect((await view(first))?.phase).toBe('downloading')
    await send(first, { action: 'pause' })
    release.resolve()
    await reaches(first, 'paused')
    const second = make()
    expect(await view(second)).toMatchObject({ url, phase: 'paused' })
    await send(second, { action: 'resume' })
    await reaches(second, 'finished')
    expect((await view(second))?.errors).toMatchObject([
      { code: 'downloadFailed', label: { category: 'chat' }, message: 'busy' }
    ])
    const third = make()
    await send(third, { action: 'retry' })
    await vi.waitFor(async () =>
      expect(await view(third)).toMatchObject({ phase: 'finished', errorCount: 0 })
    )
    expect(attempts).toHaveLength(3)
    expect(attempts[2]).toEqual([{ url, name: url, site: null, destination: '/fixture' }, 'chat'])
    expect(map).toHaveBeenCalledOnce()
    expect(saved(file).batch).toBeNull()
  })

  it('keeps the reason of a map that is not whole when its download cannot start', async () => {
    const problems = [
      MapProblem.make({ code: 'incomplete', state: 'failed', message: null }),
      MapProblem.make({ code: 'failed', state: null, message: 'busy' })
    ]
    const queue = open([step('posts', async () => true), step('media', async () => true)], {
      download: () => Effect.suspend(() => Effect.fail(problems.shift() ?? failed('late')))
    })
    await send(queue, startParty)
    await reaches(queue, 'finished')
    expect((await view(queue))?.errors).toMatchObject([
      { code: 'incomplete', state: 'failed', message: null, label: { category: 'posts' } },
      { code: 'downloadFailed', state: null, message: 'busy', label: { category: 'media' } }
    ])
  })

  it('sets a corrupt checkpoint aside and maps nothing until it is discarded', async () => {
    const { file, store } = memory('{broken')
    const map = vi.fn(async () => undefined)
    const queue = open([step('posts', map)], { store })
    expect(await read(queue)).toMatchObject({
      autoDownload: true,
      queue: { partyId: null, url: null, phase: 'paused', problem: 'invalid' }
    })
    expect(file.aside).toBe('{broken')
    expect((await send(queue, startParty)).accepted).toBe(false)
    expect((await send(queue, { action: 'resume' })).accepted).toBe(false)
    expect((await send(queue, { action: 'cancel' })).queue).toBeNull()
    expect((await send(queue, startParty)).accepted).toBe(true)
    await reaches(queue, 'finished')
    expect(map).toHaveBeenCalledOnce()
  })

  it('keeps the download choice of a checkpoint whose run is unreadable', async () => {
    const { store } = memory('{"version":1,"autoDownload":false,"batch":{"entries":7}}')
    const status = await read(open([], { store }))
    expect(status).toMatchObject({ autoDownload: false, queue: { problem: 'invalid' } })
    // The unreadable file is out of the way now, so the choice must be in the new one.
    expect(await read(open([], { store }))).toEqual({
      autoDownload: false,
      queue: null
    })
  })

  it('leaves a checkpoint alone that cannot be read for a moment', async () => {
    const entry = { complete: false, done: [], failed: [], pending: [] }
    const value = JSON.stringify({
      version: 1,
      autoDownload: false,
      batch: {
        partyId: 'party-1',
        url: null,
        enabled: false,
        entries: [{ ...entry, account: accounts[0] }]
      }
    })
    const { file, store } = memory(value)
    file.unreadable = true
    const queue = open([], { store })
    await expect(read(queue)).rejects.toMatchObject({ code: 'unavailable' })
    await expect(send(queue, startParty)).rejects.toMatchObject({ code: 'unavailable' })
    expect(file).toMatchObject({ value, aside: null })
    file.unreadable = false
    expect(await read(queue)).toMatchObject({
      autoDownload: false,
      queue: { partyId: 'party-1', phase: 'paused', problem: null }
    })
  })

  it('stops before the next mapper when progress cannot be saved', async () => {
    const { file, store } = memory()
    file.broken = true
    const map = vi.fn(async () => undefined)
    const queue = open([step('posts', map)], { store })
    await send(queue, startParty)
    await vi.waitFor(async () =>
      expect(await view(queue)).toMatchObject({ phase: 'paused', problem: 'storageError' })
    )
    expect(map).not.toHaveBeenCalled()
    file.broken = false
    await send(queue, { action: 'resume' })
    await reaches(queue, 'finished')
    expect(await view(queue)).toMatchObject({ problem: null, errorCount: 0 })
  })
})

describe('the evidence of failed checks', () => {
  const day = 24 * 60 * 60 * 1000
  const url = 'https://x.com/quartz'
  const history = async (queue: PartyMapQueue) => (await read(queue)).history ?? []
  /** The category, stage and outcome of each attempt with its place in the incident. */
  const story = async (queue: PartyMapQueue) =>
    (await history(queue)).map(({ label, outcome: end, sequence, stage }) => [
      label.category,
      stage,
      end,
      sequence
    ])
  const failing = async (queue: PartyMapQueue) => {
    const run = await view(queue)
    return {
      runId: run?.runId,
      ids: Object.fromEntries(
        (run?.errors ?? []).map(({ label, stepId }) => [label?.category ?? '', stepId ?? ''])
      )
    }
  }
  const ends = async (queue: PartyMapQueue, errorCount = 0) =>
    vi.waitFor(async () =>
      expect(await view(queue)).toMatchObject({ phase: 'finished', errorCount })
    )
  const files = () => ({ store: memory(), log: memory() })
  type Files = ReturnType<typeof files>
  const on = ({ log, store }: Files) => ({ attempts: log.store, store: store.store })
  const problem = (code: MapProblem['code'], state: string | null, message: string | null) =>
    MapProblem.make({ code, state, message })

  it('keeps the cause, the time and the ids of a failure across a restart', async () => {
    const disk = files()
    const linked = [{ ...accounts[0], accountId: 'account-1' }]
    const answers: (MapProblem | undefined)[] = [
      problem('incomplete', 'partial', 'RateLimited: retry https://site.test/?sig=abc'),
      problem('incomplete', 'partial', 'HTTP Error 429'),
      undefined
    ]
    const make = () =>
      open(
        [
          step('posts', async () => {
            const answer = answers.shift()
            if (answer) {
              throw answer
            }
          })
        ],
        { ...on(disk), linked }
      )
    const first = make()
    const since = Date.now()
    await send(first, startParty)
    await ends(first, 1)
    const [failure] = await history(first)
    expect(failure).toEqual({
      incidentId: expect.any(String),
      attemptId: expect.any(String),
      stepId: (await view(first))?.errors[0]?.stepId,
      sequence: 1,
      at: expect.any(Number),
      partyId: 'party-1',
      accountId: 'account-1',
      label: { account: 'user 0', category: 'posts', labelKey: 'label.posts', site: 'instagram' },
      stage: 'map',
      code: 'rateLimited',
      state: 'partial',
      message: 'The site limited requests.',
      outcome: 'failed',
      saved: 'partial'
    })
    expect(failure.at).toBeGreaterThanOrEqual(since)

    const second = make()
    expect(await history(second)).toEqual([failure])
    expect((await view(second))?.errors).toMatchObject([
      { code: 'rateLimited', message: 'The site limited requests.', stepId: failure.stepId }
    ])
    await send(second, { action: 'retry' })
    await vi.waitFor(async () => expect(await history(second)).toHaveLength(2))
    await ends(second, 1)
    const third = make()
    await send(third, { action: 'retry' })
    await ends(third)
    const all = await history(third)
    expect(all.map(({ outcome: end, sequence }) => [end, sequence])).toEqual([
      ['failed', 1],
      ['failed', 2],
      ['succeeded', 3]
    ])
    expect(new Set(all.map(({ incidentId, stepId }) => incidentId + stepId)).size).toBe(1)
    expect(new Set(all.map(({ attemptId }) => attemptId)).size).toBe(3)
    expect(all[2]).toMatchObject({ code: 'rateLimited', message: null, state: null, saved: 'map' })
    // Nothing is left to recover, and the log is still there.
    expect(saved(disk.store.file).batch).toBeNull()
    expect(await history(make())).toEqual(all)
  })

  it('gives an old failure without a cause an id that survives restarts', async () => {
    const disk = files()
    const label = {
      account: 'user 0',
      site: 'instagram',
      category: 'posts',
      labelKey: 'label.posts'
    }
    disk.store.file.value = JSON.stringify({
      version: 1,
      autoDownload: null,
      batch: {
        partyId: 'party-1',
        url: null,
        enabled: true,
        entries: [
          {
            account: accounts[0],
            complete: true,
            done: ['reels'],
            failed: [{ key: 'posts', label }],
            pending: []
          }
        ]
      }
    })
    const map = vi.fn(async () => undefined)
    const make = () => open([step('posts', map)], on(disk))
    const before = await failing(make())
    const queue = make()
    expect((await view(queue))?.errors).toMatchObject([{ code: 'previousFailure', message: null }])
    const { ids, runId } = await failing(queue)
    expect(ids).toEqual(before.ids)
    // Nobody knows when it failed, so the log does not say so either.
    expect(await history(queue)).toEqual([])
    await send(queue, { action: 'retry', runId, stepIds: [ids.posts] })
    await ends(queue)
    expect(await history(queue)).toMatchObject([
      { code: 'previousFailure', outcome: 'succeeded', stepId: ids.posts }
    ])
  })

  it('retains a legacy download without history while automatic downloads are off', async () => {
    const disk = files()
    const step = {
      key: 'posts',
      label: { account: 'user 0', site: 'instagram', category: 'posts', labelKey: 'label.posts' }
    }
    disk.store.file.value = JSON.stringify({
      version: 1,
      autoDownload: false,
      batch: {
        partyId: 'party-1',
        url: null,
        enabled: true,
        entries: [
          { account: accounts[0], complete: true, done: ['posts'], failed: [step], pending: [step] }
        ]
      }
    })
    const download = vi.fn(() => Effect.succeed(true))
    const queue = open([], { ...on(disk), download })
    const { runId, ids } = await failing(queue)
    expect((await view(queue))?.errors).toMatchObject([
      { downloadOnly: true, code: 'previousFailure' }
    ])
    const selected = { action: 'retry', runId, stepIds: [ids.posts] } as const
    expect((await send(queue, selected)).accepted).toBe(false)
    expect((await send(queue, { action: 'retry' })).accepted).toBe(false)
    expect((await failing(queue)).ids).toEqual(ids)
    expect(await history(queue)).toEqual([])
    expect(download).not.toHaveBeenCalled()
    await send(queue, { action: 'autoDownload', enabled: true })
    expect((await send(queue, selected)).accepted).toBe(true)
    await ends(queue)
    expect(download).toHaveBeenCalledOnce()
    expect(await history(queue)).toMatchObject([{ stage: 'download', outcome: 'succeeded' }])
  })

  it('keeps no text of a site, no address and no unknown state', async () => {
    const disk = files()
    const secrets = [
      'secret-handle',
      'https://cdn.test/a.mp4?Signature=signed-part',
      'Cookie: sessionid=cookie-part',
      'Authorization: Bearer bearer-part',
      '/home/private-folder/file.mp4',
      'HTTP Error 429 for @secret-handle at https://user:pass-part@x.com/secret-handle',
      `ENOSPC ${'long-part '.repeat(500)}`
    ]
    const queue = open(
      secrets.map((text, index) =>
        step(`part${index}`, () =>
          Promise.reject(problem('incomplete', index === 0 ? 'secret-handle' : 'error', text))
        )
      ),
      on(disk)
    )
    const address = `${url}?token=token-part#hash-part`
    await send(queue, { action: 'start', url: address })
    await ends(queue, secrets.length)
    const all = await history(queue)
    expect(all.map(({ message, omitted }) => [message, omitted ?? false])).toEqual([
      ...Array.from({ length: 5 }, () => [null, true]),
      ['The site limited requests.', false],
      ['The drive has no free space.', false]
    ])
    expect(all[0]).toMatchObject({ state: null, label: { account: url }, partyId: null })
    const texts = [JSON.stringify(all), disk.log.file.value ?? '']
    for (const text of texts) {
      expect(text).not.toMatch(/secret-handle|-part|private-folder|Signature|sessionid/)
    }
    // The checkpoint needs the address to go on, but not what the site said.
    expect(disk.store.file.value).not.toMatch(
      /secret-handle|signed-part|cookie-part|private-folder/
    )
  })

  it('retries only the chosen step and leaves the others failed across a restart', async () => {
    const disk = files()
    let broken = true
    const calls: string[] = []
    const make = () =>
      open(
        ['posts', 'reels', 'stories'].map((key) =>
          step(key, async ({ name }) => {
            calls.push(`${name} ${key}`)
            if (broken && key !== 'stories') {
              throw failed('Offline')
            }
          })
        ),
        { ...on(disk), linked: accounts.slice(0, 2) }
      )
    const first = make()
    await send(first, startParty)
    await ends(first, 4)
    expect(await send(first, { ...startParty, replaceRunId: null })).toMatchObject({
      accepted: false
    })
    expect(await send(first, { ...startParty, replaceRunId: 'stale' })).toMatchObject({
      accepted: false
    })
    broken = false
    calls.length = 0
    const errors = (await view(first))?.errors ?? []
    const chosen = errors.find(
      ({ label }) => label?.account === 'user 1' && label.category === 'reels'
    )
    const runId = (await view(first))?.runId
    const answer = await send(first, {
      action: 'retry',
      runId,
      stepIds: [chosen?.stepId ?? '']
    })
    expect(answer).toMatchObject({ accepted: true, queue: { errorCount: 4 } })
    await ends(first, 3)
    expect(calls).toEqual(['user 1 reels'])

    const second = make()
    expect(await view(second)).toMatchObject({ phase: 'finished', errorCount: 3 })
    expect((await view(second))?.errors.map(({ stepId }) => stepId)).toEqual(
      errors.filter((error) => error !== chosen).map(({ stepId }) => stepId)
    )
    await send(second, { action: 'retry' })
    await ends(second)
    expect(calls.slice(1)).toEqual(['user 0 posts', 'user 0 reels', 'user 1 posts'])
  })

  it('refuses a choice that is out of date, incomplete or made during other work', async () => {
    const release = Promise.withResolvers<void>()
    const map = vi.fn(() => Promise.reject(failed('Offline')))
    const queue = open([step('posts', map), step('reels', map)], {
      linked: accounts.slice(0, 2)
    })
    await send(queue, startParty)
    await ends(queue, 4)
    const { ids, runId } = await failing(queue)
    const before = await view(queue)
    for (const change of [
      { runId, stepIds: [] },
      { runId, stepIds: [ids.posts, 'gone'] },
      { runId: 'earlier', stepIds: [ids.posts] },
      { stepIds: [ids.posts] }
    ]) {
      expect((await send(queue, { action: 'retry', ...change })).accepted).toBe(false)
    }
    expect(await view(queue)).toEqual(before)
    expect(map).toHaveBeenCalledTimes(4)

    // A paused run has more to do than the chosen step.
    const other = open([step('posts', map), step('reels', () => release.promise)])
    await send(other, startParty)
    await vi.waitFor(async () => {
      expect((await view(other))?.current?.category).toBe('reels')
    })
    await send(other, { action: 'pause' })
    release.resolve()
    await reaches(other, 'paused')
    const paused = await failing(other)
    const choice = { runId: paused.runId, stepIds: [paused.ids.posts] }
    expect((await send(other, { action: 'retry', ...choice })).accepted).toBe(false)
    await send(other, { action: 'resume' })
    await ends(other, 1)
    expect((await send(other, { action: 'retry', ...choice })).accepted).toBe(true)
  })

  it('goes on with a chosen step that was paused, also after a restart', async () => {
    const disk = files()
    const release = Promise.withResolvers<void>()
    let phase: 'broken' | 'held' | 'works' = 'broken'
    const calls: string[] = []
    const make = () =>
      open(
        ['posts', 'reels'].map((key) =>
          step(key, async () => {
            calls.push(key)
            if (phase === 'broken') {
              throw failed('Offline')
            }
            if (phase === 'held') {
              await release.promise
            }
          })
        ),
        on(disk)
      )
    const first = make()
    await send(first, startParty)
    await ends(first, 2)
    const { ids, runId } = await failing(first)
    phase = 'held'
    await send(first, { action: 'retry', runId, stepIds: [ids.reels] })
    await vi.waitFor(() => expect(calls).toHaveLength(3))
    const checkpoint = disk.store.file.value
    await send(first, { action: 'pause' })
    release.resolve()
    await reaches(first, 'paused')
    disk.store.file.value = checkpoint
    phase = 'works'
    const second = make()
    expect(await view(second)).toMatchObject({ phase: 'paused', errorCount: 2 })
    expect((await failing(second)).ids).toEqual(ids)
    expect(calls).toHaveLength(3)
    await send(second, { action: 'resume' })
    await ends(second, 1)
    expect(calls.slice(2)).toEqual(['reels', 'reels'])
    expect((await failing(second)).ids).toEqual({ posts: ids.posts })
    expect((await history(second)).at(-1)).toMatchObject({
      outcome: 'succeeded',
      stepId: ids.reels
    })
  })

  it('uses the map again when only its download failed, and tells both incidents apart', async () => {
    const answers = [
      problem('failed', null, 'Offline'),
      problem('downloadFailed', null, 'ENOENT /home/private')
    ]
    const map = vi.fn(async () => {
      throw answers.shift() ?? failed('Mapped again')
    })
    const download = vi.fn(() => Effect.succeed(true))
    const queue = open([step('posts', map)], { download })
    await send(queue, startParty)
    await ends(queue, 1)
    await send(queue, { action: 'retry' })
    await vi.waitFor(async () => expect(await history(queue)).toHaveLength(3))
    await ends(queue, 1)
    expect(download).not.toHaveBeenCalled()
    await send(queue, { action: 'retry' })
    await ends(queue)
    expect(map).toHaveBeenCalledTimes(2)
    expect(download).toHaveBeenCalledOnce()
    expect(await story(queue)).toEqual([
      ['posts', 'map', 'failed', 1],
      ['posts', 'map', 'succeeded', 2],
      ['posts', 'download', 'failed', 1],
      ['posts', 'download', 'succeeded', 2]
    ])
    const all = await history(queue)
    expect(all[1].incidentId).toBe(all[0].incidentId)
    expect(all[2].incidentId).not.toBe(all[0].incidentId)
    expect(new Set(all.map(({ stepId }) => stepId)).size).toBe(1)
    expect(all[2]).toMatchObject({ message: 'A file or folder is missing.', saved: 'map' })
  })

  it('keeps an account that failed apart from its failed categories', async () => {
    let whole = false
    const calls: string[] = []
    const source = (key: string, broken: () => boolean): MapSource => ({
      category: key,
      key,
      labelKey: `label.${key}`,
      map: () =>
        Effect.suspend(() => {
          calls.push(key)
          return broken() ? Effect.fail(failed('Offline')) : Effect.succeed('started' as const)
        })
    })
    let postsBroken = true
    const sources = () =>
      Stream.concat(
        Stream.succeed(source('posts', () => postsBroken)),
        Stream.suspend(() =>
          whole
            ? Stream.succeed(source('chat', () => false))
            : Stream.fail(problem('chatMissing', null, null))
        )
      )
    const queue = open([], { sources })
    await send(queue, startParty)
    await ends(queue, 2)
    const { ids, runId } = await failing(queue)
    postsBroken = false
    await send(queue, { action: 'retry', runId, stepIds: [ids.posts] })
    await ends(queue, 1)
    expect((await view(queue))?.errors).toMatchObject([{ code: 'chatMissing', stepId: ids[''] }])
    whole = true
    await send(queue, { action: 'retry', runId, stepIds: [ids['']] })
    await ends(queue)
    expect(calls).toEqual(['posts', 'posts', 'chat'])
    expect((await history(queue)).at(-1)).toMatchObject({
      code: 'chatMissing',
      outcome: 'succeeded',
      stepId: ids['']
    })
  })

  it('keeps a step failed when the account no longer offers it', async () => {
    let offered = true
    const sources = () =>
      offered
        ? Stream.succeed<MapSource>({
            category: 'posts',
            key: 'posts',
            labelKey: 'label.posts',
            map: () => Effect.fail(problem('authRequired', null, null))
          })
        : Stream.empty
    const queue = open([], { sources })
    await send(queue, startParty)
    await ends(queue, 1)
    const { ids } = await failing(queue)
    offered = false
    await send(queue, { action: 'retry' })
    await vi.waitFor(async () => expect((await failing(queue)).ids).toEqual(ids))
    await ends(queue, 1)
    expect((await view(queue))?.errors[0]?.code).toBe('authRequired')
    expect(await history(queue)).toHaveLength(1)
  })

  it('records recovery that was discarded, replaced by a new run or lost with the account', async () => {
    let live = true
    const queue = open([step('posts', () => Promise.reject(failed('Offline')))], {
      canMap: () => Effect.succeed(live)
    })
    const discarded = async () =>
      (await history(queue)).filter(({ outcome: end }) => end === 'discarded').length
    await send(queue, startParty)
    await ends(queue, 1)
    await send(queue, startParty)
    expect(await discarded()).toBe(1)
    await ends(queue, 1)
    await send(queue, { action: 'cancel' })
    expect(await discarded()).toBe(2)
    expect(await view(queue)).toBeNull()
    await send(queue, startParty)
    await ends(queue, 1)
    live = false
    await send(queue, { action: 'retry' })
    await ends(queue)
    expect(await discarded()).toBe(3)
    expect(await history(queue)).toHaveLength(6)
  })

  it('keeps why the accounts could not be read, and that they were read later', async () => {
    const disk = files()
    let broken = true
    const make = () =>
      open([step('posts', async () => undefined)], {
        ...on(disk),
        accounts: () =>
          broken ? Effect.fail(problem('failed', 'recovery', null)) : Effect.succeed([])
      })
    const first = make()
    await send(first, startParty)
    await reaches(first, 'paused')
    const second = make()
    expect((await view(second))?.errors).toEqual([
      {
        id: 0,
        stepId: expect.any(String),
        label: null,
        code: 'failed',
        state: 'recovery',
        message: null
      }
    ])
    broken = false
    await send(second, { action: 'resume' })
    await ends(second)
    expect(await story(second)).toEqual([
      [null, 'accounts', 'failed', 1],
      [null, 'accounts', 'succeeded', 2]
    ])
  })

  it('drops the oldest attempts by age and size, and never what can be retried', async () => {
    const disk = files()
    let broken = true
    const make = () =>
      open(
        ['posts', 'reels', 'stories'].map((key) =>
          step(key, () => (broken ? Promise.reject(failed('Offline')) : Promise.resolve()))
        ),
        { ...on(disk), linked: accounts.slice(0, 200) }
      )
    const first = make()
    await send(first, startParty)
    await endsLarge(first)
    const kept = await history(first)
    expect((await view(first))?.errors).toHaveLength(600)
    expect(kept.length).toBeGreaterThan(100)
    expect(kept.length).toBeLessThanOrEqual(500)
    expect(disk.log.file.value?.length).toBeLessThan(300 * 1024)
    expect(kept.at(-1)?.label).toMatchObject({ account: 'user 199', category: 'stories' })

    const { attempts } = saved(disk.log.file)
    disk.log.file.value = JSON.stringify({
      version: 1,
      attempts: attempts.map((entry: object, index: number) => ({
        ...entry,
        at: Date.now() - (index === 0 ? 29 : 31) * day
      }))
    })
    const second = make()
    expect(await history(second)).toHaveLength(1)
    expect(saved(disk.log.file).attempts).toHaveLength(1)
    expect(await view(second)).toMatchObject({ phase: 'finished', errorCount: 600 })
    broken = false
    const { runId, errors = [] } = (await view(second)) ?? {}
    await send(second, { action: 'retry', runId, stepIds: [errors[0]?.stepId ?? ''] })
    await ends(second, 599)
  }, 60_000)

  it('works without its log and does not overwrite one that cannot be read for a moment', async () => {
    const disk = files()
    const map = vi.fn(() => Promise.reject(failed('Offline')))
    const make = () => open([step('posts', map)], on(disk))
    const first = make()
    await send(first, startParty)
    await ends(first, 1)
    disk.log.file.unreadable = true
    const before = disk.log.file.value
    const second = make()
    await send(second, { action: 'retry' })
    await vi.waitFor(async () => expect(await history(second)).toHaveLength(1))
    await ends(second, 1)
    expect(disk.log.file.value).toBe(before)
    disk.log.file.unreadable = false
    expect(await story(second)).toEqual([
      ['posts', 'map', 'failed', 1],
      ['posts', 'map', 'failed', 2]
    ])
    expect(saved(disk.log.file).attempts).toHaveLength(2)

    disk.log.file.value = '{broken'
    const third = make()
    expect(await history(third)).toEqual([])
    expect(disk.log.file.aside).toBe('{broken')
    expect(await view(third)).toMatchObject({ phase: 'finished', errorCount: 1, problem: null })
    disk.log.file.broken = true
    await send(third, { action: 'retry' })
    await vi.waitFor(async () => expect(await history(third)).toHaveLength(1))
    await ends(third, 1)
  })
})

describe('the hand-over from the window', () => {
  const batch = JSON.stringify({
    version: 1,
    scope: 'party:party-1',
    enabled: true,
    entries: [
      {
        account: { url: accounts[0].url, label: 'user · 0 · Instagram' },
        complete: false,
        done: ['posts'],
        failed: [{ key: 'reels', label: 'user · 0 · Instagram · Reels' }],
        pending: []
      }
    ]
  })

  it('accepts the saved run once and continues it', async () => {
    const { store } = memory()
    const calls: string[] = []
    const run = (key: string) => step(key, async () => calls.push(key))
    const queue = open([run('posts'), run('reels'), run('stories')], { store })
    const answers = await Promise.all([
      send(queue, { action: 'import', batch, autoDownload: false }),
      send(queue, { action: 'import', batch, autoDownload: true })
    ])
    expect(answers.map(({ accepted }) => accepted)).toEqual([true, false])
    expect(answers[1]).toMatchObject({
      autoDownload: false,
      queue: {
        partyId: 'party-1',
        phase: 'paused',
        errors: [
          {
            code: 'previousFailure',
            label: { account: 'user · 0', site: 'instagram', category: 'reels' }
          }
        ]
      }
    })
    const restarted = open([run('posts'), run('reels'), run('stories')], { store })
    expect((await send(restarted, { action: 'import', batch })).accepted).toBe(false)
    await send(restarted, { action: 'resume' })
    await reaches(restarted, 'finished')
    expect(calls).toEqual(['stories'])
  })

  it('takes the download choice also when an agent has already started a run', async () => {
    const { file, store } = memory()
    const release = Promise.withResolvers<void>()
    const download = vi.fn(() => Effect.succeed(true))
    const map = vi.fn(async () => {
      await release.promise
      return true
    })
    const queue = open([step('posts', map)], { download, store })
    await send(queue, { action: 'start', partyId: 'party-2' })
    await vi.waitFor(() => expect(map).toHaveBeenCalledOnce())
    file.broken = true
    await expect(
      send(queue, { action: 'import', batch, autoDownload: false })
    ).rejects.toMatchObject({ code: 'unavailable' })
    expect(await read(queue)).toMatchObject({
      autoDownload: true,
      queue: { partyId: 'party-2', phase: 'mapping' }
    })
    file.broken = false
    expect(await send(queue, { action: 'import', batch, autoDownload: false })).toMatchObject({
      accepted: true,
      autoDownload: false,
      queue: { partyId: 'party-2', phase: 'mapping' }
    })
    release.resolve()
    await reaches(queue, 'finished')
    expect(download).not.toHaveBeenCalled()
    expect(saved(file)).toMatchObject({ autoDownload: false, batch: null })
  })

  it('takes the saved run beside a choice that was made first', async () => {
    const queue = open([])
    await send(queue, { action: 'autoDownload', enabled: false })
    expect(await send(queue, { action: 'import', batch, autoDownload: true })).toMatchObject({
      accepted: true,
      autoDownload: false,
      queue: { partyId: 'party-1', phase: 'paused' }
    })
  })

  it('leaves the run with the window when it cannot be saved, and reports an unreadable one', async () => {
    const { file, store } = memory()
    file.broken = true
    const queue = open([], { store })
    await expect(send(queue, { action: 'import', batch })).rejects.toMatchObject({
      code: 'unavailable'
    })
    expect(await view(queue)).toBeNull()
    file.broken = false
    expect(await send(queue, { action: 'import', batch: '{broken' })).toMatchObject({
      accepted: true,
      queue: { phase: 'paused', problem: 'invalid' }
    })
  })

  it('does not blame an earlier run of an agent for an unreadable one of the window', async () => {
    const queue = open([step('posts', async () => undefined)])
    await send(queue, { action: 'start', partyId: 'party-2' })
    await reaches(queue, 'finished')
    const earlier = (await view(queue))?.runId
    const { queue: unreadable } = await send(queue, { action: 'import', batch: '{broken' })
    expect(unreadable).toMatchObject({
      partyId: null,
      phase: 'paused',
      problem: 'invalid',
      total: 0
    })
    expect((await send(queue, { action: 'cancel', runId: earlier })).accepted).toBe(false)
    expect((await send(queue, { action: 'cancel', runId: unreadable?.runId })).queue).toBeNull()
  })
})

describe('the sites of the queue', () => {
  const folders: string[] = []
  const engine = {
    cancelMappingJob: vi.fn(),
    downloadFanslyProfile: vi.fn(),
    downloadOnlyFansProfile: vi.fn(),
    downloadSocialProfileItems: vi.fn(),
    fanslyProfileCommand: vi.fn(),
    getActiveDownloads: vi.fn(),
    getSocialProfile: vi.fn(),
    inspectInstagramProfile: vi.fn(),
    listMappingJobs: vi.fn(),
    mapSocialProfile: vi.fn(),
    onlyFansProfileCommand: vi.fn(),
    startInstagramProfileDownload: vi.fn()
  }
  const history = vi.fn((): { url: string; status: string }[] => [])
  const openDesktop = async (canMap: MapQueuePort['canMap'] = () => Effect.succeed(true)) => {
    const folder = await mkdtemp(join(tmpdir(), 'vidbee-map-queue-'))
    folders.push(folder)
    const file = join(folder, 'map-queue.json')
    const queue = makePartyMapQueue(
      makeMapQueuePort({
        canMap,
        accounts: () => Effect.succeed([]),
        closing: () => false,
        engine: engine as unknown as MapEngine,
        file,
        history,
        pollMs: 5
      })
    )
    return { file, folder, queue }
  }
  afterEach(async () => {
    for (const mock of Object.values(engine)) {
      mock.mockReset()
    }
    history.mockReset().mockReturnValue([])
    for (const folder of folders.splice(0)) {
      await rm(folder, { recursive: true, force: true })
    }
  })

  it('maps every Instagram category and downloads successful categories only', async () => {
    engine.inspectInstagramProfile.mockImplementation(async (_url, [category]) => ({
      categories: [
        {
          category,
          state: category === 'stories' ? 'auth-required' : 'ready',
          errorCode: category === 'stories' ? 'auth-required' : undefined,
          mappedAt: Date.now(),
          items: [{ id: '1' }]
        }
      ],
      inspectionId: category
    }))
    engine.startInstagramProfileDownload.mockResolvedValue({ tasks: [] })
    const url = 'https://www.instagram.com/sample/'
    const { file, folder, queue } = await openDesktop()
    await send(queue, { action: 'start', url, destination: '/sample' })
    await reaches(queue, 'finished')
    expect(engine.inspectInstagramProfile.mock.calls).toEqual(
      ['highlights', 'posts', 'reels', 'tagged', 'stories'].map((category) => [url, [category]])
    )
    expect(engine.startInstagramProfileDownload).toHaveBeenCalledTimes(4)
    expect(engine.startInstagramProfileDownload).toHaveBeenCalledWith({
      categories: ['posts'],
      customDownloadPath: '/sample',
      newOnly: true,
      inspectionId: 'posts'
    })
    expect((await view(queue))?.errors).toMatchObject([
      {
        code: 'authRequired',
        label: { category: 'stories', labelKey: 'instagramProfile.categories.stories' }
      }
    ])
    expect(await downloadsOf(queue)).toEqual(
      ['highlights', 'posts', 'reels', 'tagged'].map((category) => [url, category, null])
    )
    // The failed category stays in the checkpoint file, and no temporary file is left.
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ version: 1, batch: { url } })
    expect((await readdir(folder)).sort()).toEqual(['map-queue.history.json', 'map-queue.json'])
  })

  it('names what Instagram answered by its code and never as a message', async () => {
    const codes: Record<string, string | undefined> = {
      highlights: 'network',
      posts: 'binary-missing',
      reels: 'not-found',
      tagged: undefined
    }
    engine.inspectInstagramProfile.mockImplementation(async (_url, [category]) => ({
      // The answer holds no stories at all.
      categories: Object.entries(codes)
        .filter(([name]) => name === category)
        .map(([, errorCode]) => ({ category, state: 'unavailable', errorCode })),
      inspectionId: category
    }))
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url: 'https://www.instagram.com/sample/' })
    await reaches(queue, 'finished')
    expect(
      (await view(queue))?.errors.map(({ code, state, message }) => [code, state, message])
    ).toEqual([
      ['incomplete', 'network', null],
      ['incomplete', 'binary-missing', null],
      ['incomplete', 'not-found', null],
      ['incomplete', 'unavailable', null],
      ['incomplete', null, null]
    ])
  })

  it('queues nothing after an Instagram map while automatic downloads are off', async () => {
    engine.inspectInstagramProfile.mockImplementation(async (_url, [category]) => ({
      categories: [{ category, state: 'ready', mappedAt: Date.now(), items: [{ id: '1' }] }],
      inspectionId: category
    }))
    const { queue } = await openDesktop()
    await send(queue, { action: 'autoDownload', enabled: false })
    await send(queue, { action: 'start', url: 'https://www.instagram.com/sample/' })
    await reaches(queue, 'finished')
    expect(engine.inspectInstagramProfile).toHaveBeenCalledTimes(5)
    expect(engine.startInstagramProfileDownload).not.toHaveBeenCalled()
    expect(await downloadsOf(queue)).toEqual([])
  })

  it('counts an Instagram map without new posts as done, but not one from before the run', async () => {
    const url = 'https://www.instagram.com/sample/'
    engine.inspectInstagramProfile.mockImplementation(async (_url, [category]) => ({
      categories: [
        {
          category,
          state: 'ready',
          mappedAt: category === 'posts' ? 1 : Date.now(),
          items: [{ id: '1', downloaded: category !== 'posts' }]
        }
      ],
      inspectionId: category
    }))
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url })
    await reaches(queue, 'finished')
    expect(engine.startInstagramProfileDownload).not.toHaveBeenCalled()
    expect(await downloadsOf(queue)).toEqual(
      ['highlights', 'reels', 'tagged', 'stories'].map((category) => [url, category, null])
    )
  })

  it('cancels an admitted Instagram job by ID and dispatches no further categories', async () => {
    const url = 'https://www.instagram.com/stop_me/'
    const request = Promise.withResolvers<unknown>()
    engine.inspectInstagramProfile.mockReturnValue(request.promise)
    engine.listMappingJobs.mockReturnValue([
      { id: 'instagram-cancel', mapper: 'instagram', profileUrl: url, category: 'highlights' }
    ])
    engine.cancelMappingJob.mockImplementation(async () => {
      request.resolve({ categories: [{ category: 'highlights', state: 'cancelled' }] })
      return true
    })
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url })
    await vi.waitFor(() => expect(engine.inspectInstagramProfile).toHaveBeenCalledOnce())
    await send(queue, { action: 'cancel' })
    await reaches(queue, 'cancelled')
    expect(engine.cancelMappingJob).toHaveBeenCalledWith('instagram-cancel')
    expect(engine.inspectInstagramProfile).toHaveBeenCalledOnce()
    expect(engine.startInstagramProfileDownload).not.toHaveBeenCalled()
  })

  it('waits for a queued social category and cancels the actual mapper job', async () => {
    const url = 'https://x.com/sample'
    engine.mapSocialProfile.mockImplementation((_url, category) => {
      engine.listMappingJobs.mockReturnValue([
        { id: 'queued-source', mapper: 'social', profileUrl: url, category }
      ])
      return { profileUrl: url }
    })
    engine.cancelMappingJob.mockImplementation(async () => {
      engine.listMappingJobs.mockReturnValue([])
      return true
    })
    engine.getSocialProfile.mockReturnValue({ profileUrl: url, categories: {} })
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url })
    await vi.waitFor(() => expect(engine.listMappingJobs).toHaveBeenCalled())
    await send(queue, { action: 'cancel' })
    await reaches(queue, 'cancelled')
    expect(engine.cancelMappingJob).toHaveBeenCalledWith('queued-source')
    expect(engine.mapSocialProfile).toHaveBeenCalledOnce()
  })

  it('downloads the new posts of a social map and skips what the download list holds', async () => {
    const url = 'https://x.com/sample'
    const item = (id: string) => ({ id, url: `${url}/status/${id}`, downloaded: false })
    engine.listMappingJobs.mockReturnValue([])
    engine.mapSocialProfile.mockReturnValue({ profileUrl: url })
    engine.getSocialProfile.mockImplementation(() => {
      const category = engine.mapSocialProfile.mock.lastCall?.[1]
      const items = category === 'media' ? ['1', '2', '3', '4'].map(item) : []
      return { profileUrl: url, categories: { [category]: { state: 'complete', items } } }
    })
    history.mockReturnValue([
      { url: item('1').url, status: 'completed' },
      { url: item('2').url, status: 'error' }
    ])
    engine.getActiveDownloads.mockReturnValue([{ url: item('3').url, status: 'pending' }])
    engine.downloadSocialProfileItems.mockResolvedValue({ count: 2 })
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url, destination: '/sample' })
    await reaches(queue, 'finished')
    expect((await view(queue))?.errors).toEqual([])
    expect(engine.downloadSocialProfileItems).toHaveBeenCalledExactlyOnceWith(
      url,
      'media',
      ['2', '4'],
      '/sample'
    )
    const done = await downloadsOf(queue)
    expect(done).toContainEqual([url, 'media', null])
    expect(done.length).toBeGreaterThan(1)

    await send(queue, { action: 'autoDownload', enabled: false })
    const { downloads = [] } = await read(queue, 0)
    await send(queue, { action: 'start', url })
    await reaches(queue, 'finished')
    // Only the parts without anything to download are done while downloads are off.
    const later = await downloadsOf(queue, downloads.at(-1)?.at)
    expect(later).toHaveLength(done.length - 1)
    expect(later).not.toContainEqual([url, 'media', null])
  })

  it('tells a download that did not start apart from a map that failed', async () => {
    const url = 'https://x.com/sample'
    const item = { id: '1', url: `${url}/status/1`, downloaded: false }
    engine.listMappingJobs.mockReturnValue([])
    engine.mapSocialProfile.mockReturnValue({ profileUrl: url })
    engine.getSocialProfile.mockImplementation(() => {
      const category = engine.mapSocialProfile.mock.lastCall?.[1]
      const state = category === 'media' ? 'complete' : 'partial'
      return { profileUrl: url, categories: { [category]: { state, items: [item] } } }
    })
    engine.getActiveDownloads.mockReturnValue([])
    engine.downloadSocialProfileItems.mockRejectedValue(new Error('The folder is gone'))
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url })
    await reaches(queue, 'finished')
    const errors = (await view(queue))?.errors ?? []
    const media = errors.filter(({ label }) => label?.category === 'media')
    expect(media).toMatchObject([{ code: 'downloadFailed', message: 'The folder is gone' }])
    const others = errors.filter((error) => !media.includes(error))
    expect(others.length).toBeGreaterThan(0)
    expect(others.every(({ code }) => code === 'incomplete')).toBe(true)
    expect(await downloadsOf(queue)).toEqual([[url, 'media', 'The folder is gone']])
  })

  it.each(['instagram', 'x'])('starts failed %s downloads from the saved map', async (site) => {
    const url = site === 'x' ? 'https://x.com/sample' : 'https://www.instagram.com/sample/'
    const item = { id: '1', url: `${url}/status/1`, downloaded: false }
    engine.listMappingJobs.mockReturnValue([])
    engine.getActiveDownloads.mockReturnValue([])
    engine.mapSocialProfile.mockReturnValue({ profileUrl: url })
    let lost = false
    engine.getSocialProfile.mockImplementation(() => {
      const state = lost ? 'unscanned' : 'complete'
      lost = false
      return { profileUrl: url, categories: { media: { state, items: [item] } } }
    })
    engine.inspectInstagramProfile.mockImplementation(async (_url, scanned: string[]) => {
      const gone = lost && scanned.length === 0
      lost = false
      return {
        inspectionId: 'saved',
        categories: ['highlights', 'posts', 'reels', 'tagged', 'stories'].map((category) => ({
          category,
          state: gone ? 'unscanned' : category === 'posts' ? 'ready' : 'empty',
          mappedAt: Date.now(),
          items: category === 'posts' ? [item] : []
        }))
      }
    })
    const start =
      site === 'x' ? engine.downloadSocialProfileItems : engine.startInstagramProfileDownload
    start
      .mockRejectedValueOnce(new Error('The folder is gone'))
      .mockRejectedValueOnce(new Error('The folder is gone'))
      .mockResolvedValue({})
    const maps = () =>
      engine.mapSocialProfile.mock.calls.length +
      engine.inspectInstagramProfile.mock.calls.filter(([, scanned]) => scanned.length > 0).length
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url })
    await reaches(queue, 'finished')
    const failure = (await view(queue))?.errors.find(({ code }) => code === 'downloadFailed')
    const runId = (await view(queue))?.runId
    const before = maps()
    const again = async (starts: number) => {
      const stepIds = [failure?.stepId ?? '']
      expect((await send(queue, { action: 'retry', runId, stepIds })).accepted).toBe(true)
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(starts))
      await reaches(queue, 'finished')
    }
    await again(2)
    expect(maps()).toBe(before)
    // Without the saved map the category is mapped once more.
    lost = true
    await again(3)
    expect(maps()).toBe(before + 1)
    expect((await view(queue))?.errors.some(({ code }) => code === 'downloadFailed')).toBe(false)
  })

  it.each([false, true])(
    'checks a creator discovered from a chat (initially live %s)',
    async (initiallyLive) => {
      let live = initiallyLive
      const url = 'https://onlyfans.com/my/chats/chat/123'
      const creator = 'https://onlyfans.com/sample'
      const mapped: string[] = []
      engine.onlyFansProfileCommand.mockImplementation(async (input: OnlyFansCommand) => {
        if (input.action === 'map') {
          mapped.push(input.url)
          if (input.url === creator) {
            live = false
          }
        }
        return {
          state: 'complete',
          creatorUsername: input.action === 'map' ? 'sample' : undefined,
          items: [{ id: '1', state: 'available' }]
        }
      })
      engine.downloadOnlyFansProfile.mockResolvedValue({ count: 1 })
      const { queue } = await openDesktop((_party, profile) =>
        Effect.succeed(profile !== creator || live)
      )
      await send(queue, { action: 'start', url })
      await reaches(queue, 'finished')
      expect(mapped).toContain(url)
      expect(mapped.includes(creator)).toBe(initiallyLive)
      expect(
        engine.downloadOnlyFansProfile.mock.calls.some(([input]) => input.url === creator)
      ).toBe(false)
      expect((await view(queue))?.errors).toEqual([])
    }
  )

  it('names the creator when Posts fails in a check started from a chat', async () => {
    const url = 'https://onlyfans.com/my/chats/chat/123/'
    const creator = 'https://onlyfans.com/sample'
    engine.onlyFansProfileCommand.mockImplementation(async (input: OnlyFansCommand) => ({
      state: input.url === creator ? 'partial' : 'complete',
      creatorUsername: 'sample',
      items: []
    }))
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url })
    await reaches(queue, 'finished')
    expect(engine.onlyFansProfileCommand).toHaveBeenCalledWith({
      action: 'map',
      url: creator,
      category: 'posts'
    })
    expect((await view(queue))?.errors).toMatchObject([
      { code: 'incomplete', label: { account: creator, category: 'profile' } }
    ])
  })

  it('maps OnlyFans posts and six linked chat routes before admitting browser downloads', async () => {
    const url = 'https://onlyfans.com/sample'
    const chat = 'https://onlyfans.com/my/chats/chat/123'
    const events: string[] = []
    engine.onlyFansProfileCommand.mockImplementation(async (input: OnlyFansCommand) => {
      if (input.action === 'map') {
        events.push(`map:${input.url}:${input.category}`)
      }
      return { state: 'complete', linkedChatId: '123', items: [{ id: '1', state: 'available' }] }
    })
    engine.downloadOnlyFansProfile.mockImplementation(async ({ url }) => {
      events.push(`download:${url}`)
      return { count: 1 }
    })
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url, destination: '/sample' })
    await reaches(queue, 'finished')
    expect(events.slice(0, 7)).toEqual([
      `map:${url}:posts`,
      ...[
        '',
        '/gallery',
        '/gallery/opened',
        '/gallery/purchased',
        '/gallery/photos',
        '/gallery/videos'
      ].map((route) => `map:${chat}${route}:media`)
    ])
    expect(events[7]).toBe(`download:${url}`)
    expect(engine.downloadOnlyFansProfile).toHaveBeenCalledTimes(7)
    expect((await view(queue))?.errors).toEqual([])
    // The window gives each page the same name when it is mapped by hand.
    const { downloads = [] } = await read(queue, 0)
    expect(downloads.map((download) => download.url)).toEqual(
      events.slice(7).map((event) => event.replace('download:', ''))
    )
    for (const download of downloads) {
      const notices = withDownloads({
        downloads: [{ ...download, message: 'The folder is gone' }],
        notices: { failures: [], seen: 0 }
      })
      expect(notices.failures[0]?.name).toBe(browserStartName(download.url))
    }
  })

  it.each([8 * 60_000, 2 * 60 * 60_000])(
    'retains a partial OnlyFans map after %i ms until retry',
    async (limit) => {
      const url = 'https://onlyfans.com/sample'
      let now = 0
      let retry = false
      engine.onlyFansProfileCommand.mockImplementation(async (input: OnlyFansCommand) => {
        if (input.action === 'map' && !retry) {
          now += limit
          return { state: 'mapping', items: [] }
        }
        const partial = now >= limit && !retry
        return {
          state: partial ? 'partial' : 'complete',
          pages: limit === 480_000 ? 0 : 1,
          items: [{ id: '1', state: 'available' }]
        }
      })
      engine.downloadOnlyFansProfile.mockResolvedValue({ count: 1 })
      const { queue } = await openDesktop()
      await send(queue, { action: 'start', url })
      await reaches(queue, 'finished')
      expect((await view(queue))?.errors).toContainEqual(
        expect.objectContaining({ code: 'incomplete', state: 'partial' })
      )
      expect(engine.downloadOnlyFansProfile).not.toHaveBeenCalled()
      retry = true
      await send(queue, { action: 'retry' })
      await vi.waitFor(() => expect(engine.downloadOnlyFansProfile).toHaveBeenCalled())
    }
  )

  it('waits for the browser session to be released before it maps or downloads', async () => {
    const url = 'https://onlyfans.com/sample'
    let busy = 2
    engine.onlyFansProfileCommand.mockImplementation(async (input: OnlyFansCommand) => {
      if (input.action === 'map' && busy > 0) {
        busy -= 1
        throw new Error('Another OnlyFans operation is running')
      }
      return { state: 'complete', linkedChatId: '123', items: [{ id: '1', state: 'available' }] }
    })
    engine.downloadOnlyFansProfile
      .mockRejectedValueOnce(new Error('Finish mapping before downloading'))
      .mockResolvedValue({ count: 1 })
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url })
    await reaches(queue, 'finished')
    expect((await view(queue))?.errors).toEqual([])
    expect(engine.downloadOnlyFansProfile).toHaveBeenCalledTimes(8)
  })

  it('keeps deferred Fansly posts when the shared profile fails during media mapping', async () => {
    const url = 'https://fansly.com/sample'
    const posts = `${url}/posts`
    const media = `${url}/media`
    const mapped: string[] = []
    let broken = false
    engine.fanslyProfileCommand.mockImplementation(async (input: OnlyFansCommand) => {
      if (input.action === 'map') {
        mapped.push(input.url)
        broken = input.url === media && mapped.length === 2
      }
      if (broken) {
        return { state: 'failed', error: 'Media unavailable', items: [] }
      }
      return {
        state: 'complete',
        items: input.url === posts ? [{ id: 'post-1', state: 'available' }] : []
      }
    })
    engine.downloadFanslyProfile.mockResolvedValue({ count: 1 })
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url, destination: '/fixture' })
    await reaches(queue, 'finished')
    expect((await view(queue))?.errors).toMatchObject([
      { code: 'incomplete', state: 'failed', message: 'Media unavailable' },
      { code: 'incomplete', state: 'failed', message: 'Media unavailable' }
    ])
    expect(engine.downloadFanslyProfile).not.toHaveBeenCalled()

    await send(queue, { action: 'retry' })
    await vi.waitFor(async () =>
      expect(await view(queue)).toMatchObject({ phase: 'finished', errorCount: 0 })
    )
    expect(mapped).toEqual([posts, media, media])
    expect(engine.downloadFanslyProfile).toHaveBeenCalledExactlyOnceWith({
      url: posts,
      itemIds: ['post-1'],
      newOnly: true,
      customDownloadPath: '/fixture'
    })
  })

  it('stops an active Fansly map and leaves the second route queued out', async () => {
    const url = 'https://fansly.com/sample'
    let active = false
    engine.fanslyProfileCommand.mockImplementation(async (input: OnlyFansCommand) => {
      if (input.action === 'map') {
        active = true
      }
      if (input.action === 'stop') {
        active = false
      }
      return { state: active ? 'mapping' : 'idle', items: [] }
    })
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url })
    await vi.waitFor(() => expect(active).toBe(true))
    await send(queue, { action: 'cancel' })
    await reaches(queue, 'cancelled')
    const commands = engine.fanslyProfileCommand.mock.calls.map(([input]) => input)
    expect(commands.filter(({ action }) => action === 'map')).toEqual([
      { url: `${url}/posts`, category: 'posts', action: 'map' }
    ])
    expect(commands).toContainEqual({ url: `${url}/posts`, action: 'stop' })
    expect(active).toBe(false)
    expect(engine.downloadFanslyProfile).not.toHaveBeenCalled()
  })

  it('reports an address no mapper knows', async () => {
    const { queue } = await openDesktop()
    await send(queue, { action: 'start', url: 'https://example.com/someone' })
    await reaches(queue, 'finished')
    expect((await view(queue))?.errors).toMatchObject([
      { code: 'unsupported', label: { account: 'https://example.com/someone', category: null } }
    ])
  })

  it('keeps a corrupt checkpoint file beside the new one', async () => {
    const { file, folder, queue } = await openDesktop()
    await writeFile(file, '{broken')
    expect((await view(queue))?.problem).toBe('invalid')
    await send(queue, { action: 'cancel' })
    expect((await readdir(folder)).sort()).toEqual(['map-queue.invalid.json', 'map-queue.json'])
    expect(await readFile(join(folder, 'map-queue.invalid.json'), 'utf8')).toBe('{broken')
  })

  it('does not move a checkpoint that exists but cannot be read', async () => {
    const { file, folder, queue } = await openDesktop()
    // Reading a folder fails like a file without permission does, also for a privileged user.
    await mkdir(file)
    await expect(view(queue)).rejects.toMatchObject({ code: 'unavailable' })
    expect(await readdir(folder)).toEqual(['map-queue.json'])
    await rmdir(file)
    expect(await view(queue)).toBeNull()
  })

  it('logs why its saved file cannot be read, written or set aside, but never where it is', async () => {
    const { answer, entries } = logging()
    const { file, folder, queue } = await openDesktop()
    const refused = (action: string, code: string) => [
      'Warn',
      'The mapping checkpoint failed',
      { action, code }
    ]
    await mkdir(file)
    // The window asks every few seconds. The same reason is logged once until a read succeeds.
    await answer(Effect.flip(queue.status({})))
    await answer(Effect.flip(queue.status({})))
    expect(entries).toEqual([refused('read', 'EISDIR')])
    await rmdir(file)
    await writeFile(file, '{broken')
    // A folder that is not empty cannot be replaced by a file.
    await mkdir(join(folder, 'map-queue.invalid.json', 'full'), { recursive: true })
    await answer(queue.status({}))
    expect(entries.slice(1)).toEqual([refused('read', 'invalid'), refused('set aside', 'EISDIR')])
    await rm(folder, { recursive: true, force: true })
    await answer(Effect.flip(queue.control({ action: 'autoDownload', enabled: false })))
    expect(entries.slice(3)).toEqual([refused('write', 'ENOENT')])
    expect(JSON.stringify(entries)).not.toContain(folder)
  })
})

describe('the accounts of a party', () => {
  const page = (cursor: string | undefined, limit: number) => {
    const start = Number(cursor ?? 0)
    const next = start + limit
    return {
      rows: accounts
        .slice(start, next)
        .map(({ name, site, url }) => ({ site, account: name, url, standing: 'live' })),
      next: next < accounts.length ? String(next) : null
    }
  }

  beforeEach(() => {
    party.requireParty.mockReset().mockReturnValue(Effect.void)
  })

  it('refuses a party that does not exist instead of mapping nothing', async () => {
    party.requireParty.mockReturnValue(Effect.fail({ _tag: 'PartyFailure', code: 'missing' }))
    party.profiles.mockReturnValue(Effect.succeed({ rows: [], next: null }))
    const queue = open([], { accounts: linkedMapAccounts })
    await send(queue, { action: 'start', partyId: 'party-404' })
    await reaches(queue, 'paused')
    expect((await view(queue))?.errors).toMatchObject([
      { label: null, code: 'failed', state: 'missing' }
    ])
    expect((await send(queue, { action: 'cancel' })).queue).toBeNull()
    party.profiles.mockReset()
  })

  it('skips former names even when listed before a live account at the same URL', async () => {
    const live = page(undefined, 1).rows[0]
    party.profiles.mockReturnValueOnce(
      Effect.succeed({
        rows: [{ ...live, standing: 'historical', account: 'former' }, live],
        next: null
      })
    )
    expect(await Effect.runPromise(linkedMapAccounts('party-1'))).toEqual(accounts.slice(0, 1))
  })

  it('reads every page and starts again when the library changes in between', async () => {
    party.profiles
      .mockImplementationOnce((_client, { limit }) => Effect.succeed(page(undefined, limit)))
      .mockImplementationOnce(() => Effect.fail({ _tag: 'PartyFailure', code: 'staleCursor' }))
      .mockImplementation((_client, { cursor, limit }) => Effect.succeed(page(cursor, limit)))
    const rows = await Effect.runPromise(linkedMapAccounts('party-1'))
    expect(rows).toEqual(accounts)
    expect(party.profiles.mock.calls.slice(2).map(([, input]) => input)).toEqual([
      { partyId: 'party-1', limit: 100 },
      { partyId: 'party-1', limit: 100, cursor: '100' },
      { partyId: 'party-1', limit: 100, cursor: '200' }
    ])
  })

  it('checks one account of the party, also after a restart', async () => {
    party.profiles.mockImplementation((_client, { cursor, limit }) => {
      const { rows, next } = page(cursor, limit)
      return Effect.succeed({
        rows: rows.map((row) => ({ ...row, accountId: `id of ${row.account}` })),
        next
      })
    })
    const wanted = accounts[150]
    const map = vi.fn(async () => undefined)
    const steps = [step('posts', map)]
    const { file, store } = memory()
    let atStart: string | null = null
    const first = open(steps, {
      accounts: (...asked) => {
        atStart = file.value
        return linkedMapAccounts(...asked)
      },
      store
    })
    await send(first, {
      action: 'start',
      partyId: 'party-1',
      accountId: `id of ${wanted.name}`
    })
    await reaches(first, 'finished')
    expect(map).toHaveBeenCalledOnce()
    expect(map.mock.calls[0]?.[0]).toMatchObject(wanted)

    // The application ended before the account list was read.
    const restored = open(steps, { accounts: linkedMapAccounts, store: memory(atStart).store })
    await reaches(restored, 'paused')
    await send(restored, { action: 'resume' })
    await reaches(restored, 'finished')
    expect(await view(restored)).toMatchObject({ partyId: 'party-1', processed: 1, total: 1 })
    expect(map).toHaveBeenCalledTimes(2)
    expect(map.mock.calls[1]?.[0]).toMatchObject(wanted)
  })

  it('passes on why the library cannot be read', async () => {
    party.profiles.mockReturnValue(Effect.fail({ _tag: 'PartyFailure', code: 'recovery' }))
    const failure = await Effect.runPromise(Effect.flip(linkedMapAccounts('party-1')))
    expect(failure).toMatchObject({ code: 'failed', state: 'recovery' })
  })
})
