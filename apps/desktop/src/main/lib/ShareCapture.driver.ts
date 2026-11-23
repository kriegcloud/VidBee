import type * as Effect from "effect/Effect";
import type { MainFailure } from "./MainFailure.errors.js";

/**
 * One compositor frame. The driver owns native bitmaps; the layer only sees these fields.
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
 * Hidden capture surface. Listener removal is the function returned by `listenPaint`.
 *
 * @category models
 * @since 0.0.0
 */
export interface ShareCaptureSurface {
  readonly destroy: () => void;
  readonly destroyed: () => boolean;
  readonly execute: (script: string) => Effect.Effect<void, MainFailure>;
  readonly id: number;
  readonly invalidate: () => void;
  readonly listenPaint: (listener: (frame: ShareCaptureFrame) => void) => () => void;
  readonly load: (url: string) => Effect.Effect<void, MainFailure>;
  readonly send: (channel: string, message: unknown) => void;
  readonly sender: ShareCaptureSender;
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
  readonly create: () => ShareCaptureSurface;
  readonly listenReady: (
    handler: (sender: ShareCaptureSender, message: ShareCaptureReadyMessage) => void
  ) => () => void;
  readonly stitch: (strips: ReadonlyArray<ShareCaptureFrame>) => Uint8Array;
  readonly writeImage: (png: Uint8Array) => void;
}
