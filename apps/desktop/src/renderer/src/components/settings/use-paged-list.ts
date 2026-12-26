import { useCallback, useRef, useState } from 'react'

export interface Page<T> {
  items: T[]
  nextCursor: string | null
}

/** Paged account records that ignore a page which arrives after the list was replaced. */
export function usePagedList<T extends { id: string }>(
  fetchPage: (cursor: string) => Promise<Page<T>>
) {
  const [page, setPage] = useState<Page<T>>({ items: [], nextCursor: null })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const version = useRef(0)
  const { nextCursor } = page

  /** Forget a page that is still loading. */
  const cancel = useCallback((): void => {
    version.current++
    setLoading(false)
    setError(false)
  }, [])

  /** Show a fresh first page, or nothing after signing out. */
  const replace = useCallback(
    (next: Page<T> | null): void => {
      cancel()
      setPage(next ?? { items: [], nextCursor: null })
    },
    [cancel]
  )

  /** Append the next page once, without records that are already shown. */
  const loadMore = useCallback(async (): Promise<void> => {
    if (!nextCursor) {
      return
    }
    const request = ++version.current
    setLoading(true)
    setError(false)
    try {
      const next = await fetchPage(nextCursor)
      if (request === version.current) {
        setPage((current) => ({
          items: [
            ...current.items,
            ...next.items.filter((item) => !current.items.some((old) => old.id === item.id))
          ],
          nextCursor: next.nextCursor
        }))
      }
    } catch {
      if (request === version.current) {
        setError(true)
      }
    } finally {
      if (request === version.current) {
        setLoading(false)
      }
    }
  }, [fetchPage, nextCursor])

  return { ...page, cancel, error, loading, loadMore, replace }
}
