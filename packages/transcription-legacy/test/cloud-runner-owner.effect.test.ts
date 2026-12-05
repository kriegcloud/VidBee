import { expect, it } from '@effect/vitest'
import { CloudTranscription } from '@vidbee/transcription/CloudTranscription.service'
import { HostFailure } from '@vidbee/transcription/Transcription.errors'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { cloudRunnerLayer } from '../src/attachments'
import { runCloudTranscription } from '../src/cloud-runner'

it.effect('lends the retained cloud runner across desktop scopes and preserves the original pre-abort', () =>
  Effect.gen(function* () {
    const acquire = Effect.scoped(Layer.build(cloudRunnerLayer)).pipe(
      Effect.map((context) => Context.get(context, CloudTranscription))
    )
    const native = yield* acquire
    expect(yield* acquire).toBe(native)
    const original = new Error('fixture aborted')
    const input = {
      accountId: 'fixture',
      taskId: 'fixture',
      sourceFilePath: 'must-not-open.wav',
      workRoot: 'must-not-create',
      ffmpegPath: 'must-not-start',
      modelId: 'fixture',
      signal: AbortSignal.abort(original)
    }
    const abort = HostFailure.make({ operation: 'abort', cause: original, legacyMessage: original.message })
    const nativeFailure = yield* native.run(input, {
      checkAbort: Effect.fail(abort),
      progress: () => Effect.die('must not publish'),
      partial: () => Effect.die('must not publish'),
      transcribe: () => Effect.die('must not send'),
      failureInfo: () => Effect.die('must not inspect')
    }).pipe(Effect.flip)
    expect(nativeFailure).toBe(abort)
    const legacy = yield* Effect.tryPromise({
      try: () => runCloudTranscription({
        ...input,
        onProgress() { throw new Error('must not publish') },
        onPartial() { throw new Error('must not publish') },
        transcribe() { throw new Error('must not send') }
      }),
      catch: (error) => error
    }).pipe(Effect.flip)
    expect(legacy).toBe(original)
  })
)
