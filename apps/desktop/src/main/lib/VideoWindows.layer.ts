import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as O from "effect/Option";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import { DesktopOperationError } from "../../shared/DesktopOperation.errors.js";
import { videoWindowHash } from "../../shared/VideoWindow.model.js";
import { VideoWindows, VideoWindowsHost } from "./VideoWindows.service.js";
import type { VideoWindowOpen } from "../../shared/VideoWindow.model.js";

/** The app accepts 16 connected windows. The rest is for the main window and the hidden one that draws share cards. */
const maxWindows = 12;

/**
 * Keeps track of the open video windows and shows one request at a time, so two quick opens share one new window.
 *
 * **Example** (Build the service)
 *
 * ```ts
 * import { layer } from "./VideoWindows.layer.js"
 * void layer
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer: Layer.Layer<VideoWindows, never, VideoWindowsHost> = Layer.effect(
  VideoWindows,
  Effect.gen(function* () {
    const host = yield* VideoWindowsHost;
    const oneAtATime = yield* Semaphore.make(1);
    // The ids of the open windows, with the last used one at the end.
    const windows = yield* Ref.make<ReadonlyArray<number>>([]);
    const without = (id: number) => (ids: ReadonlyArray<number>) => A.filter(ids, (open) => open !== id);

    const closed = Effect.fn("VideoWindows.closed")(function* (id: number) {
      yield* Ref.update(windows, without(id));
    });
    const used = Effect.fn("VideoWindows.used")(function* (id: number) {
      yield* Ref.update(windows, (open) => (A.contains(open, id) ? A.append(without(id)(open), id) : open));
    });
    const reuse = Effect.fnUntraced(function* (hash: string) {
      const last = yield* Effect.map(Ref.get(windows), A.last);
      if (O.isNone(last)) return false;
      return yield* host.show(last.value, hash).pipe(
        Effect.as(true),
        // Its window is gone, and nobody will report that again.
        Effect.catch(() => Effect.as(closed(last.value), false))
      );
    });
    const open = Effect.fn("VideoWindows.open")(function* ({ newWindow, play, source }: VideoWindowOpen) {
      const hash = videoWindowHash({ play, source });
      // At the limit the last window, often the gallery with the click, shows the request instead.
      const full = (yield* Ref.get(windows)).length >= maxWindows;
      if ((!newWindow || full) && (yield* reuse(hash))) return;
      const id = yield* host
        .create(hash)
        .pipe(Effect.mapError(({ message }) => DesktopOperationError.make({ operation: "LocalVideos.Open", message })));
      yield* Ref.update(windows, A.append(id));
    }, Semaphore.withPermit(oneAtATime));

    return VideoWindows.of({ closed, count: Effect.map(Ref.get(windows), A.length), open, used });
  })
);
