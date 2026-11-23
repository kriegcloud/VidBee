import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { makeLimiter } from "./Concurrency.layer.js";
import { carry } from "./MediaFiles.driver.js";
import type { MainFailure } from "./MainFailure.errors.js";

const defaultMaxBytes = 10 * 1024 * 1024;
const defaultTimeoutMs = 15_000;
const maxConcurrentFetches = 4;

/**
 * One admitted thumbnail response. The deadline covers this body, not the slot queue.
 *
 * @category models
 * @since 0.0.0
 */
export interface ThumbnailBody {
  readonly buffer: Uint8Array;
  readonly contentType: string | null;
}

/**
 * Fetch used by the thumbnail driver. The signal is the attempt deadline.
 *
 * @category models
 * @since 0.0.0
 */
export interface ThumbnailFetch {
  readonly fetch: (url: string, signal: AbortSignal) => Promise<Response>;
}

const imageType = (contentType: string | null): boolean => {
  if (contentType === null) return true;
  const type = Str.toLowerCase(contentType);
  return Str.startsWith("image/")(type) || Str.startsWith("application/octet-stream")(type);
};

const readBody = Effect.fn("ThumbnailHttp.readBody")(function* (
  response: Response,
  maxBytes: number
): Effect.fn.Return<Uint8Array, MainFailure> {
  if (response.body === null) return yield* carry("thumbnail", new Error("Thumbnail response has no body"));
  const reader = response.body.getReader();
  const chunks: Array<Uint8Array> = [];
  let bytes = 0;
  try {
    while (true) {
      const chunk = yield* Effect.tryPromise({
        try: () => reader.read(),
        catch: (original) => carry("thumbnail", original),
      });
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) return yield* carry("thumbnail", new Error("Thumbnail exceeds size limit"));
      chunks.push(chunk.value);
    }
  } finally {
    yield* Effect.tryPromise({
      try: () => reader.cancel().then(() => undefined),
      catch: () => carry("thumbnail", new Error("Thumbnail reader cancel failed")),
    }).pipe(Effect.ignore);
    reader.releaseLock();
  }
  if (bytes === 0) return yield* carry("thumbnail", new Error("Thumbnail response is empty"));
  const body = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
});

/**
 * Fetches one thumbnail after a shared slot is acquired. Timeout starts only then.
 *
 * **Example** (The shared fetch gate admits four)
 *
 * ```ts
 * import { thumbnailFetchSlots } from "./ThumbnailHttp.driver.js"
 * thumbnailFetchSlots === 4
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const thumbnailFetchSlots = maxConcurrentFetches;

/**
 * Builds the process-wide thumbnail fetch. Callers share its four slots.
 *
 * **Example** (The driver is an effect)
 *
 * ```ts
 * import { makeThumbnailHttp } from "./ThumbnailHttp.driver.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(makeThumbnailHttp({ fetch: () => Promise.reject(new Error("unused")) })) === true
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeThumbnailHttp = (host: ThumbnailFetch) =>
  Effect.map(makeLimiter(maxConcurrentFetches), (limiter) => {
    const fetchThumbnail = Effect.fn("ThumbnailHttp.fetch")(function* (
      url: string,
      options?: { readonly maxBytes?: number; readonly timeoutMs?: number }
    ): Effect.fn.Return<ThumbnailBody, MainFailure> {
      const maxBytes = options?.maxBytes ?? defaultMaxBytes;
      return yield* limiter.run(
        Effect.gen(function* () {
          const timeoutMs = options?.timeoutMs ?? defaultTimeoutMs;
          const response = yield* Effect.tryPromise({
            try: () => host.fetch(url, AbortSignal.timeout(timeoutMs)),
            catch: (original) => carry("thumbnail", original),
          });
          const contentType = response.headers.get("content-type");
          const length = Number(response.headers.get("content-length"));
          if (!response.ok || length > maxBytes || !imageType(contentType)) {
            const body = response.body;
            yield* Effect.tryPromise({
              try: () => (body === null ? Promise.resolve(undefined) : body.cancel().then(() => undefined)),
              catch: (original) => carry("thumbnail", original),
            }).pipe(Effect.ignore);
            return yield* carry("thumbnail", new Error(`Invalid thumbnail response (${response.status})`));
          }
          const buffer = yield* readBody(response, maxBytes);
          return { buffer, contentType };
        })
      );
    });
    return { fetchThumbnail };
  });
