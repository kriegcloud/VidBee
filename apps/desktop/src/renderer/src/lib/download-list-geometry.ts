import {
  downloadListRowOffset,
  downloadListGeometryRows as geometryRows
} from './DownloadList.model'
import type { DownloadListRow } from './download-list-rows'

export interface DownloadListMeasurement {
  start: number
  size: number
}

/**
 * Position inside the list element. TanStack `start` already includes scrollMargin,
 * and this list element is already placed after that prefix.
 */
export { downloadListRowOffset }

/**
 * Client rects for every selectable history row, including rows that are not mounted.
 */
export const downloadListGeometryRows = (input: {
  listRect: { left: number; right: number; top: number }
  matchingIds: ReadonlySet<string>
  measurements: ReadonlyArray<DownloadListMeasurement | undefined>
  rows: readonly DownloadListRow[]
  scrollMargin: number
}): Array<{ id: string; rect: { bottom: number; left: number; right: number; top: number } }> =>
  geometryRows({
    listRect: input.listRect,
    matchingIds: input.matchingIds,
    measurements: input.measurements,
    rows: input.rows,
    scrollMargin: input.scrollMargin
  })
