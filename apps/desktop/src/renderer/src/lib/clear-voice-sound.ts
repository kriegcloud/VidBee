import * as S from 'effect/Schema'
import { ClearVoiceStatus, clearVoiceChannel } from '../../../shared/ClearVoice.model'
import {
  makePlayerSoundWay,
  openPlayerSound,
  type PlayerSoundListener,
  type PlayerSoundOrder,
  type PlayerSoundProblem,
  type PlayerSoundSession,
  type PlayerSoundWay
} from './player-sound'

/** What the window tells its sound thread. */
export type ClearVoiceOrder =
  | PlayerSoundOrder
  | { readonly _tag: 'Compare'; readonly held: boolean }
  | { readonly _tag: 'Sound'; readonly port: MessagePort }
  | { readonly _tag: 'Strength'; readonly decibels: number }

/** What the sound thread tells its window. `Ended` has the milliseconds for which cleaned sound came too late. */
export type ClearVoiceNews =
  | { readonly _tag: 'Ended'; readonly late: number; readonly most: number }
  | { readonly _tag: 'Lost' }

/** The sound thread needs 95 ms before anything comes out. */
const FILLING = 0.12

const decodeStatus = S.decodeUnknownSync(ClearVoiceStatus)

/** Ask the application for a process that cleans, and send the sound of the videos through it. */
export const startClearVoice = (
  strength: number,
  { onEnd, onProgress }: PlayerSoundListener
): PlayerSoundSession => {
  const { port1: application, port2 } = new MessageChannel()
  let media: HTMLMediaElement | null = null
  let decibels = strength
  let over = false
  let sound: { readonly node: AudioWorkletNode; readonly way: PlayerSoundWay } | undefined

  const order = (message: ClearVoiceOrder, transfer: Transferable[] = []): void =>
    sound?.node.port.postMessage(message, transfer)

  const connect = async (port: MessagePort): Promise<void> => {
    const audio = await openPlayerSound()
    if (over) {
      port.close()
      return
    }
    const node = new AudioWorkletNode(audio, 'clear-voice', {
      channelCount: 2,
      channelCountMode: 'explicit',
      outputChannelCount: [2],
      processorOptions: { strength: decibels }
    })
    node.port.onmessage = ({ data: news }: MessageEvent<ClearVoiceNews>) => {
      if (news._tag === 'Lost') {
        fail('stopped')
      } else {
        console.info(`Clear voice was late for ${news.late} ms, at most ${news.most} ms at once.`)
      }
    }
    sound = { node, way: makePlayerSoundWay(audio, node) }
    order({ _tag: 'Sound', port }, [port])
    sound.way.attach(media)
    sound.way.show(1, FILLING)
    onProgress({ _tag: 'On' })
  }

  const end = (): void => {
    if (!over) {
      over = true
      application.close()
      sound?.way.end()
    }
  }
  const fail = (problem: PlayerSoundProblem): void => {
    if (!over) {
      end()
      onEnd(problem)
    }
  }

  application.onmessage = ({ data, ports: [port] }: MessageEvent) => {
    const status = decodeStatus(data)
    if (over) {
      return
    }
    switch (status._tag) {
      case 'Connected':
        if (port) {
          connect(port).catch((error: unknown) => {
            console.error('Clear voice cannot play:', error)
            fail('start')
          })
        }
        break
      case 'Failed':
        fail(status.problem)
        break
      default:
        onProgress(status)
        break
    }
  }
  onProgress({ _tag: 'Starting' })
  window.postMessage(clearVoiceChannel, '/', [port2])

  return {
    attach: (next) => {
      media = next
      sound?.way.attach(next)
    },
    compare: (held) => order({ _tag: 'Compare', held }),
    end,
    strengthen: (next) => {
      decibels = next
      order({ _tag: 'Strength', decibels })
    }
  }
}
