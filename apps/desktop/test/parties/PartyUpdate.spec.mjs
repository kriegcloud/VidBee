import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { afterEach, beforeAll, beforeEach, expect, it } from '@effect/vitest'
import { MemoryPersistAdapter, TaskQueueAPI, virtualError } from '@vidbee/task-queue-legacy'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import { build } from 'esbuild'
import { vi } from 'vitest'
import { makePartyDownloads } from '../../src/main/lib/legacy/PartyDownloads.driver.js'
import { makePartyStorage } from '../../src/main/lib/legacy/PartyStorage.driver.js'
import {
  collectStagedMembers,
  stagePartyUpdates
} from '../../src/main/lib/legacy/PartyUpdateStaging.driver.js'
import {
  installGalleryReports,
  observeGalleryDispatches,
  offerGalleryMembers
} from '../../src/main/lib/parties/GalleryReports.js'
import { makePartyFilesWithWorker } from '../../src/main/lib/parties/PartyFiles.driver.js'
import { validateGalleryPaths } from '../../src/main/lib/parties/PartyFilesNode.js'
import {
  partyQueueReady,
  startPartyHost,
  stopPartyHost,
  withPartyHost
} from '../../src/main/lib/parties/PartyHost.entry.js'
import { setDesktopTaskQueueRef } from '../../src/main/lib/queue-ref.js'

const desktop = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: { getPath: () => desktop.root } }))
vi.mock('../../src/main/settings.compatibility.js', () => ({
  settingsManager: { getAll: () => ({ downloadPath: `${desktop.root}/media` }) }
}))
vi.mock('../../src/main/lib/task-queue-host.js', () => ({ isDesktopTaskQueueReady: () => true }))
vi.mock('../../src/main/utils/logger.js', () => ({
  scopedLoggers: { download: { warn: vi.fn(), info: vi.fn() } }
}))
vi.mock('../../src/main/lib/command-utils.js', () => ({ toSharedSettings: () => ({}) }))

let workerSource
beforeAll(async () => {
  const entry = new URL('../../src/main/lib/parties/PartyFilesWorker.entry.ts', import.meta.url)
  const result = await build({
    entryPoints: [fileURLToPath(entry)],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node'
  })
  workerSource = result.outputFiles[0].text
})

const profile = 'https://www.instagram.com/atlas/'
const url = 'https://www.instagram.com/p/Demo123/'
const scope = { partyIds: ['p'], accountIds: [], listings: [], policy: 'all', media: 'all' }
const party = (run) => Effect.runPromise(withPartyHost(run))
const eventually = (check) => vi.waitFor(check, { timeout: 20_000, interval: 50 })

/** The library, the queue and the drivers of the desktop. Only the downloader is made up. */
let world
const boot = async () => {
  const { root, persist } = world
  const executor = {
    run: (context, events) => {
      world.runs.push(context)
      let cancelled = false
      void (async () => {
        const { taskId, attemptId, input } = context
        const end = (result) =>
          events.onFinish({
            taskId,
            attemptId,
            result,
            closedAt: Date.now(),
            stdoutTail: '',
            stderrTail: ''
          })
        await world.before?.(context)
        if (cancelled) {
          end({ type: 'cancelled' })
          return
        }
        const { customDownloadPath: folder, galleryDlFilter, expectedAssetCount } = input.options
        const wanted = Object.entries(world.remote).filter(
          ([id]) => !galleryDlFilter || galleryDlFilter.includes(`'${id}'`)
        )
        if (wanted.length < expectedAssetCount || (galleryDlFilter && world.wholeOnly)) {
          end({
            type: 'error',
            error: virtualError('output-missing', 'incomplete'),
            exitCode: 1
          })
          return
        }
        mkdirSync(folder, { recursive: true })
        const paths = wanted.map(([id, bytes]) => {
          const path = join(folder, `2026-01-02_${id}.jpg`)
          if (!existsSync(path)) {
            writeFileSync(path, bytes)
          }
          return path
        })
        collectStagedMembers(offerGalleryMembers)({ taskId, attemptId, paths })
        end({
          type: 'success',
          output: {
            filePath: paths[0],
            size: paths.reduce((sum, path) => sum + statSync(path).size, 0),
            durationMs: null,
            sha256: null,
            outputDirectory: folder,
            fileCount: paths.length
          }
        })
      })()
      const stop = () => {
        cancelled = true
        return Promise.resolve()
      }
      return { cancel: stop, pause: stop }
    }
  }
  const observe = observeGalleryDispatches({
    queue: () => queue,
    expire: () => () => undefined,
    validate: (paths, done) => void validateGalleryPaths(paths).then(done)
  })
  const staging = {
    plan: (ref) => party((host) => host.planPartyUpdate(ref)),
    decide: (ref, files) => party((host) => host.decidePartyUpdate(ref, files)),
    record: (id, result) => party((host) => host.recordPartyUpdate(id, result)),
    offer: offerGalleryMembers,
    waitMs: 50
  }
  const queue = new TaskQueueAPI({
    persist,
    executor: observe(stagePartyUpdates(executor, staging))
  })
  world.queue = queue
  setDesktopTaskQueueRef(queue)
  const files = makePartyFilesWithWorker(() => new Worker(workerSource, { eval: true }))
  startPartyHost({
    logging: Effect,
    userData: root,
    storage: makePartyStorage(root),
    files: {
      inspect: files.inspect,
      probe: files.probe,
      verify: files.verify,
      close: Effect.promise(files.stop)
    },
    downloads: makePartyDownloads(root),
    observeReports: installGalleryReports,
    queue: {
      get: (id) => queue.get(id),
      list: (cursor) => queue.list({ status: 'completed', limit: 48, cursor }),
      subscription: () => null,
      observe: (complete, removed) =>
        queue.subscribe((event) => {
          if (event.type === 'task-removed') {
            removed(event.taskId)
          }
          if (event.type === 'snapshot-changed' && event.task.status === 'completed') {
            complete(event.task)
          }
        })
    }
  })
  await queue.start()
  partyQueueReady()
}
const shutDown = async () => {
  await stopPartyHost()
  await world.queue.stop()
}

beforeEach(async () => {
  const root = mkdtempSync(join(tmpdir(), 'party-update-'))
  desktop.root = root
  mkdirSync(join(root, 'instagram-profiles'))
  mkdirSync(join(root, 'media'))
  const items = [{ id: 'native', url, assetCount: 2, assetIds: ['1', '2'] }]
  writeFileSync(
    join(root, 'instagram-profiles', 'atlas.json'),
    JSON.stringify({
      inspectionId: 'atlas',
      expiresAt: 1,
      complete: true,
      profile: { username: 'atlas', profileUrl: profile },
      categories: [{ category: 'posts', state: 'ready', sourceCount: 1, assetCount: 2, items }],
      totalSourceCount: 1,
      totalAssetCount: 2
    })
  )
  world = {
    root,
    persist: new MemoryPersistAdapter(),
    runs: [],
    remote: { 1: 'first photo', 2: 'second photo' },
    folder: join(root, 'media', 'Instagram', 'atlas', 'Posts')
  }
  await boot()
  await sql("INSERT INTO party VALUES('p','Atlas','person','first')")
  await sql(
    `INSERT INTO account(id,site,handle,url) VALUES('a','instagram','atlas','${profile}')
    ON CONFLICT DO NOTHING`
  )
  await sql(
    "INSERT OR IGNORE INTO claim SELECT id,'p' FROM account WHERE site='instagram' AND handle='atlas'"
  )
  await settledScan()
})
afterEach(async () => {
  await shutDown()
  rmSync(world.root, { recursive: true, force: true })
})

const sql = (statement) =>
  party((host) =>
    host.read(({ db }) => db.write(Effect.andThen(db.exec(statement), () => db.advance())))
  )
const rows = (query) => party((host) => host.read((app) => app.db.number(query)))
const settledScan = async () => {
  await party((host) => host.read(() => Effect.sync(host.schedule)))
  await eventually(async () => {
    const status = await party((host) => host.read(host.status))
    expect(status).toMatchObject({ scanning: false, lastRefresh: expect.any(Number) })
  })
}
const start = async (partyUpdateId, policy = 'all') => {
  const owner = await party((host) =>
    host.read(({ db }) =>
      db.one(S.Struct({ id: S.String }), "SELECT account_id id FROM claim WHERE party_id='p'")
    )
  )
  const selection = {
    ...scope,
    policy,
    ...(partyUpdateId ? { partyUpdateId, accountIds: [owner.id] } : {})
  }
  const preview = await party((host) => host.previewDownloads(selection, 1))
  if (preview.eligible === 0 && (!partyUpdateId || preview.repairs.downloads === 0)) {
    return
  }
  if (partyUpdateId) {
    await party((host) =>
      host.read(({ db }) =>
        db.exec(
          `INSERT INTO party_update(id,party_id,request_id,started,body)
       SELECT ?, 'p', ?, 1, json_object('generation',meta.generation,'batch',?,
        'result',json_object('phase','saving'),
        'links',json_array(json_object('accountId',a.id,'accountVersion',a.version,'link',a.version||'.0','site',a.site,'name',a.handle,'url',a.url)))
       FROM account a CROSS JOIN library meta WHERE a.id=?`,
          partyUpdateId,
          partyUpdateId,
          preview.token,
          owner.id
        )
      )
    )
  }
  return party((host) =>
    host.startDownloads({ token: preview.token, ...(partyUpdateId ? { galleries: 'all' } : {}) }, 1)
  )
}
const results = (id) => party((host) => host.partyUpdateFiles(id))
const settled = async (id) => {
  await eventually(async () => {
    const result = await results(id)
    expect(result.settled, JSON.stringify(result)).toBe(true)
  })
  return results(id)
}
const available = 'SELECT count(*) n FROM occurrence WHERE available=1 AND current=1'
/** Both photos through an ordinary batch, which must not change its way of working. */
const ordinary = async () => {
  await start()
  await eventually(async () => {
    expect(
      await rows(
        'SELECT count(*) n FROM occurrence o JOIN content c ON c.id=o.item_id WHERE o.available=1 AND c.sha IS NOT NULL'
      )
    ).toBe(2)
  })
}
const photo = (id) => join(world.folder, `2026-01-02_${id}.jpg`)
const facts = (path) => {
  const { ino, mtimeMs, ctimeMs, size, nlink } = statSync(path)
  return { ino, mtimeMs, ctimeMs, size, nlink, bytes: readFileSync(path, 'utf8') }
}
const lose = async (...ids) => {
  for (const id of ids) {
    rmSync(photo(id))
  }
  await party((host) => host.scanHealth({ ...scope, partyId: 'p', action: 'start' }))
  await eventually(async () => {
    expect(await rows('SELECT count(*) n FROM occurrence WHERE available=0')).toBe(ids.length)
  })
}

it('brings back one lost photo of a post and leaves its companion alone', async () => {
  await ordinary()
  expect(world.runs[0].input.options).not.toHaveProperty('partyUpdate')
  expect(world.runs[0].input.options.customDownloadPath).toBe(world.folder)
  const companion = facts(photo(1))
  await lose(2)
  await start('u1')
  const { files, items } = await settled('u1')
  expect(items).toMatchObject([{ state: 'verified', post: 'Demo123', unresolved: [] }])
  expect(files).toMatchObject([{ outcome: 'restored', member: '2', partyId: 'p', post: 'Demo123' }])
  expect(await rows(`SELECT count(*) n FROM gallery WHERE item_id='${files[0].itemId}'`)).toBe(1)
  expect(facts(photo(1))).toEqual(companion)
  expect(facts(photo(2))).toMatchObject({ bytes: 'second photo', nlink: 1 })
  expect(readdirSync(world.folder).filter((name) => !name.startsWith('.'))).toHaveLength(2)
  // Only the lost photo was asked for, and nothing was written beside the stage.
  expect(world.runs[1].input.options).toMatchObject({ expectedAssetCount: 1 })
  expect(world.runs[1].input.options.customDownloadPath).toContain('.vidbee')
  expect(await rows(available)).toBe(2)
  await settledScan()
  expect(await start('u2')).toBeUndefined()
  expect((await results('u2')).items).toEqual([])
})

it('uses the whole post when the photo cannot be fetched alone and rejects a competing file', async () => {
  await ordinary()
  const companion = facts(photo(1))
  await lose(2)
  world.wholeOnly = true
  await start('u1')
  const { files } = await settled('u1')
  expect(files).toMatchObject([{ outcome: 'restored', member: '2' }])
  expect(world.runs).toHaveLength(3)
  expect(facts(photo(1))).toEqual(companion)
  await settledScan()
  await lose(2)
  // Somebody else takes the name while the transfer runs.
  world.before = () => {
    if (!existsSync(photo(2))) {
      writeFileSync(photo(2), 'a stranger')
    }
  }
  await start('u3')
  const refused = await settled('u3')
  expect(refused.files).toEqual([])
  // The receipt of the first update names the same photo. Its file is no longer missing by then.
  expect(refused.items[0]).toMatchObject({ state: 'failed', reason: 'conflict' })
  expect(readFileSync(photo(2), 'utf8')).toBe('a stranger')
})

it('downloads a new post, reports it as new and keeps the result over a restart', async () => {
  const batch = await start('u1', 'new')
  expect(batch.scope.partyUpdateId).toBe('u1')
  const first = await settled('u1')
  expect(first.files.map(({ outcome, member }) => [outcome, member])).toEqual([
    ['new', '1'],
    ['new', '2']
  ])
  await shutDown()
  await boot()
  expect(await results('u1')).toEqual(first)
  expect(await start('u1')).toBeUndefined()
  expect(world.runs).toHaveLength(1)
})

it('neither restores a hidden photo nor counts a running or cancelled transfer', async () => {
  await ordinary()
  await sql(
    `INSERT INTO exclusion SELECT 'p',o.item_id FROM occurrence o WHERE o.path LIKE '%_2.jpg'`
  )
  await lose(2)
  await start('u1')
  const hidden = await settled('u1')
  expect(hidden.files).toEqual([])
  expect(hidden.items).toMatchObject([{ state: 'failed', reason: 'excluded' }])
  expect(existsSync(photo(2))).toBe(false)
  expect(world.runs).toHaveLength(1)

  await sql('DELETE FROM exclusion')
  let release
  world.before = () =>
    new Promise((resolve) => {
      release = resolve
    })
  await start('u2')
  await eventually(() => expect(release).toBeDefined())
  expect(await results('u2')).toMatchObject({ settled: false, files: [] })
  expect(await start('u3')).toBeUndefined()
  await world.queue.cancel(world.runs.at(-1).taskId)
  release()
  const { items, files } = await settled('u2')
  expect(files).toEqual([])
  expect(items).toMatchObject([{ state: 'skipped' }])
  expect(existsSync(photo(2))).toBe(false)
  await eventually(() => expect(existsSync(join(dirname(photo(2)), '.vidbee'))).toBe(false))
})

it('leaves the original files alone when the account changes during a transfer', async () => {
  await ordinary()
  const companion = facts(photo(1))
  await lose(2)
  world.before = async () => {
    await sql('UPDATE account SET version=version+1')
  }
  await start('moved')
  const refused = await settled('moved')
  expect(refused.files).toEqual([])
  expect(refused.items).toMatchObject([{ state: 'failed' }])
  expect(facts(photo(1))).toEqual(companion)
  expect(existsSync(photo(2))).toBe(false)
})

it('never treats an empty update selection as permission to take every account', async () => {
  await expect(
    party((host) => host.previewDownloads({ ...scope, partyUpdateId: 'wildcard' }, 1))
  ).rejects.toMatchObject({ code: 'invalid' })
  expect(world.runs).toEqual([])
})
