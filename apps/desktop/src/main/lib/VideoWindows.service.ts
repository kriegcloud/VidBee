import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { DesktopOperationError } from "../../shared/DesktopOperation.errors.js";
import type { VideoWindowOpen } from "../../shared/VideoWindow.model.js";

const $I = $DesktopId.create("main/lib/VideoWindows.service");

/**
 * The open video windows. Without `newWindow`, or when twelve are open, a request goes to the window that was used last.
 *
 * **Details**
 *
 * The owner of the windows reports `used` when one gets the focus and `closed` when one is gone. `count` tells the
 * application whether closing its main window may end it.
 *
 * **Example** (Name the methods)
 *
 * ```ts
 * import type { VideoWindowsShape } from "./VideoWindows.service.js"
 * export const names: ReadonlyArray<keyof VideoWindowsShape> = ["open", "used", "closed", "count"]
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export interface VideoWindowsShape {
  readonly closed: (id: number) => Effect.Effect<void>;
  readonly count: Effect.Effect<number>;
  readonly open: (request: VideoWindowOpen) => Effect.Effect<void, DesktopOperationError>;
  readonly used: (id: number) => Effect.Effect<void>;
}

/**
 * The service that decides which window shows a request.
 *
 * **Example** (Read the contract)
 *
 * ```ts
 * import { VideoWindows } from "./VideoWindows.service.js"
 * void VideoWindows
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class VideoWindows extends Context.Service<VideoWindows, VideoWindowsShape>()($I`VideoWindows`) {}

/**
 * The part that owns the real windows. `create` answers the id of the new window. `show` brings a window to the front
 * with another address and fails when that window is gone.
 *
 * **Example** (Read the contract)
 *
 * ```ts
 * import { VideoWindowsHost } from "./VideoWindows.service.js"
 * void VideoWindowsHost
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class VideoWindowsHost extends Context.Service<
  VideoWindowsHost,
  {
    readonly create: (hash: string) => Effect.Effect<number, Error>;
    readonly show: (id: number, hash: string) => Effect.Effect<void, Error>;
  }
>()($I`VideoWindowsHost`) {}
