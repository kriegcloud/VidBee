import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as O from "effect/Option";
import { failure } from "../transport/DocumentDelivery.errors.js";
import type { ResourceBudget, RetentionLease } from "../transport/ElectronRpc.model.js";

/**
 * Owns one lazy MessageChannel queue for later-macrotask compatibility rejections.
 * Cancellation removes its waiter; document departure closes both ports and drops all continuations.
 *
 * **Example** (Own the queue with the document)
 * ```ts
 * import { makeDocumentTaskQueue } from "./RendererBinding.driver.js";
 * export const queue = makeDocumentTaskQueue();
 * queue.close();
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makeDocumentTaskQueue = (resources?: ResourceBudget) => {
  let channel: MessageChannel | undefined;
  let closed = false;
  let serial = 0;
  let waiters = HashMap.empty<number, { readonly resume: () => void; readonly retention?: RetentionLease }>();
  const wait = Effect.callback<void, import("../transport/DocumentDelivery.errors.js").DeliveryError>((resume) => {
    if (closed) return;
    const retention = resources?.account.reserve(128);
    if ((resources !== undefined && retention === undefined) || serial >= Number.MAX_SAFE_INTEGER) {
      retention?.release();
      resume(Effect.fail(failure("InvocationCapacity")));
      return;
    }
    if (channel === undefined) {
      channel = new MessageChannel();
      channel.port1.onmessage = (event) => {
        const id: unknown = event.data;
        if (closed || typeof id !== "number") return;
        const found = HashMap.get(waiters, id);
        waiters = HashMap.remove(waiters, id);
        if (O.isSome(found)) {
          found.value.retention?.release();
          found.value.resume();
        }
      };
      channel.port1.start();
    }
    const id = ++serial;
    waiters = HashMap.set(waiters, id, {
      resume: () => resume(Effect.void),
      ...(retention === undefined ? {} : { retention }),
    });
    channel.port2.postMessage(id);
    return Effect.sync(() => {
      retention?.release();
      waiters = HashMap.remove(waiters, id);
    });
  });
  return {
    wait,
    pending: () => HashMap.size(waiters),
    close: () => {
      if (closed) return;
      closed = true;
      for (const waiter of HashMap.values(waiters)) waiter.retention?.release();
      waiters = HashMap.empty();
      if (channel !== undefined) {
        channel.port1.onmessage = null;
        channel.port1.close();
        channel.port2.close();
        channel = undefined;
      }
    },
  };
};

/**
 * Keeps the same wrapper identity and dispatch order as the preload listener API.
 *
 * **Example** (Release the registered wrapper)
 * ```ts
 * import { makeRendererListeners } from "./RendererBinding.driver.js";
 * const listeners = makeRendererListeners<[string]>();
 * const received: Array<string> = [];
 * const wrapper = listeners.on("label", (label) => { received.push(label); });
 * listeners.removeListener("label", wrapper);
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makeRendererListeners = <Args extends ReadonlyArray<unknown>>(onRemoval?: () => void) => {
  type Callback = (...args: Args) => void;
  type Wrapper = (event: unknown, ...args: Args) => void;
  const ignoredEvent = {};
  let channels = HashMap.empty<string, ReadonlyArray<Wrapper>>();
  let closed = false;
  const entries = (channel: string) => O.getOrElse(HashMap.get(channels, channel), () => []);
  return {
    on: (channel: string, callback: Callback): Wrapper => {
      const wrapper: Wrapper = (_event, ...args) => callback(...args);
      if (!closed) channels = HashMap.set(channels, channel, [...entries(channel), wrapper]);
      return wrapper;
    },
    removeListener: (channel: string, supplied: Callback | Wrapper): void => {
      const current = entries(channel);
      const index = A.findLastIndex(current, (wrapper) => wrapper === supplied);
      if (O.isNone(index)) return;
      const remaining = A.filter(current, (_wrapper, position) => position !== index.value);
      channels = remaining.length === 0 ? HashMap.remove(channels, channel) : HashMap.set(channels, channel, remaining);
      onRemoval?.();
    },
    dispatch: (channel: string, ...args: Args): void => {
      for (const wrapper of entries(channel)) wrapper(ignoredEvent, ...args);
    },
    hasListeners: () => !HashMap.isEmpty(channels),
    close: () => {
      closed = true;
      channels = HashMap.empty();
    },
  };
};

/**
 * Connects the hook ports to the cached positional facade and an explicit legacy import.
 *
 * **Example** (Build document hook suppliers)
 * ```ts
 * import { makeHookSuppliers } from "./RendererBinding.driver.js";
 * export const bindHooks = makeHookSuppliers;
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const makeHookSuppliers = <
  HistoryRow,
  Paths extends readonly string[],
  ThumbnailPath,
  LocalPoster,
  SelectFiles,
>({
  facade,
  loadHistory,
  importLocal,
}: {
  readonly facade: {
    readonly thumbnail: {
      readonly getThumbnailPath: ThumbnailPath;
      readonly getLocalPoster: LocalPoster;
    };
    readonly fs: { readonly selectMediaFiles: SelectFiles };
  };
  readonly loadHistory: () => Promise<HistoryRow[]>;
  readonly importLocal: (paths: Paths) => Promise<unknown>;
}) => ({
  loadHistory,
  thumbnailPath: facade.thumbnail.getThumbnailPath,
  localPoster: facade.thumbnail.getLocalPoster,
  selectMediaFiles: facade.fs.selectMediaFiles,
  importLocal,
});
