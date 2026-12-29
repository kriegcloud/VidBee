import { SherpaLive, SherpaNativeLoader } from '@vidbee/transcription/Sherpa.driver'
import { TranscriptionTimeLive } from '@vidbee/transcription/TranscriptionTime.layer'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as S from 'effect/Schema'
import type { MessagePortMain } from 'electron'
import { ClearVoiceInput, type ClearVoiceOutput } from '../../../shared/ClearVoice.model'
import { layer } from '../ClearVoiceCleaner.layer'
import { ClearVoiceCleaner } from '../ClearVoiceCleaner.service'

const sherpa = Layer.provide(SherpaLive, Layer.merge(SherpaNativeLoader, TranscriptionTimeLive))
const readInput = S.decodeUnknownSync(ClearVoiceInput)

/**
 * Clean the sound of one window until its port closes. A failure ends the process, and the application
 * tells the window.
 */
const serve = async (model: string, sound: MessagePortMain): Promise<void> => {
  const runtime = ManagedRuntime.make(Layer.provide(layer(model), sherpa))
  const { clean } = await runtime.runPromise(ClearVoiceCleaner)
  sound.on('message', ({ data }) => {
    const output: ClearVoiceOutput | null = Effect.runSync(clean(readInput(data)))
    if (output) {
      sound.postMessage(output)
    }
  })
  sound.on('close', () => process.exit(0))
  sound.start()
  process.parentPort.postMessage('ready')
}

process.parentPort.once('message', ({ data, ports: [sound] }) => {
  if (sound) {
    serve(String(data), sound).catch((error: unknown) => {
      console.error(error)
      process.exit(1)
    })
  }
})
