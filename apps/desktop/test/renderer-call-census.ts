import { strict as assert } from "node:assert";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcServer from "effect/rpc/RpcServer";
import * as S from "effect/Schema";
import { ElectronRpcAdmission, makeAdmission } from "../src/main/ipc/ElectronRpcAdmission.service.js";
import { ElectronRpcWire, makeServerProtocol } from "../src/main/ipc/ElectronRpcServer.layer.js";
import { readExtensionConnection } from "../src/renderer/src/store/BrowserCookies.atoms.js";
import { startDownload } from "../src/renderer/src/store/Downloads.atoms.js";
import { readHistory, readHistoryById } from "../src/renderer/src/store/History.atoms.js";
import { DocumentDelivery, makeDeliveryGate } from "../src/renderer/src/transport/DocumentDelivery.service.js";
import { Input, makeRetentionLedger } from "../src/renderer/src/transport/ElectronRpc.model.js";
import {
  DesktopRpcClient,
  DesktopRpcConnection,
  makeClientProtocol,
} from "../src/renderer/src/transport/ElectronRpcClient.layer.js";
import { BrowserCookiesRpcs } from "../src/shared/BrowserCookies.rpc.js";
import { DownloadOptions, ExtensionConnection } from "../src/shared/Downloads.model.js";
import { DownloadsRpcs } from "../src/shared/Downloads.rpc.js";
import { HistoryRpcs } from "../src/shared/History.rpc.js";

const emptyCuts = { exit: { _tag: "Success" as const, value: false }, cuts: [] as const };

const ownsKey = (value: object, key: string): boolean => {
  for (const own of Reflect.ownKeys(value)) {
    if (own === key) return true;
  }
  return false;
};

const succeeded = <A>(value: A) => ({ exit: { _tag: "Success" as const, value }, cuts: [] as const });

/**
 * Runs the strict download readers against the production RPC groups and fails when a reader returns before the handler.
 *
 * **Example** (Name the proof)
 *
 * ```ts
 * import { proveRendererCalls } from "./renderer-call-census.js"
 * export const proof = proveRendererCalls
 * void proof
 * ```
 *
 * @category effects
 * @since 0.0.0
 */
export const proveRendererCalls = Effect.fn("Census.proveRendererCalls")(function* () {
  const calls = { history: 0, historyById: 0, start: 0, connection: 0 };
  const downloadSubs: Array<boolean | undefined> = [];
  const decodedOptions: Array<DownloadOptions> = [];
  const submittedOptions: Array<unknown> = [];
  const gate = makeDeliveryGate();
  let receiveMain: (value: unknown, session: string, account: string) => void = () => {};
  let receiveRenderer: (value: unknown) => void = () => {};
  const admission = makeAdmission();
  admission.connectNow("document", "window");
  const main = yield* makeServerProtocol({
    isStream: () => false,
    encodeFailure: () => Effect.succeed(null),
  }).pipe(
    Effect.provideService(ElectronRpcAdmission, admission),
    Effect.provideService(ElectronRpcWire, {
      authorize: () => Effect.succeed(true),
      listen: (receive) =>
        Effect.sync(() => {
          receiveMain = receive;
        }),
      account: () => Effect.succeed("window"),
      send: (_session, frame) =>
        Effect.sync(() => {
          receiveRenderer(frame);
        }),
    })
  );
  const rendererLedger = makeRetentionLedger();
  rendererLedger.connect("document", "renderer-window");
  const retained = rendererLedger.document("document") ?? rendererLedger.forWindow("renderer-window");
  const clientProtocol = yield* makeClientProtocol().pipe(
    Effect.provideService(DesktopRpcConnection, {
      retention: retained,
      session: "document",
      delivery: gate,
      listen: (receive) =>
        Effect.sync(() => {
          receiveRenderer = receive;
        }),
      send: (frame) =>
        Effect.sync(() => {
          const parsed = S.decodeResult(S.fromJsonString(Input))(frame);
          if (Result.isSuccess(parsed)) receiveMain(frame, "document", "window");
        }),
    })
  );
  const historyList = HistoryRpcs.requests.get("History.GetHistory");
  const historyById = HistoryRpcs.requests.get("History.GetHistoryById");
  const startRpc = DownloadsRpcs.requests.get("Downloads.StartDownload");
  const connectionRpc = BrowserCookiesRpcs.requests.get("BrowserCookies.GetExtensionConnection");
  if (historyList === undefined || historyById === undefined || startRpc === undefined || connectionRpc === undefined) {
    return yield* Effect.die("production download rpc is missing");
  }
  const group = RpcGroup.make(historyList, historyById, startRpc, connectionRpc);
  const options = yield* S.decodeEffect(DownloadOptions)({
    url: "https://example.test/watch",
    type: "video",
    downloadSubs: { _tag: "RpcValue", value: true },
  });
  const connection = yield* S.decodeEffect(ExtensionConnection)({ connected: false, sites: [], sources: [] });
  const handlers = Layer.mergeAll(
    group.toLayerHandler("History.GetHistory", () =>
      Effect.sync(() => {
        calls.history += 1;
        return succeeded([]);
      })
    ),
    group.toLayerHandler("History.GetHistoryById", () =>
      Effect.sync(() => {
        calls.historyById += 1;
        return succeeded(undefined);
      })
    ),
    group.toLayerHandler("Downloads.StartDownload", (payload: { readonly options: DownloadOptions }) =>
      Effect.sync(() => {
        calls.start += 1;
        decodedOptions.push(payload.options);
        downloadSubs.push(payload.options.downloadSubs === true ? true : undefined);
        return emptyCuts;
      })
    ),
    group.toLayerHandler("BrowserCookies.GetExtensionConnection", () =>
      Effect.sync(() => {
        calls.connection += 1;
        return succeeded(connection);
      })
    )
  );
  const handlerContext = yield* Layer.build(handlers);
  yield* Effect.forkScoped(
    RpcServer.make(group, { disableFatalDefects: true, onRequest: main.onRequest }).pipe(
      Effect.provideContext(handlerContext),
      Effect.provideService(RpcServer.Protocol, main.protocol)
    )
  );
  const renderer = {
    makeClient: (group: Parameters<typeof clientProtocol.makeClient>[0]) =>
      clientProtocol.makeClient(group).pipe(
        Effect.map(
          (client) =>
            new Proxy(client, {
              get(target, property, receiver) {
                const value: unknown = Reflect.get(target, property, receiver);
                if (property !== "Downloads.StartDownload" || typeof value !== "function") return value;
                return (payload: { readonly id: string; readonly options: DownloadOptions }) => {
                  submittedOptions.push(payload.options);
                  return Reflect.apply(value, target, [payload]);
                };
              },
            })
        )
      ),
  };
  const token = { document: "d", client: "c", generation: 1, family: "history", serial: 1 };
  const history = yield* Effect.result(
    readHistory(token).pipe(
      Effect.provideService(DesktopRpcClient, renderer),
      Effect.provideService(DocumentDelivery, gate)
    )
  );
  const byId = yield* Effect.result(
    readHistoryById("row").pipe(
      Effect.provideService(DesktopRpcClient, renderer),
      Effect.provideService(DocumentDelivery, gate)
    )
  );
  const started = yield* Effect.result(
    startDownload({ id: "task", options }).pipe(
      Effect.provideService(DesktopRpcClient, renderer),
      Effect.provideService(DocumentDelivery, gate)
    )
  );
  const plain = yield* S.decodeEffect(DownloadOptions)({
    url: "https://example.test/watch",
    type: "video",
  });
  const plainStarted = yield* Effect.result(
    startDownload({ id: "plain", options: plain }).pipe(
      Effect.provideService(DesktopRpcClient, renderer),
      Effect.provideService(DocumentDelivery, gate)
    )
  );
  const connected = yield* Effect.result(
    readExtensionConnection().pipe(
      Effect.provideService(DesktopRpcClient, renderer),
      Effect.provideService(DocumentDelivery, gate)
    )
  );
  assert.equal(calls.history, 1, "readHistory skipped the client");
  assert.equal(calls.historyById, 1, "readHistoryById skipped the client");
  assert.equal(calls.start, 2, "startDownload skipped the client");
  assert.equal(calls.connection, 1, "readExtensionConnection skipped the client");
  assert.deepEqual(downloadSubs, [true, undefined]);
  assert.deepEqual(decodedOptions, [options, plain]);
  assert.deepEqual(submittedOptions, [options, plain]);
  assert.equal(ownsKey(options, "linkedMedia"), false);
  assert.equal(ownsKey(plain, "linkedMedia"), false);
  for (const submitted of submittedOptions) {
    assert.equal(typeof submitted === "object" && submitted !== null && ownsKey(submitted, "linkedMedia"), false);
  }
  assert.equal(Result.isSuccess(plainStarted), true);
  assert.equal(Result.isSuccess(history), true);
  assert.equal(Result.isSuccess(byId), true);
  assert.equal(Result.isSuccess(started), true);
  if (Result.isSuccess(started)) assert.equal(started.success, false);
  assert.equal(Result.isSuccess(connected), true);
});
