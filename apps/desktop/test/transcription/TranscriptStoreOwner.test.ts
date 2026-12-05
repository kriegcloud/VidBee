import { expect, it } from '@effect/vitest'
import { releaseHandle, runtimeForHandle } from '@vidbee/db/legacy'
import type { ExecutorEvents } from '@vidbee/task-queue-legacy'
import { TranscriptStore } from '@vidbee/transcription/TranscriptStore.service'
import {
  TranscriptStore as LegacyTranscriptStore,
  transcriptionPartials
} from '@vidbee/transcription-legacy'
import {
  acquireTranscriptionExecutor,
  getNativeTranscriptionPartials
} from '@vidbee/transcription-legacy/attachments'
import Database from 'better-sqlite3'
import * as Effect from 'effect/Effect'
import { SqlClient } from 'effect/sql/SqlClient'
import { vi } from 'vitest'
import { contentLayer } from '../../src/main/lib/DesktopTranscript.layer.js'
import { TranscriptContent } from '../../src/main/lib/DesktopTranscript.service.js'

const { getDatabaseConnection } = vi.hoisted(() => ({ getDatabaseConnection: vi.fn() }))
vi.mock('../../src/main/lib/database', () => ({ getDatabaseConnection }))

const result = {
  resultKind: 'no-speech',
  language: null,
  modelVersion: 'fixture',
  asrTier: null,
  speakers: [],
  segments: []
} as const

it('shares the lazy desktop database owner across native and retained transcript operations', async () => {
  const statements: string[] = []
  const db = new Database(':memory:', {
    verbose: (statement) => statements.push(String(statement))
  })
  getDatabaseConnection.mockReturnValue({ sqlite: db })
  try {
    const { getTranscriptStore, transcriptStoreLayer } = await import(
      '../../src/main/lib/legacy/TranscriptStore.entry.js'
    )
    expect(getDatabaseConnection).not.toHaveBeenCalled()
    expect(statements).toEqual([])

    const native = Effect.runSync(TranscriptStore.pipe(Effect.provide(transcriptStoreLayer)))
    const legacy: LegacyTranscriptStore = getTranscriptStore()
    expect(legacy).toBeInstanceOf(LegacyTranscriptStore)
    expect(getTranscriptStore()).toBe(legacy)
    expect(Effect.runSync(TranscriptStore.pipe(Effect.provide(transcriptStoreLayer)))).toBe(native)
    expect(getDatabaseConnection).toHaveBeenCalledTimes(1)
    expect(statements.filter((sql) => sql === 'PRAGMA table_info(transcripts)')).toHaveLength(2)

    const inputs = {
      downloadTaskId: 'download',
      transcriptionTaskId: 'task',
      sourceFilePath: null,
      result: { ...result, speakers: [], segments: [] }
    }
    db.exec('BEGIN IMMEDIATE')
    const row = legacy.commit(inputs)
    expect(db.inTransaction).toBe(true)
    expect(Effect.runSync(native.getById(row.id))).toEqual(row)
    db.exec('ROLLBACK')
    expect(legacy.getById(row.id)).toBeNull()
    expect(statements.some((sql) => sql.startsWith('SAVEPOINT vidbee_borrowed_'))).toBe(true)

    const committed = Effect.runSync(native.commit(inputs))
    const sql = runtimeForHandle(db).runSync(SqlClient)
    const rows = Effect.runSync(sql.unsafe('SELECT id FROM transcripts'))
    expect(rows).toEqual([{ id: committed.id }])
    expect(legacy.getById(committed.id)).toEqual(committed)
    const edited = Effect.runSync(
      TranscriptContent.use((content) =>
        content.insertSegment(committed.id, { text: 'Native edit', atMs: 1000 })
      ).pipe(Effect.provide(contentLayer), Effect.provide(transcriptStoreLayer))
    )
    expect(edited?.record.segments.map(({ text }) => text)).toEqual(['Native edit'])
    expect(legacy.getById(committed.id)?.segments).toEqual(edited?.record.segments)

    const taskId = 'borrowed-cloud'
    const cloudOutput = {
      resultKind: 'transcript' as const,
      modelVersion: 'cloud:fixture',
      language: 7,
      asrTier: null,
      speakers: [],
      segments: []
    }
    let wroteBeforeCleanup = false
    const owner = acquireTranscriptionExecutor(
      {
        store: legacy,
        workerScript: '/unused-worker',
        modelsDir: '/unused-models',
        resolveFfmpegPath: () => '/unused-ffmpeg',
        runCloud: async () => {
          throw new Error('legacy runner must not receive CloudObserved results')
        }
      },
      {
        store: native,
        partials: getNativeTranscriptionPartials(),
        cloudObserved: (input, sink) =>
          sink
            .partial({
              startMs: 0,
              endMs: 500,
              text: 'Shared partial',
              speakerKey: null,
              confidence: null
            })
            .pipe(
              Effect.as({
                result: cloudOutput,
                durationMs: 500,
                cleanup: Effect.sync(() => {
                  expect(input.taskId).toBe(taskId)
                  expect(input.modelId).toBe('fixture')
                  expect(transcriptionPartials.getByTask(taskId)?.segments[0]?.text).toBe(
                    'Shared partial'
                  )
                  wroteBeforeCleanup =
                    Number(legacy.getByTranscriptionTaskId(taskId)?.language) === 7
                })
              })
            )
      }
    )
    const runTask = (id: string) =>
      new Promise<Parameters<ExecutorEvents['onFinish']>[0]>((resolve) => {
        owner.executor.run(
          {
            taskId: id,
            attemptId: 'attempt',
            attemptNumber: 1,
            input: {
              kind: 'transcription',
              url: '/source',
              options: { downloadTaskId: id, provider: 'cloud', cloudModelId: 'fixture' }
            }
          },
          { onSpawn() {}, onProgress() {}, onStd() {}, onFinish: resolve }
        )
      })
    try {
      const finish = await runTask(taskId)
      expect(finish.result.type).toBe('success')
      expect(wroteBeforeCleanup).toBe(true)
      expect(transcriptionPartials.getByTask(taskId)).toBeNull()

      db.exec(`CREATE TRIGGER block_transcript BEFORE INSERT ON transcripts
        WHEN NEW.transcription_task_id = 'blocked'
        BEGIN SELECT RAISE(ABORT, 'fixture abort before transcript commit'); END`)
      expect(() => legacy.commit({ ...inputs, transcriptionTaskId: 'blocked' })).toThrow(
        'fixture abort before transcript commit'
      )
      const failed = await runTask('blocked')
      expect(failed.result).toMatchObject({
        type: 'error',
        error: { rawMessage: 'fixture abort before transcript commit' }
      })
      expect(legacy.getByTranscriptionTaskId('blocked')).toBeNull()
    } finally {
      await owner.dispose()
    }
    expect(Number(legacy.getByTranscriptionTaskId(taskId)?.language)).toBe(7)

    const unbound = legacy.getById
    expect(() => unbound(committed.id)).toThrow(TypeError)
  } finally {
    releaseHandle(db)
    db.close()
  }
})
