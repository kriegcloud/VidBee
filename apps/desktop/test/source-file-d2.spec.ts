import vm from "node:vm";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EMPTY_PROGRESS } from "@vidbee/task-queue/types";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { Path } from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import { transformSync } from "esbuild";
import { carry, unwrapLegacy } from "../src/main/lib/MediaFiles.driver.js";
import { sourceFilesLayer } from "../src/main/lib/SourceFiles.layer.js";
import { SourceFiles } from "../src/main/lib/SourceFiles.service.js";
import { selectSourceFile } from "../src/main/lib/SourceSelection.model.js";
import type { Task } from "@vidbee/task-queue/Task.model";

const fixture = (id: string, overrides: Partial<Task> = {}): Task => ({
  id,
  kind: "video",
  parentId: null,
  input: { kind: "video", url: "https://fixture.invalid" },
  priority: 0,
  groupKey: "fixture.invalid",
  status: "completed",
  prevStatus: "running",
  statusReason: null,
  enteredStatusAt: 1,
  attempt: 1,
  maxAttempts: 5,
  nextRetryAt: null,
  progress: { ...EMPTY_PROGRESS },
  output: null,
  lastError: null,
  pid: null,
  pidStartedAt: null,
  createdAt: 1,
  updatedAt: 1,
  ...overrides,
});

it.layer(NodeServices.layer)((it) => {
  it.effect(
    "executes source selection from the immutable base with ordered filesystem probes",
    Effect.fnUntraced(function* () {
      const spawner = yield* ChildProcessSpawner;
      const paths = yield* Path;
      const source = yield* spawner.string(
        ChildProcess.make("git", ["show", "1427e7aa:apps/desktop/src/main/lib/source-file.ts"])
      );
      const trace: unknown[] = [];
      const original = Object.assign(new Error("source failure"), { code: "EIO" });
      let failureAt: string | undefined;
      const throwAt = (stage: string) => {
        if (failureAt === stage) throw original;
      };
      const base: { exports: { resolveTaskSourceFile?: (task: Task) => string | null } } = { exports: {} };
      const fs = {
        existsSync: (path: string) => {
          trace.push(["exists", path]);
          throwAt("exists");
          return path !== "/missing";
        },
        statSync: (path: string) => {
          trace.push(["stat", path]);
          throwAt("stat");
          return { size: path === "/empty" ? 0 : 1 };
        },
      };
      const path = {
        extname: (path: string) => {
          trace.push(["extname", path]);
          throwAt("extname");
          return paths.extname(path);
        },
        join: (dir: string, saved: string) => {
          trace.push(["join", dir, saved]);
          throwAt("join");
          return paths.join(dir, saved);
        },
      };
      vm.runInNewContext(transformSync(source, { loader: "ts", format: "cjs" }).code, {
        module: base,
        exports: base.exports,
        require: (id: string) => {
          if (id === "node:fs") return fs;
          if (id === "node:path") return path;
          if (id === "./social-media-file")
            return {
              resolveLegacySocialMediaFile: () => {
                trace.push(["social"]);
                throwAt("social");
                return "/resolved.mp4";
              },
            };
          throw new Error(`Unexpected base dependency: ${id}`);
        },
      });
      const resolve = base.exports.resolveTaskSourceFile;
      if (resolve === undefined) throw new Error("Missing base source resolver");
      const kinds: ReadonlyArray<Task["kind"]> = ["video", "subtitles", "social-media"];
      const host = {
        exists: fs.existsSync,
        size: (path: string) => fs.statSync(path).size,
        extension: path.extname,
        join: path.join,
        social: () => {
          trace.push(["social"]);
          if (failureAt === "social") return Effect.fail(carry("source.social", original));
          return Effect.succeed("/resolved.mp4");
        },
      };
      const services = yield* Layer.build(sourceFilesLayer(host));
      const files = Context.get(services, SourceFiles);
      for (const kind of kinds) {
        for (const filePath of ["", "/missing", "/empty", "/saved.mp4", "/photo.jpg", "/UPPER.MP4"]) {
          for (const outputDirectory of [undefined, "", "/collection"]) {
            for (const fileCount of [undefined, 0, 1, 2]) {
              for (const options of [
                {},
                { downloadPath: "/downloads", savedFileName: "a.mp4" },
                { downloadPath: "/downloads", customDownloadPath: "/custom", savedFileName: "a.mp4" },
                { downloadPath: "/downloads", customDownloadPath: "", savedFileName: "" },
              ]) {
                const task = fixture("source", {
                  kind,
                  input: { kind, url: "https://fixture.invalid", options },
                  output: { filePath, outputDirectory, fileCount, size: 1, durationMs: null, sha256: null },
                });
                trace.length = 0;
                const expected = resolve(task);
                const expectedTrace = [...trace];
                trace.length = 0;
                const actual = yield* selectSourceFile(task, host);
                expect(actual).toEqual(expected);
                expect(trace).toEqual(expectedTrace);
                trace.length = 0;
                const curried = yield* selectSourceFile(host)(task);
                expect(curried).toEqual(expected);
                expect(trace).toEqual(expectedTrace);
                trace.length = 0;
                const service = yield* files.resolve(task);
                expect(service).toEqual(expected);
                expect(trace).toEqual(expectedTrace);
              }
            }
          }
        }
      }
      for (const posts of [0, 1, 2]) {
        for (const videos of [0, 1, 2]) {
          const task = fixture("social", {
            kind: "social-media",
            output: {
              size: 1,
              durationMs: null,
              sha256: null,
              filePath: "/manifest",
              outputDirectory: "/collection",
              collectionSummary: {
                posts,
                videos,
                images: 0,
                downloaded: 0,
                existing: 0,
                failed: 0,
                totalSize: 0,
                reason: "exhausted",
                manifestPath: "/manifest",
                startedAt: 0,
                finishedAt: 0,
              },
            },
          });
          trace.length = 0;
          const expected = resolve(task);
          const expectedTrace = [...trace];
          trace.length = 0;
          const actual = yield* selectSourceFile(task, host);
          expect(actual).toEqual(expected);
          expect(trace).toEqual(expectedTrace);
        }
      }
      for (const stage of ["exists", "stat", "extname", "join", "social"]) {
        failureAt = stage;
        const task = fixture(`failure-${stage}`, {
          kind: stage === "social" ? "social-media" : "video",
          input: {
            kind: "video",
            url: "https://fixture.invalid",
            options: { downloadPath: "/downloads", savedFileName: "video.mp4" },
          },
          output:
            stage === "join"
              ? null
              : {
                  size: 1,
                  durationMs: null,
                  sha256: null,
                  filePath: stage === "social" ? "/manifest" : "/saved.mp4",
                  outputDirectory: stage === "extname" || stage === "social" ? "/collection" : undefined,
                  collectionSummary:
                    stage === "social"
                      ? {
                          posts: 1,
                          videos: 1,
                          images: 0,
                          downloaded: 1,
                          existing: 0,
                          failed: 0,
                          totalSize: 1,
                          reason: "exhausted",
                          manifestPath: "/manifest",
                          startedAt: 0,
                        }
                      : undefined,
                },
        });
        trace.length = 0;
        const expected = yield* Effect.exit(
          Effect.try({ try: () => resolve(task), catch: (error) => carry("base", error) })
        );
        const expectedTrace = [...trace];
        expect(Exit.isFailure(expected)).toBe(true);
        if (Exit.isFailure(expected)) expect(expected.cause.pipe(Cause.squash, unwrapLegacy)).toBe(original);
        for (const operation of [selectSourceFile(task, host), files.resolve(task)]) {
          trace.length = 0;
          const failure = yield* Effect.flip(operation);
          expect(failure.original).toBe(original);
          expect(trace).toEqual(expectedTrace);
        }
      }
    })
  );
  it.effect(
    "interrupts a pending source provider without running later filesystem probes",
    Effect.fnUntraced(function* () {
      const entered = yield* Deferred.make<void>();
      const trace: string[] = [];
      const services = yield* Layer.build(
        sourceFilesLayer({
          exists: () => {
            trace.push("exists");
            return true;
          },
          size: () => {
            trace.push("size");
            return 1;
          },
          extension: () => {
            trace.push("extension");
            return ".mp4";
          },
          join: () => {
            trace.push("join");
            return "/video.mp4";
          },
          social: () =>
            Effect.andThen(Deferred.succeed(entered, undefined), Effect.never).pipe(
              Effect.onInterrupt(() =>
                Effect.sync(() => {
                  trace.push("release");
                })
              )
            ),
        })
      );
      const files = Context.get(services, SourceFiles);
      const task = fixture("interrupted", {
        kind: "social-media",
        output: {
          filePath: "/manifest",
          size: 1,
          durationMs: null,
          sha256: null,
          outputDirectory: "/collection",
          collectionSummary: {
            posts: 1,
            videos: 1,
            images: 0,
            downloaded: 1,
            existing: 0,
            failed: 0,
            totalSize: 1,
            reason: "exhausted",
            manifestPath: "/manifest",
            startedAt: 0,
          },
        },
      });
      const child = yield* Effect.forkChild(files.resolve(task));
      yield* Deferred.await(entered);
      yield* Fiber.interrupt(child);
      const exit = yield* Fiber.await(child);
      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit)) expect(Cause.hasInterrupts(exit.cause)).toBe(true);
      expect(trace).toEqual(["release"]);
    })
  );
});
