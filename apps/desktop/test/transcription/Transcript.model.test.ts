import { runInNewContext } from "node:vm";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { Task } from "@vidbee/task-queue/Task.model";
import { EMPTY_PROGRESS } from "@vidbee/task-queue/types";
import { CloudTranscription } from "@vidbee/transcription/CloudTranscription.service";
import { parseCaptionTrack } from "@vidbee/transcription/captions";
import { layer as enqueueLayer } from "@vidbee/transcription/Enqueue.layer";
import { Enqueue } from "@vidbee/transcription/Enqueue.service";
import { HostFailure } from "@vidbee/transcription/Transcription.errors";
import { TranscriptionFiles } from "@vidbee/transcription/TranscriptionFiles.service";
import { TranscriptionQueue } from "@vidbee/transcription/TranscriptionQueue.service";
import { TranscriptionRecords } from "@vidbee/transcription/TranscriptionRecords.service";
import { TranscriptStore } from "@vidbee/transcription/TranscriptStore.service";
import * as A from "effect/Array";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as R from "effect/Record";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as S from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import { transformSync } from "esbuild";
import { expect, expectTypeOf } from "vitest";
import { makeDownloadsStreams } from "../../src/main/DownloadsStreams.service.js";
import { makeFoundationEvents } from "../../src/main/FoundationEvents.service.js";
import { ElectronRpcAdmission, makeAdmission } from "../../src/main/ipc/ElectronRpcAdmission.service.js";
import { ElectronRpcServer, ElectronRpcWire, makeServerProtocol } from "../../src/main/ipc/ElectronRpcServer.layer.js";
import { DownloadsFamily } from "../../src/main/ipc/RegistrationPolicy.model.js";
import { transcriptDeliveryLayer } from "../../src/main/ipc/TranscriptDelivery.layer.js";
import { desktopCloudTranscriptionLayer } from "../../src/main/lib/DesktopCloudTranscription.layer.js";
import { DesktopQueueHost } from "../../src/main/lib/DesktopQueueHost.service.js";
import { toTranscriptOperationError } from "../../src/main/lib/DesktopTranscript.errors.js";
import { contentLayer, layer } from "../../src/main/lib/DesktopTranscript.layer.js";
import {
  AsrModelTasks,
  DesktopCloudTranscription,
  DesktopTranscript,
  TranscriptContent,
  TranscriptHost,
  VideoSubtitleExport,
} from "../../src/main/lib/DesktopTranscript.service.js";
import { MainFailure } from "../../src/main/lib/MainFailure.errors.js";
import { originalFailure, unwrapOriginal } from "../../src/main/lib/OriginalFailure.errors.js";
import { makeTranscriptCommands } from "../../src/main/lib/TranscriptHost.layer.js";
import { layer as workerPathLayer } from "../../src/main/lib/TranscriptionWorkerPath.layer.js";
import { TranscriptionWorkerPath } from "../../src/main/lib/TranscriptionWorkerPath.service.js";
import { makeOperations } from "../../src/main/runtime/ApplicationOperations.layer.js";
import { ApplicationOperations } from "../../src/main/runtime/ApplicationOperations.service.js";
import { AiRpcs } from "../../src/renderer/src/transport/census/Ai.rpc.js";
import { AccountRpcs } from "../../src/renderer/src/transport/census/Integration.rpc.js";
import { DeliveryError, failure } from "../../src/renderer/src/transport/DocumentDelivery.errors.js";
import { makeRetentionLedger } from "../../src/renderer/src/transport/ElectronRpc.model.js";
import { DesktopRpcConnection, makeClientProtocol } from "../../src/renderer/src/transport/ElectronRpcClient.layer.js";
import { RpcObserved } from "../../src/renderer/src/transport/RpcObservation.model.js";
import { DownloadEvent } from "../../src/shared/Downloads.model.js";
import { DownloadsRpcs } from "../../src/shared/Downloads.rpc.js";
import { TranscriptOperationError } from "../../src/shared/Transcript.errors.js";
import * as M from "../../src/shared/Transcript.model.js";
import { TranscriptRpcs } from "../../src/shared/Transcript.rpc.js";
import { ConversationTarget } from "../../src/shared/TranscriptComposition.model.js";
import type { CloudRunInput } from "@vidbee/transcription/CloudRun.model";
import type { CloudRunResult } from "@vidbee/transcription/CloudTranscription.service";
import type { AsrTierId } from "@vidbee/transcription/Literal.model";
import type { MainFailure as TranscriptFailure } from "../../src/main/lib/DesktopTranscript.errors.js";
import type {
  Application,
  CloudExecutionResult,
  ExportOptions,
  ModelManagerHandle,
  TranscriptStoreHandle,
} from "../../src/main/lib/DesktopTranscript.service.js";
import type { Cut, Registered, Token } from "../../src/renderer/src/transport/DocumentDelivery.model.js";

const token: Token = { document: "document", client: "client", generation: 1, family: "transcript", serial: 1 };
const registered = { _tag: "Registered", token, epoch: "epoch" };
const cut = { token, epoch: "epoch", through: 1 };
const creation = {
  origin: "agent",
  agentConversation: { downloadId: "parent", threadId: "thread", promptId: "prompt" },
};
const cue = { id: "segment", speakerId: null, startMs: -0, endMs: 15, text: "caption", confidence: null, sortIndex: 0 };
const sidecar = { startMs: 0, endMs: 15, text: "sidecar" };
const partialSegment = { speakerKey: null, startMs: -0, endMs: 15, text: "caption", confidence: null };
const partial = { downloadTaskId: "parent", taskId: "", segments: [partialSegment] };
const listRecord = {
  asrTier: "retired-tier",
  createdAt: 1,
  id: "record",
  language: null,
  modelVersion: "fixture",
  resultKind: "future-result",
  sourceKind: "asr",
  updatedAt: 2,
};
const status = {
  creation,
  asrTier: null,
  downloadTaskId: "parent",
  error: null,
  listState: "running",
  rediarize: false,
  sourceFilePath: "/fixture",
  sourceKind: null,
  speakerCount: "auto",
  stage: "future-stage",
  stageHistory: [{ stage: "future-stage", startedAt: 1, extra: { negativeZero: -0, unset: undefined } }],
  title: null,
  transcriptId: "record",
  transcriptionTaskId: null,
  updatedAt: 2,
  record: listRecord,
};
const sources = [{ auto: false, key: "asr", kind: "asr", language: null, languageCode: null, selected: true }];
const updated = { ...status, creation: undefined, sources };
const detail = {
  ...status,
  record: {
    ...listRecord,
    downloadTaskId: "parent",
    transcriptionTaskId: "transcription",
    sourceFilePath: null,
    supersededAt: null,
    speakers: [],
    segments: [{ ...cue, words: [] }],
  },
  sources,
};
const cues = {
  language: null,
  segments: [cue],
  sourceKind: "asr",
  snapshotSourceKind: null,
  transcriptId: "record",
  updatedAt: 2,
};
const prep = { ready: true, downloading: false, percent: 100 };
const transfer = { url: "fixture", received: -0, total: null, tier: undefined };
const model = {
  ready: true,
  version: "fixture",
  bytes: 0,
  files: [],
  tiers: [],
  downloading: transfer,
  downloads: [],
  pendingTiers: undefined,
  machine: undefined,
};
const cloudModel = {
  metadata: { negativeZero: -0, unknown: undefined },
  id: "fixture",
  name: "Fixture",
  creditsPerSecond: 1,
};
const catalog = { maxAudioSeconds: Number.POSITIVE_INFINITY, models: [cloudModel], defaultModelId: "fixture" };
const imported = {
  imported: [
    {
      path: "/audio",
      downloadId: "parent",
      created: false,
      reused: true,
      historyItem: {
        id: "parent",
        url: "",
        title: "",
        type: "audio",
        status: "completed",
        downloadedAt: -0,
        agentConversation: undefined,
        custom: { unknown: undefined, zero: -0 },
      },
    },
  ],
  rejected: [
    { path: "/missing", reason: "missing" },
    { path: "/invalid", reason: "not-media" },
  ],
};
const patch = { downloadId: "parent", segmentId: "segment", speakerId: null, startMs: -0, text: undefined };
const insert = { downloadId: "parent", afterId: null, beforeId: undefined, atMs: -0, text: "" };
const exportInput = { defaultFileName: "fixture", mode: "soft", sourcePath: "/fixture", subtitleText: "caption" };

const enumerableKeys = (value: object) =>
  A.filter(Reflect.ownKeys(value), (key) => Reflect.getOwnPropertyDescriptor(value, key)?.enumerable === true);

const compare = (actual: unknown, expected: unknown): void => {
  if (P.isObjectOrArray(actual) && P.isObjectOrArray(expected)) {
    expect(A.isArray(actual)).toBe(A.isArray(expected));
    expect(enumerableKeys(actual)).toEqual(enumerableKeys(expected));
    for (const key of enumerableKeys(expected)) {
      const a: unknown = Reflect.getOwnPropertyDescriptor(actual, key)?.value;
      const b: unknown = Reflect.getOwnPropertyDescriptor(expected, key)?.value;
      compare(a, b);
    }
  } else {
    expect(actual).toBe(expected);
  }
};

const round = Effect.fnUntraced(function* (schema: S.Codec<unknown, unknown>, expected: unknown) {
  const json = RpcSerialization.json.codecFor(schema);
  const encoded = yield* S.encodeUnknownEffect(json)(expected);
  const decoded = yield* S.decodeUnknownEffect(json)(encoded);
  compare(decoded, expected);
});

it.effect("retains transcript observations through the production JSON codecs", () =>
  Effect.gen(function* () {
    const accepted = { requestId: "request", modelId: "model", text: "", credits: 0, language: { unusual: -0 } };
    const pipeline = {
      resultKind: "transcript",
      language: { unusual: -0 },
      modelVersion: "fixture",
      asrTier: null,
      speakers: [],
      segments: [],
    };
    const { creation: _creation, ...withoutCreation } = status;
    yield* round(RpcObserved(M.ListState), status.listState);
    yield* round(RpcObserved(M.ListRecord), listRecord);
    yield* round(RpcObserved(M.Status), status);
    yield* round(RpcObserved(M.Status), withoutCreation);
    yield* round(RpcObserved(M.Detail), detail);
    yield* round(RpcObserved(M.Detail), { ...detail, record: null, transcriptId: null });
    yield* round(RpcObserved(M.Updated), updated);
    yield* round(RpcObserved(M.Partial), partial);
    yield* round(RpcObserved(M.PartialSegment), partialSegment);
    yield* round(RpcObserved(M.PartialSegment), { ...partialSegment, words: undefined });
    yield* round(RpcObserved(M.PartialSegment), { ...partialSegment, words: [] });
    yield* round(RpcObserved(M.Cues), cues);
    yield* round(RpcObserved(M.SourceCue), sidecar);
    yield* round(RpcObserved(M.SourceCues), [cue, sidecar]);
    yield* round(RpcObserved(M.SourceCues), []);
    yield* round(RpcObserved(M.Changes), { kind: "updated", value: updated });
    yield* round(RpcObserved(M.Changes), { kind: "partial", value: partial });
    yield* round(RpcObserved(M.Patch), patch);
    yield* round(RpcObserved(M.Insert), insert);
    yield* round(RpcObserved(M.ModelTransfer), transfer);
    yield* round(RpcObserved(M.ModelStatus), model);
    yield* round(RpcObserved(M.ModelStatus), { ...model, downloading: null });
    yield* round(RpcObserved(M.ImportResult), imported);
    yield* round(RpcObserved(M.CloudModel), cloudModel);
    yield* round(RpcObserved(M.CloudCatalog), catalog);
    yield* round(RpcObserved(M.CloudAccepted), accepted);
    yield* round(RpcObserved(M.CloudObservedPipeline), pipeline);
    yield* round(RpcObserved(M.Mode), "hard");
    yield* round(RpcObserved(M.ExportInput), exportInput);
    yield* round(RpcObserved(M.ExportProgress), { percent: null });
    yield* round(RpcObserved(M.ExportProgress), { percent: -0 });
    yield* round(RpcObserved(M.ExportResult), { status: "saved", path: "/fixture" });
    yield* round(RpcObserved(M.ExportResult), { status: "canceled" });
    yield* round(RpcObserved(M.ExportResult), { status: "unavailable", reason: "missing-source" });
    yield* round(RpcObserved(M.ExportResult), { status: "unavailable", reason: "audio-only" });
    yield* round(RpcObserved(M.ExportResult), { status: "failed", message: "fixture" });
    yield* round(ConversationTarget, { promptId: "prompt", threadId: "thread" });
    yield* round(ConversationTarget, { promptId: "prompt" });
    yield* round(ConversationTarget, { promptId: "prompt", threadId: undefined });
  })
);

const read = { downloadId: "parent", dependencies: {}, token };
const edit = { downloadId: "parent", dependencies: {} };
const noArguments = { dependencies: {} };
const tier = { tier: "minimal", dependencies: {} };
const unary = [
  ["GetCloudModels", noArguments, catalog],
  ["GetForDownload", read, detail],
  ["GetDetail", read, detail],
  ["GetPlaybackCues", read, cues],
  ["GetSourceCues", { ...read, key: "captions:en" }, [cue, sidecar]],
  ["GetStatusMap", { dependencies: {}, token }, { parent: status }],
  ["ImportLocal", { dependencies: {}, paths: ["/audio", "/missing", "/invalid"] }, imported],
  ["Start", { ...edit, force: false, speakerCount: "auto" }, detail],
  ["Rediarize", { ...edit, speakerCount: "auto" }, detail],
  ["SelectSource", { ...edit, key: "asr" }, detail],
  ["Retry", edit, detail],
  ["Cancel", edit, detail],
  ["GetModelStatus", noArguments, model],
  ["GetModelPrepStatus", { dependencies: {}, token }, prep],
  ["RedownloadModels", noArguments, model],
  ["GetPartials", read, [partialSegment]],
  ["EnsureTier", tier, model],
  ["SetTier", tier, model],
  ["DeleteTier", tier, model],
  ["CancelTier", tier, model],
  ["Upgrade", { ...edit, ...tier }, detail],
  ["UpdateSegment", { ...patch, dependencies: {} }, detail],
  ["DeleteSegments", { ...edit, segmentIds: ["segment"] }, detail],
  ["InsertSegment", { ...insert, dependencies: {} }, { segmentId: "segment", snapshot: detail }],
  ["ExportVideo", { ...exportInput, dependencies: {} }, { status: "saved", path: "/fixture" }],
  ["CancelVideoExport", noArguments, undefined],
] as const;
const watchers = [
  [
    "WatchChanges",
    [
      { kind: "partial", value: partial },
      { kind: "updated", value: updated },
    ],
  ],
  ["WatchModels", [prep]],
  ["WatchExportProgress", [{ percent: null }, { percent: -0 }]],
] as const;

const procedure = (name: string) =>
  Option.getOrThrowWith(
    Option.fromNullishOr(TranscriptRpcs.requests.get(`Transcript.${name}`)),
    () => new Error(`Missing procedure ${name}`)
  );
const error = TranscriptOperationError.make({ operation: "fixture", legacyName: "AbortError", message: "gone" });
const deliveryError = DeliveryError.make({ reason: "RegistrationClosed", message: "closed" });

it.effect("round-trips every unary success and error and all three registration streams", () =>
  Effect.gen(function* () {
    expect(TranscriptRpcs.requests.size).toBe(unary.length + watchers.length);
    for (const [name, payload, result] of unary) {
      const rpc = procedure(name);
      yield* round(rpc.payloadSchema, payload);
      yield* round(rpc.successSchema, { exit: { _tag: "Success", value: result }, cuts: [cut] });
      yield* round(rpc.successSchema, { exit: { _tag: "Failure", error }, cuts: [cut] });
      yield* round(rpc.errorSchema, deliveryError);
    }
    const playback = procedure("GetPlaybackCues");
    yield* round(playback.successSchema, { exit: { _tag: "Success", value: null }, cuts: [] });
    for (const [name, observations] of watchers) {
      const rpc = procedure(name);
      const stream = rpc.successSchema;
      if (!("success" in stream && "error" in stream)) return yield* Effect.die(new Error(`Expected stream: ${name}`));
      const { success, error: streamError } = stream;
      yield* round(success, registered);
      for (const [index, value] of observations.entries()) {
        yield* round(success, { _tag: "Observation", token, epoch: "epoch", sequence: index + 1, value });
      }
      yield* round(streamError, error);
      yield* round(streamError, deliveryError);
    }
  })
);

it.effect("requires registration on reads, rejects sparse arrays and keeps optional payload presence", () =>
  Effect.gen(function* () {
    for (const name of [
      "GetForDownload",
      "GetDetail",
      "GetPlaybackCues",
      "GetSourceCues",
      "GetStatusMap",
      "GetModelPrepStatus",
      "GetPartials",
    ]) {
      const rpc = procedure(name);
      const missing = S.encodeUnknownResult(rpc.payloadSchema)({ ...edit, key: "asr" });
      expect(missing._tag, name).toBe("Failure");
    }
    const start = procedure("Start");
    yield* round(start.payloadSchema, { ...edit });
    yield* round(start.payloadSchema, { ...edit, speakerCount: undefined, force: undefined });
    const importLocal = procedure("ImportLocal");
    const paths = ["one", "two"];
    Reflect.deleteProperty(paths, "0");
    expect(S.encodeUnknownResult(importLocal.payloadSchema)({ paths, dependencies: {} })._tag).toBe("Failure");
  })
);

it.effect("validates consumed request fields and preserves the empty source-cue result", () =>
  Effect.gen(function* () {
    const requiredFields = [
      "downloadId",
      "key",
      "paths",
      "tier",
      "segmentId",
      "segmentIds",
      "defaultFileName",
      "mode",
      "sourcePath",
      "subtitleText",
    ];
    for (const [name, payload] of unary) {
      const schema = RpcSerialization.json.codecFor(procedure(name).payloadSchema);
      for (const [field, value] of R.toEntries<string, unknown>(payload)) {
        if (field === "dependencies" || field === "token") continue;
        const wrongKind = P.isBoolean(value) ? "wrong-kind" : true;
        expect(S.encodeUnknownResult(schema)({ ...payload, [field]: wrongKind })._tag, `${name}.${field}`).toBe(
          "Failure"
        );
        if (requiredFields.includes(field) || (name === "Rediarize" && field === "speakerCount")) {
          const missing = { ...payload };
          Reflect.deleteProperty(missing, field);
          expect(S.encodeUnknownResult(schema)(missing)._tag, `${name}.${field} missing`).toBe("Failure");
        }
      }
    }
    const rpc = procedure("GetSourceCues");
    const payload = { ...read, key: "missing:source" };
    const missingKey = { ...read };
    for (const invalid of [missingKey, { ...payload, key: null }, { ...payload, key: 42 }]) {
      expect(S.encodeUnknownResult(RpcSerialization.json.codecFor(rpc.payloadSchema))(invalid)._tag).toBe("Failure");
    }
    yield* round(rpc.payloadSchema, payload);
    yield* round(rpc.successSchema, { exit: { _tag: "Success", value: [] }, cuts: [] });
  })
);

it("preserves thrown identity in main and maps only declared public fields", () => {
  const original = Object.assign(new Error("gone"), { name: "AbortError", code: "EIO", private: "detail" });
  const carrier = originalFailure({ original, operation: "ExportVideo", legacyMessage: original.message });
  expect(unwrapOriginal(carrier)).toBe(original);
  expect(toTranscriptOperationError(carrier)).toMatchObject({
    _tag: "TranscriptOperationError",
    operation: "ExportVideo",
    legacyName: "AbortError",
    message: "gone",
    code: "EIO",
  });
  expect(toTranscriptOperationError(carrier)).not.toHaveProperty("private");
  const misleading = { cause: original, original };
  expect(unwrapOriginal(misleading)).toBe(misleading);
  expect(unwrapOriginal(originalFailure({ operation: "read", legacyMessage: "null", original: null }))).toBeNull();
});

it.effect("borrows the acquired store without running its schema or replacing content operations", () =>
  Effect.gen(function* () {
    let acquired = 0;
    let appliedSchema = 0;
    const unexpected = Effect.die(new Error("Unexpected store operation"));
    const store = {
      applySchema: Effect.sync(() => {
        appliedSchema++;
      }),
      getById: () => Effect.succeed(null),
      getByTranscriptionTaskId: () => unexpected,
      getLatestForDownload: () => unexpected,
      listForDownload: () => unexpected,
      listLatest: unexpected,
      listHeads: Effect.succeed([]),
      listHeadsForDownload: () => Effect.succeed([]),
      hasCurrent: () => unexpected,
      listPlaybackCues: () => Effect.succeed([]),
      commit: () => unexpected,
      appendCaptionCues: () => unexpected,
      deleteByDownload: () => unexpected,
      activate: () => Effect.succeed(null),
      updateSegment: () => Effect.succeed(null),
      deleteSegments: () => Effect.succeed(null),
      insertSegment: () => Effect.succeed(null),
    } satisfies TranscriptStore["Service"];
    const owner = Layer.effect(TranscriptStore)(
      Effect.sync(() => {
        acquired++;
        return store;
      })
    );
    const context = yield* Layer.build(contentLayer.pipe(Layer.provideMerge(owner)));
    const content = Context.get(context, TranscriptContent);
    expect(Context.get(context, TranscriptStore)).toBe(store);
    expect(content.listHeads).toBe(store.listHeads);
    expect(content.listHeadsForDownload).toBe(store.listHeadsForDownload);
    expect(content.getById).toBe(store.getById);
    expect(content.listPlaybackCues).toBe(store.listPlaybackCues);
    expect(content.activate).toBe(store.activate);
    expect(content.updateSegment).toBe(store.updateSegment);
    expect(content.deleteSegments).toBe(store.deleteSegments);
    expect(content.insertSegment).toBe(store.insertSegment);
    expect(acquired).toBe(1);
    expect(appliedSchema).toBe(0);
  })
);

const compileBaseService = Effect.fnUntraced(function* () {
  const source = yield* (yield* ChildProcessSpawner).string(
    ChildProcess.make("git", ["show", "4a112008:apps/desktop/src/main/ipc/services/transcript-service.ts"])
  );
  return transformSync(source, {
    loader: "ts",
    format: "cjs",
    tsconfigRaw: { compilerOptions: { experimentalDecorators: true } },
  }).code;
});

const loadBaseService = (script: string, bindings: Record<string, unknown>): unknown => {
  const module = { exports: {} };
  runInNewContext(script, {
    module,
    exports: module.exports,
    require: (id: string) =>
      id === "electron-ipc-decorator" ? { IpcService: class {}, IpcMethod: () => () => undefined } : bindings,
  });
  if (!P.hasProperty(module.exports, "TranscriptService") || !P.isFunction(module.exports.TranscriptService)) {
    throw new Error("Missing base service export");
  }
  return Reflect.construct(module.exports.TranscriptService, []);
};

const invokeBase = (service: unknown, method: string, args: readonly unknown[], asynchronous: boolean) =>
  Effect.callback<unknown, TranscriptFailure>((resume) => {
    try {
      if (!P.hasProperty(service, method) || !P.isFunction(service[method]))
        throw new Error(`Missing base method ${method}`);
      const result: unknown = Reflect.apply(service[method], service, [{}, ...args]);
      expect(P.isPromiseLike(result), method).toBe(asynchronous);
      if (P.isPromiseLike(result)) {
        void result.then(
          (value) => resume(Effect.succeed(value)),
          (original: unknown) =>
            resume(Effect.fail(originalFailure({ original, operation: method, legacyMessage: "base" })))
        );
      } else {
        resume(Effect.succeed(result));
      }
    } catch (original) {
      resume(Effect.fail(originalFailure({ original, operation: method, legacyMessage: "base" })));
    }
  });

it.layer(NodeServices.layer)((it) =>
  it.effect("preserves an overflowing end from the base ASS source-cue producer through JSON", () =>
    Effect.gen(function* () {
      const source = yield* (yield* ChildProcessSpawner).string(
        ChildProcess.make("git", ["show", "4a112008:apps/desktop/src/main/lib/transcript-host.ts"])
      );
      const matched = Str.match(/export const readTranscriptSourceCues[\s\S]*?(?=export const getTranscriptSnapshot)/)(
        source
      );
      if (Option.isNone(matched) || matched.value[0] === undefined) {
        return yield* Effect.die(new Error("Missing base source-cue producer"));
      }
      const body = Str.replace(/^export /, "")(matched.value[0]);
      const script = transformSync(body, { loader: "ts", format: "cjs" }).code;
      const read: unknown = runInNewContext(`${script}\nreadTranscriptSourceCues`, {
        readTranscriptView: () => ({
          sources: [{ key: "captions:en", kind: "captions", language: "en" }],
          sourceFilePath: "/fixture/movie.mp4",
        }),
        getTranscriptStore: () => ({ listHeadsForDownload: () => [] }),
        recordForTranscriptSource: () => null,
        captionLanguageKey: (value: unknown) => value,
        findSidecarCaptionTracks: () => [
          {
            language: "en",
            format: "ass",
            text: A.join(
              [
                `Dialogue: 0,0:00:01.00,${Str.repeat(308)("9")}:00:02.00,Default,Speaker,0,0,0,,A line`,
                `Dialogue: 0,0:00:02.00,${Str.repeat(308)("9")}:00:02.00,Default,,0,0,0,,No speaker`,
                `Dialogue: 0,0:00:00.00,${Str.repeat(308)("9")}:00:02.00,Default,Speaker,0,0,0,,Zero start`,
              ],
              "\n"
            ),
          },
        ],
        parseCaptionTrack,
      });
      if (!P.isFunction(read)) return yield* Effect.die(new Error("Invalid base source-cue producer"));
      const output: unknown = structuredClone(Reflect.apply(read, undefined, ["parent", "captions:en"]));
      const rawCue = { startMs: 1000, endMs: Number.POSITIVE_INFINITY, speaker: "Speaker", text: "A line" };
      expect(output).toEqual([
        rawCue,
        { startMs: 2000, endMs: Number.POSITIVE_INFINITY, text: "No speaker" },
        { ...rawCue, startMs: 0, text: "Zero start" },
      ]);

      const codec = S.fromJsonString(RpcSerialization.json.codecFor(procedure("GetSourceCues").successSchema));
      const completion = { exit: { _tag: "Success", value: output }, cuts: [] };
      const wire = yield* S.encodeUnknownEffect(codec)(completion);
      const decoded = yield* S.decodeEffect(codec)(wire);
      compare(decoded, completion);
      for (const { label, invalid } of [
        { label: "infinite start", invalid: { ...rawCue, startMs: Number.POSITIVE_INFINITY } },
        { label: "negative infinite end", invalid: { ...rawCue, endMs: Number.NEGATIVE_INFINITY } },
        { label: "NaN end", invalid: { ...rawCue, endMs: Number.NaN } },
        { label: "null end", invalid: { ...rawCue, endMs: null } },
        {
          label: "stored infinite end",
          invalid: { ...rawCue, id: "stored", sortIndex: 0, speakerId: null, confidence: null },
        },
      ]) {
        const result = S.encodeUnknownResult(codec)({ exit: { _tag: "Success", value: [invalid] }, cuts: [] });
        expect(result._tag, label).toBe("Failure");
      }
    })
  )
);

interface AdapterFixture {
  readonly imported: boolean;
  readonly next: M.Detail;
  readonly original?: unknown;
  readonly queued: boolean;
  readonly snapshot: M.Detail;
  readonly throwFrom?: { readonly owner: string; readonly value: unknown };
  readonly waitForQueue?: Effect.Effect<void>;
}

const adapterFixture = (
  { snapshot, next, imported, queued, original, waitForQueue = Effect.void, throwFrom }: AdapterFixture,
  rediarize?: Context.Service.Shape<typeof TranscriptHost>["rediarizeTranscription"],
  commands?: ReturnType<typeof makeTranscriptCommands>
) => {
  const calls: unknown[] = [];
  const ownerResults: unknown[] = [];
  let snapshots = 0;
  const unused = Effect.die(new Error("Unexpected call"));
  const unexpected = () => unused;
  const statusFixture = model satisfies M.ModelStatus;
  const catalogFixture = catalog satisfies M.CloudCatalog;
  const fake =
    <Value>(name: string, run: () => Value) =>
    (...args: readonly unknown[]) => {
      calls.push([name, ...args]);
      if (throwFrom?.owner === name) throw throwFrom.value;
      const result = run();
      ownerResults.push(result);
      return result;
    };
  const effect =
    <Value>(operation: (...args: readonly unknown[]) => Value) =>
    (...args: readonly unknown[]) =>
      Effect.try({
        try: () => operation(...args),
        catch: (original) => originalFailure({ original, operation: "owner", legacyMessage: "owner failure" }),
      });
  const startDesktopTaskQueue = fake("queue", () => {
    if (original !== undefined) throw original;
  });
  const getTranscriptSnapshot = fake("snapshot", () => (snapshots++ === 0 ? snapshot : next));
  const overlayCaptionSpeakersIfNeeded = fake("overlay", () => queued);
  const importCaptionsForFinishedDownload = fake("import", () => imported);
  const broadcastTranscript = fake("broadcast", () => undefined);
  const startTranscriptionForDownload = fake("start", () => next);
  const updateTranscriptSegment = fake("update", () => next);
  const insertTranscriptSegment = fake("insert", () => ({ segmentId: "segment", snapshot: next }));
  const deleteTranscriptSegments = fake("delete", () => next);
  const exportVideoWithSubtitles = fake("export", () => M.ExportResult.make({ status: "canceled" }));
  const readTranscriptDetail = fake("readTranscriptDetail", () => next);
  const readTranscriptPlaybackCues = fake("readTranscriptPlaybackCues", () => null);
  const readTranscriptSourceCues = fake("readTranscriptSourceCues", () => []);
  const getTranscriptPartials = fake("getTranscriptPartials", () => []);
  const selectTranscriptSource = fake("selectTranscriptSource", () => next);
  const retryTranscription = fake("retryTranscription", () => next);
  const cancelTranscription = fake("cancelTranscription", () => next);
  const upgradeAndRetranscribe = fake("upgradeAndRetranscribe", () => next);
  const rediarizeTranscription = fake("rediarizeTranscription", () => next);
  const importLocalMediaForTranscription = fake("importLocalMediaForTranscription", () => ({
    imported: [],
    rejected: [],
  }));
  const ensureAsrTier = fake("ensureAsrTier", () => statusFixture);
  const setActiveAsrTier = fake("setActiveAsrTier", () => statusFixture);
  const deleteAsrTier = fake("deleteAsrTier", () => statusFixture);
  const cancelAsrTier = fake("cancelAsrTier", () => statusFixture);
  const getTranscriptStatusMap = fake("getTranscriptStatusMap", () => ({}));
  const getTranscriptionModelStatus = fake("getTranscriptionModelStatus", () => statusFixture);
  const redownloadTranscriptionModels = fake("redownloadTranscriptionModels", () => statusFixture);
  const readTranscriptionModelPrep = fake("readTranscriptionModelPrep", () => prep);
  const loadCloudTranscriptionModels = fake("loadCloudTranscriptionModels", () => catalogFixture);
  const cancelVideoSubtitleExport = fake("cancelVideoSubtitleExport", () => undefined);
  const bindings = {
    readTranscriptDetail,
    readTranscriptPlaybackCues,
    readTranscriptSourceCues,
    getTranscriptPartials,
    selectTranscriptSource: (...args: readonly unknown[]) => Promise.resolve(selectTranscriptSource(...args)),
    retryTranscription: (...args: readonly unknown[]) => Promise.resolve(retryTranscription(...args)),
    cancelTranscription: (...args: readonly unknown[]) => Promise.resolve(cancelTranscription(...args)),
    upgradeAndRetranscribe: (...args: readonly unknown[]) => Promise.resolve(upgradeAndRetranscribe(...args)),
    rediarizeTranscription: (...args: readonly unknown[]) => Promise.resolve(rediarizeTranscription(...args)),
    importLocalMediaForTranscription: (...args: readonly unknown[]) =>
      Promise.resolve(importLocalMediaForTranscription(...args)),
    ensureAsrTier: (...args: readonly unknown[]) => Promise.resolve(ensureAsrTier(...args)),
    setActiveAsrTier: (...args: readonly unknown[]) => Promise.resolve(setActiveAsrTier(...args)),
    deleteAsrTier: (...args: readonly unknown[]) => Promise.resolve(deleteAsrTier(...args)),
    cancelAsrTier: (...args: readonly unknown[]) => Promise.resolve(cancelAsrTier(...args)),
    getTranscriptStatusMap,
    getTranscriptionModelStatus: (...args: readonly unknown[]) => Promise.resolve(getTranscriptionModelStatus(...args)),
    redownloadTranscriptionModels: (...args: readonly unknown[]) =>
      Promise.resolve(redownloadTranscriptionModels(...args)),
    readTranscriptionModelPrep,
    loadCloudTranscriptionModels: (...args: readonly unknown[]) =>
      Promise.resolve(loadCloudTranscriptionModels(...args)),
    cancelVideoSubtitleExport,
    startDesktopTaskQueue,
    getTranscriptSnapshot,
    overlayCaptionSpeakersIfNeeded,
    importCaptionsForFinishedDownload,
    broadcastTranscript,
    startTranscriptionForDownload,
    updateTranscriptSegment,
    insertTranscriptSegment,
    deleteTranscriptSegments,
    exportVideoWithSubtitles: (...args: readonly unknown[]) => Promise.resolve(exportVideoWithSubtitles(...args)),
  };
  const host = Layer.succeed(TranscriptHost, {
    startTranscriptionForDownload: effect(startTranscriptionForDownload),
    readTranscriptDetail: effect(readTranscriptDetail),
    getTranscriptSnapshot: effect(getTranscriptSnapshot),
    readTranscriptPlaybackCues: effect(readTranscriptPlaybackCues),
    readTranscriptSourceCues: effect(readTranscriptSourceCues),
    getTranscriptStatusMap: effect(getTranscriptStatusMap)(),
    getTranscriptPartials: effect(getTranscriptPartials),
    emptyTranscriptSnapshot: unexpected,
    overlayCaptionSpeakersIfNeeded: effect(overlayCaptionSpeakersIfNeeded),
    importCaptionsForFinishedDownload: effect(importCaptionsForFinishedDownload),
    selectTranscriptSource: effect(selectTranscriptSource),
    retryTranscription: effect(retryTranscription),
    cancelTranscription: effect(cancelTranscription),
    upgradeAndRetranscribe: effect(upgradeAndRetranscribe),
    rediarizeTranscription: rediarize ?? effect(rediarizeTranscription),
    importLocalMediaForTranscription: effect(importLocalMediaForTranscription),
    updateTranscriptSegment: effect(updateTranscriptSegment),
    deleteTranscriptSegments: effect(deleteTranscriptSegments),
    insertTranscriptSegment: effect(insertTranscriptSegment),
    deleteTranscriptsForDownload: unexpected,
    getTranscriptStore: unused,
    getModelManager: unused,
    resolveTranscriptionWorkerScript: unused,
    resolveTranscriptionBackend: unused,
    preferredCaptionLanguages: unexpected,
    readActiveAsrTier: unused,
    readUiLanguage: unused,
    startAutoTranscription: unused,
    stopAutoTranscription: unused,
    startHostGpuProbe: unused,
    flushDeferredAutoTranscriptions: unused,
    startIdleMinimalModelFill: unused,
    resolveTranscriptionGpuKinds: unused,
    broadcastTranscriptPartials: unexpected,
    broadcastTranscript: effect(broadcastTranscript),
    broadcastTranscriptForDownload: unexpected,
    subscribeTranscriptBroadcasts: unused,
    ...commands,
  });
  const models = Layer.succeed(AsrModelTasks, {
    getTranscriptionModelStatus: effect(getTranscriptionModelStatus)(),
    redownloadTranscriptionModels: effect(redownloadTranscriptionModels)(),
    ensureAsrTier: effect(ensureAsrTier),
    setActiveAsrTier: effect(setActiveAsrTier),
    deleteAsrTier: effect(deleteAsrTier),
    cancelAsrTier: effect(cancelAsrTier),
    readTranscriptionModelPrep: effect(readTranscriptionModelPrep)(),
    listAsrModelTasks: unexpected,
    enqueueAsrModelDownload: unexpected,
    waitForAsrModelTask: unexpected,
  });
  const cloud = Layer.succeed(DesktopCloudTranscription, {
    loadCloudTranscriptionModels: effect(loadCloudTranscriptionModels)(),
    runDesktopCloudTranscription: unexpected,
  });
  const queue = Layer.succeed(DesktopQueueHost, {
    queue: unused,
    admission: unused,
    downloadDir: unused,
    fanslyProfiles: unused,
    onlyFansProfiles: unused,
    instagramProfiles: unused,
    prepareStop: unused,
    stop: unused,
    sealStart: Effect.succeed(false),
    stopAfterStart: unused,
    waitReady: unexpected,
    persistent: unused,
    dbPath: unused,
    applyConcurrency: unused,
    rawProfileStops: { fansly: () => {}, instagram: () => {}, onlyFans: () => {} },
    stopProfileMappings: unused,
    dispose: unused,
    start: Effect.try({
      try: startDesktopTaskQueue,
      catch: (original) => MainFailure.make({ original, operation: "queue", legacyMessage: "queue host failed" }),
    }).pipe(Effect.andThen(waitForQueue)),
  });
  const exportOwner = Layer.succeed(VideoSubtitleExport, {
    exportVideoWithSubtitles: effect(exportVideoWithSubtitles),
    cancelVideoSubtitleExport: effect(cancelVideoSubtitleExport)(),
  });
  return {
    calls,
    ownerResults,
    bindings,
    application: layer.pipe(Layer.provide(Layer.mergeAll(host, models, cloud, queue, exportOwner))),
  };
};

interface AdapterCase {
  readonly args: readonly unknown[];
  readonly asynchronous: boolean;
  readonly call: (application: Application) => Effect.Effect<unknown, TranscriptFailure>;
  readonly method: string;
}

const exerciseAdapter = Effect.fnUntraced(function* (source: string, fixture: AdapterFixture, operation: AdapterCase) {
  const legacy = adapterFixture(fixture);
  const native = adapterFixture(fixture);
  const previous = yield* invokeBase(
    loadBaseService(source, legacy.bindings),
    operation.method,
    operation.args,
    operation.asynchronous
  ).pipe(Effect.result);
  const context = yield* Layer.build(native.application);
  const current = yield* operation.call(Context.get(context, DesktopTranscript)).pipe(Effect.result);
  compare(native.calls, legacy.calls);
  if (previous._tag === "Failure" && current._tag === "Failure") {
    expect(current.failure.original).toBe(previous.failure.original);
  } else if (previous._tag === "Success" && current._tag === "Success") {
    compare(current.success, previous.success);
    if (typeof previous.success === "object" && previous.success !== null) {
      expect(legacy.ownerResults, operation.method).toContain(previous.success);
      expect(native.ownerResults, operation.method).toContain(current.success);
    }
  } else {
    expect(current._tag).toBe(previous._tag);
  }
});

it.layer(NodeServices.layer)((it) =>
  it.effect("holds Start, Rediarize and SelectSource payload access until the queue is ready", () =>
    Effect.gen(function* () {
      const source = yield* compileBaseService();
      const snapshot = yield* S.decodeUnknownEffect(S.toType(M.Detail))(detail);
      const fixture = { snapshot, next: snapshot, imported: false, queued: false };
      const input = (trace: unknown[]) => ({
        get downloadId() {
          trace.push(["read downloadId"]);
          return "parent";
        },
        get speakerCount(): 2 {
          trace.push(["read speakerCount"]);
          return 2;
        },
        get key() {
          trace.push(["read key"]);
          return "captions:en";
        },
      });
      for (const [method, procedureName] of [
        ["start", "Transcript.Start"],
        ["rediarize", "Transcript.Rediarize"],
        ["selectSource", "Transcript.SelectSource"],
      ] as const) {
        const legacy = adapterFixture(fixture);
        const queueEntered = yield* Deferred.make<void>();
        const queueRelease = yield* Deferred.make<void>();
        const waitForQueue = Deferred.succeed(queueEntered, undefined).pipe(
          Effect.andThen(Deferred.await(queueRelease))
        );
        const native = adapterFixture({ ...fixture, waitForQueue });
        yield* invokeBase(loadBaseService(source, legacy.bindings), method, [input(legacy.calls)], true);
        const context = yield* Layer.build(native.application);
        const effect = Context.get(context, DesktopTranscript)[procedureName](input(native.calls));
        expect(native.calls, method).toEqual([]);
        const running = yield* Effect.forkChild(effect);
        yield* Deferred.await(queueEntered);
        expect(native.calls, method).toEqual([["queue"]]);
        yield* Deferred.succeed(queueRelease, undefined);
        yield* Fiber.join(running);
        compare(native.calls, legacy.calls);
      }
    })
  )
);

const open = {
  method: "getForDownload",
  args: ["parent"],
  asynchronous: true,
  call: (app) => app["Transcript.GetForDownload"]({ downloadId: "parent" }),
} satisfies AdapterCase;

it.layer(NodeServices.layer)((it) =>
  it.effect("matches all 26 base adapter operations, open branches and original queue failure", () =>
    Effect.gen(function* () {
      const sourceCode = yield* compileBaseService();
      const active = yield* S.decodeUnknownEffect(S.toType(M.Detail))(detail);
      const next = M.Detail.make({ ...active, updatedAt: active.updatedAt + 1 });
      const idle = M.Detail.make({ ...active, listState: "none" });
      for (const snapshot of [
        active,
        idle,
        M.Detail.make({ ...idle, sourceFilePath: null }),
        M.Detail.make({ ...idle, sourceFilePath: "" }),
      ]) {
        for (const imported of [false, true]) {
          for (const queued of [false, true]) {
            yield* exerciseAdapter(sourceCode, { snapshot, next, imported, queued }, open);
          }
        }
      }
      const fixture = { snapshot: active, next, imported: false, queued: false };
      yield* exerciseAdapter(sourceCode, { ...fixture, original: new Error("queue unavailable") }, open);
      const queueError = Object.assign(new Error("SQLITE_BUSY: database is locked"), { code: "SQLITE_BUSY" });
      const accessorError = (read: () => unknown) =>
        Object.defineProperty(Object.assign(new RangeError(), { code: "EQUEUE" }), "message", { get: read });
      let reads = 0;
      for (const [original, legacyName, message, code] of [
        [queueError, "Error", queueError.message, "SQLITE_BUSY"],
        [null, "Error", "queue host failed", undefined],
        [
          accessorError(() => {
            throw new Error("message getter failed");
          }),
          "RangeError",
          "queue host failed",
          "EQUEUE",
        ],
        [accessorError(() => 42), "RangeError", "queue host failed", "EQUEUE"],
        [accessorError(() => `queue message ${++reads}`), "RangeError", "queue message 1", "EQUEUE"],
      ] as const) {
        const legacy = adapterFixture({ ...fixture, throwFrom: { owner: "queue", value: original } });
        const queueFixture = adapterFixture({ ...fixture, throwFrom: { owner: "queue", value: original } });
        const input = { downloadId: "parent" };
        const previous = yield* invokeBase(loadBaseService(sourceCode, legacy.bindings), "start", [input], true).pipe(
          Effect.result
        );
        if (previous._tag !== "Failure") return yield* Effect.die(new Error("Base queue start must reject"));
        const queueContext = yield* Layer.build(queueFixture.application);
        const app = Context.get(queueContext, DesktopTranscript);
        const result = yield* app["Transcript.Start"](input).pipe(Effect.flip);
        expect(result.original).toBe(previous.failure.original);
        compare(queueFixture.calls, legacy.calls);
        const publicError = toTranscriptOperationError(result);
        expect(publicError.operation).toBe("queue");
        expect(publicError.legacyName).toBe(legacyName);
        expect(publicError.message).toBe(message);
        expect(publicError.code).toBe(code);
      }
      expect(reads).toBe(1);
      for (const downloadId of ["", "other", "parent\0second"]) {
        const operation = {
          method: "getDetail",
          args: [downloadId],
          asynchronous: false,
          call: (app) => app["Transcript.GetDetail"]({ downloadId }),
        } satisfies AdapterCase;
        yield* exerciseAdapter(sourceCode, fixture, operation);
        yield* exerciseAdapter(
          sourceCode,
          { ...fixture, throwFrom: { owner: "readTranscriptDetail", value: { code: "owner-rejection" } } },
          operation
        );
      }
      for (const options of [{}, { force: undefined }, { force: false }, { force: true, speakerCount: 2 }] as const) {
        const input = { downloadId: "parent", ...options };
        yield* exerciseAdapter(sourceCode, fixture, {
          method: "start",
          args: [input],
          asynchronous: true,
          call: (app) => app["Transcript.Start"](input),
        });
      }
      for (const malformed of [
        { downloadId: 42, force: "true", speakerCount: null },
        { downloadId: null, force: 1, speakerCount: false },
        { downloadId: false, force: null, speakerCount: "unexpected" },
      ]) {
        const input = { downloadId: "parent", force: false, speakerCount: "auto" as const };
        for (const [field, value] of R.toEntries<string, unknown>(malformed)) {
          expect(Reflect.set(input, field, value)).toBe(true);
        }
        yield* exerciseAdapter(sourceCode, fixture, {
          method: "start",
          args: [input],
          asynchronous: true,
          call: (app) => app["Transcript.Start"](input),
        });
      }
      yield* exerciseAdapter(sourceCode, fixture, {
        method: "updateSegment",
        args: [patch],
        asynchronous: false,
        call: (app) => app["Transcript.UpdateSegment"](patch),
      });
      yield* exerciseAdapter(sourceCode, fixture, {
        method: "insertSegment",
        args: [insert],
        asynchronous: false,
        call: (app) => app["Transcript.InsertSegment"](insert),
      });
      const deletion = { downloadId: "parent", segmentIds: ["segment"] };
      yield* exerciseAdapter(sourceCode, fixture, {
        method: "deleteSegments",
        args: [deletion],
        asynchronous: false,
        call: (app) => app["Transcript.DeleteSegments"](deletion),
      });
      const source = { downloadId: "parent", key: "captions:en" };
      const paths = { paths: ["/audio"] };
      const rediarize = { downloadId: "parent", speakerCount: 2 } as const;
      const upgrade = { downloadId: "parent", tier: "minimal" } as const;
      const other: readonly AdapterCase[] = [
        { method: "getCloudModels", args: [], asynchronous: true, call: (app) => app["Transcript.GetCloudModels"]({}) },
        {
          method: "getDetail",
          args: ["parent"],
          asynchronous: false,
          call: (app) => app["Transcript.GetDetail"]({ downloadId: "parent" }),
        },
        {
          method: "getPlaybackCues",
          args: ["parent"],
          asynchronous: false,
          call: (app) => app["Transcript.GetPlaybackCues"]({ downloadId: "parent" }),
        },
        {
          method: "getSourceCues",
          args: [source],
          asynchronous: false,
          call: (app) => app["Transcript.GetSourceCues"](source),
        },
        { method: "getStatusMap", args: [], asynchronous: true, call: (app) => app["Transcript.GetStatusMap"]({}) },
        {
          method: "importLocal",
          args: [paths],
          asynchronous: true,
          call: (app) => app["Transcript.ImportLocal"](paths),
        },
        {
          method: "rediarize",
          args: [rediarize],
          asynchronous: true,
          call: (app) => app["Transcript.Rediarize"](rediarize),
        },
        {
          method: "selectSource",
          args: [source],
          asynchronous: true,
          call: (app) => app["Transcript.SelectSource"](source),
        },
        {
          method: "retry",
          args: ["parent"],
          asynchronous: true,
          call: (app) => app["Transcript.Retry"]({ downloadId: "parent" }),
        },
        {
          method: "cancel",
          args: ["parent"],
          asynchronous: true,
          call: (app) => app["Transcript.Cancel"]({ downloadId: "parent" }),
        },
        { method: "getModelStatus", args: [], asynchronous: true, call: (app) => app["Transcript.GetModelStatus"]({}) },
        {
          method: "getModelPrepStatus",
          args: [],
          asynchronous: false,
          call: (app) => app["Transcript.GetModelPrepStatus"]({}),
        },
        {
          method: "redownloadModels",
          args: [],
          asynchronous: true,
          call: (app) => app["Transcript.RedownloadModels"]({}),
        },
        {
          method: "getPartials",
          args: ["parent"],
          asynchronous: false,
          call: (app) => app["Transcript.GetPartials"]({ downloadId: "parent" }),
        },
        {
          method: "ensureTier",
          args: ["minimal"],
          asynchronous: true,
          call: (app) => app["Transcript.EnsureTier"]({ tier: "minimal" }),
        },
        {
          method: "setTier",
          args: ["minimal"],
          asynchronous: true,
          call: (app) => app["Transcript.SetTier"]({ tier: "minimal" }),
        },
        {
          method: "deleteTier",
          args: ["minimal"],
          asynchronous: true,
          call: (app) => app["Transcript.DeleteTier"]({ tier: "minimal" }),
        },
        {
          method: "cancelTier",
          args: ["minimal"],
          asynchronous: true,
          call: (app) => app["Transcript.CancelTier"]({ tier: "minimal" }),
        },
        { method: "upgrade", args: [upgrade], asynchronous: true, call: (app) => app["Transcript.Upgrade"](upgrade) },
        {
          method: "cancelVideoExport",
          args: [],
          asynchronous: false,
          call: (app) => app["Transcript.CancelVideoExport"]({}),
        },
      ];
      for (const operation of other) yield* exerciseAdapter(sourceCode, fixture, operation);
      const request = { ...exportInput, mode: "soft" } as const;
      yield* exerciseAdapter(sourceCode, fixture, {
        method: "exportVideo",
        args: [request],
        asynchronous: true,
        call: (app) => app["Transcript.ExportVideo"](request),
      });
    })
  )
);

const captureRegistration = Effect.fnUntraced(function* <A, E>(stream: Stream.Stream<Registered | Observation<A>, E>) {
  const registration = yield* Deferred.make<Registered, E>();
  const observation = yield* Deferred.make<Cut, E>();
  const fiber = yield* stream.pipe(
    Stream.tapError((error) =>
      Deferred.fail(registration, error).pipe(Effect.andThen(Deferred.fail(observation, error)))
    ),
    Stream.runForEach((event) =>
      event._tag === "Registered"
        ? Deferred.succeed(registration, event)
        : Deferred.succeed(observation, { token: event.token, epoch: event.epoch, through: event.sequence })
    ),
    Effect.forkScoped
  );
  return {
    registered: yield* Deferred.await(registration),
    cut: Deferred.await(observation),
    close: Fiber.interrupt(fiber),
  };
});

interface Observation<A> {
  readonly _tag: "Observation";
  readonly epoch: string;
  readonly sequence: number;
  readonly token: Token;
  readonly value: A;
}

const makeForcedCloudFixture = Effect.fnUntraced(function* (
  events: ReturnType<typeof makeFoundationEvents>,
  snapshot: M.Detail,
  recipient: string,
  admissionError: Error | null
) {
  const cancellation = yield* Effect.acquireRelease(Scope.make(), (owner) => Scope.close(owner, Exit.void));
  const signal = yield* Effect.abortSignal.pipe(Scope.provide(cancellation));
  const running = Deferred.makeUnsafe<void>();
  const atFinalizer = Deferred.makeUnsafe<void>();
  const releaseFinalizer = Deferred.makeUnsafe<void>();
  const stopped = Deferred.makeUnsafe<void>();
  const aborted = HostFailure.make({ operation: "CloudTranscribe", legacyMessage: "cancelled cloud attempt" });
  const packageRunner = Layer.succeed(CloudTranscription, {
    run: Effect.fn("CloudTranscription.run")(({ signal }: CloudRunInput) =>
      Effect.callback<CloudRunResult, HostFailure>((resume) => {
        const onAbort = () => resume(Effect.fail(aborted));
        signal.addEventListener("abort", onAbort, { once: true });
        Deferred.doneUnsafe(running, Effect.void);
        return Effect.sync(() => signal.removeEventListener("abort", onAbort));
      })
    ),
  });
  const unused = Effect.die("Unexpected cloud HTTP request");
  const cloud = yield* Layer.build(
    desktopCloudTranscriptionLayer({
      catalogSession: unused,
      session: Effect.succeed({ accountId: recipient, cookie: "fixture", baseUrl: "https://fixture.invalid" }),
      catalogResponse: () => unused,
      upload: () => unused,
      json: () => unused,
      attachCancellation: () => unused,
      ffmpegPath: Effect.succeed("fixture"),
      workRoot: Effect.succeed("fixture"),
      refreshCredits: Effect.gen(function* () {
        yield* Deferred.succeed(atFinalizer, undefined);
        yield* Deferred.await(releaseFinalizer);
        events.accountCredits.publish(recipient, undefined);
      }),
    }).pipe(Layer.provide(packageRunner))
  );
  const { runDesktopCloudTranscription } = Context.get(cloud, DesktopCloudTranscription);
  yield* runDesktopCloudTranscription(
    {
      taskId: "old-cloud",
      sourceFilePath: "/fixture/media",
      modelId: "old-model",
      signal,
    },
    { partial: () => Effect.void, progress: () => Effect.void }
  ).pipe(
    Effect.exit,
    Effect.tap((exit) => {
      expect(Exit.isFailure(exit)).toBe(true);
      return Deferred.succeed(stopped, undefined);
    }),
    Effect.forkScoped
  );
  yield* Deferred.await(running);

  const parent = Task.make({
    id: "parent",
    kind: "video",
    parentId: null,
    input: { kind: "video", url: "https://fixture.invalid/video" },
    priority: 10,
    groupKey: "download",
    status: "completed",
    prevStatus: null,
    statusReason: null,
    enteredStatusAt: 1,
    attempt: 1,
    maxAttempts: 1,
    nextRetryAt: null,
    progress: EMPTY_PROGRESS,
    output: null,
    lastError: null,
    pid: null,
    pidStartedAt: null,
    createdAt: 1,
    updatedAt: 1,
  });
  const latest = Task.make({
    ...parent,
    id: "previous",
    kind: "transcription",
    parentId: "parent",
    status: "failed",
    input: {
      kind: "transcription",
      url: "https://fixture.invalid/video",
      options: { provider: "cloud", asrTier: "minimal", cloudModelId: "old-model" },
    },
  });
  let previousAttempt: Task = { ...latest, id: "old-cloud", status: "running" };
  const unexpected = () => unused;
  const queue = Layer.succeed(TranscriptionQueue, {
    get: Effect.fn("TranscriptionQueue.get")(() => Effect.succeed(previousAttempt)),
    list: Effect.fn("TranscriptionQueue.list")(() =>
      Effect.sync(() => ({ tasks: [previousAttempt], nextCursor: null }))
    ),
    cancel: Effect.fnUntraced(function* (id, reason) {
      expect([id, reason]).toEqual(["old-cloud", "user"]);
      yield* Scope.close(cancellation, Exit.void);
      yield* Deferred.await(stopped);
      previousAttempt = { ...previousAttempt, status: "cancelled" };
    }),
    add: Effect.fn("TranscriptionQueue.add")(
      (): Effect.Effect<{ id: string }, HostFailure> =>
        admissionError === null
          ? Effect.succeed({ id: "replacement" })
          : Effect.fail(
              HostFailure.make({ operation: "add", legacyMessage: admissionError.message, cause: admissionError })
            )
    ),
    retryManual: unexpected,
    subscribe: unexpected,
  });
  const dependencies = Layer.mergeAll(
    queue,
    Layer.succeed(TranscriptionRecords, {
      latest: Effect.fn("TranscriptionRecords.latest")(() => Effect.succeed(null)),
      list: unexpected,
      commit: unexpected,
      activate: unexpected,
    }),
    Layer.succeed(TranscriptionFiles, {
      exists: Effect.fn("TranscriptionFiles.exists")(() => Effect.succeed(true)),
      stat: Effect.fn("TranscriptionFiles.stat")(() =>
        Effect.succeed({ size: 42, mtimeMs: 0, isFile: true, isDirectory: false })
      ),
      readBytes: unexpected,
      readText: unexpected,
      readDirectory: unexpected,
      write: unexpected,
      mkdir: unexpected,
      rename: unexpected,
      remove: unexpected,
      openRead: unexpected,
    })
  );
  const services = yield* Layer.build(enqueueLayer.pipe(Layer.provide(dependencies)));
  const admission = Context.get(services, Enqueue);
  const commands = makeTranscriptCommands({
    host: {
      getTranscriptSnapshot: () => Effect.succeed(snapshot),
      broadcastTranscript: () => Effect.void,
      readUiLanguage: Effect.succeed("en"),
      readActiveAsrTier: Effect.succeed("whisper-base"),
    },
    ops: {
      activate: () => Effect.void,
      adopt: (effect) => effect,
      announceOverlay: () => unused,
      announceRediarize: () => Effect.void,
      awaitCommand: (effect) => effect,
      clearLiveAsrView: () => unused,
      cloudModel: Effect.succeed("new-model"),
      latestRecord: () => Effect.succeed(null),
      listHeads: () => Effect.succeed([]),
      prepareStore: Effect.void,
      provider: Effect.succeed("cloud"),
      remember: () => Effect.void,
      sourceFile: () => Effect.succeed("/fixture/media"),
      switchCaption: () => unused,
      updateDefaultTier: () => Effect.void,
      queue: Effect.succeed({
        active: () => unused,
        cancel: () => unused,
        children: () => Effect.succeed([latest]),
        get: () => Effect.succeed(parent),
        retry: () => unused,
        enqueue: Effect.fnUntraced(function* (input) {
          expect(input.trigger).toBe("force");
          if (input.rediarize !== true) expect(input.provider).toBe(input.asrTier === "minimal" ? "local" : "cloud");
          yield* admission.enqueue(input).pipe(
            Effect.mapError((error) =>
              originalFailure({
                original: error._tag === "HostFailure" ? error.cause : error,
                operation: "startTranscriptionForDownload",
                legacyMessage: error._tag === "HostFailure" ? error.legacyMessage : error.message,
              })
            )
          );
        }),
      }),
    },
  });
  return { commands, atFinalizer, releaseFinalizer };
});

const makeComposedProbe = Effect.fnUntraced(function* (forcedAdmissionError?: Error | null) {
  const changes = procedure("WatchChanges");
  const retry = procedure("Retry");
  const start = procedure("Start");
  const rediarize = procedure("Rediarize");
  const upgrade = procedure("Upgrade");
  const cancel = procedure("CancelVideoExport");
  const downloads = DownloadsRpcs.requests.get("Downloads.Watch");
  const agent = AiRpcs.requests.get("Ai.WatchAgentEvents");
  const account = AccountRpcs.requests.get("Account.WatchCreditsUpdated");
  if (
    changes._tag !== "Transcript.WatchChanges" ||
    retry._tag !== "Transcript.Retry" ||
    start._tag !== "Transcript.Start" ||
    rediarize._tag !== "Transcript.Rediarize" ||
    upgrade._tag !== "Transcript.Upgrade" ||
    cancel._tag !== "Transcript.CancelVideoExport" ||
    downloads?._tag !== "Downloads.Watch" ||
    agent?._tag !== "Ai.WatchAgentEvents" ||
    account?._tag !== "Account.WatchCreditsUpdated"
  )
    return yield* Effect.die(new Error("Incomplete composed group"));
  const group = RpcGroup.make(changes, retry, start, rediarize, upgrade, cancel, downloads, agent, account);
  const enter = yield* Deferred.make<void>();
  const release = yield* Deferred.make<void>();
  const firstAccountClose = yield* Deferred.make<void>();
  const secondAccountClose = yield* Deferred.make<void>();
  const accountClosures = [firstAccountClose, secondAccountClose] as const;
  const documents = ["transcript-document", "other-document"] as const;
  const events = makeFoundationEvents();
  let accountsOpened = 0;
  const nativeDetail = yield* S.decodeUnknownEffect(S.toType(M.Detail))(detail);
  const forced =
    forcedAdmissionError === undefined
      ? undefined
      : yield* makeForcedCloudFixture(events, nativeDetail, documents[0], forcedAdmissionError);
  const rejectedRediarize = Object.assign(new Error("fixture admission rejected"), {
    name: "AbortError",
    code: "EIO",
  });
  let dispatches = 0;
  const native = adapterFixture(
    { snapshot: nativeDetail, next: nativeDetail, imported: false, queued: false },
    Effect.fnUntraced(function* (downloadId, speakerCount) {
      expect(downloadId).toBe("parent");
      dispatches++;
      if (speakerCount === 4) {
        yield* Deferred.succeed(enter, undefined);
        yield* Deferred.await(release);
      }
      if (speakerCount === 3)
        return yield* originalFailure({
          original: rejectedRediarize,
          operation: "Rediarize",
          legacyMessage: rejectedRediarize.message,
        });
      return nativeDetail;
    }),
    forced?.commands
  );
  const applicationContext = yield* Layer.build(native.application);
  const application = Context.get(applicationContext, DesktopTranscript);
  const admission = makeAdmission();
  for (const document of documents) admission.connectNow(document, document);
  let toServer = (_value: unknown, _session: string, _account: string) => {};
  const receivers = MutableHashMap.empty<string, (value: unknown) => void>();
  const server = yield* makeServerProtocol({
    isStream: (tag) => tag === changes._tag || tag === downloads._tag || tag === agent._tag || tag === account._tag,
    encodeFailure: (tag, error) => {
      const rpc = group.requests.get(tag);
      if (rpc === undefined) return Effect.fail(failure("UnknownProcedure"));
      const exit = Rpc.exitSchema(rpc);
      return error.pipe(
        Exit.fail,
        S.encodeUnknownEffect(RpcSerialization.json.codecFor(exit)),
        Effect.mapError(() => failure("EncodeFailed"))
      );
    },
  }).pipe(
    Effect.provideService(ElectronRpcAdmission, admission),
    Effect.provideService(ElectronRpcWire, {
      authorize: () => Effect.succeed(true),
      listen: (receive) =>
        Effect.sync(() => {
          toServer = receive;
        }),
      account: (session) => Effect.succeed(session),
      send: (session, frame) =>
        Effect.sync(() => {
          Option.getOrUndefined(MutableHashMap.get(receivers, session))?.(frame);
        }),
    })
  );
  const streams = makeDownloadsStreams({
    server,
    epoch: "transcript-probe",
    coalesce: () => {
      throw new Error("Unexpected raw download subscription");
    },
  });
  const listen =
    <A>(value: A) =>
    (publish: (value: A) => void) => {
      publish(value);
      return () => {};
    };
  const serviceEvents = {
    ...events,
    transcriptChanges: {
      ...events.transcriptChanges,
      listen: (_id: string, publish: (value: M.Changes) => void) =>
        listen(
          M.Changes.make({
            kind: "partial",
            value: M.Partial.make({ downloadTaskId: "parent", taskId: "", segments: [] }),
          })
        )(publish),
    },
    agentEvents: {
      ...events.agentEvents,
      listen: (_id: string, publish: Parameters<typeof events.agentEvents.listen>[1]) =>
        listen({
          kind: "event",
          event: { threadId: "thread", runId: "run", messageId: "message", seq: 1, type: "run", createdAt: 1 },
        } as const)(publish),
    },
    accountCredits:
      forced === undefined
        ? {
            ...events.accountCredits,
            listen: (_id: string, publish: (value: undefined) => void) => {
              const closed = accountClosures[accountsOpened++];
              publish(undefined);
              return () => {
                if (closed !== undefined) Deferred.doneUnsafe(closed, Effect.void);
              };
            },
          }
        : events.accountCredits,
  };
  const downloadsHandlers = yield* Layer.build(
    RpcGroup.make(downloads).toLayer({
      "Downloads.Watch": (_payload, { headers }) =>
        streams.watchFamily(headers, DownloadsFamily, listen(DownloadEvent.make({ _tag: "Started", id: "parent" }))),
    })
  );
  const transcriptHandlers = yield* Layer.build(
    transcriptDeliveryLayer({ streams, events: serviceEvents }).pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(DesktopTranscript, application),
          Layer.succeed(ElectronRpcServer, server),
          Layer.effect(ApplicationOperations, makeOperations({ reserve: () => true, release: () => {} }))
        )
      )
    )
  );
  const handlerContext = Context.merge(downloadsHandlers, transcriptHandlers);
  yield* RpcServer.make(group, { disableFatalDefects: true, onRequest: server.onRequest }).pipe(
    Effect.provideContext(handlerContext),
    Effect.provideService(RpcServer.Protocol, server.protocol),
    Effect.forkScoped
  );
  const connection = Effect.fnUntraced(function* (session: string) {
    const ledger = makeRetentionLedger();
    ledger.connect(session, session);
    const retention = ledger.document(session) ?? ledger.forWindow(session);
    return yield* makeClientProtocol().pipe(
      Effect.provideService(DesktopRpcConnection, {
        session,
        retention,
        listen: (receive) =>
          Effect.sync(() => {
            MutableHashMap.set(receivers, session, receive);
          }),
        send: (frame) => Effect.sync(() => toServer(frame, session, session)),
      })
    );
  });
  const renderer = yield* connection(documents[0]);
  const other = yield* connection(documents[1]);
  return {
    renderer,
    other,
    group,
    enter,
    release,
    accountClosures,
    forced,
    dispatches: () => dispatches,
    calls: native.calls,
  };
});

for (const mode of ["Start", "Retry", "Rediarize", "Upgrade"] as const) {
  for (const rejected of [false, true]) {
    it.effect(
      `retains the cancelled Cloud attempt's account cut before forced ${mode} ${rejected ? "failure" : "success"}`,
      () =>
        Effect.gen(function* () {
          const original = rejected ? new Error("forced queue admission failed") : null;
          const { renderer, group, forced } = yield* makeComposedProbe(original);
          if (forced === undefined) return yield* Effect.die("Missing forced cloud fixture");
          const client = yield* renderer.makeClient(group);
          const account = yield* captureRegistration(client["Account.WatchCreditsUpdated"]());
          const payload = { downloadId: "parent", dependencies: { account: account.registered.token } };
          const invoke = {
            Retry: () => client["Transcript.Retry"](payload),
            Start: () => client["Transcript.Start"]({ ...payload, force: true }),
            Rediarize: () => client["Transcript.Rediarize"]({ ...payload, speakerCount: 3 }),
            Upgrade: () => client["Transcript.Upgrade"]({ ...payload, tier: "minimal" }),
          }[mode]();
          let replied = false;
          const main = yield* invoke.pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                replied = true;
              })
            ),
            Effect.forkScoped
          );
          yield* Deferred.await(forced.atFinalizer);
          const unrelated = yield* client["Transcript.CancelVideoExport"]({ dependencies: {} });
          expect(unrelated.exit._tag).toBe("Success");
          expect(replied).toBe(false);
          yield* Deferred.succeed(forced.releaseFinalizer, undefined);
          const completion = yield* Fiber.join(main);
          expect(completion.exit._tag).toBe(rejected ? "Failure" : "Success");
          if (completion.exit._tag === "Failure") expect(completion.exit.error.message).toBe(original?.message);

          const credit = yield* account.cut;
          expect(completion.cuts).toEqual([credit]);
          const held = yield* renderer.delivery
            .awaitCuts(completion.cuts)
            .pipe(Effect.forkScoped({ startImmediately: true }));
          const withoutAccount = A.filter(completion.cuts, (cut) => cut.token.family !== credit.token.family);
          yield* renderer.delivery.awaitCuts(withoutAccount);
          expect(renderer.delivery.stats().pending).toBe(1);
          renderer.delivery.applied(credit);
          yield* Fiber.join(held);
          expect(renderer.delivery.stats().pending).toBe(0);
        })
    );
  }
}

it.effect("composes actual capability declarations with one logical client over production protocols", () =>
  Effect.gen(function* () {
    const { renderer, other, group, enter, release, dispatches, calls } = yield* makeComposedProbe();
    const client = yield* renderer.makeClient(group);
    const foreignClient = yield* renderer.makeClient(group);
    const foreignDocument = yield* other.makeClient(group);
    yield* Effect.yieldNow;

    const changes = yield* captureRegistration(client["Transcript.WatchChanges"]());
    const downloads = yield* captureRegistration(client["Downloads.Watch"]());
    const agent = yield* captureRegistration(client["Ai.WatchAgentEvents"]());
    const account = yield* captureRegistration(client["Account.WatchCreditsUpdated"]());
    const dependencies = {
      changes: changes.registered.token,
      downloads: downloads.registered.token,
      agent: agent.registered.token,
      account: account.registered.token,
    };
    const request = { downloadId: "parent", speakerCount: 2, dependencies } as const;

    const success = yield* client["Transcript.Rediarize"](request);
    const failed = yield* client["Transcript.Rediarize"]({ ...request, speakerCount: 3 });
    expect(success.exit._tag).toBe("Success");
    expect(failed.exit).toEqual({
      _tag: "Failure",
      error: TranscriptOperationError.make({
        operation: "Rediarize",
        legacyName: "AbortError",
        message: "fixture admission rejected",
        code: "EIO",
      }),
    });
    const cuts = yield* Effect.all([changes.cut, downloads.cut, agent.cut, account.cut], { concurrency: 1 });
    expect(success.cuts).toEqual(cuts);
    expect(failed.cuts).toEqual(cuts);

    const successWait = yield* renderer.delivery.awaitCuts(success.cuts).pipe(Effect.forkScoped);
    const failureWait = yield* renderer.delivery.awaitCuts(failed.cuts).pipe(Effect.forkScoped);
    const unrelated = yield* client["Transcript.CancelVideoExport"]({ dependencies: {} });
    expect(unrelated.exit).toEqual({ _tag: "Success", value: undefined });
    expect(unrelated.cuts).toEqual([]);
    expect(calls).toEqual([["queue"], ["queue"], ["cancelVideoSubtitleExport"]]);
    expect(renderer.delivery.stats().pending).toBe(2);
    const [changeCut, downloadCut, agentCut, accountCut] = cuts;
    renderer.delivery.applied(changeCut);
    renderer.delivery.applied(downloadCut);
    renderer.delivery.applied(agentCut);
    expect(renderer.delivery.stats().pending).toBe(2);
    renderer.delivery.applied(accountCut);
    yield* Fiber.join(successWait);
    yield* Fiber.join(failureWait);
    expect(renderer.delivery.stats().pending).toBe(0);

    const foreignAccount = yield* captureRegistration(foreignClient["Account.WatchCreditsUpdated"]());
    const otherAccount = yield* captureRegistration(foreignDocument["Account.WatchCreditsUpdated"]());
    for (const token of [foreignAccount.registered.token, otherAccount.registered.token, dependencies.changes]) {
      const rejected = yield* client["Transcript.Rediarize"]({
        ...request,
        dependencies: { ...dependencies, account: token },
      }).pipe(Effect.result);
      expect(rejected).toMatchObject({ _tag: "Failure", failure: { reason: "RegistrationClosed" } });
    }
    expect(dispatches()).toBe(2);
    const racing = yield* client["Transcript.Rediarize"]({ ...request, speakerCount: 4 }).pipe(
      Effect.result,
      Effect.forkScoped
    );
    yield* Deferred.await(enter);
    const replacement = yield* captureRegistration(client["Account.WatchCreditsUpdated"]());
    expect(replacement.registered.token.serial).not.toBe(dependencies.account.serial);
    yield* Deferred.succeed(release, undefined);
    const replacedResult = yield* Fiber.join(racing);
    expect(replacedResult).toMatchObject({ _tag: "Success", success: { cuts } });
    if (replacedResult._tag === "Failure") throw replacedResult.failure;
    renderer.delivery.end(accountCut);
    yield* renderer.delivery.awaitCuts(replacedResult.success.cuts);
    expect(dispatches()).toBe(3);
  })
);

it.effect("rejects an authentic prior generation and preserves an in-flight obligation when the stream closes", () =>
  Effect.gen(function* () {
    const {
      renderer,
      group,
      enter,
      release,
      accountClosures: [firstAccountClose, secondAccountClose],
      dispatches,
    } = yield* makeComposedProbe();
    const client = yield* renderer.makeClient(group);
    yield* Effect.yieldNow;

    const oldAccount = yield* captureRegistration(client["Account.WatchCreditsUpdated"]());
    yield* oldAccount.close;
    yield* Deferred.await(firstAccountClose);
    const closed = yield* client["Transcript.Rediarize"]({
      downloadId: "parent",
      speakerCount: 2,
      dependencies: { account: oldAccount.registered.token },
    }).pipe(Effect.result);
    expect(closed).toMatchObject({ _tag: "Failure", failure: { reason: "RegistrationClosed" } });
    expect(dispatches()).toBe(0);
    const account = yield* captureRegistration(client["Account.WatchCreditsUpdated"]());
    const oldToken = oldAccount.registered.token;
    const accountToken = account.registered.token;
    expect(accountToken.document).toBe(oldToken.document);
    expect(accountToken.client).toBe(oldToken.client);
    expect(accountToken.serial).toBe(oldToken.serial);
    expect(accountToken.generation).toBeGreaterThan(oldToken.generation);

    const changes = yield* captureRegistration(client["Transcript.WatchChanges"]());
    const downloads = yield* captureRegistration(client["Downloads.Watch"]());
    const agent = yield* captureRegistration(client["Ai.WatchAgentEvents"]());
    const dependencies = {
      changes: changes.registered.token,
      downloads: downloads.registered.token,
      agent: agent.registered.token,
      account: accountToken,
    };
    const request = { downloadId: "parent", speakerCount: 4, dependencies } as const;
    const rejected = yield* client["Transcript.Rediarize"]({
      ...request,
      speakerCount: 2,
      dependencies: { ...dependencies, account: oldToken },
    }).pipe(Effect.result);
    expect(rejected).toMatchObject({ _tag: "Failure", failure: { reason: "RegistrationClosed" } });
    expect(dispatches()).toBe(0);

    const racing = yield* client["Transcript.Rediarize"](request).pipe(Effect.result, Effect.forkScoped);
    yield* Deferred.await(enter);
    yield* account.close;
    yield* Deferred.await(secondAccountClose);
    yield* Deferred.succeed(release, undefined);
    const closedResult = yield* Fiber.join(racing);
    expect(closedResult).toMatchObject({
      _tag: "Success",
      success: { cuts: expect.arrayContaining([expect.objectContaining({ token: accountToken, through: 1 })]) },
    });
    if (closedResult._tag === "Failure") throw closedResult.failure;
    renderer.delivery.end({ token: accountToken, epoch: account.registered.epoch, through: 0 });
    const lost = yield* renderer.delivery.awaitCuts(closedResult.success.cuts).pipe(Effect.flip);
    expect(lost.reason).toBe("DeliveryLost");
    expect(dispatches()).toBe(1);
  })
);

it("keeps pinned tier and provenance, native edit times and explicit export cancellation in the service contracts", () => {
  expectTypeOf<Parameters<TranscriptHost["Service"]["startTranscriptionForDownload"]>["length"]>().toEqualTypeOf<
    1 | 2 | 3 | 4 | 5
  >();
  expectTypeOf<Parameters<TranscriptHost["Service"]["startTranscriptionForDownload"]>[2]>().toEqualTypeOf<
    AsrTierId | undefined
  >();
  expectTypeOf<
    NonNullable<Parameters<TranscriptHost["Service"]["startTranscriptionForDownload"]>[4]>["agentConversation"]
  >().toEqualTypeOf<{ downloadId: string; threadId: string; promptId: string } | undefined>();
  expectTypeOf<Parameters<TranscriptHost["Service"]["insertTranscriptSegment"]>[1]["startMs"]>().toEqualTypeOf<
    number | undefined
  >();
  expectTypeOf<Parameters<TranscriptHost["Service"]["insertTranscriptSegment"]>[1]["endMs"]>().toEqualTypeOf<
    number | undefined
  >();
  expectTypeOf<Parameters<VideoSubtitleExport["Service"]["exportVideoWithSubtitles"]>[1]>().toEqualTypeOf<
    ExportOptions | undefined
  >();
  expectTypeOf<ExportOptions["signal"]>().toEqualTypeOf<AbortSignal>();
  expectTypeOf<Parameters<ModelManagerHandle["cancelDownload"]>>().toEqualTypeOf<[tier: AsrTierId]>();
  expectTypeOf<{ groups: undefined }>().not.toExtend<Parameters<ModelManagerHandle["ensureReady"]>[0]>();
  expectTypeOf<{ text: undefined }>().not.toExtend<Parameters<TranscriptStoreHandle["updateSegment"]>[2]>();
  expectTypeOf<CloudExecutionResult["_tag"]>().toEqualTypeOf<"CloudObserved">();
  expectTypeOf<"commitCloudObserved" extends keyof TranscriptStoreHandle ? true : false>().toEqualTypeOf<false>();
});

it.effect("probes worker bundles in order and keeps the original missing-bundle error", () =>
  Effect.gen(function* () {
    const calls: string[] = [];
    let found = "/main/worker.js";
    const host = {
      join: (directory: string, file: string) => `${directory}/${file}`,
      exists: (file: string) => {
        calls.push(file);
        return file === found;
      },
    };
    const context = yield* Layer.build(workerPathLayer(host));
    const resolve = Context.get(context, TranscriptionWorkerPath).resolve("/main", "worker");
    const local = yield* resolve;
    expect(local).toBe(found);
    expect(calls.splice(0)).toEqual([found]);
    found = "/main/../worker.js";
    const parent = yield* resolve;
    expect(parent).toBe(found);
    expect(calls.splice(0)).toEqual(["/main/worker.js", found]);
    found = "";
    const failure = yield* Effect.flip(resolve);
    expect(failure.original).toBeInstanceOf(Error);
    expect(failure.legacyMessage).toBe("worker bundle not found in /main; rebuild the desktop app");
    expect(calls).toEqual(["/main/worker.js", "/main/../worker.js"]);
  })
);
