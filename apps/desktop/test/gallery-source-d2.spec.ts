import assert from 'node:assert/strict'
import * as nativeFs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { it } from '@effect/vitest'
import * as Social from '@vidbee/downloader-core/social-media'
import { EMPTY_PROGRESS } from '@vidbee/task-queue/types'
import type { Task } from '@vidbee/task-queue-legacy'
import Database from 'better-sqlite3'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { FileSystem } from 'effect/FileSystem'
import * as ChildProcess from 'effect/process/ChildProcess'
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner'
import { transformSync } from 'esbuild'
import { vi } from 'vitest'
import { resolveLegacySocialMediaFile } from '../src/main/lib/social-media-file'
import { resolveTaskSourceFile } from '../src/main/lib/source-file'

const hostFailure = vi.hoisted(() => ({
  stage: '',
  path: '',
  original: Object.assign(new Error('connected source failure'), { code: 'EIO' })
}))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    existsSync: (file: nativeFs.PathLike) => {
      if (hostFailure.stage === 'exists' && file === hostFailure.path) {
        throw hostFailure.original
      }
      return actual.existsSync(file)
    },
    statSync: (...args: Parameters<typeof actual.statSync>) => {
      if (hostFailure.stage === 'stat' && args[0] === hostFailure.path) {
        throw hostFailure.original
      }
      return actual.statSync(...args)
    }
  }
})

interface BaseExports {
  resolveTaskSourceFile: (task: Readonly<Task>) => string | null
  resolveLegacySocialMediaFile: (task: Readonly<Task>) => string | null
}

// Acquire both original algorithms on every test run. Only filesystem, path,
// SQLite and the warning sink are supplied; source selection calls the original
// social resolver, including its own cache and actual readonly manifest query.
const loadBase = Effect.fnUntraced(function* () {
  const spawner = yield* ChildProcessSpawner
  const socialSource = yield* spawner.string(
    ChildProcess.make('git', ['show', '1427e7aa:apps/desktop/src/main/lib/social-media-file.ts'])
  )
  const sourceSource = yield* spawner.string(
    ChildProcess.make('git', ['show', '1427e7aa:apps/desktop/src/main/lib/source-file.ts'])
  )
  const social = {
    exports: {
      resolveLegacySocialMediaFile: (_task: Readonly<Task>): string | null => {
        throw new Error('Base social export missing')
      }
    }
  }
  vm.runInNewContext(transformSync(socialSource, { loader: 'ts', format: 'cjs' }).code, {
    module: social,
    exports: social.exports,
    require: (id: string) => {
      if (id === 'node:fs') {
        return nativeFs
      }
      if (id === '@vidbee/downloader-core/social-media') {
        return Social
      }
      if (id === 'better-sqlite3') {
        return Database
      }
      if (id === '../logging/ElectronLog.driver') {
        return { electronLog: { warn: () => {} } }
      }
      throw new Error(`Unexpected original social dependency: ${id}`)
    }
  })
  const source = {
    exports: {
      resolveTaskSourceFile: (_task: Readonly<Task>): string | null => {
        throw new Error('Base source export missing')
      }
    }
  }
  vm.runInNewContext(transformSync(sourceSource, { loader: 'ts', format: 'cjs' }).code, {
    module: source,
    exports: source.exports,
    require: (id: string) => {
      if (id === 'node:fs') {
        return nativeFs
      }
      if (id === 'node:path') {
        return path
      }
      if (id === './social-media-file') {
        return social.exports
      }
      throw new Error(`Unexpected original source dependency: ${id}`)
    }
  })
  const base: BaseExports = { ...social.exports, ...source.exports }
  return base
})

const taskDefaults: Task = {
  id: 'gallery-video',
  kind: 'video',
  parentId: null,
  input: { kind: 'video', url: 'https://fixture.invalid' },
  priority: 0,
  groupKey: 'fixture.invalid',
  status: 'completed',
  prevStatus: null,
  statusReason: null,
  enteredStatusAt: 1,
  attempt: 1,
  maxAttempts: 5,
  nextRetryAt: null,
  progress: { ...EMPTY_PROGRESS },
  output: null,
  lastError: null,
  pid: null,
  pidStartedAt: null,
  createdAt: 1,
  updatedAt: 1
}

it.layer(NodeServices.layer)((it) => {
  it.effect(
    'a legacy video task retried as a photo gallery is not a transcription source',
    Effect.fnUntraced(function* () {
      const fs = yield* FileSystem
      const base = yield* loadBase()
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'vidbee-gallery-source-' })
      const filePath = path.join(root, 'photo.jpg')
      yield* fs.writeFileString(filePath, 'photo')
      const task: Task = {
        ...taskDefaults,
        kind: 'video',
        input: { kind: 'video', url: 'https://www.facebook.com/123/photos' },
        output: {
          filePath,
          size: 5,
          durationMs: null,
          sha256: null,
          outputDirectory: root,
          fileCount: 1
        }
      }
      assert.equal(resolveTaskSourceFile(task), base.resolveTaskSourceFile(task))
      assert.equal(resolveTaskSourceFile(task), null)
      // The same file-resolution path remains available to ordinary single-media tasks.
      assert.ok(task.output)
      task.output.outputDirectory = undefined
      assert.equal(resolveTaskSourceFile(task), base.resolveTaskSourceFile(task))
      assert.equal(resolveTaskSourceFile(task), filePath)
    })
  )

  const socialSummary = (
    manifestPath: string,
    posts: number,
    videos: number
  ): NonNullable<NonNullable<Task['output']>['collectionSummary']> => ({
    posts,
    images: 0,
    videos,
    downloaded: videos,
    existing: 0,
    failed: 0,
    totalSize: 5,
    reason: 'exhausted',
    manifestPath,
    startedAt: 1,
    finishedAt: 2
  })

  it.effect(
    'a single social post video is a transcription source',
    Effect.fnUntraced(function* () {
      const fs = yield* FileSystem
      const base = yield* loadBase()
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'vidbee-social-source-' })
      const filePath = path.join(root, '1_1.mp4')
      yield* fs.writeFileString(filePath, 'video')
      const manifestPath = path.join(root, 'social-media.sqlite')
      const task: Task = {
        ...taskDefaults,
        id: 'single-post',
        kind: 'social-media',
        status: 'completed',
        input: { kind: 'social-media', url: 'https://x.com/i/web/status/1' },
        output: {
          filePath,
          size: 5,
          durationMs: null,
          sha256: null,
          outputDirectory: root,
          fileCount: 1,
          collectionSummary: socialSummary(manifestPath, 1, 1)
        }
      }
      assert.equal(resolveTaskSourceFile(task), base.resolveTaskSourceFile(task))
      assert.equal(resolveTaskSourceFile(task), filePath)
      // A profile collection has no single source even when its first file is a video.
      assert.ok(task.output?.collectionSummary)
      task.output.collectionSummary = socialSummary(manifestPath, 12, 7)
      assert.equal(resolveTaskSourceFile(task), base.resolveTaskSourceFile(task))
      assert.equal(resolveTaskSourceFile(task), null)
    })
  )

  it.effect(
    'a social post recorded before per-asset reporting is found in its manifest',
    Effect.fnUntraced(function* () {
      const fs = yield* FileSystem
      const base = yield* loadBase()
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'vidbee-social-legacy-' })
      const video = path.join(root, 'X', 'owner', '2118661127462850821_1.mp4')
      yield* fs.makeDirectory(path.dirname(video), { recursive: true })
      yield* fs.writeFileString(video, 'video')
      const manifestPath = path.join(root, '.vidbee', 'social-media.sqlite')
      yield* fs.makeDirectory(path.dirname(manifestPath))
      const db = yield* Effect.acquireRelease(
        Effect.sync(() => new Database(manifestPath)),
        (db) =>
          Effect.sync(() => {
            if (db.open) {
              db.close()
            }
          })
      )
      db.exec(
        'CREATE TABLE assets (id TEXT PRIMARY KEY, path TEXT, size INTEGER, sha256 TEXT, width INTEGER, height INTEGER, quality TEXT)'
      )
      const insert = db.prepare('INSERT INTO assets VALUES (?,?,?,?,?,?,?)')
      insert.run('twitter:2118661127462850821:1:video', video, 5, 'x', 0, 0, 'highest-v1')
      insert.run('twitter:99:1:video', path.join(root, 'other.mp4'), 5, 'y', 0, 0, 'highest-v1')
      db.close()
      const task: Task = {
        ...taskDefaults,
        id: 'legacy-post',
        kind: 'social-media',
        status: 'completed',
        input: { kind: 'social-media', url: 'https://x.com/i/web/status/2118661127462850821' },
        output: {
          filePath: manifestPath,
          size: 5,
          durationMs: null,
          sha256: null,
          outputDirectory: root,
          fileCount: 1,
          collectionSummary: socialSummary(manifestPath, 1, 1)
        }
      }
      assert.equal(resolveLegacySocialMediaFile(task), base.resolveLegacySocialMediaFile(task))
      assert.equal(resolveLegacySocialMediaFile(task), video)
      assert.equal(resolveTaskSourceFile(task), base.resolveTaskSourceFile(task))
      assert.equal(resolveTaskSourceFile(task), video)

      // The connected synchronous facades must share their warmed cache. Changing
      // the manifest after the first lookup must not allocate another resolver.
      const replacement = path.join(root, 'replacement.mp4')
      yield* fs.writeFileString(replacement, 'replacement')
      const edit = yield* Effect.acquireRelease(
        Effect.sync(() => new Database(manifestPath)),
        (db) => Effect.sync(() => db.close())
      )
      edit
        .prepare('UPDATE assets SET path = ? WHERE id = ?')
        .run(replacement, 'twitter:2118661127462850821:1:video')
      for (let repeat = 0; repeat < 2; repeat += 1) {
        assert.equal(resolveTaskSourceFile(task), base.resolveTaskSourceFile(task))
        assert.equal(resolveLegacySocialMediaFile(task), base.resolveLegacySocialMediaFile(task))
        assert.equal(resolveTaskSourceFile(task), video)
      }
      // A fresh ID misses both owners' caches and observes the edited SQLite row.
      const fresh = { ...task, id: 'legacy-post-fresh' }
      assert.equal(resolveTaskSourceFile(fresh), base.resolveTaskSourceFile(fresh))
      assert.equal(resolveLegacySocialMediaFile(fresh), base.resolveLegacySocialMediaFile(fresh))
      assert.equal(resolveTaskSourceFile(fresh), replacement)
    })
  )
  it.effect(
    'connected synchronous source facades preserve original filesystem failures',
    Effect.fnUntraced(function* () {
      const fs = yield* FileSystem
      const base = yield* loadBase()
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'vidbee-connected-failure-' })
      const filePath = path.join(root, 'source.mp4')
      yield* fs.writeFileString(filePath, 'video')
      const task: Task = {
        ...taskDefaults,
        id: 'connected-failure',
        output: { filePath, size: 5, durationMs: null, sha256: null }
      }
      for (const stage of ['exists', 'stat']) {
        yield* Effect.acquireUseRelease(
          Effect.sync(() => {
            hostFailure.path = filePath
            hostFailure.stage = stage
          }),
          Effect.fnUntraced(function* () {
            const expected = yield* Effect.exit(Effect.sync(() => base.resolveTaskSourceFile(task)))
            const actual = yield* Effect.exit(Effect.sync(() => resolveTaskSourceFile(task)))
            assert.ok(Exit.isFailure(expected))
            assert.ok(Exit.isFailure(actual))
            if (Exit.isFailure(expected) && Exit.isFailure(actual)) {
              assert.equal(Cause.squash(actual.cause), Cause.squash(expected.cause))
              assert.equal(Cause.squash(actual.cause), hostFailure.original)
            }
          }),
          () =>
            Effect.sync(() => {
              hostFailure.stage = ''
              hostFailure.path = ''
            })
        )
      }
    })
  )
})
