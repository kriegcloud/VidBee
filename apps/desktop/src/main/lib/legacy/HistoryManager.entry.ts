import { basename } from 'node:path'
import { runtimeForHandle } from '@vidbee/db/legacy'
import { runLegacyPromise, runLegacySync } from '@vidbee/task-queue-legacy/runtime'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as S from 'effect/Schema'
import * as SqlClient from 'effect/sql/SqlClient'
import { DownloadHistoryItem as HistoryObservation } from '../../../shared/Downloads.model'
import type { DownloadHistoryItem } from '../../../shared/types'
import { scopedLoggers } from '../../utils/logger'
import { projectHistory } from '../DownloadProjection.program'
import { getDatabaseConnection } from '../database'
import { makeHistory } from '../History.layer'
import { deleteLegacyHistoryRows } from '../HistorySql.program'
import type { historyManager as OriginalHistoryManager } from '../history-manager'
import type { MainFailure } from '../MainFailure.errors'
import { carry, tryHost, unwrapLegacy } from '../MediaFiles.driver'
import { resolveLegacySocialMediaFile } from '../social-media-file'
import { getDesktopTaskQueue } from '../task-queue-host'
import { deleteTranscriptsForDownload } from '../transcript-host'

// The old declaration narrows metadata that the actual projector forwards
// unchanged. Validate the native observation, retaining the legacy typed view
// and the same result/metadata references at this compatibility boundary.
const LegacyHistoryObservation = S.declare<DownloadHistoryItem | null>(
  (value): value is DownloadHistoryItem | null => value === null || S.is(HistoryObservation)(value)
)
const observeHistory = S.decodeUnknownSync(LegacyHistoryObservation)

const runtime = ManagedRuntime.make(Layer.empty)
runtime.runSync(Effect.void)
const sync = <Value>(run: () => Value) =>
  Effect.try({ try: run, catch: (error) => carry('history.compatibility', error) })
const queueView = (queue: ReturnType<typeof getDesktopTaskQueue>) => ({
  get: (id: string) => sync(() => queue.get(id)),
  list: (query: { limit: number; cursor: string | null; status?: 'completed' }) =>
    sync(() => queue.list(query)),
  getTaskLog: (id: string) =>
    tryHost('history.getTaskLog', () => queue.getTaskLog(id)).pipe(
      Effect.map((log) => log ?? undefined)
    ),
  getRecentAttempts: (id: string, limit: number) =>
    tryHost('history.getRecentAttempts', () => queue.getRecentAttempts(id, limit)),
  removeFromHistory: (id: string) =>
    tryHost('history.removeFromHistory', () => queue.removeFromHistory(id))
})
const owner = makeHistory({
  host: {
    trimId: (s) => s.trim(),
    queue: sync(() => queueView(getDesktopTaskQueue())),
    deleteLegacyRows: (ids) =>
      sync(() => {
        const { sqlite } = getDatabaseConnection()
        const sql = runtimeForHandle(sqlite).runSync(SqlClient.SqlClient)
        return sql
      }).pipe(
        Effect.flatMap((sql) =>
          deleteLegacyHistoryRows(ids).pipe(
            // This compatibility-only SQL operation was synchronous and untraced.
            // Keep the shared native adapter; leave all surrounding policy traced.
            Effect.withTracerEnabled(false),
            Effect.provideService(SqlClient.SqlClient, sql)
          )
        )
      ),
    deleteTranscripts: (id) => sync(() => deleteTranscriptsForDownload(id)),
    warn: (message, metadata) => sync(() => scopedLoggers.engine.warn(message, metadata)),
    // An await registers immediately. Promise adoption registers in its own
    // microtask; both deliver the settled inner observation in the next turn.
    removalBoundary: <Value>(action: Effect.Effect<Value, MainFailure>, adoption: boolean) =>
      Effect.callback<Value, MainFailure>((resume) => {
        const fiber = runtime.runFork(action)
        const observe = () => {
          fiber.addObserver((exit) => queueMicrotask(() => resume(exit)))
        }
        if (adoption) {
          queueMicrotask(observe)
        } else {
          observe()
        }
      })
  },
  projection: {
    projectHistory: (task) =>
      projectHistory(task, {
        basename,
        social: (row) => sync(() => resolveLegacySocialMediaFile(row))
      }).pipe(Effect.map(observeHistory))
  }
})
const failure = <E>(cause: Cause.Cause<E>) => unwrapLegacy(Cause.squash(cause))

class HistoryFacade {
  getHistory(): DownloadHistoryItem[] {
    return runLegacySync(runtime, owner.getHistory, failure)
  }
  getHistoryById(id: string): Promise<DownloadHistoryItem | undefined> {
    return runLegacyPromise(runtime, owner.getHistoryById(id), failure)
  }
  addHistoryItem(item: DownloadHistoryItem): void {
    runLegacySync(runtime, owner.addHistoryItem(item), failure)
  }
  removeHistoryItem(id: string): Promise<boolean> {
    return runLegacyPromise(runtime, owner.removeHistoryItem(id), failure)
  }
  removeHistoryItems(ids: string[]): Promise<number> {
    return runLegacyPromise(runtime, owner.removeHistoryItems(ids), failure)
  }
  removeHistoryByPlaylistId(playlistId: string): Promise<number> {
    return runLegacyPromise(runtime, owner.removeHistoryByPlaylistId(playlistId), failure)
  }
  clearHistory(): Promise<void> {
    return runLegacyPromise(runtime, owner.clearHistory, failure)
  }
  getHistoryCount() {
    return runLegacySync(runtime, owner.getHistoryCount, failure)
  }
  hasHistoryForUrl(url: string): boolean {
    return runLegacySync(runtime, owner.hasHistoryForUrl(url), failure)
  }
}

/**
 * Retains the history signatures over one warmed native algorithm. Queue,
 * SQLite and transcript resources remain owned by their existing suppliers.
 *
 * **Example** (Borrow the synchronous history read)
 *
 * ```ts
 * import { historyManager } from "./history-manager"
 * export const readHistory = () => historyManager.getHistory()
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const historyManager = new HistoryFacade() satisfies typeof OriginalHistoryManager

/** Borrow this candidate facade's existing algorithm without constructing another owner. */
export const historySupplierOwner = owner

/** Synchronous policy slices used by retained legacy frames on this same owner. */
export const historyActivation = {
  owner,
  getHistory: () => runLegacySync(runtime, owner.getHistory, failure),
  getHistoryCount: () => runLegacySync(runtime, owner.getHistoryCount, failure),
  hasHistoryForUrl: (url: string) => runLegacySync(runtime, owner.hasHistoryForUrl(url), failure),
  addHistoryItem: (item: DownloadHistoryItem) =>
    runLegacySync(runtime, owner.addHistoryItem(item), failure),
  detail: (id: string) => {
    const queue = getDesktopTaskQueue()
    return {
      queue,
      item: runLegacySync(runtime, owner.slices.detail(queueView(queue), id), failure)
    }
  },
  finishDetail: (item: DownloadHistoryItem, log: string | null | undefined) => {
    if (log) {
      item.ytDlpLog = log
    }
    return item
  },
  deleteLegacy: (ids: string[]) => runLegacySync(runtime, owner.slices.deleteLegacy(ids), failure),
  unique: owner.slices.unique,
  terminalTasks: () => runLegacySync(runtime, owner.slices.terminalTasks, failure),
  terminal: async (id: string): Promise<boolean> => {
    const queue = getDesktopTaskQueue()
    if (!runLegacySync(runtime, owner.slices.removable(queueView(queue), id), failure)) {
      return false
    }
    await queue.removeFromHistory(id)
    runLegacySync(runtime, owner.slices.cleanup(id), failure)
    return true
  }
}
