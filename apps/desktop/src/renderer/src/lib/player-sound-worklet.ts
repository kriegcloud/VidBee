import { SPEECH_DENOISE_SAMPLE_RATE } from '@vidbee/transcription/SpeechDenoise.model'
import type { ClearVoiceOutput } from '../../../shared/ClearVoice.model'
import { makeClearVoiceMix } from './ClearVoiceMix.model'
import { makeCloseUpMix } from './CloseUpMix.model'
import type { ClearVoiceNews, ClearVoiceOrder } from './clear-voice-sound'
import type { CloseUpOrder } from './close-up-sound'

// The types of a sound thread are not in the library of TypeScript.
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare const registerProcessor: (
  name: string,
  processor: new (options: { processorOptions: { strength: number } }) => AudioWorkletProcessor
) => void

const milliseconds = (samples: number): number =>
  Math.round((samples / SPEECH_DENOISE_SAMPLE_RATE) * 1000)

/** The part of Clear voice in the sound thread of the window. It must never wait for anything. */
class ClearVoiceProcessor extends AudioWorkletProcessor {
  private readonly mix
  private sound: MessagePort | null = null
  private ended = false

  constructor({ processorOptions: { strength } }: { processorOptions: { strength: number } }) {
    super()
    this.mix = makeClearVoiceMix(strength)
    this.port.onmessage = ({ data }: MessageEvent<ClearVoiceOrder>) => this.obey(data)
  }

  private tell(news: ClearVoiceNews): void {
    this.port.postMessage(news)
  }

  private obey(order: ClearVoiceOrder): void {
    switch (order._tag) {
      case 'Compare':
        this.mix.compare(order.held)
        break
      case 'End': {
        this.sound?.close()
        this.ended = true
        const { all, most } = this.mix.late()
        this.tell({ _tag: 'Ended', late: milliseconds(all), most: milliseconds(most) })
        break
      }
      case 'Jump':
        this.mix.jump()
        break
      case 'Sound':
        this.sound = order.port
        this.sound.onmessage = ({ data }: MessageEvent<ClearVoiceOutput>) => this.mix.take(data)
        break
      default:
        this.mix.strengthen(order.decibels)
        break
    }
  }

  process([input]: Float32Array[][], [output]: Float32Array[][]): boolean {
    const [left, right] = output ?? []
    if (this.ended || !(left && right)) {
      return !this.ended
    }
    const piece = this.mix.process(input?.[0], input?.[1], left, right)
    if (piece) {
      // Electron loses a message that hands its memory over on the way to another process.
      this.sound?.postMessage(piece)
      if (this.mix.lost()) {
        this.tell({ _tag: 'Lost' })
      }
    }
    return true
  }
}

/** Close-up needs nobody else, so all of it happens here. */
class CloseUpProcessor extends AudioWorkletProcessor {
  private readonly mix = makeCloseUpMix()
  private ended = false

  constructor() {
    super()
    this.port.onmessage = ({ data }: MessageEvent<CloseUpOrder>) => {
      switch (data._tag) {
        case 'End':
          this.ended = true
          break
        case 'Jump':
          this.mix.jump()
          break
        default:
          this.mix.turn(data.volume)
          break
      }
    }
  }

  process([input]: Float32Array[][], [output]: Float32Array[][]): boolean {
    const [left, right] = output ?? []
    if (!this.ended && left && right) {
      this.mix.process(input?.[0], input?.[1], left, right)
    }
    return !this.ended
  }
}

registerProcessor('clear-voice', ClearVoiceProcessor)
registerProcessor('close-up', CloseUpProcessor)
