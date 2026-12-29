import { SPEECH_DENOISE_SAMPLE_RATE } from '@vidbee/transcription/SpeechDenoise.model'
import type { ClearVoiceProblem } from '../../../shared/ClearVoice.model'
import workletUrl from './player-sound-worklet?worker&url'

/** Why the original plays again. `closeUp` means that Close-up does not run on this computer. */
export type PlayerSoundProblem = ClearVoiceProblem | 'closeUp'

/** How far a change of the sound is. The original plays until it is `On`. */
export type PlayerSoundProgress =
  | { readonly _tag: 'Fetching'; readonly received: number; readonly total: number | null }
  | { readonly _tag: 'On' }
  | { readonly _tag: 'Starting' }

export interface PlayerSoundListener {
  /** It ended on its own, and the original plays again. */
  readonly onEnd: (problem: PlayerSoundProblem) => void
  readonly onProgress: (progress: PlayerSoundProgress) => void
}

/** Something that changes the sound of the videos of this window until it ends. */
export interface PlayerSoundSession {
  /** Change the sound of this video from now on. */
  readonly attach: (media: HTMLMediaElement | null) => void
  /** Play the original as long as this is true. */
  readonly compare: (held: boolean) => void
  readonly end: () => void
  /** Only Clear voice has a strength. */
  readonly strengthen?: (decibels: number) => void
}

/** What both kinds of sound thread obey. */
export type PlayerSoundOrder = { readonly _tag: 'End' } | { readonly _tag: 'Jump' }

/** Seconds for the change between the video itself and the sound thread. */
const FADE = 0.02
/** Milliseconds after which such a change is over. */
export const FADED_MS = 60
/** After a pause the last part of the sound still has to come out. */
const REST_MS = 500

/** Made at the first use, one for the whole window, because a video stays with the first one that took it. */
let context: AudioContext | undefined
let isReady: Promise<void> | undefined
/** A video can be taken only once. After that its sound comes from here, also when nothing changes it. */
const sources = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>()
/** The way that the sound of a video goes now. */
const ways = new WeakMap<HTMLMediaElement, AudioWorkletNode>()
/** The video that needs the sound to run. The one before may stop after this one has started. */
let playing: HTMLMediaElement | null = null
let resting = 0

const sourceOf = (audio: AudioContext, media: HTMLMediaElement): MediaElementAudioSourceNode => {
  const known = sources.get(media)
  if (known) {
    return known
  }
  const source = audio.createMediaElementSource(media)
  sources.set(media, source)
  const wake = (): void => {
    playing = media
    window.clearTimeout(resting)
    void audio.resume()
  }
  const rest = (): void => {
    if (playing === media) {
      window.clearTimeout(resting)
      resting = window.setTimeout(() => void audio.suspend(), REST_MS)
    }
  }
  media.addEventListener('play', wake)
  media.addEventListener('pause', rest)
  // A video that goes away is emptied, and then it no longer says that it was paused.
  media.addEventListener('emptied', rest)
  wake()
  if (media.paused) {
    rest()
  }
  return source
}

/** The sound of this window with its sound thread ready. */
export const openPlayerSound = async (): Promise<AudioContext> => {
  context ??= new AudioContext({ sampleRate: SPEECH_DENOISE_SAMPLE_RATE })
  isReady ??= context.audioWorklet.addModule(workletUrl)
  try {
    await isReady
  } catch (error) {
    isReady = undefined
    throw error
  }
  return context
}

/** The way of a video through the sound thread, with the video itself beside it. */
export interface PlayerSoundWay {
  readonly attach: (media: HTMLMediaElement | null) => void
  readonly end: () => void
  /** Fade to the sound thread, or back to the video itself, after this many seconds. */
  readonly show: (part: 0 | 1, after?: number) => void
}

/** Lead the sound through these nodes. The last one runs in the sound thread and obeys `Jump` and `End`. */
export const makePlayerSoundWay = (
  audio: AudioContext,
  node: AudioWorkletNode,
  first: AudioNode = node
): PlayerSoundWay => {
  const direct = audio.createGain()
  const wet = audio.createGain()
  let media: HTMLMediaElement | null = null
  direct.connect(audio.destination)
  node.connect(wet).connect(audio.destination)
  wet.gain.value = 0

  const order = (message: PlayerSoundOrder): void => node.port.postMessage(message)
  const jump = (): void => order({ _tag: 'Jump' })

  /** The video plays on by itself, without anything in between. */
  const release = (): void => {
    if (!media) {
      return
    }
    media.removeEventListener('seeking', jump)
    // Somebody may have switched something on again in the meantime.
    if (ways.get(media) === node) {
      const source = sourceOf(audio, media)
      source.disconnect()
      source.connect(audio.destination)
      ways.delete(media)
    }
  }

  const show = (part: 0 | 1, after = 0): void => {
    const from = audio.currentTime + after
    for (const [{ gain }, goal] of [
      [wet, part],
      [direct, 1 - part]
    ] as const) {
      gain.cancelScheduledValues(0)
      // It begins where it is now, so asking twice changes nothing.
      gain.setValueAtTime(gain.value, from)
      gain.linearRampToValueAtTime(goal, from + FADE)
    }
  }

  return {
    attach: (next) => {
      if (next === media) {
        return
      }
      release()
      media = next
      if (!media) {
        return
      }
      const source = sourceOf(audio, media)
      source.disconnect()
      source.connect(direct)
      source.connect(first)
      ways.set(media, node)
      media.addEventListener('seeking', jump)
      // What was learned about the video before says nothing about this one.
      jump()
    },
    end: () => {
      show(0)
      window.setTimeout(() => {
        release()
        order({ _tag: 'End' })
        node.disconnect()
      }, FADED_MS)
    },
    show
  }
}
