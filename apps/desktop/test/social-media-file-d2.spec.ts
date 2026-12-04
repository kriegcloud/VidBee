import vm from "node:vm";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Social from "@vidbee/downloader-core/social-media";
import { Task } from "@vidbee/task-queue/Task.model";
import { EMPTY_PROGRESS } from "@vidbee/task-queue/types";
import DatabaseConstructor from "better-sqlite3";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { FileSystem } from "effect/FileSystem";
import { Path } from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Tracer from "effect/Tracer";
import { transformSync } from "esbuild";
import { carry, unwrapLegacy } from "../src/main/lib/MediaFiles.driver.js";
import { readSocialManifest } from "../src/main/lib/SocialManifest.driver.js";
import { makeSocialMediaSelection } from "../src/main/lib/SocialMediaSelection.model.js";

const warnedErrors = (trace: ReadonlyArray<unknown>): ReadonlyArray<unknown> =>
  A.flatMap(trace, (entry) => (A.isArray(entry) && entry[0] === "warn" ? [entry[2]] : []));

it.layer(NodeServices.layer)((it) => {
  it.effect(
    "compares manifest selection, cache, SQL escaping, asset kinds and failures with the executed base",
    Effect.fnUntraced(function* () {
      const fs = yield* FileSystem;
      const paths = yield* Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const manifest = paths.join(root, "manifest.sqlite");
      const source = yield* (yield* ChildProcessSpawner).string(
        ChildProcess.make("git", ["show", "1427e7aa:apps/desktop/src/main/lib/social-media-file.ts"])
      );
      const trace: unknown[] = [];
      const exists = (path: string) => {
        trace.push(["exists", path]);
        return String(path) !== "/missing.mp4";
      };
      const warn = (message: string, error: unknown) => {
        trace.push(["warn", message, error]);
      };
      const base: {
        exports: {
          resolveLegacySocialMediaFile?: (task: Task) => string | null;
          readPostAssets?: (manifest: string, prefix: string) => ReadonlyArray<Social.SocialAssetFile>;
        };
      } = { exports: {} };
      vm.runInNewContext(
        `${transformSync(source, { loader: "ts", format: "cjs" }).code}\nmodule.exports.readPostAssets = readPostAssets;`,
        {
          module: base,
          exports: base.exports,
          require: (id: string) => {
            if (id === "node:fs") return { existsSync: exists };
            if (id === "@vidbee/downloader-core/social-media") return Social;
            if (id === "better-sqlite3") return DatabaseConstructor;
            if (id === "../logging/ElectronLog.driver") return { electronLog: { warn } };
            throw new Error(`Unexpected base dependency: ${id}`);
          },
        }
      );
      const legacy = base.exports.resolveLegacySocialMediaFile;
      if (legacy === undefined) throw new Error("Missing base social resolver");
      const readBase = base.exports.readPostAssets;
      if (readBase === undefined) throw new Error("Missing base manifest reader");
      const spanNames: string[] = [];
      const tracer = Tracer.make({
        span(options) {
          spanNames.push(options.name);
          return new Tracer.NativeSpan(options);
        },
      });
      const candidate = makeSocialMediaSelection({
        exists,
        warn,
        read: (manifest, prefix) => readSocialManifest(manifest, { prefix, exists }),
      });
      const db = new DatabaseConstructor(manifest);
      db.transaction(() => {
        db.exec("CREATE TABLE assets (id TEXT PRIMARY KEY, path TEXT)");
        const insert = db.prepare("INSERT INTO assets VALUES (?, ?)");
        for (const [id, path] of [
          ["twitter:1:1:alias", "/image.JPG"],
          ["twitter:1:2:audio", "/audio.bin"],
          ["twitter:1:3:video", "/missing.mp4"],
          ["twitter:2:1:alias", "/audio.MP3"],
          ["twitter:2:2:alias", "/video.xyz"],
          ["twitter:3:1:alias", "/video.xyz"],
          ["twitter:4:1:video", null],
          ["twitter:5:1:video", ""],
          ["twitter:escaped_%:1:video", "/literal.mp4"],
          ["twitter:escapedXX:1:video", "/decoy.mp4"],
          ["twitter:slash\\:1:video", "/slash.mp4"],
          ["twitter:slash:1:video", "/decoy-slash.mp4"],
        ])
          insert.run(id, path);
        insert.run("twitter:8:1:video", Buffer.from("/missing.mp4"));
        insert.run("twitter:8:2:video", "/valid.mp4");
        insert.run("twitter:9:1:video", Buffer.from("/saved-video.mp4"));
      })();
      db.close();
      for (const prefix of ["twitter:escaped_%:", "twitter:slash\\:", "twitter:absent:"]) {
        trace.length = 0;
        const expected = readBase(manifest, prefix);
        const expectedTrace = [...trace];
        trace.length = 0;
        const actual = yield* readSocialManifest(manifest, { prefix, exists });
        expect(actual).toEqual(expected);
        expect(trace).toEqual(expectedTrace);
      }
      const statuses: ReadonlyArray<Task["status"]> = ["completed", "running"];
      for (const id of ["1", "2", "3", "4", "5", "6", "7", "8", "9"]) {
        for (const status of statuses) {
          const selectedManifest = id === "7" ? paths.join(root, "absent.sqlite") : manifest;
          const task = Task.make({
            id: `${id}-${status}`,
            kind: "social-media",
            parentId: null,
            input: { kind: "social-media", url: `https://x.com/i/web/status/${id}` },
            priority: 0,
            groupKey: "x.com",
            status,
            prevStatus: null,
            statusReason: null,
            enteredStatusAt: 1,
            attempt: 1,
            maxAttempts: 5,
            nextRetryAt: null,
            progress: { ...EMPTY_PROGRESS },
            lastError: null,
            pid: null,
            pidStartedAt: null,
            createdAt: 1,
            updatedAt: 1,
            output: {
              filePath: selectedManifest,
              size: 1,
              durationMs: null,
              sha256: null,
              collectionSummary: {
                posts: 1,
                videos: 1,
                images: 0,
                downloaded: 1,
                existing: 0,
                failed: 0,
                totalSize: 1,
                reason: "exhausted",
                manifestPath: selectedManifest,
                startedAt: 0,
              },
            },
          });
          for (let repeat = 0; repeat < 2; repeat += 1) {
            trace.length = 0;
            const expected = legacy(task);
            const expectedTrace = [...trace];
            trace.length = 0;
            const actual = yield* candidate(task).pipe(Effect.provideService(Tracer.Tracer, tracer));
            expect(spanNames).toEqual([]);
            expect(actual).toEqual(expected);
            expect(trace).toEqual(expectedTrace);
          }
        }
      }
    }),
    30_000
  );
  it.effect(
    "compares readonly acquisition, receiver binding, cleanup and failure precedence with base finally",
    Effect.fnUntraced(function* () {
      const source = yield* (yield* ChildProcessSpawner).string(
        ChildProcess.make("git", ["show", "1427e7aa:apps/desktop/src/main/lib/social-media-file.ts"])
      );
      const code = transformSync(source, { loader: "ts", format: "cjs" }).code;
      const original = Object.assign(new Error("read failed"), { code: "EIO" });
      const closing = Object.assign(new Error("close failed"), { code: "ECLOSE" });
      for (const mode of [
        "ok",
        "open",
        "prepare",
        "query",
        "probe",
        "close",
        "query-close",
        "probe-close",
        "exists",
        "warn",
      ]) {
        const trace: unknown[] = [];
        const exists = (path: string) => {
          trace.push(["exists", path]);
          if ((mode === "probe" || mode === "probe-close") && path === "/video.mp4") throw original;
          if (mode === "exists" && path === "/manifest") throw original;
          return true;
        };
        const warn = (message: string, error: unknown) => {
          trace.push(["warn", message, error]);
          if (mode === "warn") throw closing;
        };
        const open = (path: string, options: { readonly: true; fileMustExist: true }) => {
          trace.push(["open", path, options]);
          if (mode === "open") throw original;
          const db = {
            prepare(sql: string) {
              expect(this).toBe(db);
              trace.push(["prepare", sql]);
              if (mode === "prepare") throw original;
              const statement = {
                all(prefix: string) {
                  expect(this).toBe(statement);
                  trace.push(["all", prefix]);
                  if (mode === "query" || mode === "query-close" || mode === "warn") throw original;
                  return [{ id: "twitter:1:1:video", path: "/video.mp4" }];
                },
              };
              return statement;
            },
            close() {
              expect(this).toBe(db);
              trace.push(["close"]);
              if (mode === "close" || mode === "query-close" || mode === "probe-close") throw closing;
            },
          };
          return db;
        };
        const base: { exports: { resolveLegacySocialMediaFile?: (task: Task) => string | null } } = { exports: {} };
        vm.runInNewContext(code, {
          module: base,
          exports: base.exports,
          require: (id: string) => {
            if (id === "node:fs") return { existsSync: exists };
            if (id === "@vidbee/downloader-core/social-media") return Social;
            if (id === "better-sqlite3")
              return function Database(path: string, options: { readonly: true; fileMustExist: true }) {
                return open(path, options);
              };
            if (id === "../logging/ElectronLog.driver") return { electronLog: { warn } };
            throw new Error(`Unexpected base dependency: ${id}`);
          },
        });
        const legacy = base.exports.resolveLegacySocialMediaFile;
        if (legacy === undefined) throw new Error("Missing base social resolver");
        const task = Task.make({
          id: mode,
          kind: "social-media",
          parentId: null,
          input: { kind: "social-media", url: "https://x.com/i/web/status/1" },
          priority: 0,
          groupKey: "x.com",
          status: "completed",
          prevStatus: null,
          statusReason: null,
          enteredStatusAt: 1,
          attempt: 1,
          maxAttempts: 5,
          nextRetryAt: null,
          progress: { ...EMPTY_PROGRESS },
          lastError: null,
          pid: null,
          pidStartedAt: null,
          createdAt: 1,
          updatedAt: 1,
          output: {
            filePath: "/manifest",
            size: 1,
            durationMs: null,
            sha256: null,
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
        const candidate = makeSocialMediaSelection({
          exists,
          warn,
          read: (manifest, prefix) => readSocialManifest(manifest, { prefix, exists, open }),
        });
        for (let repeat = 0; repeat < 2; repeat += 1) {
          trace.length = 0;
          const expected = yield* Effect.exit(
            Effect.try({ try: () => legacy(task), catch: (error) => carry("base", error) })
          );
          const expectedTrace = [...trace];
          trace.length = 0;
          const actual = yield* Effect.exit(candidate(task));
          expect(actual._tag).toBe(expected._tag);
          if (Exit.isSuccess(expected)) {
            expect(actual).toEqual(expected);
          } else {
            expect(Exit.isFailure(actual)).toBe(true);
            if (Exit.isFailure(actual))
              expect(unwrapLegacy(Cause.squash(actual.cause))).toBe(expected.cause.pipe(Cause.squash, unwrapLegacy));
          }
          expect(trace).toEqual(expectedTrace);
          // Structural equality cannot tell a forwarded error from a clone of it.
          const warned = warnedErrors(trace);
          const expectedWarned = warnedErrors(expectedTrace);
          expect(warned.length).toBe(expectedWarned.length);
          for (const [index, error] of warned.entries()) {
            expect(error).toBe(expectedWarned[index]);
            expect(error === original || error === closing).toBe(true);
          }
          // A failed read warns once; the cached second lookup stays silent.
          if (mode === "query") {
            expect(warned.length).toBe(repeat === 0 ? 1 : 0);
            if (repeat === 0) expect(warned[0]).toBe(original);
          }
        }
      }
    })
  );
  it.effect(
    "releases an acquired manifest exactly once when interruption arrives from synchronous host callbacks",
    Effect.fnUntraced(function* () {
      for (const point of ["open", "query", "probe", "close"]) {
        const trace: string[] = [];
        const program = Effect.withFiber((fiber) => {
          const observe = (stage: string) => {
            trace.push(stage);
            if (stage === point) fiber.interruptUnsafe();
          };
          return readSocialManifest("/manifest", {
            prefix: "twitter:1:",
            open: () => {
              observe("open");
              return {
                prepare: () => ({
                  all: () => {
                    observe("query");
                    return [{ id: "twitter:1:video", path: "/video.mp4" }];
                  },
                }),
                close: () => observe("close"),
              };
            },
            exists: () => {
              observe("probe");
              return true;
            },
          });
        });
        const child = yield* Effect.forkChild(program);
        const exit = yield* Fiber.await(child);
        expect(Exit.isFailure(exit)).toBe(true);
        if (Exit.isFailure(exit)) expect(Cause.hasInterrupts(exit.cause)).toBe(true);
        expect(trace[0]).toBe("open");
        expect(trace[trace.length - 1]).toBe("close");
        expect(A.filter(trace, (entry) => entry === "close")).toHaveLength(1);
      }
      const trace: string[] = [];
      const child = yield* Effect.forkChild(
        Effect.andThen(
          Effect.interrupt,
          readSocialManifest("/manifest", {
            prefix: "twitter:1:",
            exists: () => true,
            open: () => {
              trace.push("open");
              return {
                prepare: () => ({ all: () => [] }),
                close: () => {
                  trace.push("close");
                },
              };
            },
          })
        )
      );
      yield* Fiber.await(child);
      expect(trace).toEqual([]);
    })
  );
});
