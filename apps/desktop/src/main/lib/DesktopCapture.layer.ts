import * as Arr from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as S from "effect/Schema";
import { CaptureReadyFamilies } from "../ipc/RegistrationPolicy.model.js";
import { MainFailure } from "./MainFailure.errors.js";
import { ShareCapture } from "./ShareCapture.service.js";
import type { DeliveryError } from "../../renderer/src/transport/DocumentDelivery.errors.js";
import type { Token } from "../../renderer/src/transport/DocumentDelivery.model.js";
import type { MermaidPayload, SharePayload } from "../../shared/Downloads.model.js";
import type { ShareCaptureDriver, ShareCaptureReadyMessage, ShareCaptureSurface } from "./ShareCapture.driver.js";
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

const renderChannel = "share-capture:render";
const mermaidChannel = "share-capture:mermaid";

const carry = (operation: string, original: unknown): MainFailure =>
  MainFailure.make({
    operation,
    legacyMessage: original instanceof Error ? original.message : String(original),
    original,
  });
const bounded = <A>(operation: string, timeout: Duration.Duration, effect: Effect.Effect<A, MainFailure>) =>
  effect.pipe(
    Effect.timeout(timeout),
    Effect.mapError((error) =>
      S.is(MainFailure)(error) ? error : carry(operation, new Error("Share card layout timed out"))
    )
  );

const acceptShareCaptureReadyData = (
  owner: CaptureReadyOwner,
  tokens: ReadonlyArray<Token>,
  prefix: Effect.Effect<void>
): Effect.Effect<void, DeliveryError> =>
  owner.requireExactFamilies(tokens, CaptureReadyFamilies).pipe(Effect.andThen(prefix));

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
export const acceptShareCaptureReady: {
  (
    owner: CaptureReadyOwner,
    tokens: ReadonlyArray<Token>,
    prefix: Effect.Effect<void>
  ): Effect.Effect<void, DeliveryError>;
  (
    tokens: ReadonlyArray<Token>,
    prefix: Effect.Effect<void>
  ): (owner: CaptureReadyOwner) => Effect.Effect<void, DeliveryError>;
} = dual(3, acceptShareCaptureReadyData);

const desktopCaptureLayerData = (driver: ShareCaptureDriver, options: DesktopCaptureOptions = {}) =>
  Layer.effect(
    ShareCapture,
    Effect.gen(function* () {
      const timeout = options.timeout ?? Duration.seconds(20);
      const prefix = options.prefix ?? Effect.void;
      const chain = yield* Ref.make<Effect.Effect<void>>(Effect.void);
      const pending: Pending[] = [];
      let requestId = 1;
      let surface: ShareCaptureSurface | undefined;
      let removeReady = () => {};
      let readyBound = false;
      const failPending = (error: MainFailure) => {
        for (const entry of pending.splice(0)) Deferred.doneUnsafe(entry.deferred, Effect.fail(error));
      };
      const destroySync = () => {
        failPending(carry("destroy", new Error("Share capture window was closed")));
        removeReady();
        removeReady = () => {};
        readyBound = false;
        const current = surface;
        surface = undefined;
        if (current !== undefined && !current.destroyed()) current.destroy();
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
      const serialize = <A>(operation: string, job: Effect.Effect<A, MainFailure>) =>
        Effect.flatten(
          Ref.modify(chain, (previous) => {
            const run = previous.pipe(
              Effect.ignore,
              Effect.andThen(job),
              Effect.mapError((error) => (S.is(MainFailure)(error) ? error : carry(operation, error)))
            );
            return [run, run.pipe(Effect.ignore, Effect.asVoid)] as const;
          })
        );
      const ensure = Effect.fn("ShareCapture.ensure")(function* () {
        bindReady();
        if (surface !== undefined && !surface.destroyed()) return surface;
        destroySync();
        const created = driver.create();
        surface = created;
        yield* created.load("share-capture").pipe(Effect.mapError((error) => carry("captureCardPng", error)));
        return created;
      });
      const admit = Effect.fn("ShareCapture.admit")(function* (message: ShareCaptureReadyMessage) {
        if (message.tokens === undefined) return;
        const owner = options.owner;
        if (owner === undefined) {
          return yield* carry("ShareCapture.Ready", new Error("Share capture ready owner is missing"));
        }
        yield* acceptShareCaptureReady(owner, message.tokens, prefix).pipe(
          Effect.mapError((error) => (S.is(MainFailure)(error) ? error : carry("ShareCapture.Ready", error)))
        );
      });
      const paint = Effect.fn("ShareCapture.paint")(function* (current: ShareCaptureSurface, operation: string) {
        const deferred = yield* Deferred.make<Uint8Array, MainFailure>();
        const remove = current.listenPaint((frame) => {
          const png = frame.png();
          if (frame.empty || png === undefined || png.byteLength === 0) {
            Deferred.doneUnsafe(deferred, Effect.fail(carry(operation, new Error("Share card paint is empty"))));
            return;
          }
          Deferred.doneUnsafe(deferred, Effect.succeed(png));
        });
        current.invalidate();
        return yield* bounded(operation, timeout, Deferred.await(deferred)).pipe(Effect.ensuring(Effect.sync(remove)));
      });
      const captureCardPng = Effect.fn("ShareCapture.captureCardPng")((payload: SharePayload) =>
        serialize(
          "captureCardPng",
          Effect.gen(function* () {
            const current = yield* ensure();
            const id = requestId;
            requestId += 1;
            const deferred = yield* Deferred.make<ShareCaptureReadyMessage, MainFailure>();
            pending.push({ deferred, requestId: id });
            current.send(renderChannel, { payload, requestId: id });
            const message = yield* bounded("captureCardPng", timeout, Deferred.await(deferred));
            yield* admit(message);
            if (!(message.width > 0 && message.height > 0)) {
              return yield* carry("captureCardPng", new Error("Share card capture rect is empty"));
            }
            const bytes = yield* paint(current, "captureCardPng");
            return bytes;
          }).pipe(Effect.ensuring(Effect.sync(destroySync)))
        )
      );
      const captureCardPages = Effect.fn("ShareCapture.captureCardPages")(
        (payload: SharePayload, _imageCount?: number) =>
          captureCardPng(payload).pipe(
            Effect.flatMap((png) =>
              png.byteLength === 0
                ? Effect.fail(carry("captureCardPages", new Error("Share card pagination layout is missing")))
                : Effect.succeed([png] as const)
            )
          )
      );
      const exportMermaidDiagram = Effect.fn("ShareCapture.exportMermaidDiagram")(
        (payload: MermaidPayload, signal: AbortSignal) => {
          let onAbort: (() => void) | undefined;
          return serialize(
            "exportMermaidDiagram",
            Effect.gen(function* () {
              if (signal.aborted) {
                yield* Effect.try({
                  try: () => {
                    signal.throwIfAborted();
                  },
                  catch: (error) => carry("exportMermaidDiagram", error),
                });
              }
              onAbort = () => destroySync();
              signal.addEventListener("abort", onAbort, { once: true });
              const current = yield* ensure();
              if (signal.aborted) {
                yield* Effect.try({
                  try: () => {
                    signal.throwIfAborted();
                  },
                  catch: (error) => carry("exportMermaidDiagram", error),
                });
              }
              const id = requestId;
              requestId += 1;
              const deferred = yield* Deferred.make<ShareCaptureReadyMessage, MainFailure>();
              pending.push({ deferred, requestId: id });
              current.send(mermaidChannel, { payload, requestId: id });
              const message = yield* bounded("exportMermaidDiagram", timeout, Deferred.await(deferred));
              yield* admit(message);
              if (message.error !== undefined && message.error.length > 0) {
                return yield* carry("exportMermaidDiagram", new Error(message.error));
              }
              if (message.diagram === undefined || message.diagram.byteLength === 0) {
                return yield* carry("exportMermaidDiagram", new Error("Mermaid diagram export is empty"));
              }
              return message.diagram;
            }).pipe(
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
        isAppWindow: (window: CaptureWindowIdentity) => surface === undefined || window.id !== surface.id,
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
    })
  );

/**
 * Serialized hidden-window capture. Card and pages do not gain a caller signal. Ready tokens use the shared registration owner.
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
export const desktopCaptureLayer: {
  (driver: ShareCaptureDriver, options?: DesktopCaptureOptions): ReturnType<typeof desktopCaptureLayerData>;
  (options?: DesktopCaptureOptions): (driver: ShareCaptureDriver) => ReturnType<typeof desktopCaptureLayerData>;
} = dual(2, desktopCaptureLayerData);
