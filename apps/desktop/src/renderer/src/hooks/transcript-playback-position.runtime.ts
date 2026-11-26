/**
 * Browser timer ports injected into the strict playback-position hook.
 *
 * **Example** (Register once at startup)
 *
 * ```ts
 * import { bindTranscriptPlaybackPositionRuntime } from "./transcript-playback-position.runtime.js"
 * bindTranscriptPlaybackPositionRuntime({ nowMillis: () => Date.now(), scheduleDeferred: window.setTimeout, clearDeferred: window.clearTimeout })
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptPlaybackPositionRuntime {
  readonly clearDeferred: (handle: number) => void;
  readonly nowMillis: () => number;
  readonly scheduleDeferred: (run: () => void, ms: number) => number;
}

const isRegistrationSlot = (value: unknown): value is { current?: TranscriptPlaybackPositionRuntime } =>
  typeof value === "object" && value !== null;

const registrationSlot = (): { current?: TranscriptPlaybackPositionRuntime } => {
  const key = "__vidbeeTranscriptPlaybackPositionRuntime";
  const slot = Reflect.get(globalThis, key);
  if (!isRegistrationSlot(slot)) {
    const next: { current?: TranscriptPlaybackPositionRuntime } = {};
    Reflect.set(globalThis, key, next);
    return next;
  }
  return slot;
};

/**
 * Publish timer ports for strict playback-position persistence.
 *
 * **Example** (Bind before createRoot)
 *
 * ```ts
 * import { bindTranscriptPlaybackPositionRuntime } from "./transcript-playback-position.runtime.js"
 * bindTranscriptPlaybackPositionRuntime({ nowMillis: () => 0, scheduleDeferred: () => 1, clearDeferred: () => undefined })
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const bindTranscriptPlaybackPositionRuntime = (runtime: TranscriptPlaybackPositionRuntime): void => {
  registrationSlot().current = runtime;
};

/**
 * Clear timer ports on renderer teardown.
 *
 * **Example** (Release slot)
 *
 * ```ts
 * import { releaseTranscriptPlaybackPositionRuntime } from "./transcript-playback-position.runtime.js"
 * releaseTranscriptPlaybackPositionRuntime()
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const releaseTranscriptPlaybackPositionRuntime = (): void => {
  const slot = registrationSlot();
  delete slot.current;
};

/**
 * Read the registered timer ports, if any.
 *
 * **Example** (Undefined before bind)
 *
 * ```ts
 * import { transcriptPlaybackPositionRuntime } from "./transcript-playback-position.runtime.js"
 * transcriptPlaybackPositionRuntime() // => undefined
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const transcriptPlaybackPositionRuntime = (): TranscriptPlaybackPositionRuntime | undefined =>
  registrationSlot().current;
