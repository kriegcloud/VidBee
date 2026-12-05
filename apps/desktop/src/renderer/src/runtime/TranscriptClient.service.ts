import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Match from "effect/Match";
import { failure } from "../transport/DocumentDelivery.errors.js";
import { makeRendererListeners } from "./RendererBinding.driver.js";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";
import type { Dependencies } from "../../../shared/Transcript.rpc.js";
import type { DeliveryError } from "../transport/DocumentDelivery.errors.js";
import type { Cut, Registered, Token } from "../transport/DocumentDelivery.model.js";
import type { DesktopRpcClient } from "../transport/ElectronRpcClient.layer.js";
import type { RendererCapabilities } from "./RendererCapabilities.service.js";

type Transport = DesktopRpcClient["Service"];
type Observation<A> =
  | Registered
  | {
      readonly _tag: "Observation";
      readonly token: Token;
      readonly epoch: string;
      readonly sequence: number;
      readonly value: A;
    };

const makeObserver = <A, E>({
  documentScope,
  transport,
  stream,
  apply,
}: {
  readonly documentScope: Scope.Scope;
  readonly transport: Transport;
  readonly stream: () => Stream.Stream<Observation<A>, E>;
  readonly apply: (value: A) => void;
}) => {
  interface Generation {
    epoch?: string;
    fiber?: Fiber.Fiber<void>;
    readonly ready: Deferred.Deferred<Token, E | DeliveryError>;
    token?: Token;
  }
  let current: Generation | undefined;
  const registered = Effect.fnUntraced(function* () {
    const existing = current;
    if (existing !== undefined) return yield* Deferred.await(existing.ready);
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const generation: Generation = {
          ready: Deferred.makeUnsafe(),
        };
        current = generation;
        const observe = transport
          .consume(
            stream(),
            Effect.fnUntraced(function* (event) {
              if (current !== generation) return;
              if (event._tag === "Registered") {
                transport.delivery.applied({ ...event, through: 0 });
                generation.token = event.token;
                generation.epoch = event.epoch;
                yield* Deferred.succeed(generation.ready, event.token);
              } else {
                yield* Effect.sync(() => {
                  apply(event.value);
                  transport.delivery.applied({ token: event.token, epoch: event.epoch, through: event.sequence });
                });
              }
            }),
            true
          )
          .pipe(
            Effect.andThen(Effect.fail(failure("SourceClosed"))),
            Effect.onExit((exit) =>
              Effect.gen(function* () {
                if (generation.token !== undefined && generation.epoch !== undefined)
                  transport.delivery.end({ token: generation.token, epoch: generation.epoch, through: 0 });
                if (current === generation) current = undefined;
                if (Exit.isFailure(exit)) yield* Deferred.failCause(generation.ready, exit.cause);
              })
            ),
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError("Transcript observation ended", cause)
            ),
            Effect.interruptible
          );
        const fiber = yield* Effect.forkIn(observe, documentScope);
        generation.fiber = fiber;
        if (current !== generation) yield* Fiber.interrupt(fiber);
        return yield* restore(Deferred.await(generation.ready));
      })
    );
  });
  return {
    registered,
    token: () => current?.token,
    stop: () => {
      const generation = current;
      if (generation === undefined) return Effect.void;
      current = undefined;
      const replaced = failure("Replaced");
      return Deferred.fail(generation.ready, replaced).pipe(
        Effect.andThen(generation.fiber === undefined ? Effect.void : Fiber.interrupt(generation.fiber))
      );
    },
  };
};

/**
 * Invokes transcript procedures and applies their watcher observations using the existing composed client.
 *
 * **Example** (Build a document's transcript capability)
 *
 * ```ts
 * import { makeTranscriptClient } from "./TranscriptClient.service.js"
 * export const bind = makeTranscriptClient
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makeTranscriptClient = ({
  client,
  transport,
  documentScope,
  downloadsToken,
}: {
  readonly client: RendererCapabilities["Service"]["client"];
  readonly transport: Transport;
  readonly documentScope: Scope.Scope;
  readonly downloadsToken: () => Token | undefined;
}) => {
  const changesListeners = makeRendererListeners<readonly unknown[]>();
  const modelListeners = makeRendererListeners<readonly unknown[]>();
  const exportListeners = makeRendererListeners<readonly unknown[]>();
  const agentListeners = makeRendererListeners<readonly unknown[]>();
  const accountListeners = makeRendererListeners<readonly unknown[]>();
  const changes = makeObserver({
    documentScope,
    transport,
    stream: () => client["Transcript.WatchChanges"](),
    apply: (event) =>
      changesListeners.dispatch(event.kind === "updated" ? "transcript:updated" : "transcript:partial", event.value),
  });
  const models = makeObserver({
    documentScope,
    transport,
    stream: () => client["Transcript.WatchModels"](),
    apply: (event) => modelListeners.dispatch("transcript:models", event),
  });
  const exportProgress = makeObserver({
    documentScope,
    transport,
    stream: () => client["Transcript.WatchExportProgress"](),
    apply: (event) => exportListeners.dispatch("transcript:export-progress", event),
  });
  const agent = makeObserver({
    documentScope,
    transport,
    stream: () => client["Ai.WatchAgentEvents"](),
    apply: ({ event }) => agentListeners.dispatch("ai:agent-event", event),
  });
  const account = makeObserver({
    documentScope,
    transport,
    stream: () => client["Account.WatchCreditsUpdated"](),
    apply: () => accountListeners.dispatch("account:credits-updated"),
  });
  const close = Effect.sync(() => {
    changesListeners.close();
    modelListeners.close();
    exportListeners.close();
    agentListeners.close();
    accountListeners.close();
  });
  const observe = (channel: string) =>
    Match.value(channel).pipe(
      Match.whenOr("transcript:updated", "transcript:partial", () => ({
        listeners: changesListeners,
        registered: changes.registered,
        stop: undefined,
      })),
      Match.when("transcript:models", () => ({
        listeners: modelListeners,
        registered: models.registered,
        stop: undefined,
      })),
      Match.when("transcript:export-progress", () => ({
        listeners: exportListeners,
        registered: exportProgress.registered,
        stop: exportProgress.stop,
      })),
      Match.when("ai:agent-event", () => ({
        listeners: agentListeners,
        registered: agent.registered,
        stop: agent.stop,
      })),
      Match.when("account:credits-updated", () => ({
        listeners: accountListeners,
        registered: account.registered,
        stop: account.stop,
      })),
      Match.orElse(() => undefined)
    );
  const contentDependencies = (): Dependencies => ({
    changes: changes.token(),
    agent: agent.token(),
  });
  const queueDependencies = (): Dependencies => ({
    ...contentDependencies(),
    downloads: downloadsToken(),
    models: models.token(),
  });
  const modelDependencies = (): Dependencies => ({ models: models.token() });
  const replacementDependencies = (): Dependencies => ({ ...queueDependencies(), account: account.token() });
  const complete = Effect.fnUntraced(function* <A, E, Failure>(
    reply: Effect.Effect<
      {
        readonly exit:
          | { readonly _tag: "Success"; readonly value: A }
          | { readonly _tag: "Failure"; readonly error: Failure };
        readonly cuts: ReadonlyArray<Cut>;
      },
      E
    >
  ) {
    const completion = yield* reply;
    yield* transport.delivery.awaitCuts(completion.cuts);
    return completion.exit._tag === "Success" ? completion.exit.value : yield* Effect.fail(completion.exit.error);
  });
  const rpc = {
    getCloudModels: () => complete(client["Transcript.GetCloudModels"]({ dependencies: {} })),
    getForDownload: (downloadId: string) =>
      changes
        .registered()
        .pipe(
          Effect.flatMap((token) =>
            complete(client["Transcript.GetForDownload"]({ downloadId, token, dependencies: queueDependencies() }))
          )
        ),
    getDetail: (downloadId: string) =>
      changes
        .registered()
        .pipe(
          Effect.flatMap((token) => complete(client["Transcript.GetDetail"]({ downloadId, token, dependencies: {} })))
        ),
    getPlaybackCues: (downloadId: string) =>
      changes
        .registered()
        .pipe(
          Effect.flatMap((token) =>
            complete(client["Transcript.GetPlaybackCues"]({ downloadId, token, dependencies: {} }))
          )
        ),
    getSourceCues: (
      input: Omit<Parameters<(typeof client)["Transcript.GetSourceCues"]>[0], "token" | "dependencies">
    ) =>
      changes
        .registered()
        .pipe(
          Effect.flatMap((token) => complete(client["Transcript.GetSourceCues"]({ ...input, token, dependencies: {} })))
        ),
    getStatusMap: () =>
      changes
        .registered()
        .pipe(
          Effect.flatMap((token) =>
            complete(client["Transcript.GetStatusMap"]({ token, dependencies: { downloads: downloadsToken() } }))
          )
        ),
    importLocal: (input: { readonly paths: readonly string[] }) =>
      complete(client["Transcript.ImportLocal"]({ paths: [...input.paths], dependencies: queueDependencies() })),
    start: (input: Omit<Parameters<(typeof client)["Transcript.Start"]>[0], "dependencies">) =>
      complete(
        client["Transcript.Start"]({
          ...input,
          dependencies: input.force === true ? replacementDependencies() : queueDependencies(),
        })
      ),
    rediarize: (input: Omit<Parameters<(typeof client)["Transcript.Rediarize"]>[0], "dependencies">) =>
      complete(client["Transcript.Rediarize"]({ ...input, dependencies: replacementDependencies() })),
    selectSource: (input: Omit<Parameters<(typeof client)["Transcript.SelectSource"]>[0], "dependencies">) =>
      complete(client["Transcript.SelectSource"]({ ...input, dependencies: queueDependencies() })),
    retry: (downloadId: string) =>
      complete(client["Transcript.Retry"]({ downloadId, dependencies: replacementDependencies() })),
    cancel: (downloadId: string) =>
      complete(client["Transcript.Cancel"]({ downloadId, dependencies: replacementDependencies() })),
    getModelStatus: () => complete(client["Transcript.GetModelStatus"]({ dependencies: modelDependencies() })),
    getModelPrepStatus: () =>
      models
        .registered()
        .pipe(
          Effect.flatMap((token) => complete(client["Transcript.GetModelPrepStatus"]({ token, dependencies: {} })))
        ),
    redownloadModels: () => complete(client["Transcript.RedownloadModels"]({ dependencies: modelDependencies() })),
    getPartials: (downloadId: string) =>
      changes
        .registered()
        .pipe(
          Effect.flatMap((token) => complete(client["Transcript.GetPartials"]({ downloadId, token, dependencies: {} })))
        ),
    ensureTier: (tier: Parameters<(typeof client)["Transcript.EnsureTier"]>[0]["tier"]) =>
      complete(client["Transcript.EnsureTier"]({ tier, dependencies: queueDependencies() })),
    setTier: (tier: Parameters<(typeof client)["Transcript.SetTier"]>[0]["tier"]) =>
      complete(client["Transcript.SetTier"]({ tier, dependencies: queueDependencies() })),
    deleteTier: (tier: Parameters<(typeof client)["Transcript.DeleteTier"]>[0]["tier"]) =>
      complete(client["Transcript.DeleteTier"]({ tier, dependencies: modelDependencies() })),
    cancelTier: (tier: Parameters<(typeof client)["Transcript.CancelTier"]>[0]["tier"]) =>
      complete(client["Transcript.CancelTier"]({ tier, dependencies: queueDependencies() })),
    upgrade: (input: Omit<Parameters<(typeof client)["Transcript.Upgrade"]>[0], "dependencies">) =>
      complete(client["Transcript.Upgrade"]({ ...input, dependencies: replacementDependencies() })),
    updateSegment: (input: Omit<Parameters<(typeof client)["Transcript.UpdateSegment"]>[0], "dependencies">) =>
      complete(client["Transcript.UpdateSegment"]({ ...input, dependencies: contentDependencies() })),
    deleteSegments: (input: Omit<Parameters<(typeof client)["Transcript.DeleteSegments"]>[0], "dependencies">) =>
      complete(client["Transcript.DeleteSegments"]({ ...input, dependencies: contentDependencies() })),
    insertSegment: (input: Omit<Parameters<(typeof client)["Transcript.InsertSegment"]>[0], "dependencies">) =>
      complete(client["Transcript.InsertSegment"]({ ...input, dependencies: contentDependencies() })),
    exportVideo: Effect.fnUntraced(function* (
      input: Omit<Parameters<(typeof client)["Transcript.ExportVideo"]>[0], "dependencies">
    ) {
      const token = exportListeners.hasListeners() ? yield* exportProgress.registered() : undefined;
      return yield* complete(client["Transcript.ExportVideo"]({ ...input, dependencies: { exportProgress: token } }));
    }),
    cancelVideoExport: () => complete(client["Transcript.CancelVideoExport"]({ dependencies: {} })),
  };
  return { close, observe, rpc };
};
