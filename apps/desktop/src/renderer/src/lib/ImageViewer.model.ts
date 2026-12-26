import { LiteralKit } from "@vidbee/schema/LiteralKit";
import { dual } from "effect/Function";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as S from "effect/Schema";

/**
 * Largest zoom, relative to natural pixels (16 = 1600%).
 *
 * **Example** (The zoom ceiling)
 *
 * ```ts
 * import { IMAGE_MAX_SCALE } from "./ImageViewer.model.js"
 * IMAGE_MAX_SCALE // => 16
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const IMAGE_MAX_SCALE = 16;

/**
 * Multiplier for one zoom-in or zoom-out step from a button or key.
 *
 * **Example** (One step)
 *
 * ```ts
 * import { IMAGE_ZOOM_STEP } from "./ImageViewer.model.js"
 * IMAGE_ZOOM_STEP // => 1.4
 * ```
 *
 * @category constants
 * @since 0.0.0
 */
export const IMAGE_ZOOM_STEP = 1.4;

const WHEEL_STEP = 0.0015;
const LINE_HEIGHT_PX = 16;
const EPSILON = 1e-3;

/**
 * Scale and center offset of the displayed image. Offsets are in screen pixels
 * from the viewport center.
 *
 * **Example** (The fitted view)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { ImageView } from "./ImageViewer.model.js"
 * S.is(ImageView)({ scale: 0.5, x: 0, y: 0 }) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ImageView = S.Struct({
  scale: S.Finite,
  x: S.Finite,
  y: S.Finite,
});

/**
 * Decoded {@link ImageView}.
 *
 * @category models
 * @since 0.0.0
 */
export type ImageView = typeof ImageView.Type;

/**
 * Width and height in pixels, for the image or the viewport.
 *
 * **Example** (A 1080p frame)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { ImageSize } from "./ImageViewer.model.js"
 * S.is(ImageSize)({ width: 1920, height: 1080 }) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ImageSize = S.Struct({
  width: S.Finite,
  height: S.Finite,
});

/**
 * Decoded {@link ImageSize}.
 *
 * @category models
 * @since 0.0.0
 */
export type ImageSize = typeof ImageSize.Type;

/**
 * Scale that fits the whole image in the viewport, never above 100%.
 *
 * **Example** (A large photo in a small viewport)
 *
 * ```ts
 * import { imageFitScale } from "./ImageViewer.model.js"
 * imageFitScale({ image: { width: 2000, height: 1000 }, viewport: { width: 1000, height: 1000 } }) // => 0.5
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const imageFitScale = ({
  image,
  viewport,
}: {
  readonly image: ImageSize;
  readonly viewport: ImageSize;
}): number => {
  if (image.width <= 0 || image.height <= 0 || viewport.width <= 0 || viewport.height <= 0) return 1;
  return Math.min(viewport.width / image.width, viewport.height / image.height, 1);
};

const clampOffset = (offset: number, scaledSize: number, viewportSize: number): number => {
  const limit = Math.max(0, (scaledSize - viewportSize) / 2);
  return Math.min(limit, Math.max(-limit, offset));
};

/**
 * Keep the image edge from being dragged past the viewport edge.
 *
 * **Example** (An image smaller than the viewport stays centered)
 *
 * ```ts
 * import { clampImageView } from "./ImageViewer.model.js"
 * clampImageView({
 *   view: { scale: 1, x: 40, y: 0 },
 *   image: { width: 100, height: 100 },
 *   viewport: { width: 500, height: 500 },
 * }).x // => 0
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const clampImageView = ({
  view,
  image,
  viewport,
}: {
  readonly view: ImageView;
  readonly image: ImageSize;
  readonly viewport: ImageSize;
}): ImageView => ({
  scale: view.scale,
  x: clampOffset(view.x, image.width * view.scale, viewport.width),
  y: clampOffset(view.y, image.height * view.scale, viewport.height),
});

/**
 * Zoom to `nextScale` while the point (px, py), relative to the viewport
 * center, stays under the cursor. The scale is bounded by fit (or 100% for
 * small images) and {@link IMAGE_MAX_SCALE}.
 *
 * **Example** (Zoom at the center keeps the center)
 *
 * ```ts
 * import { zoomImageAt } from "./ImageViewer.model.js"
 * const next = zoomImageAt({
 *   current: { scale: 0.5, x: 0, y: 0 },
 *   nextScale: 1,
 *   point: { x: 0, y: 0 },
 *   image: { width: 2000, height: 1000 },
 *   viewport: { width: 1000, height: 1000 },
 * })
 * next.view.scale // => 1
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const zoomImageAt = (input: {
  readonly current: ImageView;
  readonly nextScale: number;
  readonly point: { readonly x: number; readonly y: number };
  readonly image: ImageSize;
  readonly viewport: ImageSize;
}): { readonly view: ImageView; readonly isFit: boolean } => {
  const fit = imageFitScale(input);
  const minScale = Math.min(fit, 1);
  const scale = Math.min(IMAGE_MAX_SCALE, Math.max(minScale, input.nextScale));
  if (scale <= fit + EPSILON) {
    return { view: { scale: fit, x: 0, y: 0 }, isFit: true };
  }
  const ratio = scale / input.current.scale;
  const view = clampImageView({
    view: {
      scale,
      x: input.point.x - (input.point.x - input.current.x) * ratio,
      y: input.point.y - (input.point.y - input.current.y) * ratio,
    },
    image: input.image,
    viewport: input.viewport,
  });
  return { view, isFit: false };
};

/**
 * Multiplicative zoom factor for one wheel event. Line-mode deltas are
 * converted to pixels; pinch gestures (ctrl) zoom faster.
 *
 * **Example** (Scrolling up zooms in)
 *
 * ```ts
 * import { imageWheelFactor } from "./ImageViewer.model.js"
 * imageWheelFactor({ deltaY: -100, deltaMode: 0, ctrlKey: false }) > 1 // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const imageWheelFactor = (event: {
  readonly deltaY: number;
  readonly deltaMode: number;
  readonly ctrlKey: boolean;
}): number => {
  const delta = event.deltaMode === 1 ? event.deltaY * LINE_HEIGHT_PX : event.deltaY;
  return Math.exp(-delta * (event.ctrlKey ? WHEEL_STEP * 4 : WHEEL_STEP));
};

/**
 * Double-click from fit goes to 100%, or to twice fit for images that already
 * fit at full size.
 *
 * **Example** (A large image)
 *
 * ```ts
 * import { imageDoubleClickScale } from "./ImageViewer.model.js"
 * imageDoubleClickScale(0.25) // => 1
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const imageDoubleClickScale = (fitScale: number): number => (fitScale < 1 ? 1 : fitScale * 2);

/**
 * Keyboard commands the image viewer understands.
 *
 * **Example** (Decode an action)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { ImageKeyAction } from "./ImageViewer.model.js"
 * S.is(ImageKeyAction)("fit") // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ImageKeyAction = LiteralKit(["zoomIn", "zoomOut", "fit", "actualSize", "previous", "next", "close"]);

/**
 * Decoded {@link ImageKeyAction}.
 *
 * @category models
 * @since 0.0.0
 */
export type ImageKeyAction = typeof ImageKeyAction.Type;

const imageKeyActions = HashMap.fromIterable<string, ImageKeyAction>([
  ["+", "zoomIn"],
  ["=", "zoomIn"],
  ["-", "zoomOut"],
  ["_", "zoomOut"],
  ["0", "fit"],
  ["1", "actualSize"],
  ["ArrowLeft", "previous"],
  ["PageUp", "previous"],
  ["ArrowRight", "next"],
  ["PageDown", "next"],
  ["Escape", "close"],
]);

type ReadingDirection = "ltr" | "rtl";

interface KeyPress {
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly key: string;
  readonly metaKey: boolean;
}

/** On a page that runs from right to left the next picture is on the left. */
const mirroredKeys = HashMap.fromIterable([
  ["ArrowLeft", "ArrowRight"],
  ["ArrowRight", "ArrowLeft"],
]);

/**
 * Map a key press to a viewer command. Modified presses (other than shift for
 * `+`) are left to the browser and the app shell. The arrow keys follow the
 * reading direction of the page.
 *
 * **Example** (Plus zooms in)
 *
 * ```ts
 * import { imageKeyAction } from "./ImageViewer.model.js"
 * imageKeyAction({ key: "+", ctrlKey: false, metaKey: false, altKey: false }, "ltr") // => "zoomIn"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const imageKeyAction: {
  (direction: ReadingDirection): (event: KeyPress) => ImageKeyAction | null;
  (event: KeyPress, direction: ReadingDirection): ImageKeyAction | null;
} = dual(2, (event: KeyPress, direction: ReadingDirection): ImageKeyAction | null => {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const key = direction === "rtl" ? Option.getOrElse(HashMap.get(mirroredKeys, event.key), () => event.key) : event.key;
  return Option.getOrNull(HashMap.get(imageKeyActions, key));
});

/**
 * Human-readable byte size with one decimal, or null when unknown.
 *
 * **Example** (A 1.5 MB file)
 *
 * ```ts
 * import { formatImageByteSize } from "./ImageViewer.model.js"
 * formatImageByteSize(1572864) // => "1.5 MB"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const formatImageByteSize = (bytes: number | null | undefined): string | null => {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) return null;
  const units = ["B", "KB", "MB", "GB"] as const;
  const order = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** order).toFixed(order === 0 ? 0 : 1)} ${units[order]}`;
};

/**
 * Position of one image among its group's images, with its neighbours.
 *
 * **Example** (The middle of three)
 *
 * ```ts
 * import { imageSequencePosition } from "./ImageViewer.model.js"
 * imageSequencePosition({ ids: ["a", "b", "c"], currentId: "b" })?.nextId // => "c"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const imageSequencePosition = ({
  ids,
  currentId,
}: {
  readonly ids: ReadonlyArray<string>;
  readonly currentId: string;
}): {
  readonly index: number;
  readonly total: number;
  readonly previousId: string | null;
  readonly nextId: string | null;
} | null => {
  const index = ids.indexOf(currentId);
  if (index < 0) return null;
  return {
    index,
    total: ids.length,
    previousId: index > 0 ? (ids[index - 1] ?? null) : null,
    nextId: index < ids.length - 1 ? (ids[index + 1] ?? null) : null,
  };
};

type GroupMember = {
  readonly batchOrder?: number | null;
  readonly playlistIndex?: number | null;
  readonly createdAt: number;
};

/**
 * Order group members the way the history list does: explicit batch or
 * playlist position first, then newest first.
 *
 * **Example** (Newest first without positions)
 *
 * ```ts
 * import { compareGroupMembers } from "./ImageViewer.model.js"
 * compareGroupMembers({ createdAt: 1 }, { createdAt: 2 }) > 0 // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const compareGroupMembers: {
  (right: GroupMember): (left: GroupMember) => number;
  (left: GroupMember, right: GroupMember): number;
} = dual(2, (left: GroupMember, right: GroupMember): number => {
  const leftIndex = left.batchOrder ?? left.playlistIndex ?? Number.MAX_SAFE_INTEGER;
  const rightIndex = right.batchOrder ?? right.playlistIndex ?? Number.MAX_SAFE_INTEGER;
  if (leftIndex !== rightIndex) return leftIndex - rightIndex;
  return right.createdAt - left.createdAt;
});
