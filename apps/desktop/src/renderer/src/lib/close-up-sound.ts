import {
  FADED_MS,
  makePlayerSoundWay,
  openPlayerSound,
  type PlayerSoundListener,
  type PlayerSoundSession,
  type PlayerSoundWay
} from './player-sound'

/** Raise the small sounds of the videos in this window. It needs no other process and no download. */
export const startCloseUp = ({ onEnd, onProgress }: PlayerSoundListener): PlayerSoundSession => {
  let media: HTMLMediaElement | null = null
  let over = false
  let way: PlayerSoundWay | undefined

  const open = async (): Promise<void> => {
    const audio = await openPlayerSound()
    // Clear voice may still fade out, and the sound of a video goes only one way at a time.
    await new Promise((faded) => window.setTimeout(faded, FADED_MS))
    if (over) {
      return
    }
    // Without the rumble, and with a little more air. The steepness of the first one is the usual one, without a bump.
    const rumble = new BiquadFilterNode(audio, { Q: -3, frequency: 60, type: 'highpass' })
    const air = new BiquadFilterNode(audio, { frequency: 4000, gain: 3, type: 'highshelf' })
    const node = new AudioWorkletNode(audio, 'close-up', {
      channelCount: 2,
      channelCountMode: 'explicit',
      outputChannelCount: [2]
    })
    rumble.connect(air).connect(node)
    way = makePlayerSoundWay(audio, node, rumble)
    way.attach(media)
    way.show(1)
    onProgress({ _tag: 'On' })
  }

  const end = (): void => {
    if (!over) {
      over = true
      way?.end()
    }
  }
  open().catch((error: unknown) => {
    console.error('Close-up cannot play:', error)
    if (!over) {
      end()
      onEnd('closeUp')
    }
  })

  return {
    attach: (next) => {
      media = next
      way?.attach(next)
    },
    compare: (held) => {
      if (!over) {
        way?.show(held ? 0 : 1)
      }
    },
    end
  }
}
