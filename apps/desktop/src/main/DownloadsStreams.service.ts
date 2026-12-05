import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as O from "effect/Option";
import * as P from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import { failure } from "../renderer/src/transport/DocumentDelivery.errors.js";
import { traceRendererCall } from "../shared/RendererTracePolicy.service.js";
import { makeSubscriptions } from "./ipc/DocumentSubscriptions.service.js";
import { downloadRecipientDelivery } from "./ipc/DownloadsDelivery.service.js";
import { DownloadsFamily } from "./ipc/RegistrationPolicy.model.js";
import type { ObservedValue } from "../renderer/src/transport/RpcObservation.model.js";
import type { DownloadEvent, DownloadProgress } from "../shared/Downloads.model.js";
import type { Lease } from "./ipc/ElectronRpcAdmission.service.js";
import type { ElectronRpcServer } from "./ipc/ElectronRpcServer.layer.js";
import type { RawDownloadEventName, RawDownloadListeners } from "./lib/Downloads.service.js";
import type { DownloadDeeplinkPayload } from "./lib/DownloadsDeeplinkHost.service.js";
/**
 * Synchronous coalescing boundary supplied by composition from the existing IPC owner.
 * @category models
 * @since 0.0.0
 */
export interface CoalescerHandle<A> {
  clear(key: string): void;
  dispose(): void;
  flush(key: string): void;
  push(key: string, value: A): void;
}

/**
 * Factory contract preserving the existing first-push timer and same-stack flush.
 * @category models
 * @since 0.0.0
 */
export type Coalesce = <A>(options: {
  intervalMs: number;
  merge: (pending: A | undefined, next: A) => A;
  emit: (key: string, value: A) => void;
}) => CoalescerHandle<A>;

type RegisterRaw = <EventName extends RawDownloadEventName>(
  event: EventName,
  listener: RawDownloadListeners[EventName]
) => () => void;

const errorText = (error: Error | string): string => (typeof error === "string" ? error : error.message);

const updatesOf = (value: unknown): Record<string, ObservedValue> => {
  if (typeof value !== "object" || value === null) {
    return {};
  }
  const record = value;
  const out: Record<string, ObservedValue> = {};
  for (const key of Reflect.ownKeys(record)) {
    if (typeof key !== "string" || key === "id") {
      continue;
    }
    out[key] = Reflect.get(record, key);
  }
  return out;
};

const queuedDownloadId = (item: unknown): string => {
  if (typeof item !== "object" || item === null || !("id" in item)) {
    return "";
  }
  const id = item.id;
  return typeof id === "string" ? id : "";
};

const flushCoalescedIpc = (id: string, progress: CoalescerHandle<DownloadProgress>, log: CoalescerHandle<string>) => {
  progress.flush(id);
  log.flush(id);
  progress.clear(id);
  log.clear(id);
};

const wireDownloadEvents = (
  registerRaw: RegisterRaw,
  publish: (event: DownloadEvent) => void,
  ownRelease: (release: () => void) => void,
  makeProgress: () => CoalescerHandle<DownloadProgress>,
  makeLog: () => CoalescerHandle<string>
): void => {
  // The foundation releases in reverse acquisition order. Give it one owned
  // release per resource, draining this FIFO to retain the legacy teardown order.
  const releases: Array<() => void> = [];
  const own = (release: () => void): void => {
    releases.push(release);
    let assigned: (() => void) | undefined;
    ownRelease(() => {
      assigned ??= releases.shift();
      assigned?.();
    });
  };
  const progress = makeProgress();
  own(() => progress.dispose());
  const log = makeLog();
  own(() => log.dispose());
  const register = <EventName extends RawDownloadEventName>(
    event: EventName,
    listener: RawDownloadListeners[EventName]
  ): void => {
    own(registerRaw(event, listener));
  };
  register("download-removed", (id) => {
    flushCoalescedIpc(id, progress, log);
    publish({ _tag: "Removed", id });
  });
  register("download-queued", (item) => {
    const id = queuedDownloadId(item);
    if (P.isTruthy(id)) {
      progress.clear(id);
      log.clear(id);
    }
    publish({ _tag: "Queued", item });
  });
  register("download-updated", (id, updates) => {
    publish({ _tag: "Updated", id, updates: updatesOf(updates) });
  });
  register("download-started", (id) => {
    publish({ _tag: "Started", id });
  });
  register("download-progress", (id, progressValue) => {
    progress.push(id, progressValue);
  });
  register("download-log", (id, chunk) => {
    log.push(id, chunk);
  });
  register("download-completed", (id) => {
    flushCoalescedIpc(id, progress, log);
    publish({ _tag: "Completed", id });
  });
  register("download-error", (id, error) => {
    flushCoalescedIpc(id, progress, log);
    publish({ _tag: "Error", id, error: errorText(error) });
  });
  register("download-cancelled", (id) => {
    flushCoalescedIpc(id, progress, log);
    publish({ _tag: "Cancelled", id });
  });
};

/**
 * Owns download subscription registries per logical client for token-gated snapshot reads.
 *
 * **Example** (Build the stream owner alongside RPC admission)
 *
 * ```ts
 * import { makeDownloadsStreams } from "./DownloadsStreams.service.js";
 * typeof makeDownloadsStreams === "function";
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makeDownloadsStreams = ({
  server,
  epoch,
  coalesce,
  recipientSource = false,
}: {
  readonly server: ElectronRpcServer["Service"];
  readonly epoch: string;
  readonly coalesce: Coalesce;
  readonly recipientSource?: boolean;
}) => {
  type Owner = ReturnType<typeof makeSubscriptions>;
  let generation = 0;
  let clients = HashMap.empty<string, { readonly owner: Owner; references: number }>();
  const key = (lease: Lease) => `${lease.request.session}/${lease.request.client}`;
  const owner = Effect.fnUntraced(function* (headers: Readonly<Record<string, string>>) {
    const lease = yield* server.requestLease(headers);
    const id = key(lease);
    let current = O.getOrUndefined(HashMap.get(clients, id));
    if (current !== undefined && current.owner.stats().failedReleases > 0) {
      return yield* failure("CleanupFailed");
    }
    if (current === undefined) {
      if (generation >= Number.MAX_SAFE_INTEGER || HashMap.size(clients) >= 4096) {
        return yield* failure("RegistrationCapacity");
      }
      generation++;
      current = {
        owner: makeSubscriptions({
          identity: {
            document: lease.request.session,
            client: String(lease.request.client),
            generation,
            epoch,
          },
          resources: lease.resources,
          onTerminal: () => {},
        }),
        references: 0,
      };
      clients = HashMap.set(clients, id, current);
    }
    return current.owner;
  }, traceRendererCall("DownloadsStreams.owner"));
  const streamProgram = Effect.fnUntraced(function* <A>(
    headers: Readonly<Record<string, string>>,
    install: (publish: (value: A) => void, ownRelease: (release: () => void) => void, reject: () => void) => void,
    snapshot: (value: A) => { readonly value: A; readonly bytes: number },
    family: string = DownloadsFamily,
    options?: { readonly capacity: number; readonly terminateOnOverflow: boolean; readonly replacePending?: boolean }
  ) {
    const lease = yield* server.requestLease(headers);
    const id = key(lease);
    let current = O.getOrUndefined(HashMap.get(clients, id));
    if (current !== undefined && current.owner.stats().failedReleases > 0) {
      return yield* failure("CleanupFailed");
    }
    if (current === undefined) {
      if (generation >= Number.MAX_SAFE_INTEGER || HashMap.size(clients) >= 4096) {
        return yield* failure("RegistrationCapacity");
      }
      generation++;
      current = {
        owner: makeSubscriptions({
          identity: {
            document: lease.request.session,
            client: String(lease.request.client),
            generation,
            epoch,
          },
          resources: lease.resources,
          onTerminal: () => {},
        }),
        references: 0,
      };
      clients = HashMap.set(clients, id, current);
    }
    const captured = current;
    captured.references++;
    yield* Effect.addFinalizer(
      Effect.fnUntraced(function* () {
        captured.references--;
        if (captured.references === 0) {
          yield* captured.owner.retireIdle;
          if (captured.owner.stats().failedReleases === 0) {
            clients = HashMap.remove(clients, id);
          }
        }
      })
    );
    const sub = yield* captured.owner.acquire<A>(family, install, snapshot, options?.capacity, options?.replacePending);
    yield* server.ownSubscription(headers, {
      registered: { _tag: "Registered", token: sub.token, epoch: sub.epoch },
      close: sub.close,
    });
    if (options?.terminateOnOverflow === true) {
      sub.onOverflow = (reason) => {
        // The normal stream Exit can be blocked behind an unacknowledged chunk.
        server.submitTermination({
          session: lease.request.session,
          client: lease.request.client,
          requestId: lease.request.id,
          error: failure(reason),
          retireClient: reason === "Capacity",
        });
      };
    }
    return captured.owner.watch(sub);
  });
  const watchProgram = Effect.fnUntraced(function* (
    headers: Readonly<Record<string, string>>,
    registerRaw: RegisterRaw
  ) {
    const lease = yield* server.requestLease(headers);
    const id = key(lease);
    let current = O.getOrUndefined(HashMap.get(clients, id));
    if (current !== undefined && current.owner.stats().failedReleases > 0) {
      return yield* failure("CleanupFailed");
    }
    if (current === undefined) {
      if (generation >= Number.MAX_SAFE_INTEGER || HashMap.size(clients) >= 4096) {
        return yield* failure("RegistrationCapacity");
      }
      generation++;
      current = {
        owner: makeSubscriptions({
          identity: {
            document: lease.request.session,
            client: String(lease.request.client),
            generation,
            epoch,
          },
          resources: lease.resources,
          onTerminal: () => {},
        }),
        references: 0,
      };
      clients = HashMap.set(clients, id, current);
    }
    const captured = current;
    captured.references++;
    yield* Effect.addFinalizer(
      Effect.fnUntraced(function* () {
        captured.references--;
        if (captured.references === 0) {
          yield* captured.owner.retireIdle;
          if (captured.owner.stats().failedReleases === 0) {
            clients = HashMap.remove(clients, id);
          }
        }
      })
    );
    if (recipientSource) {
      const recipient = Str.split(lease.request.session, "/")[0];
      const fiber = yield* Effect.fiber;
      let wake: (() => void) | undefined;
      let sent: ((count: number) => void) | undefined;
      const sub = yield* captured.owner.acquire<DownloadEvent>(
        DownloadsFamily,
        (publish, ownRelease) => {
          const subscription = downloadRecipientDelivery.listen(recipient, {
            resources: lease.resources,
            receive: (event) => {
              publish(event);
              wake?.();
            },
          });
          sent = subscription.sent;
          ownRelease(subscription.release);
        },
        (value) => ({ value, bytes: 0 })
      );
      wake = () => {
        Queue.flushUnsafe(sub.queue);
        fiber.currentDispatcher.flush();
      };
      yield* server.ownSubscription(headers, {
        registered: { _tag: "Registered", token: sub.token, epoch: sub.epoch },
        close: sub.close,
        onChunkSent: (count) => sent?.(count),
      });
      return captured.owner.watch(sub);
    }
    let publishRef: ((event: DownloadEvent) => void) | undefined;
    const progressInterval = 250;
    const progress = () =>
      coalesce<DownloadProgress>({
        intervalMs: progressInterval,
        merge: (_pending, next) => next,
        emit: (taskId, progressValue) => {
          publishRef?.({ _tag: "Progress", id: taskId, progress: progressValue });
        },
      });
    const log = () =>
      coalesce<string>({
        intervalMs: 200,
        merge: (pending, next) => `${pending ?? ""}${next}`,
        emit: (taskId, chunk) => {
          publishRef?.({ _tag: "Log", id: taskId, chunk });
        },
      });
    const sub = yield* captured.owner.acquire<DownloadEvent>(
      DownloadsFamily,
      (publish, ownRelease) => {
        publishRef = publish;
        wireDownloadEvents(registerRaw, publish, ownRelease, progress, log);
      },
      (value) => ({ value, bytes: 0 })
    );
    yield* server.ownSubscription(headers, {
      registered: { _tag: "Registered", token: sub.token, epoch: sub.epoch },
      close: sub.close,
    });
    return captured.owner.watch(sub);
  });
  const watch = (headers: Readonly<Record<string, string>>, registerRaw: RegisterRaw) =>
    Stream.unwrap(watchProgram(headers, registerRaw));
  const watchDeeplink = (
    headers: Readonly<Record<string, string>>,
    listen: (listener: (payload: DownloadDeeplinkPayload) => void) => () => void
  ) =>
    Stream.unwrap(
      streamProgram<DownloadDeeplinkPayload>(
        headers,
        (publish, ownRelease) => {
          ownRelease(listen((payload) => publish(payload)));
        },
        (value) => ({ value, bytes: value.url.length + 32 })
      )
    );
  const bindOptional = Effect.fnUntraced(function* (
    headers: Readonly<Record<string, string>>,
    families: ReadonlyArray<string>
  ) {
    const lease = yield* server.requestLease(headers);
    const current = O.getOrUndefined(HashMap.get(clients, key(lease)));
    const bindings =
      current === undefined
        ? []
        : yield* Effect.forEach(families, (family) => current.owner.bindOptional(family), { concurrency: 1 });
    return {
      capture: Effect.map(
        Effect.forEach(bindings, (binding) => binding.capture, { concurrency: 1 }),
        (cuts) => cuts.flat()
      ),
    };
  }, traceRendererCall("DownloadsStreams.bindOptional"));
  const activeOwner = Effect.fnUntraced(function* (headers: Readonly<Record<string, string>>) {
    const lease = yield* server.requestLease(headers);
    const current = O.getOrUndefined(HashMap.get(clients, key(lease)));
    if (current === undefined) return yield* failure("RegistrationClosed");
    if (current.owner.stats().failedReleases > 0) return yield* failure("CleanupFailed");
    return current.owner;
  });
  const watchFamily = <A>(
    headers: Readonly<Record<string, string>>,
    family: string,
    listen: (publish: (value: A) => void, reject: () => void) => () => void,
    options?: { readonly capacity: number; readonly terminateOnOverflow: boolean; readonly replacePending?: boolean }
  ) =>
    Stream.unwrap(
      streamProgram<A>(
        headers,
        (publish, ownRelease, reject) => {
          ownRelease(listen(publish, reject));
        },
        (value) => ({ value, bytes: 0 }),
        family,
        options
      )
    );
  return { activeOwner, owner, watch, watchDeeplink, bindOptional, watchFamily };
};
