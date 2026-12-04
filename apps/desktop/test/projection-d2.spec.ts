import vm from "node:vm";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { cookieSourcesFromArgs } from "@vidbee/downloader-core/yt-dlp-args";
import * as QueueProjection from "@vidbee/task-queue/projection";
import { TaskKind } from "@vidbee/task-queue/Task.model";
import * as QueueTypes from "@vidbee/task-queue/types";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { Path } from "effect/Path";
import * as P from "effect/Predicate";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as R from "effect/Record";
import * as Tracer from "effect/Tracer";
import { transformSync } from "esbuild";
import { downloadProjectionLayer } from "../src/main/lib/DownloadProjection.layer.js";
import { projectHistory } from "../src/main/lib/DownloadProjection.program.js";
import { DownloadProjection } from "../src/main/lib/DownloadProjection.service.js";
import { carry } from "../src/main/lib/MediaFiles.driver.js";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { MainFailure } from "../src/main/lib/MainFailure.errors.js";

interface Base {
  readonly projectProgressForRenderer: (task: Task) => unknown;
  readonly projectTaskForRenderer: (task: Task) => unknown;
  readonly projectTaskForRendererHistory: (task: Task) => unknown;
  readonly readTaskCreation: (task: Task) => unknown;
}

const task = (overrides: Partial<Task> = {}): Task => ({
  id: "task",
  kind: "video",
  parentId: null,
  input: { kind: "video", url: "https://fixture.invalid/video" },
  priority: 0,
  groupKey: "fixture.invalid",
  status: "completed",
  prevStatus: "running",
  statusReason: null,
  enteredStatusAt: 1,
  attempt: 1,
  maxAttempts: 5,
  nextRetryAt: null,
  progress: { ...QueueTypes.EMPTY_PROGRESS },
  output: null,
  lastError: null,
  pid: null,
  pidStartedAt: null,
  createdAt: 1,
  updatedAt: 2,
  ...overrides,
});

const ordered = (value: unknown): unknown => {
  if (A.isArray(value)) {
    const items: unknown[] = [];
    for (const item of value) items.push(ordered(item));
    return ["array", items];
  }
  if (P.isObject(value)) return ["object", A.map(R.toEntries(value), ([key, item]) => [key, ordered(item)])];
  return ["value", value];
};

it.effect(
  "projects the captured cancelled Automation task with an own undefined URL",
  Effect.fnUntraced(function* () {
    // Synthetic capture of the cancelled slow Automation case, with its URL removed as in the review probe.
    const selectedFormat = { format_id: "captured", metadata: { retained: true } };
    const spanNames: string[] = [];
    const tracer = Tracer.make({
      span(options) {
        spanNames.push(options.name);
        return new Tracer.NativeSpan(options);
      },
    });
    const captured = task({
      id: "slow-automation-cancel",
      status: "cancelled",
      prevStatus: "running",
      statusReason: "user",
      attempt: 1,
      maxAttempts: 1,
      input: {
        kind: "video",
        url: "http://127.0.0.1/slow-automation-cancel.mp4",
        title: "slow-automation-cancel.mp4",
        options: { type: "video", startedAt: 2, selectedFormat },
      },
      progress: { percent: 0, bytesDownloaded: 1029, bytesTotal: 35471, speedBps: 20122, etaMs: 1000, ticks: 1 },
    });
    const host = { basename: (file: string) => file, social: () => Effect.succeed(null) };
    expect(Reflect.deleteProperty(captured.input, "url")).toBe(true);
    for (const inputHasUrl of [false, true]) {
      if (inputHasUrl) Object.assign(captured.input, { url: undefined });
      const history = yield* projectHistory(captured, host).pipe(Effect.withTracer(tracer));
      expect(history?.status).toBe("cancelled");
      expect(history?.url).toBeUndefined();
      expect(history?.selectedFormat).toBe(selectedFormat);
      expect(history === null ? [] : A.take(Reflect.ownKeys(history), 6)).toEqual([
        "collectionSummary",
        "sourceMediaKind",
        "configuredCookieSources",
        "id",
        "url",
        "title",
      ]);
    }

    expect(spanNames).toStrictEqual([]);

    Object.assign(captured, { id: null });
    const failure = yield* Effect.flip(projectHistory(captured, host));
    expect(failure.operation).toBe("projection.history");
    expect(failure.legacyMessage).toContain('["id"]');
  })
);

it.effect(
  "projects empty Automation URL and kind without changing their values",
  Effect.fnUntraced(function* () {
    const captured = task({ status: "cancelled" });
    Object.assign(captured, { kind: "" });
    Object.assign(captured.input, { kind: "", url: "" });
    const history = yield* projectHistory(captured, {
      basename: (file) => file,
      social: () => Effect.succeed(null),
    });
    expect(history?.url).toBe("");
    expect(history?.title).toBe("");
    expect(history?.taskKind).toBe("");
  })
);

it.layer(NodeServices.layer)((it) => {
  it.effect(
    "compares the full immutable projector through its Layer with ordered field presence and original failures",
    Effect.fnUntraced(function* () {
      const spawner = yield* ChildProcessSpawner;
      const paths = yield* Path;
      // Shared package helpers execute their real algorithms. Require byte identity
      // with the base rather than substituting fixtures or mock projection results.
      yield* spawner.string(
        ChildProcess.make("git", [
          "diff",
          "--exit-code",
          "1427e7aa",
          "--",
          "packages/task-queue/src/projection/index.ts",
          "packages/task-queue/src/types.ts",
          "packages/downloader-core/src/yt-dlp-args.ts",
        ])
      );
      const source = yield* spawner.string(
        ChildProcess.make("git", ["show", "1427e7aa:apps/desktop/src/main/lib/projection.ts"])
      );
      const trace: unknown[] = [];
      const original = new Error("projection host failure");
      const prototypeKey = "__proto__";
      let failAt = "";
      let social: string | null = "/fixture/social.mp4";
      const basename = (path: string) => {
        trace.push(["basename", path]);
        if (failAt === "basename") throw original;
        return paths.basename(path);
      };
      const resolveSocial = (row: Task) => {
        trace.push(["social", row.id]);
        if (failAt === "social") throw original;
        return social;
      };
      const missing = () => {
        throw new Error("Missing immutable projection export");
      };
      const module: { exports: Base } = {
        exports: {
          readTaskCreation: missing,
          projectTaskForRenderer: missing,
          projectTaskForRendererHistory: missing,
          projectProgressForRenderer: missing,
        },
      };
      vm.runInNewContext(transformSync(source, { loader: "ts", format: "cjs" }).code, {
        module,
        exports: module.exports,
        require: (id: string) => {
          if (id === "node:path") return { basename };
          if (id === "@vidbee/task-queue-legacy") return QueueProjection;
          if (id === "@vidbee/downloader-core/yt-dlp-args") return { cookieSourcesFromArgs };
          if (id === "./social-media-file") return { resolveLegacySocialMediaFile: resolveSocial };
          throw new Error(`Unexpected immutable projection dependency: ${id}`);
        },
      });
      const context = yield* Layer.build(
        downloadProjectionLayer({
          basename,
          social: (row) =>
            Effect.try({ try: () => resolveSocial(row), catch: (error) => carry("projection.social", error) }),
        })
      );
      const service = Context.get(context, DownloadProjection);
      const compare = Effect.fnUntraced(function* (row: Task) {
        const pairs: ReadonlyArray<
          readonly [(task: Task) => unknown, (task: Task) => Effect.Effect<unknown, MainFailure>]
        > = [
          [module.exports.readTaskCreation, service.readCreation],
          [module.exports.projectTaskForRenderer, service.projectActive],
          [module.exports.projectTaskForRendererHistory, service.projectHistory],
          [module.exports.projectProgressForRenderer, service.projectProgress],
        ];
        for (const pair of pairs) {
          const [base, native] = pair;
          if (base === undefined || native === undefined) throw new Error("Incomplete projection pair");
          trace.length = 0;
          const expected = yield* Effect.exit(
            Effect.try({ try: () => base(row), catch: (error) => carry("base", error) })
          );
          const expectedTrace = [...trace];
          trace.length = 0;
          const actual = yield* Effect.exit(native(row));
          expect(trace).toStrictEqual(expectedTrace);
          expect(Exit.isSuccess(actual)).toBe(Exit.isSuccess(expected));
          if (Exit.isSuccess(expected) && Exit.isSuccess(actual)) {
            expect(ordered(actual.value)).toStrictEqual(ordered(expected.value));
            if (P.isObject(actual.value) && P.hasProperty(actual.value, "selectedFormat")) {
              expect(actual.value.selectedFormat).toBe(row.input.options?.selectedFormat);
            }
          } else if (Exit.isFailure(expected) && Exit.isFailure(actual)) {
            const baseError = Cause.findError(expected.cause);
            const nativeError = Cause.findError(actual.cause);
            expect(baseError._tag).toBe("Success");
            expect(nativeError._tag).toBe("Success");
            if (baseError._tag === "Success" && nativeError._tag === "Success") {
              if (baseError.success.original === original) expect(nativeError.success.original).toBe(original);
              else {
                const expectedError = baseError.success.original;
                const actualError = nativeError.success.original;
                expect(actualError).toBeInstanceOf(Error);
                if (P.isObject(expectedError) && P.isObject(actualError)) {
                  for (const field of ["name", "message"]) {
                    expect(Reflect.get(actualError, field)).toBe(Reflect.get(expectedError, field));
                  }
                }
              }
            }
          }
        }
      });
      // NaN cannot be written as a JSON number. The historical projector
      // receives it directly at the native boundary, where both fields retain it.
      const nonfinite = task({ status: "cancelled" });
      Object.assign(nonfinite.input, { url: Number.NaN });
      const baseHistory = module.exports.projectTaskForRendererHistory(nonfinite);
      const nativeHistory = yield* service.projectHistory(nonfinite);
      expect(ordered(nativeHistory)).toStrictEqual(ordered(baseHistory));
      expect(nativeHistory?.url).toBeNaN();
      expect(nativeHistory?.title).toBeNaN();
      const fields = [
        "title",
        "thumbnail",
        "description",
        "channel",
        "uploader",
        "viewCount",
        "duration",
        "tags",
        "selectedFormat",
        "resolvedFormatId",
        "subtitleStatus",
        "subtitleLanguages",
        "cookieSources",
        "playlistTitle",
        "playlistSize",
        "mediaKind",
        "batchId",
        "batchKind",
        "batchTitle",
        "batchCategory",
        "batchOrder",
        "batchSourceCount",
        "batchAssetCount",
        "outputDirectory",
        "fileCount",
        "downloadedCount",
        "skippedCount",
        "failedCount",
        "totalSize",
        "sourceMediaKind",
        "collectionSummary",
        "ytDlpCommand",
        "origin",
        "agentConversation",
        "startedAt",
        "completedAt",
      ];
      for (const field of fields) {
        for (const value of [undefined, null, false, 0, "", Number.NaN, "value"]) {
          const row = task();
          Object.assign(row.input, { [field]: value, options: { [field]: value } });
          row.output = Object.assign(
            { filePath: "/fixture/output.mp4", size: 10, durationMs: 1250, sha256: null },
            { [field]: value }
          );
          yield* compare(row);
        }
      }
      // These persisted input slots are consumed directly rather than through
      // options. Keep successful weak observations and exact I/O order on both
      // active and history surfaces, including empty and nonfinite values.
      for (const field of ["subscriptionId", "playlistId", "playlistIndex"]) {
        for (const value of [undefined, null, false, true, 0, 42, "", "value", Number.NaN]) {
          const row = task();
          Object.assign(row.input, { [field]: value });
          yield* compare(row);
        }
      }
      for (const kind of TaskKind.literals) {
        for (const type of [undefined, "audio", "video"]) {
          yield* compare(task({ kind, input: { kind, url: "url", options: { type } } }));
        }
      }
      // Progress arithmetic intentionally observes coercible values. Its
      // renderer percent retains NaN rather than rejecting the entire task.
      for (const field of ["percent", "bytesDownloaded", "bytesTotal", "speedBps", "etaMs"]) {
        for (const value of [
          undefined,
          null,
          false,
          true,
          0,
          -1,
          1.5,
          "",
          "42",
          Number.NaN,
          Number.POSITIVE_INFINITY,
        ]) {
          const row = task();
          Object.assign(row.progress, { [field]: value });
          yield* compare(row);
        }
      }
      for (const status of [
        "queued",
        "running",
        "processing",
        "paused",
        "retry-scheduled",
        "failed",
        "cancelled",
        "completed",
      ] satisfies ReadonlyArray<Task["status"]>) {
        for (const parentId of [null, "parent"])
          yield* compare(task({ status, parentId, statusReason: "reason", nextRetryAt: 7 }));
      }
      yield* compare(task({ kind: "audio", input: { kind: "audio", url: "audio" } }));
      yield* compare(
        task({
          status: "running",
          progress: { percent: 25, bytesDownloaded: 1024, bytesTotal: 4096, speedBps: 128, etaMs: 3000, ticks: 2 },
          input: {
            kind: "video",
            url: "url",
            subscriptionId: "subscription",
            rawArgs: ["--cookies", "/cookies"],
            options: {
              settings: { cookiesPath: "/ignored" },
              selectedFormat: { format_id: "x", retained: Number.NaN },
            },
          },
        })
      );
      yield* compare(
        task({
          input: { kind: "video", url: "url", subscriptionId: "subscription", options: { savedFileName: "" } },
          output: {
            filePath: "/output.mp4",
            size: 10,
            durationMs: 3000,
            sha256: null,
            cookieSources: [],
            subtitleLanguages: ["en"],
            subtitleStatus: "downloaded",
          },
        })
      );
      for (const options of [
        { origin: "agent", agentConversation: { downloadId: "d", threadId: "t", promptId: "p", extra: true } },
        { origin: "agent", agentConversation: { downloadId: "", threadId: "t", promptId: "p" } },
        { origin: "subscription" },
        { origin: "manual" },
        { origin: "unknown" },
        { settings: {} },
        { settings: { browserForCookies: "firefox:profile", cookiesPath: "/cookies", configPath: "/config" } },
        {
          settings: {
            browserForCookies: "none",
            cookiesPath: "/cookies",
            cookieSource: { type: "extension", marker: null },
          },
        },
        { settings: { cookiesPath: "/cookies", cookieSource: "retained" } },
        { settings: { cookiesPath: "/cookies", cookieSource: { [prototypeKey]: { retained: true }, type: "file" } } },
        { settings: { cookiesPath: "/cookies", cookieSource: false } },
      ])
        yield* compare(task({ input: { kind: "video", url: "url", options } }));
      for (const field of ["cookiesPath", "browserForCookies", "configPath"]) {
        for (const value of [42, true, false, 0, null, "", "none", [], ["firefox"], {}, { path: "cookie" }]) {
          yield* compare(task({ input: { kind: "video", url: "url", options: { settings: { [field]: value } } } }));
        }
      }
      for (const value of [null, "", "/fixture/fallback.mp4"]) {
        social = value;
        yield* compare(task());
      }
      social = "/fixture/fallback.mp4";
      for (const stage of ["social", "basename"]) {
        failAt = stage;
        yield* compare(task());
      }
    })
  );
  it.effect(
    "interrupts the acquired social lookup before path publication",
    Effect.fnUntraced(function* () {
      const entered = yield* Deferred.make<void>();
      const trace: string[] = [];
      const context = yield* Layer.build(
        downloadProjectionLayer({
          basename: (path) => {
            trace.push("basename");
            return path;
          },
          social: Effect.fnUntraced(
            function* () {
              trace.push("acquire");
              yield* Deferred.succeed(entered, undefined);
              return yield* Effect.never;
            },
            Effect.ensuring(
              Effect.sync(() => {
                trace.push("release");
              })
            )
          ),
        })
      );
      const service = Context.get(context, DownloadProjection);
      const fiber = yield* service.projectActive(task()).pipe(Effect.forkChild);
      yield* Deferred.await(entered);
      yield* Fiber.interrupt(fiber);
      const exit = yield* Fiber.await(fiber);
      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit)) expect(Cause.hasInterrupts(exit.cause)).toBe(true);
      expect(trace).toStrictEqual(["acquire", "release"]);
    })
  );
});
