import { $DesktopId } from "@vidbee/identity/packages";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as O from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as S from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { CreateSubscription } from "../../../shared/subscriptions/Subscription.model.js";
import { DeliveryError, ElectronRpcCapacityError, failure } from "../transport/DocumentDelivery.errors.js";
import { makeRecovery } from "./StreamRecovery.atoms.js";
import { normalizeCommaList, sameSubscriptionList } from "./SubscriptionList.model.js";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import type { SubscriptionOperationError } from "../../../shared/subscriptions/Subscription.errors.js";
import type { UpdateSubscription } from "../../../shared/subscriptions/Subscription.model.js";
import type { Cut, Token } from "../transport/DocumentDelivery.model.js";
import type { CapabilityCallError } from "./RendererCapabilities.service.js";
import type { SubscriptionCommands, SubscriptionView } from "./SubscriptionClient.service.js";

const $I = $DesktopId.create("renderer/src/runtime/Subscription.atoms");

/** Current subscription registration. The view atom does not carry the token.
 *
 * **Example** (Read a stored epoch)
 *
 * ```ts
 * import type { SubscriptionRegistration } from "./Subscription.atoms.js"
 * export const epochOf = (registration: SubscriptionRegistration) => registration.epoch
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface SubscriptionRegistration {
  readonly epoch: string;
  readonly token: Token;
}

/** Readable subscription view and registration. Tests count each read.
 *
 * **Example** (Read the initial view)
 *
 * ```ts
 * import type { SubscriptionState } from "./Subscription.atoms.js"
 * export const empty = (state: SubscriptionState) => state.readView().length
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface SubscriptionState {
  readonly readRegistration: () => O.Option<SubscriptionRegistration>;
  readonly readView: () => ReadonlyArray<SubscriptionView>;
  readonly writeRegistration: (next: O.Option<SubscriptionRegistration>) => void;
  readonly writeView: (next: ReadonlyArray<SubscriptionView>) => void;
}

/** Comma-list create input. Keywords and tags are normalized before the RPC.
 *
 * **Example** (Name a create url)
 *
 * ```ts
 * import type { SubscriptionCreateInput } from "./Subscription.atoms.js"
 * export const source = (input: SubscriptionCreateInput) => input.url
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface SubscriptionCreateInput {
  readonly autoDownload?: boolean | undefined;
  readonly categories?: ReadonlyArray<string> | undefined;
  readonly checkIntervalMs?: number | undefined;
  readonly downloadContainer?: CreateSubscription["downloadContainer"];
  readonly downloadDirectory?: string | undefined;
  readonly downloadQuality?: CreateSubscription["downloadQuality"];
  readonly downloadType?: CreateSubscription["downloadType"];
  readonly enabled?: boolean | undefined;
  readonly keywords?: string | undefined;
  readonly namingTemplate?: string | undefined;
  readonly onlyDownloadLatest?: boolean | undefined;
  readonly tags?: string | undefined;
  readonly url: string;
}

type WireError = DeliveryError | SubscriptionOperationError | RpcClientError | ElectronRpcCapacityError;

interface Reader {
  readonly resume: (effect: Effect.Effect<Token, DeliveryError>) => void;
}

/** Download-family registration. Lane 3 supplies the live token. This module has no live layer.
 *
 * **Example** (Require a download token)
 *
 * ```ts
 * import { DownloadRegistration } from "./Subscription.atoms.js"
 * export const tokens = DownloadRegistration.use((registration) => registration.token)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class DownloadRegistration extends Context.Service<
  DownloadRegistration,
  { readonly token: Effect.Effect<Token, CapabilityCallError> }
>()($I`DownloadRegistration`) {}

/** Writable subscription view and registration atoms. The view starts empty.
 *
 * **Example** (Build the subscription atoms)
 *
 * ```ts
 * import { makeSubscriptionAtoms } from "./Subscription.atoms.js"
 * export const atoms = makeSubscriptionAtoms()
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const makeSubscriptionAtoms = () => ({
  view: Atom.make<ReadonlyArray<SubscriptionView>>([]).pipe(Atom.keepAlive),
  registration: Atom.make<O.Option<SubscriptionRegistration>>(O.none()).pipe(Atom.keepAlive),
});

/** Project the document registry into the session's read and write pair.
 *
 * **Example** (Read through a registry)
 *
 * ```ts
 * import { makeSubscriptionAtoms, subscriptionState } from "./Subscription.atoms.js"
 * import * as AtomRegistry from "effect/reactivity/AtomRegistry"
 * export const state = subscriptionState({ registry: AtomRegistry.make(), atoms: makeSubscriptionAtoms() })
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const subscriptionState = ({
  registry,
  atoms,
  active = () => true,
}: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly atoms: ReturnType<typeof makeSubscriptionAtoms>;
  readonly active?: () => boolean;
}): SubscriptionState => ({
  readView: () => (active() ? registry.get(atoms.view) : []),
  writeView: (next) => {
    if (active()) registry.set(atoms.view, next);
  },
  readRegistration: () => (active() ? registry.get(atoms.registration) : O.none()),
  writeRegistration: (next) => {
    if (active()) registry.set(atoms.registration, next);
  },
});

const legacyCreateKeys = [
  "url",
  "keywords",
  "tags",
  "onlyDownloadLatest",
  "autoDownload",
  "downloadType",
  "downloadQuality",
  "downloadContainer",
  "downloadDirectory",
  "namingTemplate",
  "enabled",
  "categories",
  "checkIntervalMs",
] as const;

const createPayload = (input: SubscriptionCreateInput): CreateSubscription => {
  const values = {
    url: input.url,
    keywords: normalizeCommaList(input.keywords),
    tags: normalizeCommaList(input.tags),
    onlyDownloadLatest: input.onlyDownloadLatest,
    autoDownload: input.autoDownload,
    downloadType: input.downloadType,
    downloadQuality: input.downloadQuality,
    downloadContainer: input.downloadContainer,
    downloadDirectory: input.downloadDirectory,
    namingTemplate: input.namingTemplate,
    enabled: input.enabled,
    categories: input.categories === undefined ? undefined : [...input.categories],
    checkIntervalMs: input.checkIntervalMs,
  };
  const payload = CreateSubscription.make({
    url: values.url,
    keywords: values.keywords,
    tags: values.tags,
    onlyDownloadLatest: values.onlyDownloadLatest,
    ...(values.autoDownload === undefined ? {} : { autoDownload: values.autoDownload }),
    ...(values.downloadType === undefined ? {} : { downloadType: values.downloadType }),
    ...(values.downloadQuality === undefined ? {} : { downloadQuality: values.downloadQuality }),
    ...(values.downloadContainer === undefined ? {} : { downloadContainer: values.downloadContainer }),
    ...(values.downloadDirectory === undefined ? {} : { downloadDirectory: values.downloadDirectory }),
    ...(values.namingTemplate === undefined ? {} : { namingTemplate: values.namingTemplate }),
    ...(values.enabled === undefined ? {} : { enabled: values.enabled }),
    ...(values.categories === undefined ? {} : { categories: values.categories }),
    ...(values.checkIntervalMs === undefined ? {} : { checkIntervalMs: values.checkIntervalMs }),
  });
  // CreateSubscription.make drops undefined optional keys. The legacy create atom always owns them.
  for (const key of legacyCreateKeys) {
    if (Reflect.getOwnPropertyDescriptor(payload, key) !== undefined) continue;
    Object.defineProperty(payload, key, {
      configurable: true,
      enumerable: true,
      value: values[key],
      writable: true,
    });
  }
  return payload;
};

/** Delivery gate the session awaits. It stays on the document owner, not on the RPC client.
 *
 * **Example** (Name a cut wait)
 *
 * ```ts
 * import type { SubscriptionDelivery } from "./Subscription.atoms.js"
 * export const waits = (delivery: SubscriptionDelivery, cuts: ReadonlyArray<import("../transport/DocumentDelivery.model.js").Cut>) =>
 *   delivery.awaitCuts(cuts)
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface SubscriptionDelivery {
  readonly applied: (cut: Cut) => void;
  readonly awaitCuts: (cuts: ReadonlyArray<Cut>) => Effect.Effect<void, DeliveryError>;
  readonly end: (cut: Cut) => void;
}

const terminal = (error: WireError): boolean =>
  S.is(ElectronRpcCapacityError)(error) ||
  (S.is(DeliveryError)(error) &&
    (error.reason === "DocumentClosed" ||
      error.reason === "Capacity" ||
      error.reason === "Protocol" ||
      error.reason === "StreamOverflow"));

const deliveryFailure = (cause: Cause.Cause<WireError>): DeliveryError => {
  const found = Cause.findErrorOption(cause);
  if (found._tag === "Some" && S.is(DeliveryError)(found.value)) return found.value;
  if (found._tag === "Some" && terminal(found.value)) return failure("Capacity");
  return failure("DocumentClosed");
};

/** Document subscription session. Changes is a scoped drain. Loads publish after their own cuts.
 *
 * **Example** (Build a session against injected services)
 *
 * ```ts
 * import type { SubscriptionCommands } from "./SubscriptionClient.service.js"
 * import type { SubscriptionDelivery } from "./Subscription.atoms.js"
 * import { makeSubscriptionSession } from "./Subscription.atoms.js"
 * export const open = (client: SubscriptionCommands, delivery: SubscriptionDelivery, state: Parameters<typeof makeSubscriptionSession>[0]["state"], downloads: Parameters<typeof makeSubscriptionSession>[0]["downloads"]) =>
 *   makeSubscriptionSession({ client, delivery, state, downloads })
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const makeSubscriptionSession = ({
  acknowledge = <A, E>(effect: Effect.Effect<A, E>) => effect,
  client,
  delivery,
  state,
  downloads,
  recovery = makeRecovery(),
}: {
  readonly acknowledge?: <A, E>(effect: Effect.Effect<A, E>) => Effect.Effect<A, E | DeliveryError>;
  readonly client: SubscriptionCommands;
  readonly delivery: SubscriptionDelivery;
  readonly state: SubscriptionState;
  readonly downloads: Context.Service.Shape<typeof DownloadRegistration>;
  readonly recovery?: ReturnType<typeof makeRecovery>;
}) => {
  const scope = Scope.makeUnsafe();
  let running = false;
  let blocked = false;
  let established = false;
  let repairsLeft = 1;
  let attemptSerial = 0;
  let generation = 0;
  let refusal: DeliveryError | undefined;
  let readers: ReadonlyArray<Reader> = [];

  const release = (token: Token) => {
    const waiting = readers;
    readers = [];
    for (const reader of waiting) reader.resume(Effect.succeed(token));
  };
  const settle = (error: DeliveryError) => {
    const waiting = readers;
    readers = [];
    for (const reader of waiting) reader.resume(Effect.fail(error));
  };
  const clearToken = () => {
    const current = state.readRegistration();
    if (current._tag === "Some") {
      delivery.end({ token: current.value.token, epoch: current.value.epoch, through: 0 });
    }
    state.writeRegistration(O.none());
  };
  const publish = (next: ReadonlyArray<SubscriptionView>) => {
    const current = state.readView();
    if (sameSubscriptionList({ current, next })) return;
    state.writeView(next);
  };
  const awaitRegistration = Effect.callback<Token, DeliveryError>((resume, signal) => {
    const current = state.readRegistration();
    if (current._tag === "Some") {
      resume(Effect.succeed(current.value.token));
      return;
    }
    if (refusal !== undefined) {
      resume(Effect.fail(refusal));
      return;
    }
    const reader: Reader = { resume };
    readers = [...readers, reader];
    signal.addEventListener(
      "abort",
      () => {
        readers = A.filter(readers, (entry) => entry !== reader);
      },
      { once: true }
    );
  });
  const consume = Effect.fn("Subscriptions.changes")(function* (input: {
    readonly attempt: object;
    readonly attemptId: string;
    readonly generationAtStart: number;
  }) {
    const exited = yield* Stream.runForEach(client.changes, (event) =>
      Effect.sync(() => {
        if (recovery.accept({ attempt: input.attempt, nextEpoch: input.attemptId }) === false) return;
        if (event._tag === "Registered") {
          state.writeRegistration(O.some({ token: event.token, epoch: event.epoch }));
          delivery.applied({ token: event.token, epoch: event.epoch, through: 0 });
          established = true;
          refusal = undefined;
          release(event.token);
          return;
        }
        publish(event.value);
        delivery.applied({ token: event.token, epoch: event.epoch, through: event.sequence });
      })
    ).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (recovery.accept({ attempt: input.attempt, nextEpoch: input.attemptId })) recovery.retire();
        })
      ),
      Effect.exit
    );
    if (generation !== input.generationAtStart) return;
    if (Exit.isFailure(exited) && Cause.hasInterruptsOnly(exited.cause)) {
      running = false;
      clearToken();
      return;
    }
    const cause = Exit.isFailure(exited) ? exited.cause : Cause.empty;
    clearToken();
    yield* Effect.logError("Subscription changes ended", cause);
    if (generation !== input.generationAtStart) return;
    running = false;
    const found = Cause.findErrorOption(cause);
    if (found._tag === "Some" && terminal(found.value)) {
      blocked = true;
      refusal = deliveryFailure(cause);
      settle(refusal);
      return;
    }
    if (established && repairsLeft > 0) {
      repairsLeft -= 1;
      yield* startWatch(true);
      return;
    }
    refusal = deliveryFailure(cause);
    settle(refusal);
  });
  const watch = (attempt: object, attemptId: string, generationAtStart: number): Effect.Effect<void> =>
    Effect.forkIn(consume({ attempt, attemptId, generationAtStart }), scope).pipe(
      Effect.asVoid,
      Effect.withSpan("Subscriptions.watch")
    );
  // Explicit loads reset the single repair budget. The automatic retry must not,
  // or a registration that dies again would repair forever.
  const startWatch = (automatic: boolean): Effect.Effect<void> => {
    if (running || blocked) return Effect.void;
    if (automatic === false) {
      repairsLeft = 1;
      refusal = undefined;
    }
    running = true;
    const attemptId = String(++attemptSerial);
    const attempt = recovery.begin(attemptId);
    if (!recovery.accept({ attempt, nextEpoch: attemptId })) {
      blocked = true;
      running = false;
      refusal = failure("Capacity");
      settle(refusal);
      return Effect.void;
    }
    const generationAtStart = ++generation;
    return watch(attempt, attemptId, generationAtStart);
  };
  const afterCuts = <A>(completion: {
    readonly cuts: ReadonlyArray<Cut>;
    readonly exit:
      | { readonly _tag: "Success"; readonly value: A }
      | { readonly _tag: "Failure"; readonly error: SubscriptionOperationError };
  }) =>
    delivery
      .awaitCuts(completion.cuts)
      .pipe(
        Effect.flatMap(() =>
          completion.exit._tag === "Failure"
            ? Effect.fail(completion.exit.error)
            : Effect.succeed(completion.exit.value)
        )
      );
  const tokens = Effect.fn("Subscriptions.tokens")(function* (needsDownloads: boolean) {
    yield* startWatch(false);
    for (;;) {
      const subscriptions = yield* awaitRegistration;
      const downloadToken = needsDownloads ? yield* downloads.token : undefined;
      const current = state.readRegistration();
      // Downloads may have become ready while Changes was replacing its registration.
      if (O.isSome(current) && current.value.token === subscriptions) return { subscriptions, downloadToken };
    }
  });

  /** Answers whether the list arrived. A failure is logged here and keeps the last list. */
  const load = Effect.fn("Subscriptions.load")(function* () {
    yield* startWatch(false);
    const registered = yield* awaitRegistration.pipe(Effect.result);
    if (registered._tag === "Failure") {
      if (registered.failure.reason === "DocumentClosed") return yield* registered.failure;
      yield* Effect.logError("Failed to load subscriptions:", registered.failure);
      return false;
    }
    const token = registered.success;
    const outcome = yield* acknowledge(Effect.suspend(() => client.list(token))).pipe(
      Effect.tap((completion) => delivery.awaitCuts(completion.cuts)),
      Effect.result
    );
    if (outcome._tag === "Failure") {
      yield* Effect.logError("Failed to load subscriptions:", outcome.failure);
      return false;
    }
    if (outcome.success.exit._tag === "Failure") {
      yield* Effect.logError("Failed to load subscriptions:", outcome.success.exit.error);
      return false;
    }
    publish(outcome.success.exit.value);
    return true;
  });
  const create = Effect.fn("Subscriptions.create")(function* (input: SubscriptionCreateInput) {
    const acquired = yield* tokens(true);
    const downloads = acquired.downloadToken;
    if (downloads === undefined) return yield* failure("Protocol");
    const payload = createPayload(input);
    const completion = yield* acknowledge(
      Effect.suspend(() => client.create({ payload, subscriptions: acquired.subscriptions, downloads }))
    );
    return yield* afterCuts(completion);
  });
  const update = Effect.fn("Subscriptions.update")(function* (input: {
    readonly id: string;
    readonly updates: UpdateSubscription;
  }) {
    const acquired = yield* tokens(false);
    const completion = yield* acknowledge(
      Effect.suspend(() =>
        client.update({ id: input.id, updates: input.updates, subscriptions: acquired.subscriptions })
      )
    );
    const updated = yield* afterCuts(completion);
    if (updated === undefined) return undefined;
    const current = state.readView();
    let found = false;
    const next = A.map(current, (row) => {
      if (row.id !== updated.id) return row;
      found = true;
      return updated;
    });
    if (found) state.writeView(next);
    return updated;
  });
  const remove = Effect.fn("Subscriptions.remove")(function* (id: string) {
    const acquired = yield* tokens(true);
    const downloads = acquired.downloadToken;
    if (downloads === undefined) return yield* failure("Protocol");
    const completion = yield* acknowledge(
      Effect.suspend(() => client.remove({ id, subscriptions: acquired.subscriptions, downloads }))
    );
    return yield* afterCuts(completion);
  });
  const refresh = Effect.fn("Subscriptions.refresh")(function* (id?: string) {
    const acquired = yield* tokens(true);
    const downloads = acquired.downloadToken;
    if (downloads === undefined) return yield* failure("Protocol");
    const completion = yield* acknowledge(
      Effect.suspend(() =>
        client.refresh({
          ...(id === undefined ? {} : { id }),
          subscriptions: acquired.subscriptions,
          downloads,
        })
      )
    );
    return yield* afterCuts(completion);
  });
  const resolve = Effect.fn("Subscriptions.resolve")(function* (url: string) {
    const completion = yield* acknowledge(Effect.suspend(() => client.resolve(url)));
    return yield* afterCuts(completion);
  });
  const queueItem = Effect.fn("Subscriptions.queueItem")(function* (input: {
    readonly id: string;
    readonly itemId: string;
  }) {
    const acquired = yield* tokens(true);
    const downloads = acquired.downloadToken;
    if (downloads === undefined) return yield* failure("Protocol");
    const completion = yield* acknowledge(
      Effect.suspend(() =>
        client.queueItem({
          id: input.id,
          itemId: input.itemId,
          subscriptions: acquired.subscriptions,
          downloads,
        })
      )
    );
    return yield* afterCuts(completion);
  });
  let closed = false;
  const close = Effect.fn("Subscriptions.close")(function* () {
    if (closed) return;
    closed = true;
    generation += 1;
    blocked = true;
    running = false;
    refusal = failure("DocumentClosed");
    settle(refusal);
    recovery.dispose();
    clearToken();
    yield* Scope.close(scope, Exit.void);
  });
  return { load, create, update, remove, refresh, resolve, queueItem, close };
};
