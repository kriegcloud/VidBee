import type { MappingJob } from '@vidbee/downloader-core/MappingJob.model'

export interface MappingQueueRow {
  readonly job: MappingJob
  /** 1-based place among the jobs this one waits behind; absent while running. */
  readonly position?: number
}

/**
 * Which jobs wait in the same line. Instagram requests share one line across every
 * account; other mappers keep one line per saved profile, which the social manager
 * identifies by platform and case-insensitive owner, whatever the request URL's casing.
 */
const laneOf = (job: MappingJob): string =>
  job.mapper === 'instagram'
    ? 'instagram'
    : `${job.mapper}:${job.platform}:${job.owner.toLowerCase()}`

/** Running jobs first, then queued jobs in the order they will start. */
export const mappingQueueRows = (jobs: readonly MappingJob[]): MappingQueueRow[] => {
  const ordered = [...jobs].sort((left, right) => left.enqueuedAt - right.enqueuedAt)
  const waiting = new Map<string, number>()
  const running: MappingQueueRow[] = []
  const queued: MappingQueueRow[] = []
  for (const job of ordered) {
    if (job.state === 'running') {
      running.push({ job })
      continue
    }
    const lane = laneOf(job)
    const position = (waiting.get(lane) ?? 0) + 1
    waiting.set(lane, position)
    queued.push({ job, position })
  }
  return [...running, ...queued]
}

/** Jobs for one profile and category, keyed by category, for the mapper dialogs. */
export const jobsByCategory = (
  jobs: readonly MappingJob[],
  matches: (job: MappingJob) => boolean
): ReadonlyMap<string, MappingQueueRow> => {
  const rows = new Map<string, MappingQueueRow>()
  for (const row of mappingQueueRows(jobs)) {
    if (matches(row.job) && !rows.has(row.job.category)) {
      rows.set(row.job.category, row)
    }
  }
  return rows
}
