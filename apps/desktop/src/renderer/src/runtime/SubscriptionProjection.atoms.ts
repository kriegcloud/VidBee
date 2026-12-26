import * as S from "effect/Schema";
import { atom, getDefaultStore } from "jotai";
import { DeliveryError } from "../transport/DocumentDelivery.errors.js";
import { subscriptionState } from "./Subscription.atoms.js";
import { sameSubscriptionList } from "./SubscriptionList.model.js";
import type * as Effect from "effect/Effect";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { UpdateSubscription } from "../../../shared/subscriptions/Subscription.model.js";
import type {
  makeSubscriptionAtoms,
  makeSubscriptionSession,
  SubscriptionCreateInput,
  SubscriptionState,
} from "./Subscription.atoms.js";
import type { SubscriptionView } from "./SubscriptionClient.service.js";

const revision = atom(0);

const touch = (store: ReturnType<typeof getDefaultStore>) => {
  store.set(revision, (value) => value + 1);
};

interface ProjectionBinding {
  readonly invoke: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>;
  readonly session: ReturnType<typeof makeSubscriptionSession>;
  readonly state: SubscriptionState;
  readonly stop: () => void;
}

let bound: ProjectionBinding | undefined;

/** Attach the one strict registry to the legacy atom names. The projection does not keep a second list.
 *
 * **Example** (Bind a document registry)
 *
 * ```ts
 * import { bindSubscriptionProjection } from "./SubscriptionProjection.atoms.js"
 * import { makeSubscriptionAtoms, makeSubscriptionSession, subscriptionState } from "./Subscription.atoms.js"
 * export const bind = bindSubscriptionProjection
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const bindSubscriptionProjection = ({
  atoms,
  invoke,
  registry,
  session,
  state = subscriptionState({ registry, atoms }),
  store = getDefaultStore(),
}: {
  readonly atoms: ReturnType<typeof makeSubscriptionAtoms>;
  readonly invoke: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly session: ReturnType<typeof makeSubscriptionSession>;
  readonly state?: SubscriptionState;
  readonly store?: ReturnType<typeof getDefaultStore>;
}) => {
  bound?.stop();
  const stop = registry.subscribe(atoms.view, () => {
    touch(store);
  });
  const binding = { invoke, session, state, stop };
  bound = binding;
  touch(store);
  return () => {
    if (bound !== binding) return;
    bound = undefined;
    stop();
    touch(store);
  };
};

/** Read the strict subscription view. Each read copies the current rows for the legacy store shape.
 *
 * **Example** (Read the projected rows)
 *
 * ```ts
 * import { subscriptionsAtom } from "./SubscriptionProjection.atoms.js"
 * export const rows = subscriptionsAtom
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const subscriptionsAtom = atom((get): ReadonlyArray<SubscriptionView> => {
  get(revision);
  const view = bound?.state.readView() ?? [];
  return [...view];
});

/** Replace the strict view when the serialized list changed. The registry remains the only stored list.
 *
 * **Example** (Write through the projection)
 *
 * ```ts
 * import { setSubscriptionsAtom } from "./SubscriptionProjection.atoms.js"
 * export const publish = setSubscriptionsAtom
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const setSubscriptionsAtom = atom(null, (_get, _set, subscriptions: ReadonlyArray<SubscriptionView>) => {
  const current = bound?.state.readView() ?? [];
  if (sameSubscriptionList({ current, next: subscriptions })) return;
  bound?.state.writeView(subscriptions);
});

/** The result of the latest list request. An empty list means "none yet" only when it is `ready`.
 *
 * **Example** (Read the load state)
 *
 * ```ts
 * import { subscriptionLoadAtom } from "./SubscriptionProjection.atoms.js"
 * export const load = subscriptionLoadAtom
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const subscriptionLoadAtom = atom<"loading" | "ready" | "failed">("loading");

/** Load through the strict session.
 *
 * **Example** (Load the projected list)
 *
 * ```ts
 * import { loadSubscriptionsAtom } from "./SubscriptionProjection.atoms.js"
 * export const load = loadSubscriptionsAtom
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const loadSubscriptionsAtom = atom(null, (_get, set) => {
  const current = bound;
  if (current === undefined) return Promise.resolve(undefined);
  return current.invoke(current.session.load()).then(
    (loaded) => {
      set(subscriptionLoadAtom, loaded ? "ready" : "failed");
    },
    (error: unknown) => {
      if (S.is(DeliveryError)(error) && error.reason === "DocumentClosed") return;
      set(subscriptionLoadAtom, "failed");
      throw error;
    }
  );
});

/** Create through the strict session. The payload shape matches the legacy create atom.
 *
 * **Example** (Create from the projection)
 *
 * ```ts
 * import { createSubscriptionAtom } from "./SubscriptionProjection.atoms.js"
 * export const create = createSubscriptionAtom
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const createSubscriptionAtom = atom(null, (_get, _set, payload: SubscriptionCreateInput) => {
  const current = bound;
  if (current === undefined) return Promise.resolve(undefined);
  return current.invoke(current.session.create(payload)).then(() => undefined);
});

/** Update through the strict session. The call shape is `{ id, data }`.
 *
 * **Example** (Update from the projection)
 *
 * ```ts
 * import { updateSubscriptionAtom } from "./SubscriptionProjection.atoms.js"
 * export const update = updateSubscriptionAtom
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const updateSubscriptionAtom = atom(
  null,
  (_get, _set, update: { readonly id: string; readonly data: UpdateSubscription }) => {
    const current = bound;
    if (current === undefined) return Promise.resolve(undefined);
    return current.invoke(current.session.update({ id: update.id, updates: update.data })).then(() => undefined);
  }
);

/** Remove through the strict session.
 *
 * **Example** (Remove from the projection)
 *
 * ```ts
 * import { removeSubscriptionAtom } from "./SubscriptionProjection.atoms.js"
 * export const remove = removeSubscriptionAtom
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const removeSubscriptionAtom = atom(null, (_get, _set, id: string) => {
  const current = bound;
  if (current === undefined) return Promise.resolve(undefined);
  return current.invoke(current.session.remove(id)).then(() => undefined);
});

/** Refresh through the strict session. An omitted id refreshes every subscription.
 *
 * **Example** (Refresh from the projection)
 *
 * ```ts
 * import { refreshSubscriptionAtom } from "./SubscriptionProjection.atoms.js"
 * export const refresh = refreshSubscriptionAtom
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const refreshSubscriptionAtom = atom(null, (_get, _set, id?: string) => {
  const current = bound;
  if (current === undefined) return Promise.resolve(undefined);
  return current.invoke(current.session.refresh(id)).then(() => undefined);
});

/** Resolve a feed URL through the strict session. The URL is not trimmed.
 *
 * **Example** (Resolve from the projection)
 *
 * ```ts
 * import { resolveFeedAtom } from "./SubscriptionProjection.atoms.js"
 * export const resolve = resolveFeedAtom
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const resolveFeedAtom = atom(null, (_get, _set, url: string) => {
  const current = bound;
  if (current === undefined) return Promise.reject(new Error("Subscription projection is not bound"));
  return current.invoke(current.session.resolve(url));
});

/** Queue an item through the session and preserve its own Boolean acknowledgement.
 *
 * **Example** (Queue a feed item)
 *
 * ```ts
 * import { queueSubscriptionItemAtom } from "./SubscriptionProjection.atoms.js"
 * export const queue = queueSubscriptionItemAtom
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const queueSubscriptionItemAtom = atom(
  null,
  (_get, _set, input: Parameters<ReturnType<typeof makeSubscriptionSession>["queueItem"]>[0]) => {
    const current = bound;
    if (current === undefined) return Promise.reject(new Error("Subscription projection is not bound"));
    return current.invoke(current.session.queueItem(input));
  }
);
