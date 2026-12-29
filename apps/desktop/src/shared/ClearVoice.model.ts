import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import { FloatSamples } from "@vidbee/transcription/WaveSamples.model";
import * as S from "effect/Schema";

const $I = $DesktopId.create("shared/ClearVoice.model");

/**
 * How far everything but the voice is lowered, in decibels. 30 dB is the strongest setting and the first one.
 *
 * **Example** (Read a strength)
 *
 * ```ts
 * import { ClearVoiceStrength } from "./ClearVoice.model.js"
 * import * as S from "effect/Schema"
 * S.is(ClearVoiceStrength)(12) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ClearVoiceStrength = S.Int.check(S.isBetween({ maximum: 30, minimum: 6 })).pipe(
  $I.annoteSchema("ClearVoiceStrength", { description: "How far other sound is lowered, in decibels." })
);
/**
 * Decoded strength. See {@link ClearVoiceStrength} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type ClearVoiceStrength = typeof ClearVoiceStrength.Type;

/**
 * The strength before anybody chose one.
 *
 * **Example** (Start with the strongest setting)
 *
 * ```ts
 * import { defaultClearVoiceStrength } from "./ClearVoice.model.js"
 * defaultClearVoiceStrength // => 30
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const defaultClearVoiceStrength: ClearVoiceStrength = 30;

/**
 * Why a window plays the original sound again.
 *
 * **Details**
 *
 * `download` means that the model could not be fetched, `start` that it did not run on this computer, and `stopped` that
 * the cleaning ended or fell behind while a video was playing.
 *
 * **Example** (Read a problem)
 *
 * ```ts
 * import { ClearVoiceProblem } from "./ClearVoice.model.js"
 * ClearVoiceProblem.literals // => ["download", "start", "stopped"]
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ClearVoiceProblem = LiteralKit(["download", "start", "stopped"]).pipe(
  $I.annoteSchema("ClearVoiceProblem", { description: "Why a window plays the original sound again." })
);
/**
 * Decoded problem. See {@link ClearVoiceProblem} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type ClearVoiceProblem = typeof ClearVoiceProblem.Type;

/**
 * What the application tells a window that asked for Clear voice, over the port that the window sent along.
 *
 * **Details**
 *
 * `Fetching` comes only before the first use. `Connected` brings the port for the sound with it. `Failed` is the last
 * message. The window ends the cleaning by closing its port.
 *
 * **Example** (Report the download)
 *
 * ```ts
 * import type { ClearVoiceStatus } from "./ClearVoice.model.js"
 * export const half: ClearVoiceStatus = { _tag: "Fetching", received: 5, total: 10 }
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ClearVoiceStatus = S.TaggedUnion({
  Connected: {},
  Failed: { problem: ClearVoiceProblem },
  Fetching: { received: S.Finite, total: S.NullOr(S.Finite) },
}).pipe($I.annoteSchema("ClearVoiceStatus", { description: "What a window learns about its Clear voice." }));
/**
 * Decoded status. See {@link ClearVoiceStatus} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type ClearVoiceStatus = typeof ClearVoiceStatus.Type;

/**
 * One piece of sound on its way to the cleaning process: the middle of both channels.
 *
 * **Details**
 *
 * `at` is the place of its first sample since the window began to send. A piece that does not follow the last one starts
 * a new sound. `jumped` says that somebody went to another place in the video.
 *
 * **Example** (Send silence)
 *
 * ```ts
 * import type { ClearVoiceInput } from "./ClearVoice.model.js"
 * export const silence: ClearVoiceInput = { at: 0, jumped: false, samples: new Float32Array(480) }
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ClearVoiceInput = S.Struct({
  at: S.Int,
  jumped: S.Boolean,
  samples: FloatSamples,
}).pipe($I.annoteSchema("ClearVoiceInput", { description: "One piece of sound to clean." }));
/**
 * Decoded piece. See {@link ClearVoiceInput} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type ClearVoiceInput = typeof ClearVoiceInput.Type;

/**
 * The cleaned sound for a piece that was sent before.
 *
 * **Details**
 *
 * `doubt` goes from 0, trust the model, to 1, play the weaker version, because the model leaves nearly nothing and may
 * have erased a voice.
 *
 * **Example** (Answer silence)
 *
 * ```ts
 * import type { ClearVoiceOutput } from "./ClearVoice.model.js"
 * export const silence: ClearVoiceOutput = { at: 0, doubt: 0, samples: new Float32Array(480) }
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ClearVoiceOutput = S.Struct({
  at: S.Int,
  doubt: S.Finite,
  samples: FloatSamples,
}).pipe($I.annoteSchema("ClearVoiceOutput", { description: "One piece of cleaned sound." }));
/**
 * Decoded piece. See {@link ClearVoiceOutput} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type ClearVoiceOutput = typeof ClearVoiceOutput.Type;

/**
 * The channel on which a window sends its port, first to its preload script and then to the application.
 *
 * **Example** (Ask for Clear voice)
 *
 * ```ts
 * import { clearVoiceChannel } from "./ClearVoice.model.js"
 * const { port1, port2 } = new MessageChannel()
 * port1.onmessage = ({ data }) => console.info(data)
 * window.postMessage(clearVoiceChannel, "/", [port2])
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const clearVoiceChannel = "vidbeep:clear-voice";
