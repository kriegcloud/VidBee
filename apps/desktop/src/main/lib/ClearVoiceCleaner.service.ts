import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type { TranscriptionError } from "@vidbee/transcription/Transcription.errors";
import type * as Effect from "effect/Effect";
import type { ClearVoiceInput, ClearVoiceOutput } from "../../shared/ClearVoice.model.js";

const $I = $DesktopId.create("main/lib/ClearVoiceCleaner.service");

/**
 * Cleans the sound of one window. It answers null as long as nothing is ready, and always for an earlier place than the
 * one that came in.
 *
 * **Example** (Read the contract)
 *
 * ```ts
 * import { ClearVoiceCleaner } from "./ClearVoiceCleaner.service.js"
 * void ClearVoiceCleaner
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class ClearVoiceCleaner extends Context.Service<
  ClearVoiceCleaner,
  { readonly clean: (input: ClearVoiceInput) => Effect.Effect<ClearVoiceOutput | null, TranscriptionError> }
>()($I`ClearVoiceCleaner`) {}
