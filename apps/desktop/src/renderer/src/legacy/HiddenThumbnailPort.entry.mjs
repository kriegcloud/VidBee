import { createContext, createElement, useCallback, useContext } from 'react'

/**
 * The positional legacy thumbnail operation available inside a hidden capture tree.
 *
 * @typedef {{ readonly getThumbnailPath: (url: string) => Promise<string | null> }} HiddenThumbnailPort
 */

const hiddenThumbnail = createContext(/** @type {HiddenThumbnailPort | undefined} */ (undefined))

/**
 * Supply capture's legacy thumbnail lookup to both desktop image entry points.
 *
 * @param {{ children: import('react').ReactNode, port: HiddenThumbnailPort }} props
 */
export function HiddenThumbnailProvider({ children, port }) {
  return createElement(hiddenThumbnail.Provider, { value: port }, children)
}

/**
 * Resolve images with the hidden port when this tree supplies it, or with the visible resolver.
 *
 * @param {(url: string) => Promise<string | undefined>} resolveVisible
 */
export function useCaptureThumbnailResolver(resolveVisible) {
  const port = useContext(hiddenThumbnail)
  return useCallback(
    async (/** @type {string} */ url) => {
      if (port === undefined) {
        return resolveVisible(url)
      }
      try {
        return (await port.getThumbnailPath(url)) ?? undefined
      } catch {
        return undefined
      }
    },
    [port, resolveVisible]
  )
}
