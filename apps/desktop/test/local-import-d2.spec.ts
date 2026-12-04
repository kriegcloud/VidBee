import vm from "node:vm";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { cookieSourcesFromArgs } from "@vidbee/downloader-core/yt-dlp-args";
import * as QueueProjection from "@vidbee/task-queue/projection";
import * as QueueTypes from "@vidbee/task-queue/types";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as O from "effect/Option";
import { Path } from "effect/Path";
import * as P from "effect/Predicate";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as R from "effect/Record";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import * as Tracer from "effect/Tracer";
import { transformSync } from "esbuild";
import { downloadProjectionLayer } from "../src/main/lib/DownloadProjection.layer.js";
import { localImportLayer } from "../src/main/lib/LocalImport.layer.js";
import { LocalImport } from "../src/main/lib/LocalImport.service.js";
import { carry } from "../src/main/lib/MediaFiles.driver.js";
import { MigrateResult } from "../src/main/lib/TaskQueueMigration.service.js";
import { ImportedTranscriptRequest, TranscriptEnqueue } from "../src/main/lib/TranscriptEnqueue.service.js";
import { observeBaseHistory } from "./HistoryOracle.driver.js";
import { makeImportGate } from "./LocalImportOracle.driver.js";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { ImportCompletedRequest } from "@vidbee/task-queue/TaskQueue.model";
import type { LocalImportHost, LocalImportOptions } from "../src/main/lib/LocalImport.layer.js";

const fixture = (id: string, path: string, status: Task["status"] = "completed"): Task => ({
  id,
  kind: "video",
  parentId: null,
  input: { kind: "video", url: `file://${path}`, title: id },
  priority: 0,
  groupKey: "fixture",
  status,
  prevStatus: null,
  statusReason: null,
  enteredStatusAt: 1,
  attempt: 0,
  maxAttempts: 0,
  nextRetryAt: null,
  progress: { ...QueueTypes.EMPTY_PROGRESS },
  output: { filePath: path, size: 42, durationMs: null, sha256: null },
  lastError: null,
  pid: null,
  pidStartedAt: null,
  createdAt: 1,
  updatedAt: 2,
});

const ordered = (value: unknown): unknown => {
  if (value instanceof Error) return value;
  if (A.isArray(value)) {
    const items: unknown[] = [];
    for (const item of value) items.push(ordered(item));
    return ["array", items];
  }
  if (P.isObject(value)) return ["object", A.map(R.toEntries(value), ([key, item]) => [key, ordered(item)])];
  return ["value", value];
};

it.layer(NodeServices.layer)((it) => {
  it.effect(
    "serial local import matches the immutable algorithm, history projector and original failures",
    Effect.fnUntraced(function* () {
      const spawner = yield* ChildProcessSpawner;
      const spanNames: string[] = [];
      const tracer = Tracer.make({
        span(options) {
          spanNames.push(options.name);
          return new Tracer.NativeSpan(options);
        },
      });
      const paths = yield* Path;
      const source = yield* spawner.string(
        ChildProcess.make("git", ["show", "1427e7aa:apps/desktop/src/main/lib/import-local-media.ts"])
      );
      const projectionSource = yield* spawner.string(
        ChildProcess.make("git", ["show", "1427e7aa:apps/desktop/src/main/lib/projection.ts"])
      );
      // The real shared child algorithms execute on both sides and must remain immutable.
      yield* spawner.string(
        ChildProcess.make("git", [
          "diff",
          "--exit-code",
          "1427e7aa",
          "--",
          "packages/task-queue/src/projection.ts",
          "packages/task-queue/src/types.ts",
          "packages/downloader-core/src/yt-dlp-args.ts",
        ])
      );
      const original = Object.assign(new Error("local import I/O failure"), { code: "EIO" });
      const trace: unknown[] = [];
      let failure = "";
      let mode = "";
      let windows = false;
      let rows: Task[] = [];
      let heldStage = "";
      let held: Effect.Success<ReturnType<typeof makeImportGate>> | undefined;
      const io = (name: string, ...args: unknown[]) => {
        trace.push([name, ...args]);
        if (heldStage === name && held !== undefined) held.enter();
        if (failure === name) throw original;
      };
      const sync = <Value>(run: () => Value) =>
        Effect.try({ try: run, catch: (error) => carry("localImport.io", error) });
      const queue = {
        list: (query: { readonly limit: number; readonly cursor: string | null }) => {
          io("list", query);
          const offset = query.cursor === null ? 0 : Number(query.cursor);
          return {
            tasks: A.take(A.drop(rows, offset), 2),
            nextCursor: offset + 2 < rows.length ? String(offset + 2) : null,
          };
        },
        get: (id: string) => {
          io("get", id);
          return mode === "missing-get" ? undefined : O.getOrUndefined(A.findFirst(rows, (row) => row.id === id));
        },
        importCompleted: (request: ImportCompletedRequest) => {
          io("import", request);
          const id = mode === "empty-id" ? "" : `new:${request.output.filePath}`;
          rows.push({ ...fixture(id, request.output.filePath), input: request.input, output: request.output });
          return { id, created: mode !== "not-created" };
        },
      };
      const enqueue = (request: ImportedTranscriptRequest) => {
        io("enqueue", request);
        if (mode === "non-history") {
          const row = O.getOrUndefined(A.findFirst(rows, (item) => item.id === request.downloadTaskId));
          if (row !== undefined) row.status = "paused";
        }
      };
      const exists = (path: string) => {
        io("exists", path);
        return !Str.includes("missing")(path);
      };
      let stats = 0;
      const size = (path: string) => {
        io("stat", path);
        stats += 1;
        return Str.includes("empty")(path) ? 0 : mode === "changing-stat" ? stats : 42;
      };
      const project: { exports: { projectTaskForRendererHistory: (task: Task) => unknown } } = {
        exports: {
          projectTaskForRendererHistory: () => {
            throw new Error("Missing base projector");
          },
        },
      };
      const social = () => {
        io("social");
        return null;
      };
      vm.runInNewContext(transformSync(projectionSource, { loader: "ts", format: "cjs" }).code, {
        module: project,
        exports: project.exports,
        require: (id: string) => {
          if (id === "node:path") return { basename: paths.basename };
          if (id === "@vidbee/task-queue-legacy") return QueueProjection;
          if (id === "@vidbee/downloader-core/yt-dlp-args") return { cookieSourcesFromArgs };
          if (id === "./social-media-file") return { resolveLegacySocialMediaFile: social };
          throw new Error(`Unexpected base projector dependency: ${id}`);
        },
      });
      const base: { exports: { importLocalMediaFiles: (input: unknown) => Promise<unknown> } } = {
        exports: {
          importLocalMediaFiles: () => {
            throw new Error("Missing base importer");
          },
        },
      };
      const loadBase = () =>
        vm.runInNewContext(transformSync(source, { loader: "ts", format: "cjs" }).code, {
          module: base,
          exports: base.exports,
          process: { platform: windows ? "win32" : "linux" },
          require: (id: string) => {
            if (id === "node:fs") return { existsSync: exists, statSync: (path: string) => ({ size: size(path) }) };
            if (id === "node:path") return { resolve: paths.resolve, basename: paths.basename, dirname: paths.dirname };
            if (id === "@vidbee/task-queue-legacy") return QueueTypes;
            if (id === "@vidbee/transcription-legacy")
              return {
                enqueueTranscription: (input: ImportedTranscriptRequest) => {
                  enqueue({
                    downloadTaskId: input.downloadTaskId,
                    sourceFilePath: input.sourceFilePath,
                    title: input.title,
                    trigger: input.trigger,
                    language: input.language,
                    asrTier: input.asrTier,
                    provider: input.provider,
                    cloudModelId: input.cloudModelId,
                  });
                  if (heldStage === "enqueue" && held !== undefined) return held.promise;
                  return undefined;
                },
              };
            if (id === "./projection") return project.exports;
            throw new Error(`Unexpected base importer dependency: ${id}`);
          },
        });
      const baseQueue = {
        ...queue,
        importCompleted: (request: ImportCompletedRequest) => {
          const result = queue.importCompleted(request);
          if (heldStage === "import" && held !== undefined) return held.after(result);
          return result;
        },
      };
      const host: LocalImportHost = {
        resolve: paths.resolve,
        basename: paths.basename,
        dirname: paths.dirname,
        get windows() {
          return windows;
        },
        exists: (path) => sync(() => exists(path)),
        size: (path) => sync(() => size(path)),
        list: (query) => sync(() => queue.list(query)),
        get: (id) => sync(() => queue.get(id)),
        importCompleted: Effect.fnUntraced(function* (request) {
          const result = yield* sync(() => queue.importCompleted(request));
          if (heldStage === "import" && held !== undefined) yield* held.wait;
          return result;
        }),
      };
      const cases: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
        [
          "",
          [
            "/fixture/new.mp4",
            "/fixture/a.WAV",
            "/fixture/new.mp4",
            "/fixture/./new.mp4",
            "/fixture/no.txt",
            "/fixture/missing.mp4",
            "/fixture/empty.wav",
            "/fixture/.mp4",
            "/fixture/trailing.",
          ],
        ],
        [
          "",
          [
            "/fixture/existing.mp4",
            "/fixture/pending.mp4",
            "/fixture/child.mp4",
            "/fixture/subtitle.mp4",
            "/fixture/transcription.mp4",
            "/fixture/url.mp4",
          ],
        ],
        ["", ["/fixture/CASE.mp4", "/fixture/case.mp4"]],
        ["missing-get", ["/fixture/new.mp4", "/fixture/second.wav"]],
        ["non-history", ["/fixture/new.mp4"]],
        ["empty-id", ["/fixture/new.mp4"]],
        ["not-created", ["/fixture/new.mp4"]],
        ["changing-stat", ["/fixture/new.mp4", "/fixture/second.wav"]],
        ["", []],
      ];
      const reset = () => {
        trace.length = 0;
        stats = 0;
        rows = [
          { ...fixture("excluded", "/fixture/transcription.mp4"), kind: "transcription" },
          { ...fixture("subtitle", "/fixture/subtitle.mp4"), kind: "subtitles" },
          { ...fixture("child", "/fixture/child.mp4"), parentId: "parent" },
          fixture("existing", "/fixture/existing.mp4"),
          fixture("pending", "/fixture/pending.mp4", "paused"),
          { ...fixture("url", "/fixture/url.mp4"), output: null },
        ];
      };
      for (const platform of [false, true]) {
        windows = platform;
        loadBase();
        for (const options of [
          {},
          { language: "", asrTier: "quality", provider: "cloud", cloudModelId: "model" },
        ] satisfies ReadonlyArray<LocalImportOptions>) {
          const context = yield* Layer.build(
            localImportLayer({ ...host, options }).pipe(
              Layer.provide(
                Layer.merge(
                  downloadProjectionLayer({ basename: paths.basename, social: () => sync(social) }),
                  Layer.succeed(TranscriptEnqueue)({
                    enqueueForDownload: Effect.fnUntraced(function* () {
                      return yield* Effect.die("Unexpected download enqueue");
                    }),
                    enqueueImported: Effect.fnUntraced(function* (request) {
                      return yield* sync(() => enqueue(request)).pipe(
                        Effect.andThen(() => {
                          if (heldStage === "enqueue" && held !== undefined) return held.wait;
                          return Effect.void;
                        })
                      );
                    }),
                  })
                )
              )
            )
          );
          const native = Context.get(context, LocalImport);
          for (const stage of ["", "exists", "stat", "list", "import", "enqueue", "get", "social"]) {
            failure = stage;
            for (const [scenario, selected] of cases) {
              mode = scenario;
              reset();
              const expected = yield* Effect.exit(
                observeBaseHistory(() =>
                  base.exports.importLocalMediaFiles({ queue, store: {}, paths: selected, ...options })
                )
              );
              const expectedTrace = [...trace];
              reset();
              const actual = yield* native
                .importPaths(selected)
                .pipe(Effect.provideService(Tracer.Tracer, tracer), Effect.exit);
              expect(spanNames).toEqual([]);
              expect(ordered(trace)).toStrictEqual(ordered(expectedTrace));
              expect(Exit.isSuccess(actual)).toBe(Exit.isSuccess(expected));
              if (Exit.isSuccess(actual) && Exit.isSuccess(expected))
                expect(ordered(actual.value)).toStrictEqual(ordered(expected.value));
              else if (Exit.isFailure(actual) && Exit.isFailure(expected)) {
                const left = Cause.findError(expected.cause);
                const right = Cause.findError(actual.cause);
                expect(left._tag).toBe("Success");
                expect(right._tag).toBe("Success");
                if (left._tag === "Success" && right._tag === "Success") {
                  expect(left.success.original).toBe(original);
                  expect(right.success.original).toBe(original);
                }
              }
            }
          }
          failure = "";
          mode = "";
          for (const stage of ["import", "enqueue"]) {
            for (const reject of [false, true]) {
              heldStage = stage;
              held = yield* makeImportGate();
              reset();
              const selected = ["/fixture/held.mp4", "/fixture/second.wav"];
              const baseFiber = yield* observeBaseHistory(() =>
                base.exports.importLocalMediaFiles({ queue: baseQueue, store: {}, paths: selected, ...options })
              ).pipe(Effect.forkChild);
              yield* held.awaitEntered;
              const expectedPrefix = [...trace];
              yield* reject ? held.fail(original) : held.release;
              const expected = yield* baseFiber.pipe(Fiber.join, Effect.exit);
              const expectedTrace = [...trace];
              held = yield* makeImportGate();
              reset();
              const nativeFiber = yield* native.importPaths(selected).pipe(Effect.forkChild);
              yield* held.awaitEntered;
              expect(ordered(trace)).toStrictEqual(ordered(expectedPrefix));
              yield* reject ? held.fail(original) : held.release;
              const actual = yield* nativeFiber.pipe(Fiber.join, Effect.exit);
              expect(ordered(trace)).toStrictEqual(ordered(expectedTrace));
              expect(Exit.isSuccess(actual)).toBe(Exit.isSuccess(expected));
              if (Exit.isSuccess(actual) && Exit.isSuccess(expected))
                expect(ordered(actual.value)).toStrictEqual(ordered(expected.value));
              else if (Exit.isFailure(actual) && Exit.isFailure(expected)) {
                const left = Cause.findError(expected.cause);
                const right = Cause.findError(actual.cause);
                expect(left._tag).toBe("Success");
                expect(right._tag).toBe("Success");
                if (left._tag === "Success" && right._tag === "Success") {
                  expect(left.success.original).toBe(original);
                  expect(right.success.original).toBe(original);
                }
              }
              held = undefined;
              heldStage = "";
            }
          }
        }
      }
    })
  );

  it.effect(
    "interruption during imported transcript enqueue prevents projection and the next item",
    Effect.fnUntraced(function* () {
      const paths = yield* Path;
      const entered = yield* Deferred.make<void>();
      const released = yield* Deferred.make<void>();
      const trace: string[] = [];
      const host: LocalImportHost = {
        resolve: paths.resolve,
        dirname: paths.dirname,
        basename: paths.basename,
        windows: false,
        exists: () => Effect.succeed(true),
        size: () => Effect.succeed(42),
        list: () => Effect.succeed({ tasks: [], nextCursor: null }),
        importCompleted: () =>
          Effect.sync(() => {
            trace.push("import");
            return { id: "id", created: true };
          }),
        get: () =>
          Effect.sync(() => {
            trace.push("get");
            return fixture("id", "/fixture/a.mp4");
          }),
      };
      const context = yield* Layer.build(
        localImportLayer(host).pipe(
          Layer.provide(
            Layer.merge(
              downloadProjectionLayer({ basename: paths.basename, social: () => Effect.succeed(null) }),
              Layer.succeed(TranscriptEnqueue)({
                enqueueForDownload: Effect.fn("TranscriptEnqueue.enqueueForDownload")(() =>
                  Effect.die("Unexpected download enqueue")
                ),
                enqueueImported: Effect.fn("TranscriptEnqueue.enqueueImported")(() =>
                  Deferred.succeed(entered, undefined).pipe(
                    Effect.andThen(Effect.never),
                    Effect.ensuring(Deferred.succeed(released, undefined))
                  )
                ),
              })
            )
          )
        )
      );
      const fiber = yield* Context.get(context, LocalImport)
        .importPaths(["/fixture/a.mp4", "/fixture/b.mp4"])
        .pipe(Effect.forkChild);
      yield* Deferred.await(entered);
      yield* Fiber.interrupt(fiber);
      yield* Deferred.await(released);
      expect(trace).toStrictEqual(["import"]);
    })
  );

  it.effect("amended schemas retain optional undefined and every migration result branch", () =>
    Effect.sync(() => {
      const request = {
        downloadTaskId: "id",
        sourceFilePath: "path",
        title: "",
        trigger: "manual",
        language: undefined,
      };
      expect(S.is(ImportedTranscriptRequest)(request)).toBe(true);
      expect(S.is(ImportedTranscriptRequest)({ ...request, asrTier: "not-a-tier" })).toBe(false);
      for (const result of [
        { sessionImported: 0, historyImported: 0, rolledBack: false },
        { sessionImported: 2, historyImported: 3, rolledBack: false },
        { sessionImported: 2, historyImported: 0, rolledBack: true },
      ])
        expect(S.is(MigrateResult)(result)).toBe(true);
    })
  );
});
