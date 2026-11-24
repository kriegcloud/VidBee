import { dual } from "effect/Function";

const seekPlayerBody = (
  store: { readonly seek?: (seconds: number) => unknown },
  media: unknown,
  seconds: number
): void => {
  if (typeof store.seek === "function") {
    void store.seek(seconds);
  }
  if (media !== null && media !== undefined && typeof media === "object" && "currentTime" in media) {
    const element = media as { currentTime: number };
    element.currentTime = seconds;
  }
};

/**
 * Seek through the Video.js store and the media element.
 *
 * **Example** (Set element currentTime)
 * ```ts
 * import { seekPlayer } from "./TranscriptVideoJsPlayer.model.js";
 * const media = { currentTime: 0 };
 * seekPlayer({ seek: (s) => void s }, media, 12);
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const seekPlayer: {
  (media: unknown, seconds: number): (store: { readonly seek?: (seconds: number) => unknown }) => void;
  (store: { readonly seek?: (seconds: number) => unknown }, media: unknown, seconds: number): void;
} = dual(3, seekPlayerBody);

/**
 * Read currentTime/duration from a Video.js store snapshot.
 *
 * **Example** (Default to zero)
 * ```ts
 * import { readPlayerClock } from "./TranscriptVideoJsPlayer.model.js";
 * readPlayerClock({ currentTime: 3.5, duration: 90 }).currentTime;
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const readPlayerClock = (state: unknown): { readonly currentTime: number; readonly duration: number } => {
  const clock = state as { currentTime?: unknown; duration?: unknown };
  return {
    currentTime: typeof clock.currentTime === "number" ? clock.currentTime : 0,
    duration: typeof clock.duration === "number" ? clock.duration : 0,
  };
};

/**
 * Read a Video.js media error message from the player store.
 *
 * **Example** (String error)
 * ```ts
 * import { readPlayerError } from "./TranscriptVideoJsPlayer.model.js";
 * readPlayerError({ error: "decode failed" });
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const readPlayerError = (state: unknown): string | null => {
  const snapshot = state as { error?: unknown };
  if (typeof snapshot.error === "string" && snapshot.error.length > 0) {
    return snapshot.error;
  }
  const errorValue = snapshot.error;
  if (errorValue !== null && errorValue !== undefined && typeof errorValue === "object" && "message" in errorValue) {
    const message = (errorValue as { readonly message?: unknown }).message;
    if (typeof message === "string" && message.length > 0) {
      return message;
    }
  }
  return null;
};

/**
 * Read a native media element error, used when Video.js store state is empty.
 *
 * **Example** (MediaError message)
 * ```ts
 * import { readMediaElementError } from "./TranscriptVideoJsPlayer.model.js";
 * readMediaElementError({ error: { message: "network", code: 2 } });
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const readMediaElementError = (media: unknown): string | null => {
  if (media === null || media === undefined || typeof media !== "object" || !("error" in media)) {
    return null;
  }
  const mediaError = (media as { readonly error?: { code?: number; message?: string } | null }).error ?? null;
  if (mediaError === null) {
    return null;
  }
  if (typeof mediaError.message === "string" && mediaError.message.length > 0) {
    return mediaError.message;
  }
  return typeof mediaError.code === "number" ? `media-error-${mediaError.code}` : "media-error";
};
