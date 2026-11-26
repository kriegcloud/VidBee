import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { VideoLibrary } from "./VideoLibrary.service.js";
import { groupLibraryVideo } from "./VideoLibraryGrouping.program.js";
import { publishVideoDocument } from "./VideoLibraryPublication.program.js";
import type { VideoGroupingHost } from "./VideoLibraryGrouping.program.js";
import type { VideoPublicationHost } from "./VideoLibraryPublication.program.js";

/**
 * Supplies the frozen library contract from ordered grouping and synchronous
 * publication primitives. This allocates no queue, connection or runtime.
 *
 * **Example** (Share library host primitives)
 *
 * ```ts
 * import { videoLibraryLayer } from "./VideoLibrary.layer.js"
 * import type { VideoGroupingHost } from "./VideoLibraryGrouping.program.js"
 * import type { VideoPublicationHost } from "./VideoLibraryPublication.program.js"
 * export const bind = (grouping: VideoGroupingHost) =>
 *   (publication: VideoPublicationHost) => videoLibraryLayer({ grouping, publication })
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const videoLibraryLayer = ({
  grouping,
  publication,
}: {
  readonly grouping: VideoGroupingHost;
  readonly publication: VideoPublicationHost;
}) =>
  Layer.succeed(VideoLibrary)({
    groupVideo: Effect.fnUntraced(function* (source, relocate) {
      return yield* groupLibraryVideo(grouping, source, relocate);
    }),
    writeSkillDocument: Effect.fnUntraced(function* (media, document) {
      return yield* publishVideoDocument(publication, media, document);
    }),
  });
