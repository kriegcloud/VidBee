import {
  FADED_MS,
  makePlayerSoundWay,
  openPlayerSound,
  type PlayerSoundListener,
  type PlayerSoundOrder,
  type PlayerSoundSession,
  type PlayerSoundWay
} from './player-sound'

/** What the window tells its sound thread. */
export type CloseUpOrder = PlayerSoundOrder | { readonly _tag: 'Volume'; readonly volume: number }

/** Raise the small sounds of the videos in this window. It needs no other process and no download. */
export const startCloseUp = ({ onEnd, onProgress }: PlayerSoundListener): PlayerSoundSession => {
  let media: HTMLMediaElement | null = null
  let over = false
  let sound: { readonly node: AudioWorkletNode; readonly way: PlayerSoundWay } | undefined

  /** The sound of a video arrives as loud as the player is set. At 0 nothing arrives. */
  const tellVolume = (): void => {
    if (media && media.volume > 0) {
      const order: CloseUpOrder = { _tag: 'Volume', volume: media.volume }
      sound?.node.port.postMessage(order)
    }
  }
  const attach = (next: HTMLMediaElement | null): void => {
    media?.removeEventListener('volumechange', tellVolume)
    media = next
    media?.addEventListener('volumechange', tellVolume)
    tellVolume()
    sound?.way.attach(media)
  }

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
    sound = { node, way: makePlayerSoundWay(audio, node, rumble) }
    attach(media)
    sound.way.show(1)
    onProgress({ _tag: 'On' })
  }

  const end = (): void => {
    if (!over) {
      over = true
      media?.removeEventListener('volumechange', tellVolume)
      sound?.way.end()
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
    attach,
    compare: (held) => {
      if (!over) {
        sound?.way.show(held ? 0 : 1)
      }
    },
    end
  }
}
