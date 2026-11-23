import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { KernelHttp, KernelRuntime } from "./KernelRuntime.service.js";
import { OriginalFailure } from "./OriginalFailure.errors.js";
/** Acquired native response and body-copy primitive, without status or retry policy.
 * @category services
 * @since 0.0.0
 */
export interface KernelHttpResponsePrimitive {
  readonly copyTo: (path: string, signal: AbortSignal) => Promise<void>;
  readonly hasBody: boolean;
  readonly ok: boolean;
  readonly status: number;
}
/** Supplies native mirror-aware acquisition while the strict owner decides fallback/publication.
 * **Example** (Describe HTTP acquisition)
 * ```ts
 * import { kernelHttpLayer } from "./KernelHttp.driver.js"
 * kernelHttpLayer.name // => "kernelHttpLayer"
 * ```
 * @category layers
 * @since 0.0.0
 */
export const kernelHttpLayer = (get: (url: string, signal: AbortSignal) => Promise<KernelHttpResponsePrimitive>) =>
  Layer.effect(
    KernelHttp,
    Effect.map(KernelRuntime, (runtime) => {
      const failure = (original: unknown) =>
        OriginalFailure.make({ operation: "http", original, legacyMessage: runtime.format(original, false) });
      const request = Effect.fnUntraced(function* <A>(body: () => Promise<A>, interrupt: Effect.Effect<void>) {
        let pending: Promise<A> | undefined;
        return yield* Effect.tryPromise({
          try: () => {
            pending = body();
            return pending;
          },
          catch: failure,
        }).pipe(
          Effect.onInterrupt(() =>
            interrupt.pipe(
              Effect.andThen(
                Effect.suspend(() => {
                  const current = pending;
                  return current === undefined
                    ? Effect.void
                    : Effect.promise(() =>
                        current.then(
                          () => undefined,
                          () => undefined
                        )
                      );
                })
              )
            )
          )
        );
      });
      return KernelHttp.of({
        get: Effect.fn("KernelHttp.get")((url: string, signal: AbortSignal, interrupt: Effect.Effect<void>) =>
          request(() => get(url, signal), interrupt).pipe(
            Effect.map((response) => ({
              get ok() {
                return response.ok;
              },
              get status() {
                return response.status;
              },
              get hasBody() {
                return response.hasBody;
              },
              copyTo: Effect.fn("KernelHttp.copyTo")(
                (path: string, signal: AbortSignal, interrupt: Effect.Effect<void>) =>
                  request(() => response.copyTo(path, signal), interrupt)
              ),
            }))
          )
        ),
      });
    })
  );
