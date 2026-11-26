import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { projectActive, projectHistory, projectProgress, readTaskCreation } from "./DownloadProjection.program.js";
import { DownloadProjection } from "./DownloadProjection.service.js";
import { carry } from "./MediaFiles.driver.js";
import type { ProjectionHost } from "./DownloadProjection.program.js";

/**
 * Binds the renderer and history projectors to the existing social cache and
 * path observations. The Layer owns no queue, runtime or additional cache.
 *
 * **Example** (Supply projection observations)
 *
 * ```ts
 * import { downloadProjectionLayer } from "./DownloadProjection.layer.js"
 * import type { ProjectionHost } from "./DownloadProjection.program.js"
 * export const bind = (host: ProjectionHost) => downloadProjectionLayer(host)
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const downloadProjectionLayer = (host: ProjectionHost) =>
  Layer.succeed(DownloadProjection)({
    readCreation: Effect.fnUntraced(function* (task) {
      return yield* Effect.try({
        try: () => readTaskCreation(task),
        catch: (error) => carry("projection.creation", error),
      });
    }),
    projectActive: Effect.fnUntraced(function* (task) {
      return yield* projectActive(task, host);
    }),
    projectHistory: Effect.fnUntraced(function* (task) {
      return yield* projectHistory(task, host);
    }),
    projectProgress: Effect.fnUntraced(function* (task) {
      return yield* Effect.try({
        try: () => projectProgress(task),
        catch: (error) => carry("projection.progress", error),
      });
    }),
  });
