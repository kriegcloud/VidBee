import type { DownloadRecord } from '../store/downloads'
import { buildDownloadTaskTreeOrdered } from './DownloadList.model'

/** Include source ancestors as context while keeping only matching records selectable. */
export function buildDownloadTaskTree(
  records: DownloadRecord[],
  matches: DownloadRecord[],
  contexts: DownloadRecord[] = []
) {
  const tree = buildDownloadTaskTreeOrdered(records, matches, contexts)
  const children = new Map<string, DownloadRecord[]>()
  for (const group of tree.childGroups) {
    children.set(group.id, [...group.children])
  }
  return {
    roots: [...tree.roots],
    children,
    matchingIds: new Set(tree.matchingIds),
    contextIds: new Set(tree.contextIds)
  }
}
