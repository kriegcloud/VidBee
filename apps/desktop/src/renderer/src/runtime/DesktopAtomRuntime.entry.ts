import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as AtomRpc from "effect/reactivity/AtomRpc";
import * as Scheduler from "effect/Scheduler";
import * as Scope from "effect/Scope";
import { forwardingLogger } from "../../../shared/logging/ForwardLogger.layer.js";
import { SubscriptionRpcs } from "../../../shared/subscriptions/Subscription.rpc.js";
import { RendererDownloads, layer as rendererDownloadsLayer } from "../store/RendererDownloads.service.js";
import { makeBridgeConnection } from "../transport/DesktopRpcConnection.driver.js";
import { ElectronRpcTransportError } from "../transport/DocumentDelivery.errors.js";
import { makeResourceBudget, makeRetentionLedger } from "../transport/ElectronRpc.model.js";
import { DesktopRpcConnection, layer as transportLayer } from "../transport/ElectronRpcClient.layer.js";
import { aboutLayer } from "./About.atoms.js";
import { makeFoundationAtoms } from "./Foundation.atoms.js";
import { makeFoundationCalls } from "./FoundationCalls.service.js";
import { FoundationClient, FoundationClientLive } from "./FoundationClient.service.js";
import { FoundationFailures } from "./FoundationFailures.service.js";
import { makeFoundationStorage } from "./FoundationStorage.service.js";
import { RendererCapabilitiesLive, RendererCapabilityClient } from "./RendererCapabilities.layer.js";
import { RendererCapabilities } from "./RendererCapabilities.service.js";
import { makeRendererDocumentOwner, makeTransportFailureOwner } from "./RendererInvocation.entry.js";
import { makeRecovery } from "./StreamRecovery.atoms.js";
import {
  DownloadRegistration,
  makeSubscriptionAtoms,
  makeSubscriptionSession,
  subscriptionState,
} from "./Subscription.atoms.js";
import { flatSubscriptionClient, subscriptionCommands } from "./SubscriptionClient.service.js";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import type { DesktopLogWire } from "../../../shared/logging/DesktopLogWire.model.js";
import type { DesktopRpcBridge } from "../transport/ElectronRpc.model.js";
import type { SubscriptionClientMarker } from "./SubscriptionClient.service.js";

/** Creates the one registry and shared runtime factory for a document. Atom and direct invocation runners borrow the same memoized protocol/client graph; permanent departure settles invocation owners before registry and runtime disposal.
 * **Example** (Create and close an isolated document owner)
 * ```ts
 * import { makeDesktopDocument } from './DesktopAtomRuntime.entry.js'
 * import type { DesktopRpcBridge } from '../transport/ElectronRpc.model.js'
 * export const create=(bridge:DesktopRpcBridge)=>makeDesktopDocument({bridge,sendLog:()=>{}})
 * // Attach the returned close callback to document departure and HMR, not React effect replay.
 * ```
 * @category runtime
 * @since 0.0.0
 */
export const makeDesktopDocument = ({
  bridge,
  sendLog,
}: {
  readonly bridge: DesktopRpcBridge;
  readonly sendLog: (entry: DesktopLogWire) => void;
}) => {
  const memoMap = Layer.makeMemoMapUnsafe();
  const factory = Atom.context({ memoMap });
  const registry = AtomRegistry.make();
  const atoms = makeFoundationAtoms();
  const ledger = makeRetentionLedger();
  ledger.connect("renderer-document", "renderer-window");
  const account = ledger.document("renderer-document");
  if (account === undefined)
    throw ElectronRpcTransportError.make({
      operation: "connect",
      reason: "ConnectFailed",
      message: "Renderer document budget not installed",
    });
  const resources = makeResourceBudget(account);
  const failure = makeTransportFailureOwner(registry);
  const storage = makeFoundationStorage({ registry, account, report: failure.report });
  let documentOwner: ReturnType<typeof makeRendererDocumentOwner> | undefined;
  const connection = Layer.effect(DesktopRpcConnection)(
    makeBridgeConnection(bridge).pipe(
      Effect.map((connection) => {
        const current = documentOwner;
        if (current === undefined)
          throw ElectronRpcTransportError.make({
            operation: "connect",
            reason: "ConnectFailed",
            message: "Document owner not installed",
          });
        return { ...connection, delivery: current.delivery, retention: account, onFailure: failure.report };
      }),
      Effect.tapError(() =>
        Effect.sync(() =>
          failure.report(
            ElectronRpcTransportError.make({
              operation: "connect",
              reason: "ConnectFailed",
              message: "Desktop connection failed",
            })
          )
        )
      )
    )
  );
  const calls = makeFoundationCalls({ registry, atoms, storage });
  const protocol = transportLayer.pipe(Layer.provide(connection));
  const capabilityClient = RendererCapabilityClient.layer.pipe(Layer.provide(protocol));
  const subscriptions = AtomRpc.Service<SubscriptionClientMarker>()<
    "vidbee/desktop/renderer/SubscriptionClient",
    RpcGroup.Rpcs<typeof SubscriptionRpcs>,
    never,
    RendererCapabilityClient
  >("vidbee/desktop/renderer/SubscriptionClient", {
    group: SubscriptionRpcs,
    protocol: Layer.orDie(capabilityClient),
    runtime: factory,
    makeEffect: Effect.map(RendererCapabilityClient, flatSubscriptionClient),
  });
  const clientLive = FoundationClientLive.pipe(
    Layer.provide(Layer.succeed(FoundationFailures, { report: failure.report })),
    Layer.provideMerge(protocol)
  );
  const live = Layer.mergeAll(
    aboutLayer({
      registry,
      atoms,
      storage,
      calls: calls.app,
      report: (message, error) => Effect.logError(message, error),
    }).pipe(Layer.provideMerge(clientLive)),
    forwardingLogger(sendLog)
  ).pipe(Layer.orDie, Layer.provideMerge(Layer.succeed(Scheduler.Scheduler, registry.scheduler)));
  const runtime = ManagedRuntime.make(live, { memoMap });
  // This graph is acquired only by an explicit binding entry, never by foundation startup.
  // The same memo map and scope borrow the existing client and protocol without a second runtime.
  const capabilityLive = RendererCapabilitiesLive.pipe(
    Layer.provide(capabilityClient),
    Layer.provideMerge(rendererDownloadsLayer),
    Layer.provideMerge(clientLive)
  );
  const capabilityGraph = Effect.fnUntraced(function* () {
    yield* runtime.contextEffect;
    const context = yield* Layer.buildWithMemoMap(capabilityLive, memoMap, runtime.scope);
    return {
      capabilities: Context.get(context, RendererCapabilities),
      downloads: Context.get(context, RendererDownloads),
      foundation: Context.get(context, FoundationClient),
    };
  });
  let registryDisposed = false;
  const disposeRegistry = () => {
    if (registryDisposed) return;
    registryDisposed = true;
    registry.dispose();
  };
  const owner = makeRendererDocumentOwner({ runtime, resources, disposeRegistry });
  documentOwner = owner;
  const atomRuntime = factory(live);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    failure.close();
    // Session and projection finalizers still need the registry after callers settle.
    owner.close(() => {});
    storage.close();
    return runtime.dispose().finally(() => {
      disposeRegistry();
      ledger.disconnect("renderer-document");
    });
  };
  const subscriptionGraph = Effect.fnUntraced(function* (capabilities: RendererCapabilities["Service"]) {
    const context = yield* Layer.buildWithMemoMap(registry.get(subscriptions.runtime.layer), memoMap, runtime.scope);
    const client = Context.get(context, subscriptions);
    const subscriptionAtoms = makeSubscriptionAtoms();
    const state = subscriptionState({ registry, atoms: subscriptionAtoms, active: () => !registryDisposed });
    const session = makeSubscriptionSession({
      client: subscriptionCommands(client),
      delivery: owner.delivery,
      downloads: DownloadRegistration.of({ token: capabilities.downloadsRegistered }),
      recovery: makeRecovery({ resources }),
      state,
    });
    yield* Scope.addFinalizer(runtime.scope, session.close());
    return { atoms: subscriptionAtoms, session, state };
  });
  return {
    registry,
    atoms,
    calls,
    capabilityGraph: capabilityGraph(),
    factory,
    subscriptions,
    runtime,
    atomRuntime,
    owner,
    resources,
    storage,
    failure,
    retentionStats: ledger.stats,
    subscriptionGraph,
    close,
  };
};
