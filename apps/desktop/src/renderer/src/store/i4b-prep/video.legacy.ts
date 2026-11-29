import { atom } from 'jotai'
import type { MetadataSession, VideoInfoCommandResult } from '../Metadata.atoms'
import { makeBoundVideo } from './video.bound'

/**
 * Positional renderer composition for the dialog. The read remains unknown until the consumer
 * decision is made. The old store/video.ts remains available to its original importers.
 */
export const makeLegacyVideo = (
  session: MetadataSession,
  download: { getVideoInfoWithCommand(url: string): Promise<VideoInfoCommandResult> },
  translate: (key: 'errors.fetchInfoFailed') => string
) => {
  const { begin, publish, fail, finish, revision, ...projection } = makeBoundVideo(session)
  const fetchFailed = () => translate('errors.fetchInfoFailed')
  const fetchVideoInfoAtom = atom(null, async (_get, set, url: string) => {
    const requestId = begin()
    set(revision, (current) => current + 1)
    try {
      const result = await download.getVideoInfoWithCommand(url)
      publish({ requestId, result, url, fetchFailed })
    } catch (error) {
      fail(requestId, error)
    } finally {
      if (finish(requestId)) {
        set(revision, (current) => current + 1)
      }
    }
  })
  return { ...projection, fetchVideoInfoAtom }
}
