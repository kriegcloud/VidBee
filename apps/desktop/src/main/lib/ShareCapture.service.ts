import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { MermaidPayload, SharePayload } from "../../shared/Downloads.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/ShareCapture.service");

/**
 * Identifies a window without taking an Electron type into the contract.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface CaptureWindowIdentity {
  readonly id: number;
}
/**
 * Native share capture. Mermaid keeps its required caller signal. Card and pages do not gain one. Tokens stay on `ShareCapture.Ready`.
 *
 * **Example** (Read the share-capture contract)
 *
 * ```ts
 * import { ShareCapture } from "./ShareCapture.service.js"
 * void ShareCapture
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class ShareCapture extends Context.Service<
  ShareCapture,
  {
    readonly captureCardPng: (payload: SharePayload) => Effect.Effect<Uint8Array, MainFailure>;
    readonly captureCardPages: (
      payload: SharePayload,
      imageCount?: number
    ) => Effect.Effect<ReadonlyArray<Uint8Array>, MainFailure>;
    readonly exportMermaidDiagram: (
      payload: MermaidPayload,
      signal: AbortSignal
    ) => Effect.Effect<Uint8Array, MainFailure>;
    readonly destroy: Effect.Effect<void, MainFailure>;
    readonly isAppWindow: (window: CaptureWindowIdentity) => boolean;
    readonly isShareCaptureWindow: (window: CaptureWindowIdentity) => boolean;
    readonly writeShareImagePng: (png: Uint8Array) => Effect.Effect<void, MainFailure>;
  }
>()($I`ShareCapture`) {}
