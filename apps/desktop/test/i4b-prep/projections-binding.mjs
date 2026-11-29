import { makeBrowserCookieSession } from '@renderer/store/BrowserCookies.atoms'
import * as baseCookies from '@renderer/store/cookie-setup'
import { makeCookieProjection } from '@renderer/store/i4b-prep/cookie-setup.projection'
import { makeLegacyVideo } from '@renderer/store/i4b-prep/video.legacy'
import { makeMetadataSession } from '@renderer/store/Metadata.atoms'
import * as baseVideo from '@renderer/store/video'

export const bindProjections = (request, t) => {
  const metadata = makeMetadataSession()
  const cookies = makeBrowserCookieSession()
  const video = makeLegacyVideo(metadata, { getVideoInfoWithCommand: request }, t)
  return {
    cookies,
    sides: [
      { video: baseVideo, prompt: baseCookies },
      { video, prompt: makeCookieProjection(cookies) }
    ]
  }
}
