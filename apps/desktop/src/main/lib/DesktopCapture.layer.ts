import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MutableHashSet from "effect/MutableHashSet";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { MERMAID_EXPORT_CHANNEL } from "../../shared/types/mermaid-export.js";
import { SHARE_CAPTURE_HASH, SHARE_CARD_WIDTH } from "../../shared/types/share-card.js";
import { CaptureReadyFamilies } from "../ipc/RegistrationPolicy.model.js";
import { MainFailure } from "./MainFailure.errors.js";
import { ShareCapture } from "./ShareCapture.service.js";
import { ShareImageLayoutInput, splitShareImage } from "./ShareImage.model.js";
import type { DeliveryError } from "../../renderer/src/transport/DocumentDelivery.errors.js";
import type { Token } from "../../renderer/src/transport/DocumentDelivery.model.js";
import type { MermaidPayload, SharePayload } from "../../shared/Downloads.model.js";
import type {
  ShareCaptureDriver,
  ShareCaptureFrame,
  ShareCaptureReadyMessage,
  ShareCaptureSurface,
  ShareCaptureWindowOptions,
} from "./ShareCapture.driver.js";
import type { CaptureWindowIdentity } from "./ShareCapture.service.js";

/**
 * Document subscription owner used by capture Ready. The capture layer does not construct it.
 *
 * @category models
 * @since 0.0.0
 */
export interface CaptureReadyOwner {
  readonly requireExactFamilies: (
    tokens: ReadonlyArray<Token>,
    families: ReadonlyArray<string>
  ) => Effect.Effect<void, DeliveryError>;
}
/**
 * Timeout and the registration owner for one capture layer.
 *
 * @category models
 * @since 0.0.0
 */
export interface DesktopCaptureOptions {
  readonly owner?: CaptureReadyOwner;
  readonly prefix?: Effect.Effect<void>;
  readonly timeout?: Duration.Duration;
}
interface Pending {
  readonly deferred: Deferred.Deferred<ShareCaptureReadyMessage, MainFailure>;
  readonly requestId: number;
}
interface PaintWait {
  readonly deferred: Deferred.Deferred<ShareCaptureFrame, MainFailure>;
}

const INITIAL_HEIGHT = 800;
const SHARE_CAPTURE_MAX_TEXTURE_EDGE = 16_384;
const SHARE_CAPTURE_TEXTURE_SAFETY = 256;
const PAINT_SETTLE_SCRIPT =
  "new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => resolve())) })";
const DEVICE_PIXEL_RATIO_SCRIPT = "window.devicePixelRatio";
const renderChannel = "share-capture:render";

const carry = (operation: string, original: unknown): MainFailure =>
  MainFailure.make({
    operation,
    legacyMessage: original instanceof Error ? original.message : String(original),
    original,
  });
const failWith = (operation: string, message: string): Effect.Effect<never, MainFailure> =>
  Effect.fail(carry(operation, new Error(message)));
const bounded = <A>(
  operation: string,
  timeout: Duration.Duration,
  effect: Effect.Effect<A, MainFailure>,
  message: string
): Effect.Effect<A, MainFailure> =>
  Effect.filterOrElse(
    effect.pipe(Effect.timeout(timeout)),
    (value): value is A => value !== undefined,
    () => failWith(operation, message)
  ).pipe(Effect.mapError((error) => (S.is(MainFailure)(error) ? error : carry(operation, new Error(message)))));
const shareCaptureUrl = Effect.gen(function* () {
  const renderer = yield* Config.option(Config.NonEmptyString("ELECTRON_RENDERER_URL"));
  const portless = yield* Config.option(Config.NonEmptyString("PORTLESS_URL"));
  const base = Option.match(renderer, {
    onNone: () => "vidbee://renderer/index.html",
    onSome: (value) => Option.getOrElse(portless, () => value),
  });
  return `${base}#${SHARE_CAPTURE_HASH}`;
}).pipe(
  Effect.orElseSucceed(() => `vidbee://renderer/index.html#${SHARE_CAPTURE_HASH}`),
  Effect.withSpan("ShareCapture.url")
);
const shareCaptureMaxCssEdge = (scaleFactor: number): number => {
  const scale = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
  return Math.max(1, Math.floor((SHARE_CAPTURE_MAX_TEXTURE_EDGE - SHARE_CAPTURE_TEXTURE_SAFETY) / scale));
};
const shareCaptureOffsetScript = (offsetY: number, frameColor?: number): string => {
  const marker =
    frameColor === undefined
      ? ""
      : `var m=document.querySelector('[data-share-capture-marker]');if(!m){m=document.createElement('div');m.setAttribute('data-share-capture-marker','');document.body.appendChild(m);}m.style.cssText='position:fixed;top:0;right:0;width:1px;height:1px;z-index:2147483647;background:#${Str.padStart(6, "0")(frameColor.toString(16))}';`;
  return `void (function(){var s=document.querySelector('[data-share-capture-stage]');if(s){s.style.position='relative';s.style.top='-${offsetY}px';}${marker}})()`;
};
const windowOptions = (): ShareCaptureWindowOptions => ({
  autoHideMenuBar: true,
  backgroundColor: "#d09468",
  enableLargerThanScreen: true,
  focusable: false,
  frame: false,
  height: INITIAL_HEIGHT,
  hiddenInMissionControl: true,
  show: false,
  skipTaskbar: true,
  webPreferences: {
    backgroundThrottling: false,
    contextIsolation: true,
    nodeIntegration: false,
    offscreen: true,
    preload: `${import.meta.dirname}/../preload/index.js`,
    sandbox: false,
  },
  width: SHARE_CARD_WIDTH,
});
const markerColor = (frame: ShareCaptureFrame, width: number): number | undefined => {
  const bitmap = frame.bitmap;
  if (bitmap === undefined) return frame.marker;
  const markerOffset = (width - 1) * 4;
  if (bitmap.length < markerOffset + 3) return undefined;
  const blue = bitmap[markerOffset] ?? 0;
  const green = bitmap[markerOffset + 1] ?? 0;
  const red = bitmap[markerOffset + 2] ?? 0;
  return blue + green * 256 + red * 65_536;
};

const acceptShareCaptureReadyData = (
  owner: CaptureReadyOwner,
  tokens: ReadonlyArray<Token>,
  prefix: Effect.Effect<void>
): Effect.Effect<void, DeliveryError> =>
  owner.requireExactFamilies(tokens, CaptureReadyFamilies).pipe(Effect.andThen(prefix));
const isReadyOwner = (value: object): value is CaptureReadyOwner => "requireExactFamilies" in value;
const isReadyEffect = (value: object): value is Effect.Effect<void> => "pipe" in value && !("length" in value);
const isTokenList = (value: object): value is ReadonlyArray<Token> =>
  "length" in value && typeof value.length === "number" && !("requireExactFamilies" in value) && !("pipe" in value);

/**
 * Production capture Ready handler. The registration barrier runs before the application prefix.
 *
 * **Example** (Read the ready handler)
 *
 * ```ts
 * import { acceptShareCaptureReady } from "./DesktopCapture.layer.js"
 * acceptShareCaptureReady.name // => "acceptShareCaptureReady"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export function acceptShareCaptureReady(
  owner: CaptureReadyOwner,
  tokens: ReadonlyArray<Token>,
  prefix: Effect.Effect<void>
): Effect.Effect<void, DeliveryError>;
/**
 * Data-last capture Ready handler. Pass the tokens and prefix, then the registration owner.
 *
 * **Example** (Read the data-last ready handler)
 *
 * ```ts
 * import { acceptShareCaptureReady } from "./DesktopCapture.layer.js"
 * acceptShareCaptureReady.name // => "acceptShareCaptureReady"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export function acceptShareCaptureReady(
  tokens: ReadonlyArray<Token>,
  prefix: Effect.Effect<void>
): (owner: CaptureReadyOwner) => Effect.Effect<void, DeliveryError>;
/**
 * Implementation of the capture Ready handler. A call without tokens fails inside Effect.
 *
 * **Example** (Read the ready handler implementation)
 *
 * ```ts
 * import { acceptShareCaptureReady } from "./DesktopCapture.layer.js"
 * acceptShareCaptureReady.name // => "acceptShareCaptureReady"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export function acceptShareCaptureReady(
  ownerOrTokens: CaptureReadyOwner | ReadonlyArray<Token>,
  tokensOrPrefix: ReadonlyArray<Token> | Effect.Effect<void>,
  prefix?: Effect.Effect<void>
): Effect.Effect<void, DeliveryError> | ((owner: CaptureReadyOwner) => Effect.Effect<void, DeliveryError>) {
  if (prefix !== undefined && isReadyOwner(ownerOrTokens) && isTokenList(tokensOrPrefix)) {
    return acceptShareCaptureReadyData(ownerOrTokens, tokensOrPrefix, prefix);
  }
  if (prefix === undefined && isTokenList(ownerOrTokens) && isReadyEffect(tokensOrPrefix)) {
    const tokens = ownerOrTokens;
    const effect = tokensOrPrefix;
    return (owner: CaptureReadyOwner) => acceptShareCaptureReadyData(owner, tokens, effect);
  }
  return Effect.die("Share capture ready handler was called without tokens");
}

const isDriver = (value: ShareCaptureDriver | DesktopCaptureOptions | undefined): value is ShareCaptureDriver =>
  typeof value === "object" && value !== null && "create" in value && "listenReady" in value && "stitch" in value;

const desktopCaptureLayerData = (driver: ShareCaptureDriver, options: DesktopCaptureOptions = {}) =>
  Layer.effect(
    ShareCapture,
    Effect.gen(function* () {
      const timeout = options.timeout ?? Duration.seconds(20);
      const prefix = options.prefix ?? Effect.void;
      const chain = yield* Ref.make<Effect.Effect<void, MainFailure>>(Effect.void);
      const pending: Pending[] = [];
      const paintWaits: PaintWait[] = [];
      const destroyedIds = MutableHashSet.empty<number>();
      let requestId = 1;
      let nextFrameColor = 1;
      let surface: ShareCaptureSurface | undefined;
      let removeReady = () => {};
      let readyBound = false;
      const dropPending = (entry: Pending) => {
        const index = pending.indexOf(entry);
        if (index >= 0) pending.splice(index, 1);
      };
      const failPending = (error: MainFailure) => {
        for (const entry of pending.splice(0)) Deferred.doneUnsafe(entry.deferred, Effect.fail(error));
        for (const entry of paintWaits.splice(0)) Deferred.doneUnsafe(entry.deferred, Effect.fail(error));
      };
      const destroySync = () => {
        failPending(carry("destroy", new Error("Share capture window was closed")));
        removeReady();
        removeReady = () => {};
        readyBound = false;
        const current = surface;
        surface = undefined;
        if (current !== undefined) {
          MutableHashSet.add(destroyedIds, current.id);
          if (!current.destroyed()) current.destroy();
        }
      };
      const bindReady = () => {
        if (readyBound) return;
        readyBound = true;
        removeReady = driver.listenReady((sender, message) => {
          if (surface === undefined || sender.id !== surface.sender.id) return;
          const index = Option.getOrUndefined(
            Arr.findFirstIndex(pending, (entry) => entry.requestId === message.requestId)
          );
          const entry = index === undefined ? undefined : pending[index];
          if (entry === undefined || index === undefined) return;
          pending.splice(index, 1);
          Deferred.doneUnsafe(entry.deferred, Effect.succeed(message));
        });
      };
      const serialize = Effect.fn("ShareCapture.serialize")(function* <A>(
        operation: string,
        job: Effect.Effect<A, MainFailure>
      ) {
        const previous = yield* Ref.get(chain);
        const gate = yield* Deferred.make<void, MainFailure>();
        yield* Ref.set(chain, Deferred.await(gate));
        yield* previous.pipe(Effect.ignore);
        return yield* job.pipe(
          Effect.mapError((error) => (S.is(MainFailure)(error) ? error : carry(operation, error))),
          Effect.tapError((error) => Deferred.fail(gate, error)),
          Effect.ensuring(Deferred.succeed(gate, undefined).pipe(Effect.ignore))
        );
      });
      const runScript = Effect.fn("ShareCapture.execute")(function* (
        current: ShareCaptureSurface,
        script: string,
        operation: string
      ) {
        return yield* current.execute(script).pipe(Effect.mapError((error) => carry(operation, error)));
      });
      const ensure = Effect.fn("ShareCapture.ensure")(function* () {
        if (surface !== undefined && !surface.destroyed()) return surface;
        destroySync();
        bindReady();
        const created = driver.create(windowOptions());
        surface = created;
        created.setBackgroundThrottling(false);
        created.onClosed(() => {
          if (surface === created) surface = undefined;
        });
        const deferred = yield* Deferred.make<ShareCaptureReadyMessage, MainFailure>();
        const entry = { deferred, requestId: 0 };
        pending.push(entry);
        const url = yield* shareCaptureUrl;
        yield* created.load(url).pipe(
          Effect.mapError((error) => carry("captureCardPng", error)),
          Effect.tapError(() =>
            Effect.sync(() => {
              if (surface === created) destroySync();
            })
          )
        );
        yield* bounded("captureCardPng", timeout, Deferred.await(deferred), "Share card layout timed out").pipe(
          Effect.ensuring(Effect.sync(() => dropPending(entry)))
        );
        return created;
      });
      const admit = Effect.fn("ShareCapture.admit")(function* (message: ShareCaptureReadyMessage) {
        if (message.tokens === undefined) return;
        const owner = options.owner;
        if (owner === undefined) return yield* failWith("ShareCapture.Ready", "Share capture ready owner is missing");
        yield* acceptShareCaptureReady(owner, message.tokens, prefix).pipe(
          Effect.mapError((error) => (S.is(MainFailure)(error) ? error : carry("ShareCapture.Ready", error)))
        );
      });
      const waitForPaint = Effect.fn("ShareCapture.waitForPaint")(function* (
        current: ShareCaptureSurface,
        width: number,
        height: number,
        frameColor: number,
        operation: string
      ) {
        const deferred = yield* Deferred.make<ShareCaptureFrame, MainFailure>();
        const entry = { deferred };
        paintWaits.push(entry);
        const remove = current.listenPaint((frame) => {
          if (frame.width !== width || frame.height !== height || markerColor(frame, width) !== frameColor) {
            current.invalidate();
            return;
          }
          const index = paintWaits.indexOf(entry);
          if (index < 0) return;
          paintWaits.splice(index, 1);
          Deferred.doneUnsafe(deferred, Effect.succeed(frame));
        });
        current.invalidate();
        return yield* bounded(operation, timeout, Deferred.await(deferred), "Share card repaint timed out").pipe(
          Effect.ensuring(
            Effect.sync(() => {
              const index = paintWaits.indexOf(entry);
              if (index >= 0) paintWaits.splice(index, 1);
              remove();
            })
          )
        );
      });
      const stitchStrips = (
        operation: string,
        strips: ReadonlyArray<ShareCaptureFrame>
      ): Effect.Effect<Uint8Array, MainFailure> => {
        const first = strips[0];
        if (first === undefined) return failWith(operation, "Share card capture is empty");
        if (strips.length === 1) {
          const png = first.png();
          if (png === undefined || png.byteLength === 0) return failWith(operation, "Share card capture is empty");
          return Effect.succeed(png);
        }
        for (const strip of strips) {
          if (
            strip.empty ||
            strip.width <= 0 ||
            strip.height <= 0 ||
            strip.bitmap === undefined ||
            strip.bitmap.byteLength === 0
          ) {
            return failWith(operation, "Share card capture strip is empty");
          }
        }
        const width = first.width;
        for (const strip of strips) {
          if (strip.width !== width) return failWith(operation, "Share card capture strips must share a width");
        }
        const png = driver.stitch(strips);
        if (png.byteLength === 0) return failWith(operation, "Share card stitch is empty");
        return Effect.succeed(png);
      };
      const paintStrips = Effect.fn("ShareCapture.paintStrips")(function* (
        current: ShareCaptureSurface,
        size: ShareCaptureReadyMessage,
        operation: string
      ) {
        const width = Math.ceil(size.width);
        const height = Math.ceil(size.height);
        const scaleValue = yield* runScript(current, DEVICE_PIXEL_RATIO_SCRIPT, operation);
        const scaleFactor = typeof scaleValue === "number" && scaleValue > 0 ? scaleValue : 1;
        const maxCssEdge = shareCaptureMaxCssEdge(scaleFactor);
        const viewportHeight = Math.min(maxCssEdge, height);
        current.setContentSize(width + 1, viewportHeight);
        const pixelWidth = Math.round((width + 1) * scaleFactor);
        const pixelHeight = Math.round(viewportHeight * scaleFactor);
        const strips: ShareCaptureFrame[] = [];
        const paintLoop = Effect.fn("ShareCapture.paintLoop")(function* () {
          yield* runScript(current, PAINT_SETTLE_SCRIPT, operation);
          let offsetY = 0;
          while (offsetY < height) {
            const stripHeight = Math.min(maxCssEdge, height - offsetY);
            const frameColor = nextFrameColor;
            nextFrameColor = (nextFrameColor % 0xff_ff_ff) + 1;
            yield* runScript(current, shareCaptureOffsetScript(offsetY, frameColor), operation);
            yield* runScript(current, PAINT_SETTLE_SCRIPT, operation);
            const frame = yield* waitForPaint(current, pixelWidth, pixelHeight, frameColor, operation);
            if (frame.empty) return yield* failWith(operation, "Share card paint is empty");
            const image = frame.crop({
              height: Math.round(stripHeight * scaleFactor),
              width: Math.round(width * scaleFactor),
              x: 0,
              y: 0,
            });
            if (image.empty) return yield* failWith(operation, "Share card capture is empty");
            strips.push(image);
            offsetY += stripHeight;
          }
          return yield* stitchStrips(operation, strips);
        });
        return yield* paintLoop().pipe(
          Effect.ensuring(runScript(current, shareCaptureOffsetScript(0), operation).pipe(Effect.ignore))
        );
      });
      const captureBody = Effect.fn("ShareCapture.captureBody")(function* (payload: SharePayload, operation: string) {
        const current = yield* ensure();
        const id = requestId;
        requestId += 1;
        const deferred = yield* Deferred.make<ShareCaptureReadyMessage, MainFailure>();
        const entry = { deferred, requestId: id };
        pending.push(entry);
        current.send(renderChannel, { payload, requestId: id });
        const message = yield* bounded(
          operation,
          timeout,
          Deferred.await(deferred),
          "Share card layout timed out"
        ).pipe(Effect.ensuring(Effect.sync(() => dropPending(entry))));
        yield* admit(message);
        if (!(message.width > 0 && message.height > 0))
          return yield* failWith(operation, "Share card capture rect is empty");
        const png = yield* paintStrips(current, message, operation);
        return { layout: message.layout, png };
      });
      const captureCardPng = Effect.fn("ShareCapture.captureCardPng")((payload: SharePayload) =>
        serialize(
          "captureCardPng",
          captureBody(payload, "captureCardPng").pipe(
            Effect.map((painted) => painted.png),
            Effect.ensuring(Effect.sync(destroySync))
          )
        )
      );
      const captureCardPages = Effect.fn("ShareCapture.captureCardPages")(
        (payload: SharePayload, imageCount?: number) =>
          serialize(
            "captureCardPages",
            captureBody(payload, "captureCardPages").pipe(
              Effect.flatMap((painted) => {
                if (painted.layout === undefined || painted.layout === null) {
                  return failWith("captureCardPages", "Share card pagination layout is missing");
                }
                const decoded = S.decodeUnknownResult(ShareImageLayoutInput)(painted.layout);
                if (Result.isFailure(decoded))
                  return failWith("captureCardPages", "Share image dimensions must be positive");
                return Effect.try({
                  try: () => splitShareImage(painted.png, decoded.success, driver.images, imageCount),
                  catch: (error) => carry("captureCardPages", error),
                });
              }),
              Effect.ensuring(Effect.sync(destroySync))
            )
          )
      );
      const exportMermaidDiagram = Effect.fn("ShareCapture.exportMermaidDiagram")(
        (payload: MermaidPayload, signal: AbortSignal) => {
          let onAbort: (() => void) | undefined;
          return serialize(
            "exportMermaidDiagram",
            Effect.gen(function* () {
              yield* Effect.try({
                try: () => {
                  signal.throwIfAborted();
                },
                catch: (error) => carry("exportMermaidDiagram", error),
              });
              onAbort = () => destroySync();
              signal.addEventListener("abort", onAbort, { once: true });
              const current = yield* ensure();
              yield* Effect.try({
                try: () => {
                  signal.throwIfAborted();
                },
                catch: (error) => carry("exportMermaidDiagram", error),
              });
              const id = requestId;
              requestId += 1;
              const deferred = yield* Deferred.make<ShareCaptureReadyMessage, MainFailure>();
              const entry = { deferred, requestId: id };
              pending.push(entry);
              current.send(MERMAID_EXPORT_CHANNEL, { payload, requestId: id });
              const message = yield* bounded(
                "exportMermaidDiagram",
                timeout,
                Deferred.await(deferred),
                "Share card layout timed out"
              ).pipe(Effect.ensuring(Effect.sync(() => dropPending(entry))));
              yield* admit(message);
              yield* Effect.try({
                try: () => {
                  signal.throwIfAborted();
                },
                catch: (error) => carry("exportMermaidDiagram", error),
              });
              if (message.error !== undefined && message.error.length > 0) {
                return yield* failWith("exportMermaidDiagram", message.error);
              }
              if (message.diagram === undefined || message.diagram.byteLength === 0) {
                return yield* failWith("exportMermaidDiagram", "Mermaid diagram export is empty");
              }
              return message.diagram;
            }).pipe(
              Effect.withSpan("ShareCapture.exportMermaidDiagramBody"),
              Effect.ensuring(
                Effect.sync(() => {
                  if (onAbort !== undefined) signal.removeEventListener("abort", onAbort);
                  destroySync();
                })
              )
            )
          );
        }
      );
      return ShareCapture.of({
        captureCardPages,
        captureCardPng,
        destroy: Effect.sync(destroySync),
        exportMermaidDiagram,
        isAppWindow: (window: CaptureWindowIdentity) =>
          !MutableHashSet.has(destroyedIds, window.id) && (surface === undefined || window.id !== surface.id),
        isShareCaptureWindow: (window: CaptureWindowIdentity) => surface !== undefined && window.id === surface.id,
        writeShareImagePng: Effect.fn("ShareCapture.writeShareImagePng")((png: Uint8Array) =>
          Effect.try({
            try: () => {
              if (png.byteLength === 0) throw new Error("Share image is empty");
              driver.writeImage(png);
            },
            catch: (error) => carry("writeShareImagePng", error),
          })
        ),
      });
    }).pipe(Effect.withSpan("DesktopCapture.layer"))
  );

/**
 * Serialized hidden-window capture. One argument is the driver; options stay optional without a data-last arity.
 *
 * **Example** (Build the capture layer)
 *
 * ```ts
 * import { desktopCaptureLayer } from "./DesktopCapture.layer.js"
 * desktopCaptureLayer.name // => "desktopCaptureLayer"
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export function desktopCaptureLayer(
  driver: ShareCaptureDriver,
  options?: DesktopCaptureOptions
): ReturnType<typeof desktopCaptureLayerData>;
/**
 * Data-last capture layer. Options stay optional, and the driver is supplied by the returned function.
 *
 * **Example** (Read the data-last capture layer)
 *
 * ```ts
 * import { desktopCaptureLayer } from "./DesktopCapture.layer.js"
 * desktopCaptureLayer.name // => "desktopCaptureLayer"
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export function desktopCaptureLayer(
  options?: DesktopCaptureOptions
): (driver: ShareCaptureDriver) => ReturnType<typeof desktopCaptureLayerData>;
/**
 * Implementation of the capture layer. A driver argument builds the layer; an options argument returns the data-last function.
 *
 * **Example** (Read the capture layer implementation)
 *
 * ```ts
 * import { desktopCaptureLayer } from "./DesktopCapture.layer.js"
 * desktopCaptureLayer.name // => "desktopCaptureLayer"
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export function desktopCaptureLayer(
  driverOrOptions?: ShareCaptureDriver | DesktopCaptureOptions,
  options?: DesktopCaptureOptions
):
  | ReturnType<typeof desktopCaptureLayerData>
  | ((driver: ShareCaptureDriver) => ReturnType<typeof desktopCaptureLayerData>) {
  if (isDriver(driverOrOptions)) return desktopCaptureLayerData(driverOrOptions, options ?? {});
  const preset = driverOrOptions;
  return (driver: ShareCaptureDriver) => desktopCaptureLayerData(driver, preset ?? {});
}
