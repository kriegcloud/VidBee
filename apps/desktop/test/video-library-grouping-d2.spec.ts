import vm from "node:vm";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { Path } from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import * as Tracer from "effect/Tracer";
import { transformSync } from "esbuild";
import { MainFailure } from "../src/main/lib/MainFailure.errors.js";
import { carry } from "../src/main/lib/MediaFiles.driver.js";
import { groupLibraryVideo } from "../src/main/lib/VideoLibraryGrouping.program.js";
import { observeBaseGrouping } from "./VideoGroupingOracle.driver.js";

interface Scenario {
  readonly failures?: ReadonlyArray<readonly [string, number]>;
  readonly mode?: "grouped" | "directory" | "collision" | "source-link" | "companion-link" | "empty";
}

it.layer(NodeServices.layer)((it) => {
  it.effect(
    "executes immutable grouping and compares every probe, link, relocation and compensation",
    Effect.fnUntraced(function* () {
      const spanNames: string[] = [];
      const tracer = Tracer.make({
        span(options) {
          spanNames.push(options.name);
          return new Tracer.NativeSpan(options);
        },
      });
      const paths = yield* Path;
      const source = yield* (yield* ChildProcessSpawner).string(
        ChildProcess.make("git", ["show", "1427e7aa:apps/desktop/src/main/lib/video-library-files.ts"])
      );
      const original = Object.assign(new Error("original filesystem failure"), { code: "EIO" });
      const secondary = Object.assign(new Error("compensation failure"), { code: "EBUSY" });
      const scenarios: ReadonlyArray<Scenario> = [
        {},
        { mode: "grouped" },
        { mode: "directory" },
        { mode: "collision" },
        { mode: "source-link" },
        { mode: "companion-link" },
        { mode: "empty" },
        ...A.map(
          ["lstat", "exists", "readdir", "mkdir", "link", "relocate", "unlink"],
          (stage) => ({ failures: [[stage, 1]] }) satisfies Scenario
        ),
        { failures: [["link", 2]] },
        { failures: [["link", 3]] },
        { failures: [["relocate", 2]] },
        { failures: [["relocate", 3]] },
        { failures: [["unlink", 2]] },
        { failures: [["unlink", 3]] },
        {
          failures: [
            ["unlink", 3],
            ["link", 4],
          ],
        },
        {
          failures: [
            ["unlink", 3],
            ["relocate", 4],
          ],
        },
        {
          failures: [
            ["relocate", 2],
            ["unlink", 1],
          ],
        },
        {
          failures: [
            ["link", 2],
            ["rmdir", 1],
          ],
        },
        { mode: "directory", failures: [["relocate", 2]] },
      ];
      for (const scenario of scenarios) {
        const fixture = () => {
          const trace: unknown[] = [];
          const counts: Record<string, number> = {};
          const files: Record<string, string> = {
            "/fixture/video.mp4": "media",
            "/fixture/video.en.vtt": "caption",
            "/fixture/video.jpg": "poster",
            "/fixture/videoOther.vtt": "unrelated",
            "/fixture/video.mp4.part": "partial",
          };
          const directories: Record<string, boolean> = {};
          if (scenario.mode === "directory") directories["/fixture/video"] = true;
          if (scenario.mode === "collision") files["/fixture/video/video.mp4"] = "collision";
          if (scenario.mode === "grouped") files["/fixture/video/video.mp4"] = "media";
          const step = (name: string, ...args: unknown[]) => {
            trace.push([name, ...args]);
            counts[name] = (counts[name] ?? 0) + 1;
            const index = A.findFirstIndex(
              scenario.failures ?? [],
              ([stage, nth]) => stage === name && nth === counts[name]
            );
            if (index._tag === "Some") throw index.value === 0 ? original : secondary;
          };
          const fs = {
            lstatSync: (path: string) => {
              step("lstat", path);
              return {
                isFile: () =>
                  path in files &&
                  !(scenario.mode === "source-link" && Str.endsWith(".mp4")(path)) &&
                  !(scenario.mode === "companion-link" && Str.endsWith(".vtt")(path)),
                isDirectory: () => directories[path] === true,
              };
            },
            existsSync: (path: string) => {
              step("exists", path);
              return path in files || directories[path] === true;
            },
            readdirSync: (path: string) => {
              step("readdir", path);
              return scenario.mode === "empty"
                ? []
                : ["video.mp4", "video.en.vtt", "video.jpg", "videoOther.vtt", "video.mp4.part"];
            },
            mkdirSync: (path: string, options: unknown) => {
              step("mkdir", path, options);
              directories[path] = true;
            },
            linkSync: (from: string, to: string) => {
              step("link", from, to);
              files[to] = files[from] ?? "missing";
            },
            unlinkSync: (path: string) => {
              step("unlink", path);
              delete files[path];
            },
            rmdirSync: (path: string) => {
              step("rmdir", path);
              delete directories[path];
            },
          };
          const relocate = (from: string, to: string) => {
            step("relocate", from, to);
          };
          return { fs, relocate, files, directories, trace };
        };
        const base: {
          exports: {
            groupVideoFiles?: (
              source: string,
              relocate: (from: string, to: string) => Promise<void>
            ) => Promise<string>;
          };
        } = { exports: {} };
        const before = fixture();
        vm.runInNewContext(transformSync(source, { loader: "ts", format: "cjs" }).code, {
          module: base,
          exports: base.exports,
          Error,
          require: (id: string) => {
            if (id === "node:fs") return before.fs;
            if (id === "node:path") return paths;
            if (id === "node:crypto") return {};
            throw new Error(`Unexpected base dependency: ${id}`);
          },
        });
        const runBase = base.exports.groupVideoFiles;
        if (runBase === undefined) throw new Error("Missing immutable grouping export");
        const sourcePath = scenario.mode === "grouped" ? "/fixture/video/video.mp4" : "/fixture/video.mp4";
        const expected = yield* observeBaseGrouping(() =>
          runBase(sourcePath, (from, to) => Promise.resolve(before.relocate(from, to)))
        ).pipe(Effect.exit);
        const after = fixture();
        const actual = yield* groupLibraryVideo(
          {
            paths,
            isFile: (path) => after.fs.lstatSync(path).isFile(),
            isDirectory: (path) => after.fs.lstatSync(path).isDirectory(),
            exists: after.fs.existsSync,
            names: after.fs.readdirSync,
            mkdir: (path) => after.fs.mkdirSync(path, { recursive: true }),
            link: after.fs.linkSync,
            unlink: after.fs.unlinkSync,
            rmdir: after.fs.rmdirSync,
            refused: (message) => carry("library.refused", new Error(message)),
          },
          sourcePath,
          (from, to) => Effect.try({ try: () => after.relocate(from, to), catch: (error) => carry("relocate", error) })
        ).pipe(Effect.provideService(Tracer.Tracer, tracer), Effect.exit);
        expect(spanNames).toEqual([]);
        expect(after.trace).toEqual(before.trace);
        expect(after.files).toEqual(before.files);
        expect(after.directories).toEqual(before.directories);
        expect(actual._tag).toBe(expected._tag);
        if (Exit.isSuccess(expected) && Exit.isSuccess(actual)) expect(actual.value).toBe(expected.value);
        if (Exit.isFailure(expected) && Exit.isFailure(actual)) {
          const expectedError = Cause.squash(expected.cause);
          const actualError = Cause.squash(actual.cause);
          if (!S.is(MainFailure)(expectedError) || !S.is(MainFailure)(actualError))
            throw new Error("Missing MainFailure carrier");
          expect(actualError.original).toEqual(expectedError.original);
          if (expectedError.original === original || expectedError.original === secondary) {
            expect(actualError.original).toBe(expectedError.original);
          }
        }
      }
    })
  );

  it.effect(
    "compensates an interrupted relocation before releasing its fiber",
    Effect.fnUntraced(function* () {
      const paths = yield* Path;
      const entered = yield* Deferred.make<void>();
      const trace: unknown[] = [];
      const files: Record<string, boolean> = { "/fixture/video.mp4": true, "/fixture/video.vtt": true };
      const work = groupLibraryVideo(
        {
          paths,
          isFile: () => true,
          isDirectory: () => false,
          exists: (path) => files[path] === true,
          names: () => ["video.mp4", "video.vtt"],
          mkdir: (path) => {
            files[path] = true;
          },
          link: (from, to) => {
            trace.push(["link", from, to]);
            files[to] = true;
          },
          unlink: (path) => {
            trace.push(["unlink", path]);
            delete files[path];
          },
          rmdir: (path) => {
            trace.push(["rmdir", path]);
            delete files[path];
          },
          refused: (message) => carry("library.refused", new Error(message)),
        },
        "/fixture/video.mp4",
        (from, to) =>
          Effect.sync(() => {
            trace.push(["relocate", from, to]);
          }).pipe(
            Effect.andThen(
              Str.endsWith(".vtt")(from)
                ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never))
                : Effect.void
            )
          )
      );
      const fiber = yield* Effect.forkChild(work);
      yield* Deferred.await(entered);
      yield* Fiber.interrupt(fiber);
      const exit = yield* Fiber.await(fiber);
      expect(Exit.isFailure(exit)).toBe(true);
      expect(files).toEqual({ "/fixture/video.mp4": true, "/fixture/video.vtt": true });
      expect(trace).toEqual([
        ["link", "/fixture/video.mp4", "/fixture/video/video.mp4"],
        ["link", "/fixture/video.vtt", "/fixture/video/video.vtt"],
        ["relocate", "/fixture/video.mp4", "/fixture/video/video.mp4"],
        ["relocate", "/fixture/video.vtt", "/fixture/video/video.vtt"],
        ["relocate", "/fixture/video/video.mp4", "/fixture/video.mp4"],
        ["unlink", "/fixture/video/video.mp4"],
        ["unlink", "/fixture/video/video.vtt"],
        ["rmdir", "/fixture/video"],
      ]);
    })
  );
});
