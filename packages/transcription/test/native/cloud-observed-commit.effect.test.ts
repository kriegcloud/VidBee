import { expect, layer } from "@effect/vitest";
import { BetterSqliteClient } from "@vidbee/db";
import { TaskExecutor } from "@vidbee/task-queue/TaskExecutor.service";
import { ExecutorHooks } from "@vidbee/transcription";
import Database from "better-sqlite3";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Scope from "effect/Scope";
import { SqlClient } from "effect/sql/SqlClient";
import { Audio } from "../../src/Audio.service.js";
import { makeLayer as cloudFiles } from "../../src/CloudFileIO.layer.js";
import { layer as cloudLayer } from "../../src/CloudTranscription.layer.js";
import { CloudTranscription } from "../../src/CloudTranscription.service.js";
import { manifestWorkKey } from "../../src/chunk-manifest.js";
import { cloudClipWav } from "../../src/cloud-runner.js";
import { HostFailure } from "../../src/Transcription.errors.js";
import { commitLayer, layer as executorLayer } from "../../src/TranscriptionExecutor.layer.js";
import { ExecutorCommit } from "../../src/TranscriptionExecutor.service.js";
import { make as makeStore } from "../../src/TranscriptStore.layer.js";
import { TranscriptStore } from "../../src/TranscriptStore.service.js";
import { binaryLayer } from "../../src/WaveReader.layer.js";
import { attempt } from "../fixtures/executor-layers.js";
import type { ExecutorEvent } from "@vidbee/task-queue/TaskExecutor.service";
import type { ExecutionResult, InlineExecutionSink } from "@vidbee/transcription/TranscriptionExecutor.service";
import type { CloudRunInput } from "../../src/CloudRun.model.js";
import type { CloudRunResult, CloudRunSink } from "../../src/CloudTranscription.service.js";

class GetterCloudRunResult implements CloudRunResult {
  private readonly output: CloudRunResult;
  private readonly record: (event: string) => void;

  constructor(output: CloudRunResult, record: (event: string) => void) {
    this.output = output;
    this.record = record;
  }

  get result() {
    return this.output.result;
  }

  get durationMs() {
    this.record("duration");
    return this.output.durationMs;
  }

  get cleanup() {
    return this.output.cleanup.pipe(Effect.tap(() => Effect.sync(() => this.record("cleanup"))));
  }
}

const failure = (cause: unknown) =>
  HostFailure.make({
    operation: "fixture.cloud",
    legacyMessage: cause instanceof Error ? cause.message : String(cause),
    cause,
  });

layer(attempt)("observed cloud storage", (it) => {
  const routes: ReadonlyArray<"cloud" | "cloudObserved"> = ["cloud", "cloudObserved"];
  for (const route of routes) {
    it.effect(`cancels a held upload through ${route} before committing`, () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tmp = path.resolve(".cache", "cloud-observed");
        yield* fs.makeDirectory(tmp, { recursive: true });
        const root = yield* fs.makeTempDirectoryScoped({ directory: tmp });
        const wav = path.join(root, "audio.wav");
        yield* fs.writeFile(wav, cloudClipWav(new Uint8Array(3200)));
        const scope = yield* Scope.Scope;
        const cloudContext = yield* Layer.buildWithScope(
          cloudLayer.pipe(
            Layer.provide(cloudFiles(() => Effect.succeed("fingerprint"))),
            Layer.provide(binaryLayer),
            Layer.provide(
              Layer.succeed(Audio, {
                extract: Effect.fnUntraced(function* () {
                  return { wavPath: wav, durationMs: 100 };
                }),
                readPcm: Effect.fnUntraced(function* () {
                  return yield* Effect.die("unused");
                }),
              })
            )
          ),
          scope
        );
        const cloud = Context.get(cloudContext, CloudTranscription);
        const started = yield* Deferred.make<void>();
        const done = yield* Deferred.make<ExecutorEvent>();
        const uploadEvents: string[] = [];
        let commits = 0;
        const transcribe: CloudRunSink["transcribe"] = (_bytes, _requestId, signal) =>
          Effect.callback((resume) => {
            const abort = () => {
              uploadEvents.push(`upload-abort:${signal.aborted}`);
              resume(Effect.fail(failure(new Error("upload aborted"))));
            };
            signal.addEventListener("abort", abort, { once: true });
            uploadEvents.push("upload-start");
            Deferred.doneUnsafe(started, Effect.void);
            return Effect.sync(() => signal.removeEventListener("abort", abort));
          });
        const runCloud = (
          input: Pick<CloudRunInput, "taskId" | "sourceFilePath" | "modelId" | "signal">,
          sink: InlineExecutionSink
        ) =>
          cloud
            .run(
              { ...input, accountId: "acct", ffmpegPath: "/ffmpeg", workRoot: root },
              {
                checkAbort: Effect.void,
                progress: sink.progress,
                partial: sink.partial,
                failureInfo: () => Effect.succeed({ failedReservation: false, conflict: false }),
                transcribe,
              }
            )
            .pipe(Effect.mapError(failure));
        const commit = Effect.fnUntraced(function* () {
          commits++;
          return yield* Effect.die("unexpected commit");
        });
        const executorContext = yield* Layer.buildWithScope(
          executorLayer({ workerScript: "/unused", modelsDir: "/models" }).pipe(
            Layer.provide(Layer.succeed(ExecutorCommit, { commit, commitCloudObserved: commit })),
            Layer.provide(
              Layer.succeed(ExecutorHooks, {
                ffmpegPath: Effect.succeed("/ffmpeg"),
                gpuKinds: Effect.succeed([]),
                inProcess: undefined,
                cloud:
                  route === "cloud"
                    ? (input, sink) => runCloud(input, sink).pipe(Effect.andThen(Effect.die("held upload returned")))
                    : undefined,
                cloudObserved: route === "cloudObserved" ? runCloud : undefined,
                onStage: Effect.fnUntraced(function* () {
                  yield* Effect.void;
                }),
                onPartial: Effect.fnUntraced(function* () {
                  yield* Effect.void;
                }),
                removeScratch: Effect.fnUntraced(function* () {
                  yield* Effect.void;
                }),
              })
            )
          ),
          scope
        );
        const executor = Context.get(executorContext, TaskExecutor);
        const handle = yield* executor.run(
          {
            taskId: "held",
            attemptId: "attempt",
            attemptNumber: 1,
            input: {
              kind: "transcription",
              url: "vidbee://download/held",
              options: { sourceFilePath: "/source", downloadTaskId: "held", provider: "cloud", cloudModelId: "model" },
            },
          },
          {
            emit: (event) =>
              event.type === "finish" ? Deferred.succeed(done, event).pipe(Effect.asVoid) : Effect.void,
          }
        );
        yield* Deferred.await(started);
        expect(uploadEvents).toEqual(["upload-start"]);
        yield* handle.cancel();
        expect(uploadEvents).toEqual(["upload-start", "upload-abort:true"]);
        const finish = yield* Deferred.await(done);
        expect(finish).toMatchObject({ type: "finish", result: { type: "cancelled" } });
        expect(commits).toBe(0);
      })
    );
  }

  it.effect("runs paid clips through the real executor into the borrowed SQL binding", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tmp = path.resolve(".cache", "cloud-observed");
      yield* fs.makeDirectory(tmp, { recursive: true });
      const root = yield* fs.makeTempDirectoryScoped({ directory: tmp });
      const wav = path.join(root, "audio.wav");
      yield* fs.writeFile(wav, cloudClipWav(new Uint8Array(3200)));
      const sql = yield* Effect.acquireRelease(
        Effect.sync(() => new Database(":memory:")),
        (connection) => Effect.sync(() => connection.close())
      );
      const scope = yield* Scope.Scope;
      const sqlContext = yield* Layer.buildWithScope(BetterSqliteClient.layerFromHandle(sql), scope);
      const store = yield* makeStore().pipe(Effect.provideService(SqlClient, Context.get(sqlContext, SqlClient)));
      yield* store.applySchema;
      const sourceFilePath = path.join(root, "download.mp4");
      const sourceReads: Array<readonly [string, string]> = [];
      const services = cloudLayer.pipe(
        Layer.provide(
          cloudFiles((file) =>
            Effect.sync(() => {
              sourceReads.push(["fingerprint", file]);
              return "fingerprint";
            })
          )
        ),
        Layer.provide(binaryLayer),
        Layer.provide(
          Layer.succeed(Audio, {
            extract: Effect.fnUntraced(function* (input) {
              sourceReads.push(["extract", input.sourceFilePath]);
              return { wavPath: wav, durationMs: 100 };
            }),
            readPcm: Effect.fnUntraced(function* () {
              return yield* Effect.die("unused");
            }),
          })
        )
      );
      const cloudContext = yield* Layer.buildWithScope(services, scope);
      const cloud = Context.get(cloudContext, CloudTranscription);
      const uncommon = { locale: "x-local", unchecked: true };
      const requests = [
        { taskId: "nullish", downloadTaskId: "download-nullish" },
        { taskId: "unusual", downloadTaskId: "download-unusual" },
      ];
      const savedPaths = Arr.map(requests, ({ taskId }) =>
        path.join(root, "vidbee-transcript", manifestWorkKey(taskId, "fingerprint", "cloud-v1:model"), "cloud.json")
      );
      const traces: string[] = [];
      const commitOrder: string[] = [];
      const runnerResults: CloudRunResult["result"][] = [];
      const committedResults: CloudRunResult["result"][] = [];
      const commitCloudObserved = store.commitCloudObserved;
      if (commitCloudObserved === undefined) return yield* Effect.die("missing observed SQL commit");
      const hookConfig = ExecutorHooks.of({
        ffmpegPath: Effect.succeed("/ffmpeg"),
        gpuKinds: Effect.succeed([]),
        inProcess: undefined,
        cloud: Effect.fnUntraced(function* () {
          return yield* Effect.die("ordinary cloud hook selected despite the observed hook");
        }),
        cloudObserved: Effect.fnUntraced(function* (input, sink) {
          const output = yield* cloud
            .run(
              { ...input, accountId: "acct", ffmpegPath: "/ffmpeg", workRoot: root },
              {
                checkAbort: Effect.void,
                progress: sink.progress,
                partial: sink.partial,
                failureInfo: () => Effect.succeed({ failedReservation: false, conflict: false }),
                transcribe: (_bytes, requestId) =>
                  Effect.sync(() => {
                    traces.push(`upload:${input.taskId}`);
                    const fields = { requestId, modelId: input.modelId, text: "paid", credits: 0 };
                    return input.taskId === "nullish" ? fields : { ...fields, language: uncommon };
                  }),
              }
            )
            .pipe(Effect.mapError(failure));
          expect(Rec.keys(output)).toEqual(["cleanup", "durationMs", "result"]);
          runnerResults.push(output.result);
          return new GetterCloudRunResult(output, (event) => commitOrder.push(`${event}:${input.taskId}`));
        }),
        onStage: Effect.fnUntraced(function* () {
          yield* Effect.void;
        }),
        onPartial: Effect.fnUntraced(function* ({ taskId }) {
          const index = taskId === "nullish" ? 0 : 1;
          const checkpoint = savedPaths[index];
          if (checkpoint === undefined) return yield* Effect.die("missing checkpoint path");
          const saved = yield* fs.readFileString(checkpoint).pipe(Effect.orDie);
          expect(saved).toContain('"result":{');
          expect(saved).not.toContain('"audioSeconds"');
          if (taskId === "unusual") expect(saved).toContain('"language":{"locale":"x-local","unchecked":true}');
          else expect(saved).not.toContain('"language"');
          traces.push(`partial:${taskId}`);
        }),
        removeScratch: Effect.fnUntraced(function* () {
          yield* Effect.void;
        }),
      });
      const executorContext = yield* Layer.buildWithScope(
        executorLayer({ workerScript: "/unused", modelsDir: "/models" }).pipe(
          Layer.provide(commitLayer),
          Layer.provide(
            Layer.succeed(TranscriptStore, {
              ...store,
              commitCloudObserved: Effect.fnUntraced(function* (input) {
                committedResults.push(input.result);
                const committed = yield* commitCloudObserved(input);
                commitOrder.push(`commit:${input.transcriptionTaskId}`);
                return committed;
              }),
            })
          ),
          Layer.provide(Layer.succeed(ExecutorHooks, hookConfig))
        ),
        scope
      );
      const executor = Context.get(executorContext, TaskExecutor);
      const finishTypes: string[] = [];
      const finishDurations: Array<number | null> = [];
      for (const { taskId, downloadTaskId } of requests) {
        const done = yield* Deferred.make<ExecutorEvent>();
        yield* executor.run(
          {
            taskId,
            attemptId: "attempt",
            attemptNumber: 1,
            input: {
              kind: "transcription",
              url: `vidbee://download/${downloadTaskId}`,
              options: { sourceFilePath, downloadTaskId, provider: "cloud", cloudModelId: "model" },
            },
          },
          {
            emit: (event) =>
              event.type === "finish" ? Deferred.succeed(done, event).pipe(Effect.asVoid) : Effect.void,
          }
        );
        const finish = yield* Deferred.await(done);
        if (finish.type !== "finish") return yield* Effect.die("missing finish");
        finishTypes.push(finish.result.type);
        if (finish.result.type === "success") finishDurations.push(finish.result.output.durationMs);
      }
      expect(traces).toEqual(["upload:nullish", "partial:nullish", "upload:unusual", "partial:unusual"]);
      expect(sourceReads).toEqual([
        ["fingerprint", sourceFilePath],
        ["extract", sourceFilePath],
        ["fingerprint", sourceFilePath],
        ["extract", sourceFilePath],
      ]);
      expect(committedResults).toHaveLength(2);
      expect(committedResults[0]).toBe(runnerResults[0]);
      expect(committedResults[1]).toBe(runnerResults[1]);
      expect(finishTypes).toEqual(["success", "error"]);
      expect(finishDurations).toEqual([100]);
      expect(commitOrder).toEqual(["commit:nullish", "cleanup:nullish", "duration:nullish"]);
      const saved = yield* store.getByTranscriptionTaskId("nullish");
      expect(saved?.sourceFilePath).toBe(sourceFilePath);
      expect(saved?.language).toBeNull();
      expect(Arr.map(saved?.segments ?? [], (segment) => segment.text)).toEqual(["paid"]);
      const inactive = yield* commitCloudObserved({
        downloadTaskId: "download-nullish",
        transcriptionTaskId: "inactive",
        sourceFilePath: "/source",
        activate: false,
        result: {
          resultKind: "no-speech",
          language: undefined,
          modelVersion: "cloud:model",
          asrTier: "cloud:model",
          speakers: [],
          segments: [],
        },
      });
      const current = yield* store.getLatestForDownload("download-nullish");
      const versions = yield* store.listForDownload("download-nullish");
      expect(current?.id).toBe(saved?.id);
      expect(
        Arr.sort(
          Arr.map(versions, (record) => record.transcriptionTaskId),
          Order.String
        )
      ).toEqual(["inactive", "nullish"]);
      const inactiveRow = Option.getOrUndefined(Arr.findFirst(versions, (record) => record.id === inactive.id));
      expect(inactiveRow?.supersededAt).toBe(inactive.createdAt);
      expect(current?.supersededAt).toBeNull();
      const bindingFailure = yield* Effect.result(
        commitCloudObserved({
          downloadTaskId: "probe",
          transcriptionTaskId: "probe",
          sourceFilePath: "/source",
          result: {
            resultKind: "no-speech",
            language: uncommon,
            modelVersion: "cloud:model",
            asrTier: "cloud:model",
            speakers: [],
            segments: [],
          },
        })
      );
      expect(Result.isFailure(bindingFailure) && bindingFailure.failure._tag).toBe("SqlError");
      const unusualRow = yield* store.getByTranscriptionTaskId("unusual");
      expect(unusualRow).toBeNull();
      const [successful, failed] = savedPaths;
      if (successful === undefined || failed === undefined) return yield* Effect.die("missing receipts");
      const successfulExists = yield* fs.exists(successful);
      const failedExists = yield* fs.exists(failed);
      expect(successfulExists).toBe(false);
      expect(failedExists).toBe(true);
      const signal = yield* Effect.abortSignal;

      const rejected = yield* cloud
        .run(
          {
            taskId: "unusual",
            sourceFilePath,
            modelId: "model",
            accountId: "acct",
            ffmpegPath: "/ffmpeg",
            workRoot: root,
            signal,
          },
          {
            checkAbort: Effect.void,
            progress: () => Effect.void,
            partial: () => Effect.die("malformed replay must not publish a partial"),
            transcribe: () => Effect.die("malformed replay must not upload again"),
            failureInfo: () => Effect.die("malformed replay must not rotate the reservation"),
          }
        )
        .pipe(Effect.result);
      expect(Result.isFailure(rejected) && rejected.failure.operation).toBe("cloud.clipResult");

      const withoutObservedCommit = Layer.succeed(ExecutorCommit, { commit: store.commit });
      const buildExecutor = Effect.fnUntraced(function* (hooks: typeof ExecutorHooks.Service) {
        const context = yield* Layer.buildWithScope(
          executorLayer({ workerScript: "/unused", modelsDir: "/models" }).pipe(
            Layer.provide(withoutObservedCommit),
            Layer.provide(Layer.succeed(ExecutorHooks, hooks))
          ),
          scope
        );
        return Context.get(context, TaskExecutor);
      });
      const finish = Effect.fnUntraced(function* (
        executor: typeof TaskExecutor.Service,
        taskId: string,
        provider: "cloud" | "local",
        rediarize = false
      ) {
        const done = yield* Deferred.make<ExecutorEvent>();
        yield* executor.run(
          {
            taskId,
            attemptId: "attempt",
            attemptNumber: 1,
            input: {
              kind: "transcription",
              url: "/source",
              options: { downloadTaskId: taskId, provider, cloudModelId: "model", rediarize },
            },
          },
          {
            emit: (event) =>
              event.type === "finish" ? Deferred.succeed(done, event).pipe(Effect.asVoid) : Effect.void,
          }
        );
        const event = yield* Deferred.await(done);
        if (event.type !== "finish") return yield* Effect.die("expected a finish event");
        return event.result;
      });

      const misconfigured = yield* buildExecutor(hookConfig);
      const unavailable = yield* finish(misconfigured, "no-observed-store", "cloud");
      expect(unavailable).toMatchObject({
        type: "error",
        error: { rawMessage: "Cloud transcript store is unavailable" },
      });
      expect(traces).toEqual(["upload:nullish", "partial:nullish", "upload:unusual", "partial:unusual"]);

      for (const [index, _tag] of [undefined, null, "decorated", "CloudObserved"].entries()) {
        const inline: ExecutionResult & { _tag: unknown } = {
          _tag,
          durationMs: 42,
          result: {
            resultKind: "no-speech",
            language: "en",
            modelVersion: "ordinary",
            asrTier: null,
            speakers: [],
            segments: [],
          },
        };
        const receivers: unknown[] = [];
        const inProcessTasks: string[] = [];
        const ordinaryHooks: typeof ExecutorHooks.Service = {
          ...hookConfig,
          cloudObserved: undefined,
          cloud() {
            receivers.push(this);
            return Effect.succeed(inline);
          },
          inProcess: Effect.fnUntraced(function* ({ taskId }) {
            inProcessTasks.push(taskId);
            return inline;
          }),
        };
        if (ordinaryHooks.cloud !== undefined) {
          const direct: ExecutionResult = yield* ordinaryHooks.cloud(
            { taskId: "direct", sourceFilePath: "/source", modelId: "model", signal },
            { partial: () => Effect.void, progress: () => Effect.void }
          );
          expect(direct).toBe(inline);
        }
        const ordinary = yield* buildExecutor(ordinaryHooks);
        const providers: ReadonlyArray<"cloud" | "local"> = ["cloud", "local"];
        for (const provider of providers) {
          const id = `${provider}-${index}`;
          const completion = yield* finish(ordinary, id, provider);
          const row = yield* store.getByTranscriptionTaskId(id);
          expect(completion.type).toBe("success");
          expect(row?.language).toBe("en");
        }
        const rediarized = yield* finish(ordinary, `rediarize-${index}`, "cloud", true);
        expect(rediarized.type).toBe("success");
        expect(inProcessTasks).toEqual([`local-${index}`, `rediarize-${index}`]);
        expect(receivers).toHaveLength(2);
        expect(receivers[0]).toBe(ordinaryHooks);
        expect(receivers[1]).toBe(ordinaryHooks);
      }
    })
  );
});
