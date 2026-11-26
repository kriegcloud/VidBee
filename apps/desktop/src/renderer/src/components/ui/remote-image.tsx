import { APP_PROTOCOL_SCHEME } from '@shared/constants'
import {
  RemoteImage as SharedRemoteImage,
  type RemoteImageProps as SharedRemoteImageProps,
  RemoteImageProvider as SharedRemoteImageProvider
} from '@vidbee/ui/components/ui/remote-image'
import * as Effect from 'effect/Effect'
import { type ReactNode, useCallback, useMemo } from 'react'
import { ipcServices } from '../../lib/ipc'
import { buildDesktopLocalImagePrefixes, thumbnailCachePath } from './RemoteImage.model'

type RemoteImageProps = Omit<SharedRemoteImageProps, 'cacheResolver' | 'localUrlPrefixes'>

/**
 * Resolve a remote image URL to a CSP-safe local thumbnail path.
 */
function useDesktopImageCache() {
  return useCallback(
    async (url: string): Promise<string | undefined> =>
      Effect.runPromise(
        thumbnailCachePath(url, {
          getThumbnailPath: (input) =>
            Effect.tryPromise({
              try: () => ipcServices.thumbnail.getThumbnailPath(input),
              catch: (error) => error
            }).pipe(Effect.orDie)
        })
      ),
    []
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
