import { strict as assert } from "node:assert";
import { it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as RpcServer from "effect/rpc/RpcServer";
import * as S from "effect/Schema";
import * as Stream from "effect/Stream";
import { createStore } from "jotai/vanilla";
import { ElectronRpcAdmission, makeAdmission } from "../src/main/ipc/ElectronRpcAdmission.service.js";
import { ElectronRpcWire, makeServerProtocol } from "../src/main/ipc/ElectronRpcServer.layer.js";
import {
  ExtensionConnectionProcedure,
  makeBrowserCookieAtoms,
} from "../src/renderer/src/store/BrowserCookies.atoms.js";
import { makeDownloadLedger } from "../src/renderer/src/store/DownloadLedger.model.js";
import {
  AcknowledgementFailure,
  CompletionPolicy,
  exposeCompletion,
  StartDownloadProcedure,
  startDownload,
} from "../src/renderer/src/store/Downloads.atoms.js";
import { downloadLivePatchesAtom } from "../src/renderer/src/store/download-live-patch.js";
import {
  activeDownloadsCountAtom,
  addDownloadAtom,
  addHistoryRecordAtom,
  bindDownloadLedger,
  clearCompletedAtom,
  clearHistoryRecordsAtom,
  clearHistoryRecordsByStatusAtom,
  downloadRecordsAtom,
  downloadStatsAtom,
  downloadsArrayAtom,
  historyStatsAtom,
  removeHistoryRecordsAtom,
  removeHistoryRecordsByPlaylistAtom,
  replaceHistoryRecordsAtom,
  updateDownloadAtom,
} from "../src/renderer/src/store/downloads.js";
import {
  HistoryByIdProcedure,
  HistoryListProcedure,
  HydrationPolicy,
  hydrateHistory,
  removeHistorySerial,
} from "../src/renderer/src/store/History.atoms.js";
import {
  fetchVideoInfo,
  MetadataPolicy,
  makeMetadataSession,
  VideoInfoCommandProcedure,
} from "../src/renderer/src/store/Metadata.atoms.js";
import { playbackPlaylistAtom } from "../src/renderer/src/store/transcript-playlist.js";
import { DocumentDelivery, makeDeliveryGate } from "../src/renderer/src/transport/DocumentDelivery.service.js";
import { Input, makeRetentionLedger } from "../src/renderer/src/transport/ElectronRpc.model.js";
import {
  DesktopRpcClient,
  DesktopRpcConnection,
  makeClientProtocol,
} from "../src/renderer/src/transport/ElectronRpcClient.layer.js";
import { DownloadEvent, DownloadItem, DownloadOptions } from "../src/shared/Downloads.model.js";
import { DownloadsRpcs } from "../src/shared/Downloads.rpc.js";
import type { MetadataSession } from "../src/renderer/src/store/Metadata.atoms.js";

type Store = ReturnType<typeof createStore>;

const task = (fields: { readonly id: string; readonly createdAt: number; readonly status: string }) => ({
  id: fields.id,
  url: `https://example.test/${fields.id}`,
  title: fields.id,
  type: "video" as const,
  status: fields.status,
  createdAt: fields.createdAt,
});

const history = (fields: {
  readonly id: string;
  readonly status: string;
  readonly createdAt?: number;
  readonly downloadedAt: number;
  readonly playlistId?: string;
}) => ({
  ...task({ id: fields.id, createdAt: fields.createdAt ?? fields.downloadedAt, status: fields.status }),
  downloadedAt: fields.downloadedAt,
  ...(fields.playlistId === undefined ? {} : { playlistId: fields.playlistId }),
  ...(fields.createdAt === undefined ? {} : { createdAt: fields.createdAt }),
});

const pack = (store: Store) => ({
  records: [...store.get(downloadRecordsAtom).entries()],
  live: [...store.get(downloadLivePatchesAtom).entries()],
  order: store.get(downloadsArrayAtom).map((item) => item.id),
  stats: store.get(downloadStatsAtom),
  activeCount: store.get(activeDownloadsCountAtom),
  historyStats: store.get(historyStatsAtom),
  playlist: store.get(playbackPlaylistAtom),
});

const runScript = (store: Store) => {
  store.set(playbackPlaylistAtom, ["keep", "gone"]);
  store.set(addDownloadAtom, task({ id: "new", createdAt: 2, status: "downloading" }));
  store.set(addDownloadAtom, task({ id: "old", createdAt: 1, status: "pending" }));
  const recordsBeforeNoop = store.get(downloadRecordsAtom);
  const liveBeforeNoop = store.get(downloadLivePatchesAtom);
  store.set(updateDownloadAtom, { id: "missing", changes: { title: "nope" } });
  const missingKeptRecords = recordsBeforeNoop === store.get(downloadRecordsAtom);
  const missingKeptLive = liveBeforeNoop === store.get(downloadLivePatchesAtom);
  store.set(updateDownloadAtom, { id: "new", changes: { title: undefined, status: "downloading" } });
  const undefinedKeptRecords = recordsBeforeNoop === store.get(downloadRecordsAtom);
  store.set(updateDownloadAtom, {
    id: "new",
    changes: { progress: { percent: 10, indeterminate: true }, speed: "" },
  });
  const liveAfterProgress = store.get(downloadLivePatchesAtom);
  store.set(updateDownloadAtom, { id: "new", changes: { progress: { percent: 10, indeterminate: false } } });
  const indeterminateKept = liveAfterProgress === store.get(downloadLivePatchesAtom);
  store.set(updateDownloadAtom, { id: "new", changes: { progress: { percent: Number.NaN } } });
  const nanChanged = liveAfterProgress !== store.get(downloadLivePatchesAtom);
  store.set(updateDownloadAtom, { id: "new", changes: { title: "Renamed" } });
  store.set(addHistoryRecordAtom, history({ id: "new", status: "downloading", downloadedAt: 5 }));
  const activeKept = store.get(downloadRecordsAtom).has("active:new");
  store.set(addHistoryRecordAtom, history({ id: "new", status: "completed", downloadedAt: 6, createdAt: 4 }));
  const liveAfterTerminal = store.get(downloadLivePatchesAtom).has("new");
  store.set(addDownloadAtom, task({ id: "done", createdAt: 3, status: "completed" }));
  store.set(clearCompletedAtom);
  store.set(replaceHistoryRecordsAtom, [
    history({ id: "old", status: "error", downloadedAt: 8 }),
    history({ id: "row", status: "cancelled", downloadedAt: 7 }),
  ]);
  store.set(removeHistoryRecordsAtom, []);
  const playlistAfterEmpty = [...store.get(playbackPlaylistAtom)];
  store.set(removeHistoryRecordsAtom, ["gone"]);
  store.set(addHistoryRecordAtom, history({ id: "processing", status: "processing", downloadedAt: 9 }));
  store.set(addHistoryRecordAtom, history({ id: "pending", status: "pending", downloadedAt: 10 }));
  store.set(
    addHistoryRecordAtom,
    history({ id: "listed", status: "completed", downloadedAt: 11, playlistId: "playlist" })
  );
  store.set(removeHistoryRecordsByPlaylistAtom, "");
  store.set(removeHistoryRecordsByPlaylistAtom, "playlist");
  store.set(clearHistoryRecordsByStatusAtom, "cancelled");
  const beforeClear = [...store.get(playbackPlaylistAtom)];
  const activeBeforeClear = store.get(activeDownloadsCountAtom);
  const statsBeforeClear = store.get(downloadStatsAtom);
  store.set(clearHistoryRecordsAtom);
  return {
    pack: pack(store),
    flags: {
      missingKeptRecords,
      missingKeptLive,
      undefinedKeptRecords,
      indeterminateKept,
      nanChanged,
      activeKept,
      liveAfterTerminal,
      playlistAfterEmpty,
      beforeClear,
      playlistAfterClear: [...store.get(playbackPlaylistAtom)],
      activeBeforeClear,
      statsBeforeClear,
    },
  };
};

const cut = (serial: number) => ({
  token: { document: "d", client: "c", generation: 1, family: "downloads", serial },
  epoch: "epoch",
  through: 1,
});

const gateLayer = (gate: ReturnType<typeof makeDeliveryGate>) => Effect.provideService(DocumentDelivery, gate);

const assertionFailed = (error: unknown): boolean => error instanceof assert.AssertionError;

it.effect("strict ledger matches the unbound download store", () =>
  Effect.sync(() => {
    const first = createStore();
    const second = createStore();
    first.set(addDownloadAtom, task({ id: "only", createdAt: 1, status: "pending" }));
    assert.equal(second.get(downloadRecordsAtom).size, 0);
    const legacy = runScript(createStore());
    bindDownloadLedger(makeDownloadLedger());
    const bridged = runScript(createStore());
    assert.deepEqual(bridged.pack.records, legacy.pack.records);
    assert.deepEqual(bridged.pack.live, legacy.pack.live);
    assert.deepEqual(bridged.pack.order, legacy.pack.order);
    assert.deepEqual(bridged.pack.stats, legacy.pack.stats);
    assert.deepEqual(bridged.pack.activeCount, legacy.pack.activeCount);
    assert.deepEqual(bridged.pack.historyStats, legacy.pack.historyStats);
    assert.deepEqual(bridged.pack.playlist, legacy.pack.playlist);
    assert.deepEqual(bridged.flags, legacy.flags);
    assert.equal(legacy.flags.missingKeptRecords, true);
    assert.equal(legacy.flags.indeterminateKept, true);
    assert.equal(legacy.flags.nanChanged, true);
    assert.equal(legacy.flags.activeKept, true);
    assert.equal(legacy.flags.liveAfterTerminal, false);
    assert.deepEqual(legacy.flags.playlistAfterEmpty, ["keep", "gone"]);
    assert.deepEqual(legacy.flags.playlistAfterClear, legacy.flags.beforeClear);
    assert.equal(legacy.flags.activeBeforeClear > 0, true);
    assert.equal(legacy.flags.statsBeforeClear.active > legacy.flags.activeBeforeClear, true);
  })
);

it.effect("false acknowledgements stay false until their cuts arrive", () =>
  Effect.gen(function* () {
    const gate = makeDeliveryGate();
    const fiber = yield* Effect.forkChild(
      exposeCompletion({ exit: { _tag: "Success", value: false }, cuts: [cut(1)] }).pipe(gateLayer(gate))
    );
    yield* Effect.yieldNow;
    assert.equal(fiber.pollUnsafe() === undefined, true);
    gate.applied(cut(1));
    const value: unknown = yield* Fiber.join(fiber);
    assert.equal(value, false);
    assert.equal(typeof value, "boolean");
  })
);

it.effect("mutation collapseFalse fails the boolean acknowledgement assertion", () =>
  Effect.gen(function* () {
    const gate = makeDeliveryGate();
    const value: unknown = yield* exposeCompletion(
      { exit: { _tag: "Success", value: false }, cuts: [] },
      new CompletionPolicy({ collapseFalse: true })
    ).pipe(gateLayer(gate));
    let failed = false;
    try {
      assert.equal(value, false);
      assert.equal(typeof value, "boolean");
    } catch (error) {
      failed = assertionFailed(error);
    }
    assert.equal(failed, true);
  })
);

it.effect("mutation skipCuts fails the waiting acknowledgement assertion", () =>
  Effect.gen(function* () {
    const gate = makeDeliveryGate();
    const fiber = yield* Effect.forkChild(
      exposeCompletion(
        { exit: { _tag: "Success", value: false }, cuts: [cut(4)] },
        new CompletionPolicy({ skipCuts: true })
      ).pipe(gateLayer(gate))
    );
    yield* Effect.yieldNow;
    let failed = false;
    try {
      assert.equal(fiber.pollUnsafe() === undefined, true);
    } catch (error) {
      failed = assertionFailed(error);
    }
    assert.equal(failed, true);
  })
);

it.effect("serial history removal fails only after both cuts", () =>
  Effect.gen(function* () {
    const gate = makeDeliveryGate();
    const started: string[] = [];
    const fiber = yield* Effect.forkChild(
      removeHistorySerial([
        Effect.sync(() => {
          started.push("first");
          return { exit: { _tag: "Success" as const, value: true }, cuts: [cut(1)] };
        }),
        Effect.sync(() => {
          started.push("second");
          return { exit: { _tag: "Failure" as const, error: "removed" }, cuts: [cut(2)] };
        }),
      ]).pipe(gateLayer(gate))
    );
    yield* Effect.yieldNow;
    assert.deepEqual(started, ["first"]);
    assert.equal(fiber.pollUnsafe() === undefined, true);
    gate.applied(cut(1));
    yield* Effect.yieldNow;
    assert.deepEqual(started, ["first", "second"]);
    assert.equal(fiber.pollUnsafe() === undefined, true);
    gate.applied(cut(2));
    const result = yield* Effect.result(Fiber.join(fiber));
    assert.equal(result._tag, "Failure");
    if (result._tag === "Failure" && result.failure instanceof AcknowledgementFailure) {
      assert.equal(result.failure.message, "removed");
    } else {
      assert.fail("removal did not fail");
    }
  })
);

it.effect("history hydration finishes in arrival order and stays off a shared watermark", () =>
  Effect.gen(function* () {
    const gate = makeDeliveryGate();
    const fiber = yield* Effect.forkChild(
      hydrateHistory([
        Effect.succeed({ exit: { _tag: "Success" as const, value: "first" }, cuts: [cut(1)] }),
        Effect.succeed({ exit: { _tag: "Success" as const, value: "second" }, cuts: [cut(2)] }),
      ]).pipe(gateLayer(gate))
    );
    yield* Effect.yieldNow;
    gate.applied(cut(2));
    yield* Effect.yieldNow;
    gate.applied(cut(1));
    const hydrated = yield* Fiber.join(fiber);
    assert.deepEqual(hydrated.order, [1, 0]);
    assert.deepEqual(hydrated.values, ["second", "first"]);
  })
);

it.effect("mutation joinWatermark fails the reverse hydration assertion", () =>
  Effect.gen(function* () {
    const gate = makeDeliveryGate();
    const fiber = yield* Effect.forkChild(
      hydrateHistory(
        [
          Effect.succeed({ exit: { _tag: "Success" as const, value: "first" }, cuts: [cut(1)] }),
          Effect.succeed({ exit: { _tag: "Success" as const, value: "second" }, cuts: [cut(2)] }),
        ],
        new HydrationPolicy({ joinWatermark: true })
      ).pipe(gateLayer(gate))
    );
    yield* Effect.yieldNow;
    gate.applied(cut(2));
    yield* Effect.yieldNow;
    gate.applied(cut(1));
    yield* Effect.yieldNow;
    const hydrated = yield* Fiber.join(fiber);
    let failed = false;
    try {
      assert.deepEqual(hydrated.order, [1, 0]);
    } catch (error) {
      failed = assertionFailed(error);
    }
    assert.equal(failed, true);
  })
);

it.effect("a superseded metadata reply does not publish", () =>
  Effect.gen(function* () {
    const session = makeMetadataSession(new MetadataPolicy({}));
    const first = yield* Deferred.make<Parameters<MetadataSession["publish"]>[1]>();
    const fiber = yield* Effect.forkChild(
      fetchVideoInfo(session, "https://example.test/a", Deferred.await(first), "failed")
    );
    yield* Effect.yieldNow;
    session.beginRequest();
    yield* Deferred.succeed(first, {
      info: { formats: [{ formatId: "18", vcodec: "avc1", videoExt: "mp4" }] },
      ytDlpCommand: "a",
    });
    yield* Fiber.join(fiber);
    assert.equal(session.snapshot().video, null);
    assert.equal(session.snapshot().sourceUrl, null);
  })
);

it.effect("mutation acceptStale fails the superseded metadata assertion", () =>
  Effect.gen(function* () {
    const session = makeMetadataSession(new MetadataPolicy({ acceptStale: true }));
    const first = yield* Deferred.make<{
      readonly ytDlpCommand: string;
      readonly info: {
        readonly formats: ReadonlyArray<{
          readonly formatId: string;
          readonly vcodec: string;
          readonly videoExt: string;
        }>;
      };
    }>();
    const fiber = yield* Effect.forkChild(
      fetchVideoInfo(session, "https://example.test/a", Deferred.await(first), "failed")
    );
    yield* Effect.yieldNow;
    session.beginRequest();
    yield* Deferred.succeed(first, {
      info: { formats: [{ formatId: "18", vcodec: "avc1", videoExt: "mp4" }] },
      ytDlpCommand: "a",
    });
    yield* Fiber.join(fiber);
    let failed = false;
    try {
      assert.equal(session.snapshot().video, null);
    } catch (error) {
      failed = assertionFailed(error);
    }
    assert.equal(failed, true);
  })
);

it.effect("an indeterminate-only patch does not write and a removed row stays removed", () =>
  Effect.sync(() => {
    const ledger = makeDownloadLedger();
    ledger.addDownload(task({ id: "a", createdAt: 1, status: "downloading" }));
    ledger.updateDownload({ id: "a", changes: { progress: { percent: 10 } } });
    const generation = ledger.liveGeneration;
    ledger.updateDownload({ id: "a", changes: { progress: { percent: 10, indeterminate: true } } });
    assert.equal(ledger.liveGeneration, generation);
    ledger.removeDownload("a");
    assert.deepEqual(
      ledger.recordEntries().map(([key]) => key),
      []
    );
  })
);

it.effect("progress of one download keeps the projected patch of another", () =>
  Effect.sync(() => {
    const ledger = makeDownloadLedger();
    bindDownloadLedger(ledger);
    const store = createStore();
    for (const id of ["a", "b"]) {
      store.set(addDownloadAtom, task({ id, createdAt: 1, status: "downloading" }));
      store.set(updateDownloadAtom, { id, changes: { progress: { percent: 1 } } });
    }
    const before = store.get(downloadLivePatchesAtom);
    store.set(updateDownloadAtom, { id: "a", changes: { progress: { percent: 2 } } });
    const after = store.get(downloadLivePatchesAtom);
    assert.notEqual(after, before);
    assert.equal(after.get("a")?.progress?.percent, 2);
    assert.equal(after.get("b"), before.get("b"));
  })
);

it.effect("mutation keepIndeterminate fails the discarded-patch assertion", () =>
  Effect.sync(() => {
    const ledger = makeDownloadLedger({ keepIndeterminate: true });
    ledger.addDownload(task({ id: "a", createdAt: 1, status: "downloading" }));
    ledger.updateDownload({ id: "a", changes: { progress: { percent: 10 } } });
    const generation = ledger.liveGeneration;
    ledger.updateDownload({ id: "a", changes: { progress: { percent: 10, indeterminate: true } } });
    let failed = false;
    try {
      assert.equal(ledger.liveGeneration, generation);
    } catch (error) {
      failed = assertionFailed(error);
    }
    assert.equal(failed, true);
  })
);

it.effect("mutation retainRemoved fails the single-map removal assertion", () =>
  Effect.sync(() => {
    const ledger = makeDownloadLedger({ retainRemoved: true });
    ledger.addDownload(task({ id: "a", createdAt: 1, status: "downloading" }));
    ledger.removeDownload("a");
    let failed = false;
    try {
      assert.deepEqual(
        ledger.recordEntries().map(([key]) => key),
        []
      );
    } catch (error) {
      failed = assertionFailed(error);
    }
    assert.equal(failed, true);
  })
);

it.effect("cookie prompt atoms start empty and do not auto-prompt", () =>
  Effect.sync(() => {
    const registry = AtomRegistry.make();
    const atoms = makeBrowserCookieAtoms();
    assert.equal(registry.get(atoms.request), null);
    assert.equal(registry.get(atoms.autoPrompted), false);
    registry.dispose();
    assert.equal(StartDownloadProcedure.literals[0], "Downloads.StartDownload");
    assert.equal(VideoInfoCommandProcedure.literals[0], "Downloads.GetVideoInfoWithCommand");
    assert.equal(HistoryListProcedure.literals[0], "History.GetHistory");
    assert.equal(HistoryByIdProcedure.literals[0], "History.GetHistoryById");
    assert.equal(ExtensionConnectionProcedure.literals[0], "BrowserCookies.GetExtensionConnection");
  })
);

it.effect("start acknowledgement waits on the production protocol pair", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const gate = makeDeliveryGate();
      const queued = yield* Deferred.make<void>();
      let sawQueued = false;
      let receiveMain: (value: unknown, session: string, account: string) => void = () => {};
      let receiveRenderer: (value: unknown) => void = () => {};
      const admission = makeAdmission();
      admission.connectNow("document", "window");
      const main = yield* makeServerProtocol({
        isStream: (tag) => tag === "Downloads.Watch",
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
              const text = typeof frame === "string" ? frame : JSON.stringify(frame);
              if (text.includes("Queued")) {
                sawQueued = true;
                Deferred.doneUnsafe(queued, Exit.void);
              }
              receiveRenderer(frame);
            }),
        })
      );
      const rendererLedger = makeRetentionLedger();
      rendererLedger.connect("document", "renderer-window");
      const retained = rendererLedger.document("document") ?? rendererLedger.forWindow("renderer-window");
      const renderer = yield* makeClientProtocol().pipe(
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
      const options = yield* S.decodeEffect(DownloadOptions)({
        url: "https://example.test/watch",
        type: "video",
      });
      const item = yield* S.decodeEffect(DownloadItem)({
        id: "task",
        url: "https://example.test/watch",
        title: "task",
        type: "video",
        status: "pending",
        createdAt: 1,
      });
      const queuedEvent = yield* S.decodeEffect(DownloadEvent)({ _tag: "Queued", item });
      const handlers = Layer.mergeAll(
        DownloadsRpcs.toLayerHandler("Downloads.Watch", () =>
          Stream.make({
            _tag: "Observation" as const,
            token: { document: "d", client: "c", generation: 1, family: "downloads", serial: 1 },
            epoch: "epoch",
            sequence: 1,
            value: queuedEvent,
          })
        ),
        DownloadsRpcs.toLayerHandler("Downloads.StartDownload", () =>
          Deferred.await(queued).pipe(
            Effect.as({
              exit: { _tag: "Success" as const, value: false },
              cuts: [] as const,
            })
          )
        )
      );
      const handlerContext = yield* Layer.build(handlers);
      yield* Effect.forkScoped(
        RpcServer.make(DownloadsRpcs, { disableFatalDefects: true, onRequest: main.onRequest }).pipe(
          Effect.provideContext(handlerContext),
          Effect.provideService(RpcServer.Protocol, main.protocol)
        )
      );
      const fiber = yield* Effect.forkChild(
        startDownload({ id: "task", options }).pipe(
          Effect.provideService(DesktopRpcClient, renderer),
          Effect.provideService(DocumentDelivery, gate)
        )
      );
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      assert.equal(fiber.pollUnsafe() === undefined, true);
      assert.equal(Option.isNone(yield* Deferred.poll(queued)), true);
      const watch = yield* Effect.forkChild(
        renderer.makeClient(DownloadsRpcs).pipe(
          Effect.flatMap((client) => Stream.runDrain(client["Downloads.Watch"]().pipe(Stream.take(1)))),
          Effect.provideService(DocumentDelivery, gate)
        )
      );
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      if (Option.isNone(yield* Deferred.poll(queued))) assert.fail("Queued frame was not sent");
      assert.equal(sawQueued, true);
      const value: unknown = yield* Fiber.join(fiber);
      assert.equal(value, false);
      assert.equal(typeof value, "boolean");
      yield* Fiber.interrupt(watch);
    })
  )
);
