import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { expect, it, layer } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Scope from "effect/Scope";
import { AtomicFiles } from "../../src/AtomicFiles.service.js";
import { Audio } from "../../src/Audio.service.js";
import { CaptionFilesLive } from "../../src/CaptionFiles.layer.js";
import { CaptionFiles } from "../../src/CaptionFiles.service.js";
import { CheckpointsLive } from "../../src/Checkpoints.layer.js";
import { ModelFileIOLive } from "../../src/ModelFileIO.layer.js";
import { ModelFilesLive } from "../../src/ModelFiles.layer.js";
import { ModelHttp } from "../../src/ModelHttp.service.js";
import { ModelsHooks } from "../../src/Models.service.js";
import { PartialsManifest } from "../../src/Partials.service.js";
import { PartialsManifestLive } from "../../src/PartialsManifest.layer.js";
import { SeedFilesLive } from "../../src/SeedFiles.layer.js";
import { SeedFiles } from "../../src/SeedFiles.service.js";
import { SherpaLive } from "../../src/Sherpa.driver.js";
import { SherpaLoader } from "../../src/Sherpa.service.js";
import { HostFailure } from "../../src/Transcription.errors.js";
import { TranscriptionFilesLive } from "../../src/TranscriptionFiles.layer.js";
import { TranscriptionFiles } from "../../src/TranscriptionFiles.service.js";
import { WorkerHandlerLive } from "../../src/WorkerHandler.layer.js";
import { WorkerHandler, WorkerOutput } from "../../src/WorkerHandler.service.js";
import { makeBlockingWorkerOutputLayer } from "../../src/WorkerOutput.layer.js";
import { WorkerProtocolLive, WorkerResultJsonLive } from "../../src/WorkerProtocol.layer.js";
import { WorkerProtocol } from "../../src/WorkerProtocol.service.js";
import {
  beginObservedPreparation,
  makeObservedWorkerSessionFactoryLayer,
} from "../../src/WorkerSessionFactory.layer.js";
import { attempt } from "../fixtures/executor-layers.js";

const json = S.fromJsonString(S.Unknown);
const host = TranscriptionFilesLive.pipe(Layer.provideMerge(NodeFileSystem.layer));
const atomic = Layer.effect(
  AtomicFiles,
  Effect.gen(function* () {
    const files = yield* TranscriptionFiles;
    return AtomicFiles.of({
      stagingPath: Effect.fn("test.stage")((path) => Effect.succeed(path)),
      publish: files.rename,
      write: files.write,
      writeJson: Effect.fn("test.json")(function* (path, value) {
        const text = yield* S.encodeUnknownEffect(json)(value).pipe(
          Effect.mapError((cause) => HostFailure.make({ operation: "test-json", cause, legacyMessage: String(cause) }))
        );
        yield* files.write(path, text);
      }),
    });
  })
).pipe(Layer.provide(host));
const boundaryServices = Layer.mergeAll(
  WorkerProtocolLive.pipe(Layer.provide(WorkerResultJsonLive)),
  SeedFilesLive,
  CheckpointsLive,
  CaptionFilesLive
).pipe(Layer.provideMerge(Layer.mergeAll(host, atomic, NodePath.layer)));
const services = PartialsManifestLive.pipe(Layer.provideMerge(boundaryServices));
const result = {
  resultKind: "transcript",
  language: null,
  modelVersion: "fixture",
  asrTier: null,
  speakers: [],
  segments: [],
};
layer(services)((it) => {
  it.effect("selects truthy inline data before paths and decodes known wire kinds", () =>
    Effect.gen(function* () {
      const protocol = yield* WorkerProtocol;
      const inline = yield* protocol.readResult({ result, resultPath: "absent" }, "/tmp");
      expect(inline).toBe(result);
      const future = yield* protocol.parse('  {"type":"future-kind"}  ');
      expect(future).toBeNull();
      const invalid = yield* protocol.parse("not-json");
      expect(invalid).toBeNull();
      const scalar = yield* protocol.parseLine("7");
      expect(scalar).toBe(7);
      const bad = yield* protocol.parse('{"type":"progress","stage":"recognizing","percent":"7"}').pipe(Effect.result);
      expect(Result.isFailure(bad)).toBe(true);
    })
  );
  it.effect("falls back from false inline values and rejects malformed file results", () =>
    Effect.gen(function* () {
      const files = yield* TranscriptionFiles;
      const fs = yield* FileSystem.FileSystem;
      const protocol = yield* WorkerProtocol;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "vidbee-worker-boundary-" });
      const encoded = yield* S.encodeUnknownEffect(json)(result);
      yield* files.write(`${dir}/pipeline-result.json`, encoded);
      const decoded = yield* protocol.readResult({ result: false, resultPath: "" }, dir);
      expect(decoded).toEqual(result);
      yield* files.write(`${dir}/pipeline-result.json`, '{"resultKind":"future"}');
      const bad = yield* protocol.readResult({}, dir).pipe(Effect.result);
      expect(Result.isFailure(bad)).toBe(true);
    })
  );
  it.effect("retains nested seed metadata while rejecting consumed nonfinite fields", () =>
    Effect.gen(function* () {
      const files = yield* TranscriptionFiles;
      const fs = yield* FileSystem.FileSystem;
      const seeds = yield* SeedFiles;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "vidbee-seed-boundary-" });
      const target = `${dir}/seed.json`;
      const segment = {
        speakerKey: null,
        startMs: 0,
        endMs: 3,
        text: "fixture",
        confidence: null,
        extra: "retained",
        words: [{ text: "fixture", startMs: 0, endMs: 3, extra: true }],
      };
      const encoded = yield* S.encodeUnknownEffect(json)({ segments: [segment], extra: "projected", speakers: [] });
      yield* files.write(target, encoded);
      const seed = yield* seeds.load(target);
      expect(seed?.segments[0]).toEqual(segment);
      expect(seed?.modelVersion).toBe("");
      yield* files.write(
        target,
        '{"segments":[{"speakerKey":null,"startMs":1e999,"endMs":3,"text":"fixture","confidence":null}]}'
      );
      const bad = yield* seeds.load(target).pipe(Effect.result);
      expect(Result.isFailure(bad)).toBe(true);
      yield* files.write(target, "not-json");
      const invalid = yield* seeds.load(target);
      expect(invalid).toBeNull();
    })
  );
  it.effect("sidecar scanning ignores directory tags and pick retains selected object identity", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const files = yield* TranscriptionFiles;
      const captions = yield* CaptionFiles;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "vidbee-live_chat-" });
      const source = `${dir}/media.mp4`;
      yield* files.write(source, "fixture");
      yield* files.write(`${dir}/media.en.srt`, "fixture captions");
      yield* files.write(`${dir}/media.live_chat.srt`, "ignored chat");
      yield* files.write(`${dir}/media.fr.vtt`, "  ");
      const tracks = yield* captions.findSidecar(source);
      expect(tracks.length).toBe(1);
      expect(tracks[0]?.language).toBe("en");
      const chosen = yield* captions.pick(tracks, ["en"]);
      expect(chosen).toBe(tracks[0]);
    })
  );
  it.effect("stage files filter invalid elements, retain extra metadata and override embedded history", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const files = yield* TranscriptionFiles;
      const manifest = yield* PartialsManifest;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "vidbee-stage-boundary-" });
      yield* files.write(
        `${dir}/chunks.json`,
        '{"key":{"taskId":"t","fingerprint":"f","modelVersion":"v"},"chunks":[],"stages":[{"stage":"embedded","startedAt":1}]}'
      );
      yield* files.write(
        `${dir}/stages.json`,
        '[null,7,{"stage":"recognizing","startedAt":1e999},{"stage":"committing","startedAt":2,"extra":true}]'
      );
      const loaded = yield* manifest.load(dir);
      expect(loaded).toEqual({ chunks: [], stages: [{ stage: "committing", startedAt: 2, extra: true }] });
    })
  );
});

it.effect("reports preparation rejected before adoption and preserves its cause after extraction", () =>
  Effect.gen(function* () {
    const scope = yield* Scope.Scope;
    const original = HostFailure.make({ operation: "prepare", legacyMessage: "failed before extraction" });
    const reached = yield* Deferred.make<void>();
    const report = yield* Deferred.make<unknown>();
    const preparation = yield* beginObservedPreparation({
      scope,
      work: Effect.fail(original),
      observation: {
        beforeUnhandled: Deferred.await(reached),
        onUnhandled: (cause) => Deferred.succeed(report, Cause.squash(cause)).pipe(Effect.asVoid),
      },
    });
    yield* Deferred.succeed(reached, undefined);
    const unhandled = yield* Deferred.await(report);
    expect(unhandled).toBe(original);
    const afterExtraction = yield* Effect.result(preparation.wait);
    expect(Result.isFailure(afterExtraction) && afterExtraction.failure).toBe(original);
  })
);

it.effect("adoption before the host rejection check suppresses only the detached report", () =>
  Effect.gen(function* () {
    const scope = yield* Scope.Scope;
    const original = HostFailure.make({ operation: "prepare", legacyMessage: "prepare failed" });
    const reached = yield* Deferred.make<void>();
    const checked = yield* Deferred.make<void>();
    let reports = 0;
    const preparation = yield* beginObservedPreparation({
      scope,
      work: Effect.fail(original),
      observation: {
        beforeUnhandled: Deferred.await(reached).pipe(Effect.ensuring(Deferred.succeed(checked, undefined))),
        onUnhandled: () =>
          Effect.sync(() => {
            reports += 1;
          }),
      },
    });
    const rejected = yield* Effect.result(preparation.wait);
    yield* Deferred.succeed(reached, undefined);
    yield* Deferred.await(checked);
    yield* Effect.yieldNow;
    expect(Result.isFailure(rejected) && rejected.failure).toBe(original);
    expect(reports).toBe(0);
  })
);

it.effect("blocking worker output writes one complete line before its caller and flushes with the host", () =>
  Effect.gen(function* () {
    const scope = yield* Scope.Scope;
    const trace: string[] = [];
    const finished = yield* Deferred.make<void>();
    const context = yield* Layer.buildWithScope(
      makeBlockingWorkerOutputLayer({
        write: Effect.fnUntraced(function* (line) {
          trace.push(line);
        }),
        flush: Effect.sync(() => {
          trace.push("flush");
        }),
      }),
      scope
    );
    const send = Effect.gen(function* () {
      const writer = yield* WorkerOutput;
      yield* writer.send({ type: "log", stream: "stdout", line: "é" });
      trace.push("continuation");
      yield* writer.flush;
      yield* Deferred.succeed(finished, undefined);
    }).pipe(Effect.provide(context));
    const fiber = yield* send.pipe(Effect.forkScoped({ startImmediately: true }));
    const immediate = yield* Deferred.isDone(finished);
    expect(immediate).toBe(true);
    yield* Fiber.join(fiber);
    expect(trace).toEqual(['{"type":"log","stream":"stdout","line":"é"}\n', "continuation", "flush"]);
  })
);

layer(attempt, { excludeTestServices: true })("observed worker factory", (it) => {
  it.effect("observes early model failure through the exported factory while extraction is held", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = path.resolve(".cache", "worker-observed-preparation");
      yield* fs.makeDirectory(root, { recursive: true });
      const scratch = yield* fs.makeTempDirectoryScoped({ directory: root });

      for (const adoptFirst of [false, true]) {
        const original = new Error("early model fixture failure");
        const failure = HostFailure.make({
          operation: "model fixture",
          legacyMessage: original.message,
          cause: original,
        });
        const extracting = yield* Deferred.make<void>();
        const releaseExtraction = yield* Deferred.make<void>();
        const enteredWindow = yield* Deferred.make<void>();
        const releaseWindow = yield* Deferred.make<void>();
        const checked = yield* Deferred.make<void>();
        const reported = yield* Deferred.make<unknown>();
        const workerErrors: string[] = [];
        const inputs = Layer.mergeAll(
          Layer.succeed(Audio, {
            extract: Effect.fnUntraced(function* () {
              yield* Deferred.succeed(extracting, undefined);
              yield* Deferred.await(releaseExtraction);
              return { wavPath: "/fixture.wav", durationMs: 100 };
            }),
            readPcm: Effect.fnUntraced(function* () {
              return yield* Effect.die("unexpected audio read");
            }),
          }),
          Layer.succeed(ModelHttp, {
            request: Effect.fnUntraced(function* () {
              return yield* failure;
            }),
          }),
          Layer.succeed(ModelsHooks, {
            makeAbortController: () => new AbortController(),
            preferChina: Effect.succeed(false),
            resolveUrls: Effect.fnUntraced(function* () {
              return yield* failure;
            }),
          }),
          Layer.succeed(WorkerOutput, {
            send: Effect.fnUntraced(function* (message) {
              yield* Effect.sync(() => {
                if (message.type === "error") workerErrors.push(message.message);
              });
            }),
            flush: Effect.void,
          }),
          ModelFilesLive.pipe(Layer.provideMerge(ModelFileIOLive)),
          SherpaLive.pipe(
            Layer.provide(
              Layer.succeed(SherpaLoader, {
                load: Effect.die("unexpected native addon"),
                readResult: () => null,
              })
            )
          )
        );
        const factory = makeObservedWorkerSessionFactoryLayer({
          beforeUnhandled: Deferred.succeed(enteredWindow, undefined).pipe(
            Effect.andThen(Deferred.await(releaseWindow)),
            Effect.ensuring(Deferred.succeed(checked, undefined))
          ),
          onUnhandled: (cause) => Deferred.succeed(reported, Cause.squash(cause)).pipe(Effect.asVoid),
        });
        const context = yield* Layer.buildWithScope(
          WorkerHandlerLive.pipe(Layer.provide(factory), Layer.provide(inputs)),
          scope
        );
        const workDir = path.join(scratch, String(adoptFirst));
        yield* fs.makeDirectory(workDir, { recursive: true });
        const signal = yield* Effect.abortSignal;
        const handler = Context.get(context, WorkerHandler);
        const running = yield* handler
          .start(
            {
              type: "start",
              taskId: "task",
              attemptId: "attempt",
              sourceFilePath: "/source",
              ffmpegPath: "/ffmpeg",
              workDir,
              modelsDir: path.join(workDir, "models"),
              skipVad: false,
              autoSkipAllowed: false,
              backend: "sherpa",
              fingerprint: "fixture",
              modelVersion: "fixture",
              asrTier: "minimal",
              provider: "cpu",
            },
            signal
          )
          .pipe(Effect.forkScoped);

        yield* Deferred.await(extracting).pipe(Effect.timeout("2 seconds"));
        yield* Deferred.await(enteredWindow).pipe(Effect.timeout("2 seconds"));
        expect(workerErrors).toEqual([]);
        if (adoptFirst) {
          yield* Deferred.succeed(releaseExtraction, undefined);
          yield* Fiber.join(running);
          yield* Deferred.succeed(releaseWindow, undefined);
          yield* Deferred.await(checked);
          yield* Effect.yieldNow;
          const didReport = yield* Deferred.isDone(reported);
          expect(didReport).toBe(false);
        } else {
          yield* Deferred.succeed(releaseWindow, undefined);
          const report = yield* Deferred.await(reported).pipe(Effect.timeout("2 seconds"));
          expect(report).toBe(failure);
          expect(workerErrors).toEqual([]);
          yield* Deferred.succeed(releaseExtraction, undefined);
          yield* Fiber.join(running);
        }
        expect(workerErrors).toEqual([original.message]);
      }
    })
  );
});
