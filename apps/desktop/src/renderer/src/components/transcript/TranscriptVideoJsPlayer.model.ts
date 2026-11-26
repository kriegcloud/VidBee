import { dual } from "effect/Function";
import * as S from "effect/Schema";

const readField = (value: unknown, key: string): unknown => {
  if (value === null || value === undefined) {
    throw new TypeError(`Cannot read properties of ${String(value)} (reading '${key}')`);
  }
  return Reflect.get(Object(value), key, value);
};

const isPresent = <A>(value: A): value is NonNullable<A> => Boolean(value);

const hasCurrentTime = (media: object): media is object & { currentTime: unknown } => Reflect.has(media, "currentTime");

const seekPlayerBody = (
  store: { readonly seek?: (seconds: number) => unknown },
  media: unknown,
  seconds: number
): void => {
  if (typeof store.seek === "function") {
    void store.seek(seconds);
  }
  if (media !== null && media !== undefined && typeof media === "object" && hasCurrentTime(media)) {
    media.currentTime = seconds;
  }
};

// Model all in-process numbers without adding runtime validation.
const PlaybackNumber = S.declare((value: unknown): value is number => typeof value === "number");

const PlayerClockSchema = S.Struct({ currentTime: PlaybackNumber, duration: PlaybackNumber });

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
export const readPlayerClock = (state: unknown): typeof PlayerClockSchema.Type => {
  const clock = {
    get currentTime(): unknown {
      return readField(state, "currentTime");
    },
    get duration(): unknown {
      return readField(state, "duration");
    },
  };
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
  const snapshot = {
    get error(): unknown {
      return readField(state, "error");
    },
  };
  if (typeof snapshot.error === "string" && snapshot.error.length > 0) {
    return snapshot.error;
  }
  const message = {
    get value(): unknown {
      return readField(snapshot.error, "message");
    },
  };
  if (
    isPresent(snapshot.error) &&
    typeof snapshot.error === "object" &&
    "message" in snapshot.error &&
    typeof message.value === "string" &&
    message.value.length > 0
  ) {
    return message.value;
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
  if (media === null || media === undefined || typeof media !== "object" || !Reflect.has(media, "error")) {
    return null;
  }
  const mediaError = readField(media, "error");
  const hasMediaError = Boolean(mediaError);
  if (!hasMediaError) {
    return null;
  }
  const fields = {
    get message(): unknown {
      return readField(mediaError, "message");
    },
    get code(): unknown {
      return readField(mediaError, "code");
    },
  };
  if (typeof fields.message === "string" && fields.message.length > 0) {
    return fields.message;
  }
  return typeof fields.code === "number" ? `media-error-${fields.code}` : "media-error";
};
