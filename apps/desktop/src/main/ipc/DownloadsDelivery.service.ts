import { $DesktopId } from "@vidbee/identity/packages";
import * as A from "effect/Array";
import * as Context from "effect/Context";
import * as HashMap from "effect/HashMap";
import * as O from "effect/Option";
import * as R from "effect/Record";
import * as S from "effect/Schema";
import { measureValue } from "../../renderer/src/transport/ElectronRpc.model.js";
import { DownloadEvent } from "../../shared/Downloads.model.js";
import type { ResourceBudget, RetentionLease } from "../../renderer/src/transport/ElectronRpc.model.js";
import type { procedureDependencies, streamDependencies } from "../../shared/Downloads.rpc.js";

const $I = $DesktopId.create("main/ipc/DownloadsDelivery.service");

/**
 * Frozen download capability ledgers. Handlers bind through DownloadsStreams wiring in the layer.
 *
 * **Example** (Read the unary ledger)
 *
 * ```ts
 * import { DownloadsDelivery } from "./DownloadsDelivery.service.js";
 * void DownloadsDelivery;
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DownloadsDelivery extends Context.Service<
  DownloadsDelivery,
  {
    readonly procedureDependencies: typeof procedureDependencies;
    readonly streamDependencies: typeof streamDependencies;
  }
>()($I`DownloadsDelivery`) {}

const isDownloadEvent = S.is(DownloadEvent);
const readPayload = (payload: unknown, key: string): unknown =>
  typeof payload === "object" && payload !== null ? Reflect.get(payload, key) : undefined;

const projectEvent: Readonly<Record<string, (payload: unknown) => unknown>> = {
  "download:queued": (item) => ({ _tag: "Queued", item }),
  "download:updated": (payload) => ({
    _tag: "Updated",
    id: readPayload(payload, "id"),
    updates: readPayload(payload, "updates"),
  }),
  "download:started": (id) => ({ _tag: "Started", id }),
  "download:progress": (payload) => ({
    _tag: "Progress",
    id: readPayload(payload, "id"),
    progress: readPayload(payload, "progress"),
  }),
  "download:log": (payload) => ({ _tag: "Log", id: readPayload(payload, "id"), chunk: readPayload(payload, "chunk") }),
  "download:completed": (id) => ({ _tag: "Completed", id }),
  "download:error": (payload) => ({
    _tag: "Error",
    id: readPayload(payload, "id"),
    error: readPayload(payload, "error"),
  }),
  "download:cancelled": (id) => ({ _tag: "Cancelled", id }),
  "download:removed": (id) => ({ _tag: "Removed", id }),
};
interface Watcher {
  active: boolean;
  readonly overflow: () => void;
  published: number;
  readonly receive: (event: DownloadEvent) => void;
  readonly resources: ResourceBudget;
  sent: number;
}
interface Publication {
  readonly lease: RetentionLease;
  readonly ready: () => boolean;
  readonly send: () => void;
}
interface Recipient {
  readonly pending: Array<Publication>;
  watchers: ReadonlyArray<Watcher>;
}

const delivery = (() => {
  let recipients = HashMap.empty<string, Recipient>();
  const flush = (state: Recipient): void => {
    while (true) {
      const next = state.pending[0];
      if (next === undefined || !next.ready()) return;
      state.pending.shift();
      try {
        next.send();
      } finally {
        next.lease.release();
      }
    }
  };
  return {
    listen: (recipient: string, services: Pick<Watcher, "resources" | "overflow" | "receive">) => {
      const state = O.getOrElse(
        HashMap.get(recipients, recipient),
        (): Recipient => ({
          watchers: [],
          pending: [],
        })
      );
      const watcher: Watcher = { ...services, published: 0, sent: 0, active: true };
      state.watchers = A.append(state.watchers, watcher);
      recipients = HashMap.set(recipients, recipient, state);
      // The first stream value is Registered. Subsequent values are observations.
      let registered = false;
      return {
        sent: (count: number) => {
          watcher.sent += registered ? count : count - 1;
          registered = true;
          flush(state);
        },
        release: () => {
          watcher.active = false;
          state.watchers = A.filter(state.watchers, (item) => item !== watcher);
          if (state.watchers.length === 0) recipients = HashMap.remove(recipients, recipient);
          flush(state);
        },
      };
    },
    publish: (recipient: string, channel: string, payload: unknown) => {
      const state = HashMap.get(recipients, recipient);
      if (O.isNone(state) || !R.has(projectEvent, channel)) return;
      const event = projectEvent[channel]?.(payload);
      if (!isDownloadEvent(event)) return;
      for (const watcher of state.value.watchers) {
        if (!watcher.active) continue;
        watcher.published++;
        watcher.receive(event);
      }
    },
    afterObservations: (recipient: string, payload: unknown, send: () => void) => {
      const state = O.getOrUndefined(HashMap.get(recipients, recipient));
      if (state === undefined) {
        send();
        return;
      }
      const pending = A.filter(state.watchers, (watcher) => watcher.active && watcher.sent < watcher.published);
      const first = pending[0];
      if (first === undefined && state.pending.length === 0) {
        send();
        return;
      }
      const amount = measureValue(payload);
      const lease = amount === undefined ? undefined : first?.resources.claim("cut", amount + 256);
      if (lease === undefined) {
        // Native transcript sends remain usable if a stalled Watch fills the
        // budget. Terminate that Watch rather than advancing its watermark.
        for (const watcher of pending) {
          watcher.active = false;
          watcher.overflow();
        }
        flush(state);
        send();
        return;
      }
      const dependencies = A.map(pending, (watcher) => ({ watcher, through: watcher.published }));
      state.pending.push({
        ready: () => A.every(dependencies, ({ watcher, through }) => !watcher.active || watcher.sent >= through),
        send,
        lease,
      });
    },
  };
})();

/**
 * Connects the shipping window send boundary and the scoped Downloads.Watch owner.
 *
 * **Example** (Publish a Started event to one recipient)
 *
 * ```ts
 * import { downloadRecipientDelivery } from "./DownloadsDelivery.service.js";
 * downloadRecipientDelivery.publish("12", "download:started", "task");
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const downloadRecipientDelivery = delivery;
