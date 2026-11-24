import { $DesktopId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";
import type * as Effect from "effect/Effect";
import type { MainFailure } from "./MainFailure.errors.js";
import type { ShareImageCodec } from "./ShareImage.model.js";

const $I = $DesktopId.create("main/lib/ShareCapture.driver");

/**
 * One compositor frame. The driver owns native bitmaps; the layer only sees these fields.
 *
 * **Example** (Read a frame marker)
 *
 * ```ts
 * import type { ShareCaptureFrame } from "./ShareCapture.driver.js"
 * void ((frame: ShareCaptureFrame): number | undefined => frame.marker)
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface ShareCaptureFrame {
  readonly bitmap: Uint8Array | undefined;
  readonly crop: (rect: {
    readonly height: number;
    readonly width: number;
    readonly x: number;
    readonly y: number;
  }) => ShareCaptureFrame;
  readonly empty: boolean;
  readonly height: number;
  readonly marker: number | undefined;
  readonly png: () => Uint8Array | undefined;
  readonly width: number;
}
/**
 * Identifies the sender of a ready or paint event without an Electron type.
 *
 * @category models
 * @since 0.0.0
 */
export interface ShareCaptureSender {
  readonly id: number;
}
/**
 * BrowserWindow options the hidden capture host passes to `create`. Electron stays in the driver.
 *
 * **Example** (Read the offscreen flag)
 *
 * ```ts
 * import { ShareCaptureWindowOptions } from "./ShareCapture.driver.js"
 * import * as S from "effect/Schema"
 * S.is(ShareCaptureWindowOptions)({
 *   autoHideMenuBar: true,
 *   backgroundColor: "#d09468",
 *   enableLargerThanScreen: true,
 *   focusable: false,
 *   frame: false,
 *   height: 800,
 *   hiddenInMissionControl: true,
 *   show: false,
 *   skipTaskbar: true,
 *   webPreferences: {
 *     backgroundThrottling: false,
 *     contextIsolation: true,
 *     nodeIntegration: false,
 *     offscreen: true,
 *     preload: "preload/index.js",
 *     sandbox: false,
 *   },
 *   width: 540,
 * }) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ShareCaptureWindowOptions = S.Struct({
  autoHideMenuBar: S.Boolean,
  backgroundColor: S.String,
  enableLargerThanScreen: S.Boolean,
  focusable: S.Boolean,
  frame: S.Boolean,
  height: S.Finite,
  hiddenInMissionControl: S.Boolean,
  show: S.Boolean,
  skipTaskbar: S.Boolean,
  webPreferences: S.Struct({
    backgroundThrottling: S.Boolean,
    contextIsolation: S.Boolean,
    nodeIntegration: S.Boolean,
    offscreen: S.Boolean,
    preload: S.String,
    sandbox: S.Boolean,
  }),
  width: S.Finite,
}).pipe($I.annoteSchema("ShareCaptureWindowOptions", { description: "Hidden share-capture window options." }));
/**
 * Decoded capture window options.
 *
 * @category type-level
 * @since 0.0.0
 */
export type ShareCaptureWindowOptions = typeof ShareCaptureWindowOptions.Type;
/**
 * Hidden capture surface. Listener removal is the function returned by `listenPaint`.
 *
 * @category models
 * @since 0.0.0
 */
export interface ShareCaptureSurface {
  readonly destroy: () => void;
  readonly destroyed: () => boolean;
  readonly execute: (script: string) => Effect.Effect<unknown, MainFailure>;
  readonly id: number;
  readonly invalidate: () => void;
  readonly listenPaint: (listener: (frame: ShareCaptureFrame) => void) => () => void;
  readonly load: (url: string) => Effect.Effect<void, MainFailure>;
  readonly onClosed: (listener: () => void) => void;
  readonly send: (channel: string, message: unknown) => void;
  readonly sender: ShareCaptureSender;
  readonly setBackgroundThrottling: (value: boolean) => void;
  readonly setContentSize: (width: number, height: number) => void;
}
/**
 * Ready payload from the hidden renderer. Registration tokens are optional and stay off the card capture contract.
 *
 * @category models
 * @since 0.0.0
 */
export interface ShareCaptureReadyMessage {
  readonly diagram?: Uint8Array;
  readonly error?: string;
  readonly height: number;
  readonly layout?: unknown;
  readonly requestId: number;
  readonly tokens?: ReadonlyArray<{
    readonly client: string;
    readonly document: string;
    readonly family: string;
    readonly generation: number;
    readonly serial: number;
  }>;
  readonly width: number;
}
/**
 * Native capture primitives. Electron stays in the legacy adapter.
 *
 * **Example** (Name the capture driver shape)
 *
 * ```ts
 * import type { ShareCaptureDriver } from "./ShareCapture.driver.js"
 * export type Driver = ShareCaptureDriver
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export interface ShareCaptureDriver {
  readonly create: (options: ShareCaptureWindowOptions) => ShareCaptureSurface;
  readonly images: ShareImageCodec;
  readonly listenReady: (
    handler: (sender: ShareCaptureSender, message: ShareCaptureReadyMessage) => void
  ) => () => void;
  readonly stitch: (strips: ReadonlyArray<ShareCaptureFrame>) => Uint8Array;
  readonly writeImage: (png: Uint8Array) => void;
}
