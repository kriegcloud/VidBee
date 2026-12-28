/** Connects the windows of VidBeep, which are pages of the same origin. */
const CHANNEL = 'vidbee.videos.playing'

/** Tell the main window that the player of this window has started a video. */
export const announceVideoPlaying = (): void => {
  const channel = new BroadcastChannel(CHANNEL)
  channel.postMessage(null)
  channel.close()
}

/** Call `listener` when another window starts a video. The result ends that. */
export const onVideoPlaying = (listener: () => void): (() => void) => {
  const channel = new BroadcastChannel(CHANNEL)
  channel.onmessage = listener
  return () => channel.close()
}
