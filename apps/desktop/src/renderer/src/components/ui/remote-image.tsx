import { APP_PROTOCOL_SCHEME } from '@shared/constants'
import {
  RemoteImage as SharedRemoteImage,
  type RemoteImageProps as SharedRemoteImageProps,
  RemoteImageProvider as SharedRemoteImageProvider
} from '@vidbee/ui/components/ui/remote-image'
import * as Effect from 'effect/Effect'
import { createContext, type ReactNode, useCallback, useContext, useMemo } from 'react'
import { ipcServices, visibleLegacyPorts } from '../../lib/ipc'
import { buildDesktopLocalImagePrefixes, thumbnailCachePath } from './RemoteImage.model'

type RemoteImageProps = Omit<SharedRemoteImageProps, 'cacheResolver' | 'localUrlPrefixes'>
const VisibleImageCache = createContext(false)

/**
 * The one positional legacy thumbnail method a hidden capture tree may use.
 * The capture shell takes it from the raw legacy proxy; it carries no other authority.
 */
export interface HiddenThumbnailPort {
  readonly getThumbnailPath: (url: string) => Promise<string | null>
}
const HiddenThumbnail = createContext<HiddenThumbnailPort | undefined>(undefined)

/** Supply the capture shell's legacy thumbnail method to both desktop image entry points. */
export function HiddenThumbnailProvider({
  children,
  port
}: {
  children: ReactNode
  port: HiddenThumbnailPort
}) {
  return <HiddenThumbnail.Provider value={port}>{children}</HiddenThumbnail.Provider>
}

/**
 * Resolve a remote image URL to a CSP-safe local thumbnail path.
 */
function useDesktopImageCache() {
  const visible = useContext(VisibleImageCache)
  // A capture shell supplies its own legacy method; it never reaches the visible resolver.
  const hidden = useContext(HiddenThumbnail)
  return useCallback(
    async (url: string): Promise<string | undefined> =>
      Effect.runPromise(
        thumbnailCachePath(url, {
          getThumbnailPath: (url) =>
            Effect.tryPromise({
              try: () => {
                if (visible) {
                  return ipcServices.thumbnail.getThumbnailPath(url)
                }
                if (hidden !== undefined) {
                  return hidden.getThumbnailPath(url)
                }
                return visibleLegacyPorts().hiddenThumbnail(url)
              },
              catch: (error) => error
            }).pipe(Effect.orDie)
        })
      ),
    [visible, hidden]
  )
}

/** Use the visible document's selected resolver only inside the mounted app layout. */
export function VisibleRemoteImageProvider({ children }: { children: ReactNode }) {
  return (
    <VisibleImageCache.Provider value={true}>
      <RemoteImageProvider>{children}</RemoteImageProvider>
    </VisibleImageCache.Provider>
  )
}

/**
 * Provide the desktop thumbnail cache to shared RemoteImage consumers.
 */
export function RemoteImageProvider({ children }: { children: ReactNode }) {
  const cacheResolver = useDesktopImageCache()
  const localUrlPrefixes = useMemo(
    () => [...buildDesktopLocalImagePrefixes(APP_PROTOCOL_SCHEME)],
    []
  )
  return (
    <SharedRemoteImageProvider cacheResolver={cacheResolver} localUrlPrefixes={localUrlPrefixes}>
      {children}
    </SharedRemoteImageProvider>
  )
}

/**
 * Desktop image that caches HTTP URLs through the main-process thumbnail service.
 */
export function RemoteImage(props: RemoteImageProps) {
  const cacheResolver = useDesktopImageCache()
  const localUrlPrefixes = useMemo(
    () => [...buildDesktopLocalImagePrefixes(APP_PROTOCOL_SCHEME)],
    []
  )

  return (
    <SharedRemoteImage
      cacheResolver={cacheResolver}
      localUrlPrefixes={localUrlPrefixes}
      {...props}
    />
  )
}
