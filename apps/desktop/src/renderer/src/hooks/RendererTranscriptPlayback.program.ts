import { isNativelyPlayableAudio } from "@shared/utils/native-playable";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as S from "effect/Schema";

/**
 * Result returned after attaching non-native media for playback.
 *
 * @category models
 * @since 0.0.0
 */
export interface PlayerAttachResult {
  readonly playablePath: string | null;
  readonly reason: string | null;
}

/**
 * Player attach failure surfaced from strict renderer ports.
 *
 * **Example** (Tagged error)
 *
 * ```ts
 * import { TranscriptMediaPlayerFailure } from "./RendererTranscriptPlayback.program.js"
 * new TranscriptMediaPlayerFailure({ message: "attach failed" })._tag // => "TranscriptMediaPlayerFailure"
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export class TranscriptMediaPlayerFailure extends S.TaggedError<
  TranscriptMediaPlayerFailure,
  { readonly brand: unique symbol }
>()("TranscriptMediaPlayerFailure", { message: S.String }) {}

/**
 * Player attach ports for strict transcript media preparation.
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptMediaPlayerPorts {
  readonly attach: (input: {
    readonly filePath: string;
  }) => Effect.Effect<PlayerAttachResult, TranscriptMediaPlayerFailure>;
  readonly detach: Effect.Effect<void, TranscriptMediaPlayerFailure>;
}

/**
 * Prepared media path outcome for the in-page player.
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptMediaPrepareResult {
  readonly error: string | null;
  readonly playablePath: string | null;
}

/**
 * Prepare a Chromium-playable local path for the in-page Video.js player.
 *
 * **Example** (Fast audio path)
 *
 * ```ts
 * import { prepareTranscriptMedia } from "./RendererTranscriptPlayback.program.js"
 * const ports = { attach: () => Effect.succeed({ playablePath: "/x", reason: null }), detach: Effect.void }
 * // prepareTranscriptMedia(ports, "/song.mp3") // => playablePath "/song.mp3"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const prepareTranscriptMedia = Effect.fn("prepareTranscriptMedia")(function* (
  ports: TranscriptMediaPlayerPorts,
  filePath: string | null
) {
  if (filePath === null || filePath.length === 0) {
    yield* ports.detach;
    return { error: null, playablePath: null } satisfies TranscriptMediaPrepareResult;
  }
  if (isNativelyPlayableAudio(filePath)) {
    yield* ports.detach;
    return { error: null, playablePath: filePath } satisfies TranscriptMediaPrepareResult;
  }
  return yield* Effect.map(
    ports.attach({ filePath }),
    (attached) =>
      ({
        error: attached.reason ?? null,
        playablePath: attached.playablePath,
      }) satisfies TranscriptMediaPrepareResult
  ).pipe(
    Effect.orElseSucceed(
      (failure) =>
        ({
          error: failure instanceof Error ? failure.message : String(failure),
          playablePath: null,
        }) satisfies TranscriptMediaPrepareResult
    )
  );
});

/**
 * Map detach to an optional string trace used in differential tests.
 *
 * **Example** (Record detach)
 *
 * ```ts
 * import { detachTranscriptMedia } from "./RendererTranscriptPlayback.program.js"
 * // detachTranscriptMedia(ports) // => Option.none after detach
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const detachTranscriptMedia = Effect.fn("detachTranscriptMedia")(function* (ports: TranscriptMediaPlayerPorts) {
  const { detach } = ports;
  yield* detach;
  return Option.none<string>();
});
