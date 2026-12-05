import "./fixtures/audit-isolation.js";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import { requestLayer } from "@vidbee/task-queue/ProcessControl.driver";
import { BetterSqliteClient } from "@vidbee/db";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { statSync, utimesSync } from "node:fs";
import Database from "better-sqlite3";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";
import * as Tracer from "effect/Tracer";
import { AutoTranscriptionCoordinator, ModelManager, TranscriptStore as LegacyStore, TranscriptionExecutor } from "../src/index.js";
import { legacyTimeLayer } from "../src/host/time.js";
import { makeOwnedTranscriptionTimeLayer } from "../../transcription/src/TranscriptionTime.layer.js";
import { TranscriptionTime } from "../../transcription/src/TranscriptionTime.service.js";
import { SqlClient } from "effect/sql/SqlClient";
import {
  attachModelManager,
  attachTranscriptionCoordinator,
  attachTranscriptionExecutor,
  attachTranscriptStore,
  attachTranscriptionPartials,
} from "../src/attachments.js";
import { ModelFileIOLive } from "../../transcription/src/ModelFileIO.layer.js";
import { makeRawProcessPrimitiveLayer } from "../../downloader-core-legacy/src/Process.layer.js";
import { CheckpointsLive } from "../../transcription/src/Checkpoints.layer.js";
import { Checkpoints } from "../../transcription/src/Checkpoints.service.js";
import { manifestWorkKey } from "../../transcription/src/chunk-manifest.js";
import { ModelFilesLive, makeFractionalTranscriptionFilesLayer } from "../../transcription/src/ModelFiles.layer.js";
import { ModelFiles } from "../../transcription/src/ModelFiles.service.js";
import { ModelHttp } from "../../transcription/src/ModelHttp.service.js";
import { makeModelsLayer } from "../../transcription/src/Models.layer.js";
import { Models, ModelsHooks } from "../../transcription/src/Models.service.js";
import { Partials } from "../../transcription/src/Partials.service.js";
import { rawLayer as rawProcesses } from "../../transcription/src/TranscriptionProcess.layer.js";
import { TranscriptionProcess } from "../../transcription/src/TranscriptionProcess.service.js";
import { TranscriptionFiles } from "../../transcription/src/TranscriptionFiles.service.js";
import { TranscriptionFilesLegacySync } from "../src/host/files.js";
import { NODE, TSX } from "./fixtures/process-runtime.js";
import { make as makeStore } from "../../transcription/src/TranscriptStore.layer.js";
import { TranscriptStore } from "../../transcription/src/TranscriptStore.service.js";
import { attempt } from "../../transcription/test/fixtures/executor-layers.js";

type HasPrivateIdentity<T> = Pick<T, keyof T> extends T ? false : true;
const nominalDeclarations: [
  HasPrivateIdentity<ModelManager>, HasPrivateIdentity<LegacyStore>,
  HasPrivateIdentity<TranscriptionExecutor>, HasPrivateIdentity<AutoTranscriptionCoordinator>
] = [true, true, true, true];

const makeController = () => new AbortController();

layer(attempt)("desktop package attachment ownership", (it) => {
  it.effect("shares native owners and borrowed savepoints without allocating compatibility owners", () =>
    Effect.gen(function* () {
      const rootScope = yield* Scope.Scope;
      const owner = yield* Scope.fork(rootScope);
      const files = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const rootPath = path.resolve(".cache", "desktop-transcription-attachments");
      yield* files.makeDirectory(rootPath, { recursive: true });
      const root = yield* files.makeTempDirectoryScoped({ directory: rootPath });
      const modelPath = path.join(root, "models");
      const capturedTypes: string[] = [];
      const before = yield* files.exists(modelPath);
      expect(before).toBe(false);
      const conn = yield* Effect.acquireRelease(
        Effect.sync(() => new Database(":memory:", { verbose: (statement) => capturedTypes.push(String(statement)) })),
        (db) => Effect.sync(() => db.close())
      );
      const sqlContext = yield* Layer.buildWithScope(BetterSqliteClient.layerFromHandle(conn), owner);
      const sql = Context.get(sqlContext, SqlClient);
      const store = yield* makeStore().pipe(Effect.provide(sqlContext));
      const tablesBefore = conn.prepare("SELECT name FROM sqlite_master").all();
      expect(tablesBefore).toEqual([]);
      const bodyStarted = yield* Deferred.make<void>();
      const bodyRelease = yield* Deferred.make<void>();
      let controllers = 0;
      const modelsLayer = makeModelsLayer({
        modelsDir: modelPath,
        catalog: [{
          id: "fixture",
          group: "asr",
          role: "asr-model",
          tier: "minimal",
          required: true,
          fileName: "fixture.onnx",
          url: "https://fixture.invalid/model",
          sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        }, {
          id: "second-tier",
          group: "asr",
          role: "asr-model",
          tier: "whisper-base",
          required: true,
          fileName: "missing.onnx",
          url: "https://fixture.invalid/second",
        }],
      }).pipe(
        Layer.provide(ModelFilesLive),
        Layer.provide(ModelFileIOLive),
        Layer.provide(TranscriptionFilesLegacySync),
        Layer.provide(Layer.succeed(ModelHttp, {
          request: (spec) => Effect.succeed({
            ok: true, status: 200, contentLength: "3", hasBody: spec.method !== "HEAD",
            consume: (sink) => Deferred.succeed(bodyStarted, undefined).pipe(
              Effect.andThen(Deferred.await(bodyRelease)),
              Effect.andThen(sink(new Uint8Array([97, 98, 99]))),
            ),
          }),
        })),
        Layer.provide(
          Layer.succeed(ModelsHooks, {
            makeAbortController: () => { controllers += 1; return makeController(); },
            preferChina: Effect.succeed(false),
            resolveUrls: (spec) => Effect.succeed([spec.url]),
          })
        )
      );
      const deps = yield* Effect.context<Layer.Services<typeof modelsLayer>>();
      const modelContext = yield* Layer.buildWithScope(modelsLayer, owner).pipe(Effect.provide(deps));
      const models = Context.get(modelContext, Models);
      const partials = yield* Partials;
      const exactOwners = Layer.mergeAll(
        Layer.succeed(Models, models),
        Layer.succeed(Partials, partials),
        Layer.succeed(TranscriptStore, store)
      );
      const exported = yield* Layer.buildWithScope(exactOwners, owner);
      expect(Context.get(exported, TranscriptStore)).toBe(store);
      expect(Context.get(exported, Models)).toBe(models);
      expect(Context.get(exported, Partials)).toBe(partials);
      let disposed = 0;
      yield* Scope.addFinalizer(owner, Effect.sync(() => { disposed += 1; }));
      const runSync = Effect.runSync;
      const facade = attachTranscriptStore(store, sqlContext, (action, context) => Effect.runSyncWith(context)(action));
      const partialFacade = attachTranscriptionPartials(partials, runSync);
      const modelFacade = attachModelManager(models, runSync, Effect.runPromise, runSync);
      const modelDirectory = yield* files.exists(modelPath);
      expect(modelDirectory).toBe(true);
      expect(conn.prepare("SELECT name FROM sqlite_master").all()).toEqual([]);
      expect(modelFacade.modelsDir).toBe(modelPath);
      expect(disposed).toBe(0);
      yield* store.applySchema;
      const first = partialFacade.setStage("task", "download", "recognizing");
      const storedPartial = yield* partials.getByDownload("download");
      expect(storedPartial).toBe(first);
      first.stageHistory.push({ stage: "committing", startedAt: 5 });
      const nativeStage = yield* partials.getByTask("task");
      expect(nativeStage?.stageHistory).toBe(first.stageHistory);
      yield* partials.clear("task");
      expect(partialFacade.getByTask("task")).toBeNull();

      const result: import("../src/types.js").PipelineResult = {
        resultKind: "no-speech",
        language: null,
        modelVersion: "fixture",
        asrTier: null,
        speakers: [],
        segments: [],
      };
      conn.exec("BEGIN IMMEDIATE");
      facade.commit({ downloadTaskId: "download", transcriptionTaskId: "legacy", sourceFilePath: null, result });
      const readNative = yield* store.getLatestForDownload("download");
      expect(readNative?.transcriptionTaskId).toBe("legacy");
      expect(conn.inTransaction).toBe(true);
      conn.exec("ROLLBACK");
      expect(facade.getLatestForDownload("download")).toBeNull();
      expect(capturedTypes.some((statement) => statement.startsWith("SAVEPOINT vidbee_borrowed_"))).toBe(true);
      yield* sql.withTransaction(Effect.gen(function* () {
        const caller = yield* Effect.withFiberSucceed((fiber) => Context.merge(sqlContext, fiber.context));
        const contextualFacade = attachTranscriptStore(store, caller, (action, context) => Effect.runSyncWith(context)(action));
        contextualFacade.commit({ downloadTaskId: "download", transcriptionTaskId: "nested", sourceFilePath: null, result });
        expect(contextualFacade.getLatestForDownload("download")?.transcriptionTaskId).toBe("nested");
        yield* store.deleteByDownload("download");
      }));
      expect(capturedTypes.some((statement) => statement.startsWith("SAVEPOINT effect_sql_"))).toBe(true);
      expect(facade.getLatestForDownload("download")).toBeNull();

      yield* store.commit({ downloadTaskId: "download", transcriptionTaskId: "native", sourceFilePath: null, result });
      expect(facade.getLatestForDownload("download")?.transcriptionTaskId).toBe("native");
      const rows = yield* sql.unsafe("SELECT transcription_task_id FROM transcripts");
      expect(rows).toEqual([{ transcription_task_id: "native" }]);

      const statuses: boolean[] = [];
      const listener = () => {
        statuses.push(modelFacade.status().ready);
      };
      const removeFirst = modelFacade.subscribe(listener);
      const removeDuplicate = modelFacade.subscribe(listener);
      yield* models.cancelDownload("minimal");
      expect(statuses).toHaveLength(1);
      removeDuplicate();
      removeFirst();
      yield* models.cancelDownload("minimal");
      expect(statuses).toHaveLength(1);
      const modelOptions = { groups: ["asr"], tiers: ["minimal"] } satisfies import("../src/model-manager.js").EnsureReadyOptions;
      const pending = modelFacade.ensureReady(modelOptions);
      yield* Deferred.await(bodyStarted);
      const downloading = modelFacade.status(modelOptions.groups, modelOptions.tiers);
      expect(downloading.downloading?.tier).toBe("minimal");
      expect(modelFacade.pathFor({ fileName: "fixture.onnx" })).toBe(path.join(modelPath, "fixture.onnx"));
      expect(modelFacade.pathById("fixture")).toBeNull();
      const joined = models.ensureReady(modelOptions);
      const shared = Effect.runPromise(joined);
      expect(controllers).toBe(1);
      yield* Deferred.succeed(bodyRelease, undefined);
      const ready = yield* Effect.promise(() => Promise.all([pending, shared]));
      expect(ready.map((status) => status.ready)).toEqual([true, true]);
      expect(controllers).toBe(1);
      expect(modelFacade.pathByRole("asr-model", "minimal")).toBe(path.join(modelPath, "fixture.onnx"));
      expect(modelFacade.pathById("fixture")).toBe(path.join(modelPath, "fixture.onnx"));
      expect((yield* models.status(modelOptions.groups, modelOptions.tiers)).ready).toBe(true);
      expect(modelFacade.status(["asr"], ["minimal"]).ready).toBe(true);
      expect(modelFacade.status(["asr"], ["whisper-base"]).ready).toBe(false);
      expect(modelFacade.status(["asr"], ["minimal", "whisper-base"]).ready).toBe(false);
      expect(disposed).toBe(0);
      yield* Scope.close(owner, Exit.void);
      yield* Scope.close(owner, Exit.void);
      expect(disposed).toBe(1);
      expect(conn.open).toBe(true);
    })
  );
  it.effect("retains physical fractional stat in model assessment and source work keys", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tmp = path.resolve(".cache", "desktop-transcription-attachments");
      yield* fs.makeDirectory(tmp, { recursive: true });
      const root = yield* fs.makeTempDirectoryScoped({ directory: tmp });
      const model = path.join(root, "model.onnx");
      yield* fs.writeFileString(model, "abc");
      const stamp = 1700000000;
      const setTime = (offset: number) => Effect.sync(() => utimesSync(model, stamp, stamp + offset));
      yield* setTime(0.00012);
      const one = statSync(model).mtimeMs;
      expect(one % 1).not.toBe(0);

      const raw = yield* Layer.buildWithScope(TranscriptionFilesLegacySync, scope);
      const exactFiles = makeFractionalTranscriptionFilesLayer(Context.get(raw, TranscriptionFiles).stat);
      const capabilities = Layer.mergeAll(ModelFilesLive, Layer.fresh(CheckpointsLive)).pipe(
        Layer.provide(exactFiles),
        Layer.provide(ModelFileIOLive)
      );
      const deps = yield* Effect.context<Layer.Services<typeof capabilities>>();
      const mounted = yield* Layer.buildWithScope(capabilities, scope).pipe(Effect.provide(deps));
      const modelFiles = Context.get(mounted, ModelFiles);
      const checkpoints = Context.get(mounted, Checkpoints);
      const members = [{
        name: "model.onnx",
        minBytes: 3,
        sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      }];
      const first = yield* modelFiles.assessDirectory(root, members, false);
      expect(first).toEqual({ present: true, bytes: 3, issue: null });
      yield* fs.writeFileString(model, "xyz");
      yield* setTime(0.00038);
      const two = statSync(model).mtimeMs;
      expect(Math.trunc(two)).toBe(Math.trunc(one));
      expect(two).not.toBe(one);
      const second = yield* modelFiles.assessDirectory(root, members, false);
      expect(second.present).toBe(false);
      expect(second.issue).toContain("checksum mismatch");

      yield* setTime(0.00072);
      const three = statSync(model).mtimeMs;
      expect(Math.trunc(three)).toBe(Math.trunc(one));
      const observed = yield* checkpoints.sourceFingerprint(model);
      const legacy = `3:${Math.round(three)}`;
      expect(observed).toBe(legacy);
      expect(manifestWorkKey("task", observed, "version")).toBe(manifestWorkKey("task", legacy, "version"));
    })
  );

  it.effect("qualifies raw child acquisition, pipe delivery, EOF and exact raw reaping", () =>
    Effect.gen(function* () {
      const owner = yield* Scope.Scope;
      let child: ChildProcess | undefined;
      let runtime: ManagedRuntime.ManagedRuntime<TranscriptionProcess, never>;
      runtime = ManagedRuntime.make(
        rawProcesses.pipe(
          Layer.provide(makeRawProcessPrimitiveLayer(() => runtime, Cause.squash, { acquired: (value) => { child = value; } })),
          Layer.provide(requestLayer),
          Layer.provide(NodeServices.layer)
        )
      );
      yield* Effect.addFinalizer(() => runtime.disposeEffect);
      const childService = runtime.runSync(TranscriptionProcess);
      const tags: string[] = [];
      const chunks: Uint8Array[] = [];
      const completion = yield* Deferred.make<void>();
      const raw = yield* childService.start(
        {
          command: NODE,
          argv: ["-e", "const parts=[];process.stdin.on('data',b=>parts.push(b));process.stdin.on('end',()=>process.stdout.write(Buffer.concat(parts)));"],
          env: undefined,
          cwd: undefined,
          detached: false,
          extendEnv: false,
          stdin: "pipe",
          stdout: "pipe",
          stderr: "pipe",
          stdoutConsumption: "deliver",
          stderrConsumption: "unread",
          windowsHide: true,
          rawSpawnObservation: "once",
        },
        {
          abort: Effect.void,
          emit: (event) => Effect.gen(function* () {
            tags.push(event._tag);
            if (event._tag === "stdout") chunks.push(event.chunk);
            if (event._tag === "complete") yield* Deferred.succeed(completion, undefined);
          }),
        },
        owner
      );
      expect(raw._tag).toBe("Acquired");
      if (raw._tag !== "Acquired") return yield* Effect.die(raw.error);
      yield* Effect.addFinalizer(() => raw.run.terminate(1000).pipe(Effect.ignore));
      expect(child?.pid).toBe(raw.run.process.pid);
      expect(child?.stderr?.listenerCount("data")).toBe(0);
      expect(raw.run.process.backend).toBe("Raw");
      const signalling = yield* raw.run.signallingState;
      expect(signalling).toEqual({ _tag: "Raw", killed: false });
      yield* raw.run.writeStdin(new TextEncoder().encode("echo é"));
      yield* raw.run.endInput;
      yield* Deferred.await(completion);
      const result = yield* raw.run.awaitReaped;
      expect(result).toEqual({ _tag: "Raw", code: 0, signal: null, killed: false });
      expect(Buffer.concat(chunks).toString()).toBe("echo é");
      expect(tags).toEqual(["rawSpawn", "stdout", "stdoutEnd", "rawExit", "complete"]);
    })
  );
  it("preserves nominal legacy classes and incidental result tags through the public executor", async () => {
    expect(nominalDeclarations).toEqual([true, true, true, true]);
    const db = new Database(":memory:");
    try {
      const store = new LegacyStore({ db });
      store.applySchema();
      const result: import("../src/types.js").PipelineResult = {
        resultKind: "no-speech", language: null, modelVersion: "cloud:model", asrTier: null, speakers: [], segments: [],
      };
      for (const [taskId, tag] of ["decorated", undefined, "CloudObserved"].entries()) {
        const id = String(taskId);
        const executor = new TranscriptionExecutor({
          store, workerScript: "/unused", modelsDir: "/unused", resolveFfmpegPath: () => "/ffmpeg",
          runCloud: async () => ({ result, durationMs: 42, _tag: tag }),
        });
        const finished = await new Promise<Parameters<import("@vidbee/task-queue-legacy").ExecutorEvents["onFinish"]>[0]>((resolve) => {
          executor.run({
            taskId: id, attemptId: "attempt", attemptNumber: 1,
            input: { kind: "transcription", url: "/source", options: { downloadTaskId: id, provider: "cloud", cloudModelId: "model" } },
          }, { onSpawn() {}, onProgress() {}, onStd() {}, onFinish: resolve });
        });
        expect(finished.result.type).toBe("success");
        expect(store.getByTranscriptionTaskId(id)?.language).toBeNull();
      }
    } finally {
      db.close();
    }
  });

  it("preserves the shipping timer span trace and sends both repeat modes to the host", async () => {
    const arms: Array<[number, boolean, boolean]> = [];
    const qualified = makeOwnedTranscriptionTimeLayer({
      arm: (ms, _callback, options, repeat) => {
        arms.push([ms, options.keepAlive, repeat]);
        return () => {};
      },
      runSink: Effect.runSync,
    });
    const trace = async (selected: typeof qualified) => {
      const runtime = ManagedRuntime.make(selected);
      const names: string[] = [];
      const tracer = Tracer.make({
        span(options) {
          names.push(options.name);
          return Tracer.nativeTracer.span(options);
        },
      });
      try {
        const time = runtime.runSync(TranscriptionTime);
        runtime.runSync(runtime.runSync(Effect.withTracer(time.after(90, Effect.void, { keepAlive: false }), tracer)));
        runtime.runSync(runtime.runSync(Effect.withTracer(time.every(120, Effect.void, { keepAlive: true }), tracer)));
        const microtasks: string[] = [];
        runtime.runSync(Effect.withTracer(time.microtask(Effect.sync(() => {
          microtasks.push("ran");
        })), tracer));
        expect(microtasks).toEqual([]);
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(microtasks).toEqual(["ran"]);
        return names;
      } finally {
        await runtime.dispose();
      }
    };
    const shipping = await trace(legacyTimeLayer(Effect.runSync));
    expect(shipping).toEqual([]);
    expect(await trace(qualified)).toEqual(shipping);
    expect(arms).toEqual([[90, false, false], [120, true, true]]);
  });

  it("keeps referenced timers alive and lets an otherwise idle pinned Node exit for unreferenced timers", () => {
    const layerURL = new URL("../../transcription/src/TranscriptionTime.layer.ts", import.meta.url).href;
    const serviceURL = new URL("../../transcription/src/TranscriptionTime.service.ts", import.meta.url).href;
    const execute = (kind: "after" | "every", keepAlive: boolean) => execFileSync(NODE, [
      "--import", TSX, "--input-type=module", "-e",
      `
      import * as Effect from 'effect/Effect'
      import * as ManagedRuntime from 'effect/ManagedRuntime'
      import {makeOwnedTranscriptionTimeLayer} from ${JSON.stringify(layerURL)}
      import {TranscriptionTime} from ${JSON.stringify(serviceURL)}
      const runtime = ManagedRuntime.make(makeOwnedTranscriptionTimeLayer({
        arm(ms,callback,options,repeat) {
          const timer = repeat ? setInterval(callback,ms) : setTimeout(callback,ms)
          if (!options.keepAlive) timer.unref()
          return () => clearTimeout(timer)
        },
        runSink: effect => runtime.runSync(effect)
      }))
      const time = runtime.runSync(TranscriptionTime)
      let cancel
      cancel = runtime.runSync(time.${kind}(180, Effect.sync(() => {
        process.stdout.write("ran\\n")
        runtime.runSync(cancel)
      }), {keepAlive:${keepAlive}}))
      `
    ], { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "pipe"] });
    expect(execute("after", false)).toBe("");
    expect(execute("after", true)).toBe("ran\n");
    expect(execute("every", false)).toBe("");
    expect(execute("every", true)).toBe("ran\n");
  }, 20000);

  it("uses pinned Node’s JSON syntax fault to gate raw Sherpa repair", () => {
    const moduleURL = new URL("../../transcription/src/Sherpa.driver.ts", import.meta.url).href;
    const out = execFileSync(NODE, [
      "--import", TSX, "--input-type=module", "-e",
      `
      import {readNativeAsrJson} from ${JSON.stringify(moduleURL)}
      const broken = '{"text":"two' + String.fromCharCode(10) + 'lines","extra":{"last":true}}'
      const decoded = readNativeAsrJson({raw:broken,parse:JSON.parse})
      let error
      try {readNativeAsrJson({raw:'{"text":"closed" "extra":0}',parse:JSON.parse})} catch (cause) {error=cause.name}
      console.log(JSON.stringify({decoded,error,order:Object.keys(decoded)}))
      `
    ], { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "pipe"] });
    expect(JSON.parse(out)).toEqual({
      decoded: { text: "two\nlines", extra: { last: true } },
      error: "SyntaxError",
      order: ["text", "extra"],
    });
  }, 10000);
  it("dispatches old executor receivers, optional callbacks and Promise handles over one acquired service", async () => {
    const trace: unknown[] = [];
    const progress = { percent: 25, bytesDownloaded: null, bytesTotal: null, speedBps: null, etaMs: null, ticks: 1 };
    const finish: import("@vidbee/task-queue/TaskExecutor.service").ExecutorEvent = { type: "finish", taskId: "task", attemptId: "attempt", closedAt: 4, stdoutTail: "out", stderrTail: "", result: { type: "cancelled" } };
    const executor = attachTranscriptionExecutor({
      run: (ctx, sink) => Effect.gen(function* () {
        trace.push(["native input", ctx]);
        yield* sink.emit({ type: "processing", taskId: ctx.taskId, attemptId: ctx.attemptId });
        yield* sink.emit({ type: "progress", taskId: ctx.taskId, attemptId: ctx.attemptId, progress, enteredProcessing: true });
        yield* sink.emit(finish);
        return {
          cancel: (timeout) => Effect.sync(() => { trace.push(["cancel", timeout]); }),
          pause: Effect.sync(() => { trace.push("pause"); }),
        };
      }),
    }, Effect.runSync, Effect.runPromise);
    const ctx = { taskId: "task", attemptId: "attempt", attemptNumber: 1, input: { kind: "transcription", url: "/source" } } satisfies import("@vidbee/task-queue-legacy").ExecutorContext;
    const callback = {
      onFinish(payload: Parameters<import("@vidbee/task-queue-legacy").ExecutorEvents["onFinish"]>[0]) {
        trace.push(["finish", this === callback, payload]);
      },
      onStd() {},
      onProgress(payload: Parameters<import("@vidbee/task-queue-legacy").ExecutorEvents["onProgress"]>[0]) {
        trace.push(["progress", this === callback, payload]);
      },
      onSpawn() {},
    };
    const run = executor.run(ctx, callback);
    expect(trace).toEqual([["native input", ctx], ["progress", true, { taskId: "task", attemptId: "attempt", progress, enteredProcessing: true }], ["finish", true, { taskId: "task", attemptId: "attempt", closedAt: 4, stdoutTail: "out", stderrTail: "", result: { type: "cancelled" } }]]);
    await run.cancel();
    await run.pause?.();
    const coordinator = attachTranscriptionCoordinator({
      start: Effect.sync(() => { trace.push("start"); }),
      stop: Effect.sync(() => { trace.push("stop"); }),
      flushPending: Effect.sync(() => { trace.push("flush"); }),
    }, Effect.runSync, Effect.runPromise);
    coordinator.start();
    await coordinator.flushPending();
    coordinator.stop();
    expect(trace.slice(3)).toEqual([["cancel", undefined], "pause", "start", "flush", "stop"]);
  });

  it("does not yield to the worker watchdog while a large frame waits on the actual stdout pipe", async () => {
    const layerURL = new URL("../../transcription/src/WorkerOutput.layer.ts", import.meta.url).href;
    const serviceURL = new URL("../../transcription/src/WorkerHandler.service.ts", import.meta.url).href;
    const rawURL = new URL("../src/worker/protocol.ts", import.meta.url).href;
    const program = `
      import * as Effect from 'effect/Effect'
      import * as ManagedRuntime from 'effect/ManagedRuntime'
      import {writeSync} from 'node:fs'
      import {makeBlockingWorkerOutputLayer} from ${JSON.stringify(layerURL)}
      import {WorkerOutput} from ${JSON.stringify(serviceURL)}
      import {setStdoutBlocking,writeMessageSync} from ${JSON.stringify(rawURL)}
      setStdoutBlocking()
      const runtime = ManagedRuntime.make(makeBlockingWorkerOutputLayer({
        write: line => Effect.sync(() => writeMessageSync(1, JSON.parse(line))),
        flush: Effect.void
      }))
      const output = runtime.runSync(WorkerOutput)
      const watchdog = setTimeout(()=>writeSync(2,'watchdog\\n'),20)
      writeSync(2,'ready\\n')
      runtime.runSync(output.send({type:'log',stream:'stdout',line:'é'.repeat(600000)}))
      clearTimeout(watchdog)
      writeSync(2,'complete\\n')
      await runtime.dispose()
    `;
    const child = spawn(NODE, ["--import", TSX, "--input-type=module", "-e", program], { stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let diagnostic = "";
    let ready: () => void = () => {};
    const started = new Promise<void>(resolve => { ready = resolve; });
    const closed = new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    child.stderr.on("data", chunk => {
      diagnostic += chunk.toString();
      if (diagnostic.includes("ready\n")) ready();
    });
    try {
      await Promise.race([started, closed.then(() => { throw new Error(diagnostic); })]);
      await delay(100);
      expect(diagnostic).toBe("ready\n");
      expect(child.exitCode).toBeNull();
      child.stdout.on("data", (chunk: Buffer) => { chunks.push(chunk); });
      expect(await closed).toBe(0);
      expect(diagnostic).toBe("ready\ncomplete\n");
      const expected = `${JSON.stringify({type:"log",stream:"stdout",line:"é".repeat(600000)})}\n`;
      expect(Buffer.concat(chunks).equals(Buffer.from(expected))).toBe(true);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await closed;
    }
  }, 15000);
});
