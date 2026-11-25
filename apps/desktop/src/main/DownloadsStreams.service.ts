import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as O from "effect/Option";
import * as P from "effect/Predicate";
import * as Stream from "effect/Stream";
import { failure } from "../renderer/src/transport/DocumentDelivery.errors.js";
import { makeSubscriptions } from "./ipc/DocumentSubscriptions.service.js";
import { DownloadsFamily } from "./ipc/RegistrationPolicy.model.js";
import { makeKeyedCoalescer } from "./lib/KeyedCoalescer.layer.js";
import { LOG_IPC_INTERVAL_MS, PROGRESS_IPC_INTERVAL_MS } from "./lib/KeyedCoalescer.service.js";
import type { ObservedValue } from "../renderer/src/transport/RpcObservation.model.js";
import type { DownloadEvent, DownloadItem, DownloadProgress } from "../shared/Downloads.model.js";
import type { Lease } from "./ipc/ElectronRpcAdmission.service.js";
import type { ElectronRpcServer } from "./ipc/ElectronRpcServer.layer.js";
import type { RawDownloadEventName, RawDownloadListeners } from "./lib/Downloads.service.js";
import type { DownloadDeeplinkPayload } from "./lib/DownloadsDeeplinkHost.service.js";
import type { KeyedCoalescerHandle } from "./lib/KeyedCoalescer.service.js";

type RegisterRaw = <EventName extends RawDownloadEventName>(
  event: EventName,
  listener: RawDownloadListeners[EventName]
) => () => void;

const errorText = (error: Error | string): string => (typeof error === "string" ? error : error.message);

const updatesOf = (value: unknown): Record<string, ObservedValue> => {
  if (typeof value !== "object" || value === null) {
    return {};
  }
  const record = value as { readonly id?: string; readonly [key: string]: unknown };
  const out: Record<string, ObservedValue> = {};
  for (const key of Reflect.ownKeys(record)) {
    if (typeof key !== "string" || key === "id") {
      continue;
    }
    out[key] = record[key] as ObservedValue;
  }
  return out;
};

const queuedDownloadId = (item: unknown): string => {
  if (typeof item !== "object" || item === null || !("id" in item)) {
    return "";
  }
  const id = (item as { readonly id?: unknown }).id;
  return typeof id === "string" ? id : "";
};

const flushCoalescedIpc = (id: string, progress: KeyedCoalescerHandle<unknown>, log: KeyedCoalescerHandle<string>) => {
  progress.flush(id);
  log.flush(id);
  progress.clear(id);
  log.clear(id);
};

const wireDownloadEvents = (
  registerRaw: RegisterRaw,
  publish: (event: DownloadEvent) => void,
  ownRelease: (release: () => void) => void,
  progress: KeyedCoalescerHandle<unknown>,
  log: KeyedCoalescerHandle<string>
): void => {
  const unsubscribers: Array<() => void> = [];
  const register = <EventName extends RawDownloadEventName>(
    event: EventName,
    listener: RawDownloadListeners[EventName]
  ): void => {
    unsubscribers.push(registerRaw(event, listener));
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
    publish({ _tag: "Queued", item: item as DownloadItem });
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
  ownRelease(() => {
    progress.dispose();
    log.dispose();
    for (const off of unsubscribers) {
      off();
    }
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
}: {
  readonly server: ElectronRpcServer["Service"];
  readonly epoch: string;
}) => {
  type Owner = ReturnType<typeof makeSubscriptions>;
  let generation = 0;
  let clients = HashMap.empty<string, { readonly owner: Owner; references: number }>();
  const key = (lease: Lease) => `${lease.request.session}/${lease.request.client}`;
  const owner = Effect.fn("DownloadsStreams.owner")(function* (headers: Readonly<Record<string, string>>) {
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
  });
  const stream = <A>(
    headers: Readonly<Record<string, string>>,
    install: (publish: (value: A) => void, ownRelease: (release: () => void) => void) => void,
    snapshot: (value: A) => { readonly value: A; readonly bytes: number }
  ) =>
    Stream.unwrap(
      Effect.gen(function* () {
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
        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            captured.references--;
            if (captured.references === 0) {
              yield* captured.owner.disconnect;
              if (captured.owner.stats().failedReleases === 0) {
                clients = HashMap.remove(clients, id);
              }
            }
          })
        );
        const sub = yield* captured.owner.acquire<A>(DownloadsFamily, install, snapshot);
        yield* server.ownSubscription(headers, {
          registered: { _tag: "Registered", token: sub.token, epoch: sub.epoch },
          close: sub.close,
        });
        return captured.owner.watch(sub);
      })
    );
  const watch = (headers: Readonly<Record<string, string>>, registerRaw: RegisterRaw) =>
    Stream.unwrap(
      Effect.gen(function* () {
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
        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            captured.references--;
            if (captured.references === 0) {
              yield* captured.owner.disconnect;
              if (captured.owner.stats().failedReleases === 0) {
                clients = HashMap.remove(clients, id);
              }
            }
          })
        );
        let publishRef: ((event: DownloadEvent) => void) | undefined;
        const progressInterval = PROGRESS_IPC_INTERVAL_MS;
        const progress = yield* makeKeyedCoalescer<DownloadProgress | unknown>({
          intervalMs: progressInterval,
          merge: (_pending, next) => next,
          emit: (taskId, progressValue) => {
            publishRef?.({ _tag: "Progress", id: taskId, progress: progressValue as DownloadProgress });
          },
        });
        const log = yield* makeKeyedCoalescer<string>({
          intervalMs: LOG_IPC_INTERVAL_MS,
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
      })
    );
  const watchDeeplink = (
    headers: Readonly<Record<string, string>>,
    listen: (listener: (payload: DownloadDeeplinkPayload) => void) => () => void
  ) =>
    stream<DownloadDeeplinkPayload>(
      headers,
      (publish, ownRelease) => {
        ownRelease(listen((payload) => publish(payload)));
      },
      (value) => ({ value, bytes: value.url.length + 32 })
    );
  return { owner, watch, watchDeeplink };
};
