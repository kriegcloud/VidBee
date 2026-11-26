import vm from "node:vm";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import { Path } from "effect/Path";
import * as P from "effect/Predicate";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as S from "effect/Schema";
import * as Tracer from "effect/Tracer";
import { transformSync } from "esbuild";
import { makeJsonSyntax } from "../src/main/lib/JsonSyntax.driver.js";
import { MainFailure } from "../src/main/lib/MainFailure.errors.js";
import { carry } from "../src/main/lib/MediaFiles.driver.js";
import { videoLibraryLayer } from "../src/main/lib/VideoLibrary.layer.js";
import { VideoLibrary } from "../src/main/lib/VideoLibrary.service.js";
import type { VideoSkillDocument } from "../src/main/lib/VideoLibrary.service.js";
import type { VideoManifestObservation } from "../src/main/lib/VideoLibraryPublication.program.js";

interface Scenario {
  readonly corruptOnRepeat?: string;
  readonly document?: Partial<VideoSkillDocument>;
  readonly failures?: ReadonlyArray<readonly [string, number]>;
  readonly files?: Readonly<Record<string, string>>;
  readonly invalidRoot?: boolean;
  readonly links?: ReadonlyArray<string>;
  readonly name: string;
  readonly repeat?: boolean;
  readonly timestamp?: unknown;
}

it.layer(NodeServices.layer)((it) => {
  it.effect(
    "compares immutable publication bytes, ordered I/O and failure identity through the library Layer",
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
      const nativeManifestSource = yield* (yield* ChildProcessSpawner).string(
        ChildProcess.make("cat", ["apps/desktop/src/main/lib/legacy/JsonSyntaxHost.entry.ts"])
      );
      const nativeManifestModule: {
        exports: { parseNativeVideoManifest: (text: string) => VideoManifestObservation };
      } = {
        exports: {
          parseNativeVideoManifest: () => {
            throw new Error("Missing native manifest operations");
          },
        },
      };
      vm.runInNewContext(
        transformSync(nativeManifestSource, {
          loader: "ts",
          format: "cjs",
          tsconfigRaw: { compilerOptions: { alwaysStrict: true } },
        }).code,
        { module: nativeManifestModule, exports: nativeManifestModule.exports, TypeError }
      );
      const json = S.fromJsonString(S.Unknown);
      const encode = (value: unknown) => S.encodeUnknownEffect(json)(value);
      const document: VideoSkillDocument = {
        skill: "overview",
        text: "  # Summary\n\n```mermaid\ngraph TD; A-->B\n```  ",
        title: 'Video "title"\nnext',
        model: "model",
        sourceUrl: "https://example.test/video",
        runId: "run/1",
        createdAt: 1800000000000,
      };
      const manifestPath = "/fixture/.vidbee-ai-results.json";
      const markdownPath = "/fixture/overview.md";
      const original = Object.assign(new Error("filesystem failure"), { code: "EIO" });
      const secondary = Object.assign(new Error("cleanup failure"), { code: "EBUSY" });
      const syntaxError = new SyntaxError("manifest syntax failure");
      const dates: { readonly Date: DateConstructor; readonly isoDate: (timestamp: number) => string } =
        vm.runInNewContext("({Date, isoDate: (timestamp) => new Date(timestamp).toISOString()})");
      const digest = (text: string) => `digest:${text}`;
      const weakOwnership: Scenario[] = [];
      for (const previous of [null, false, true, 0, 7, "", "old", [], [1], {}]) {
        weakOwnership.push({
          name: `weak previous ownership ${weakOwnership.length}`,
          files: {
            [markdownPath]: "external",
            [manifestPath]: yield* encode({ "overview.md": previous }),
          },
        });
      }
      for (const field of ["createdAt", "hash"]) {
        for (const value of [null, false, true, 0, 7, "", "1800000000001", [], [1800000000001], {}]) {
          weakOwnership.push({
            name: `weak ownership ${field} ${weakOwnership.length}`,
            files: {
              [markdownPath]: "external",
              [manifestPath]: yield* encode({ "overview.md": { [field]: value } }),
            },
          });
        }
      }
      const scenarios: ReadonlyArray<Scenario> = [
        ...weakOwnership,
        { name: "fresh" },
        { name: "repeat", repeat: true },
        { name: "blank", document: { text: " \n\t " } },
        { name: "unsafe", document: { skill: "!? " } },
        { name: "sanitized", document: { skill: "---a / b---", runId: "../run /1" } },
        { name: "omitted", document: { model: undefined, sourceUrl: undefined } },
        { name: "empty metadata", document: { model: "", sourceUrl: "", title: "" } },
        { name: "manifest symlink", files: { [manifestPath]: "{}" }, links: [manifestPath] },
        { name: "invalid json", files: { [manifestPath]: "malformed" } },
        { name: "destination symlink", files: { [markdownPath]: "external" }, links: [markdownPath] },
        { name: "edited", files: { [markdownPath]: "external" } },
        { name: "edited repeat", files: { [markdownPath]: "external" }, repeat: true },
        {
          name: "revision collision",
          files: { [markdownPath]: "external", "/fixture/overview.generated-run-1.md": "other" },
        },
        {
          name: "revision symlink",
          files: { [markdownPath]: "external", "/fixture/overview.generated-run-1.md": "other" },
          links: ["/fixture/overview.generated-run-1.md"],
        },
        {
          name: "owned",
          files: {
            [markdownPath]: "old",
            [manifestPath]: yield* encode({
              "overview.md": { hash: digest("old"), createdAt: 1 },
              extra: { keep: "yes" },
            }),
          },
        },
        {
          name: "newer",
          files: { [manifestPath]: yield* encode({ "overview.md": { hash: "hash", createdAt: 1800000000001 } }) },
        },
        {
          name: "equal time",
          files: { [manifestPath]: yield* encode({ "overview.md": { hash: "hash", createdAt: 1800000000000 } }) },
        },
        { name: "empty array manifest", files: { [manifestPath]: "[]" } },
        { name: "array manifest", files: { [manifestPath]: '[1,null,{"extra":true}]' } },
        {
          name: "partial newer ownership",
          files: { [manifestPath]: yield* encode({ "overview.md": { createdAt: 1800000000001 } }) },
        },
        {
          name: "string timestamp",
          files: { [manifestPath]: yield* encode({ "overview.md": { createdAt: "1800000000001" } }) },
        },
        { name: "unknown ownership", files: { [manifestPath]: yield* encode({ "overview.md": false }) } },
        {
          name: "infinite stored timestamp",
          files: { [manifestPath]: yield* encode({ "overview.md": { createdAt: "Infinity" } }) },
        },
        {
          name: "null stored timestamp",
          files: { [manifestPath]: yield* encode({ "overview.md": { createdAt: null } }) },
          document: { createdAt: -1 },
        },
        {
          name: "boolean stored timestamp",
          files: { [manifestPath]: yield* encode({ "overview.md": { createdAt: true } }) },
          document: { createdAt: 0 },
        },
        { name: "retained null generation", timestamp: null },
        { name: "retained true generation", timestamp: true },
        { name: "retained false generation", timestamp: false },
        { name: "retained ISO generation", timestamp: "2027-01-15T08:00:00Z" },
        { name: "retained empty generation", timestamp: "" },
        { name: "out-of-range finite timestamp", document: { createdAt: 1e100 } },
        { name: "fractional timestamp", document: { createdAt: 1800000000000.5 } },
        { name: "null manifest", files: { [manifestPath]: "null" }, invalidRoot: true },
        { name: "false manifest", files: { [manifestPath]: "false" }, invalidRoot: true },
        { name: "number manifest", files: { [manifestPath]: "7" }, invalidRoot: true },
        { name: "string manifest", files: { [manifestPath]: '"text"' }, invalidRoot: true },
        { name: "scalar idempotent", repeat: true, corruptOnRepeat: "false" },
        { name: "string idempotent", repeat: true, corruptOnRepeat: '"text"' },
        { name: "earlier epoch", document: { createdAt: -1 } },
        ...A.map(
          ["exists", "uuid", "write", "rename", "digest"],
          (stage) => ({ name: `${stage} first failure`, failures: [[stage, 1]] }) satisfies Scenario
        ),
        { name: "manifest lstat failure", files: { [manifestPath]: "{}" }, failures: [["lstat", 1]] },
        { name: "manifest read failure", files: { [manifestPath]: "{}" }, failures: [["read", 1]] },
        { name: "answer read failure", files: { [markdownPath]: "old" }, failures: [["read", 1]] },
        { name: "answer cleanup probe failure", failures: [["exists", 3]] },
        { name: "manifest write failure", failures: [["write", 2]] },
        { name: "manifest rename failure", failures: [["rename", 2]] },
        {
          name: "answer cleanup failure",
          failures: [
            ["rename", 1],
            ["unlink", 1],
          ],
        },
        {
          name: "manifest cleanup failure",
          failures: [
            ["rename", 2],
            ["unlink", 1],
          ],
        },
      ];
      for (const scenario of scenarios) {
        const fixture = () => {
          const trace: unknown[] = [];
          const files: Record<string, string> = { ...scenario.files };
          const counts: Record<string, number> = {};
          let sequence = 0;
          const step = (name: string, ...args: unknown[]) => {
            trace.push([name, ...args]);
            counts[name] = (counts[name] ?? 0) + 1;
            const failure = A.findFirstIndex(
              scenario.failures ?? [],
              ([stage, nth]) => name === stage && counts[name] === nth
            );
            if (failure._tag === "Some") throw failure.value === 0 ? original : secondary;
          };
          const fs = {
            existsSync: (file: string) => {
              step("exists", file);
              return file in files;
            },
            lstatSync: (file: string) => {
              step("lstat", file);
              return { isFile: () => !(scenario.links ?? []).includes(file) };
            },
            readFileSync: (file: string, encoding: string) => {
              step("read", file, encoding);
              return files[file] ?? "";
            },
            writeFileSync: (file: string, text: string, options: unknown) => {
              step("write", file, text, options);
              files[file] = text;
            },
            renameSync: (from: string, to: string) => {
              step("rename", from, to);
              files[to] = files[from] ?? "";
              delete files[from];
            },
            unlinkSync: (file: string) => {
              step("unlink", file);
              delete files[file];
            },
          };
          const uuid = () => {
            step("uuid");
            return `uuid-${++sequence}`;
          };
          const hash = (text: string) => {
            step("digest", text);
            return digest(text);
          };
          return { fs, files, trace, uuid, hash };
        };
        const before = fixture();
        const base: {
          exports: { writeVideoSkillDocument?: (media: string, document: VideoSkillDocument) => string | null };
        } = { exports: {} };
        vm.runInNewContext(
          transformSync(source, {
            loader: "ts",
            format: "cjs",
            tsconfigRaw: { compilerOptions: { alwaysStrict: true } },
          }).code,
          {
            module: base,
            exports: base.exports,
            Error,
            TypeError,
            Date: dates.Date,
            JSON: {
              parse: (text: string) => {
                if (text === "malformed") throw syntaxError;
                return S.decodeResult(json)(text).pipe((result) => {
                  if (result._tag === "Failure") throw result.failure;
                  return result.success;
                });
              },
              stringify: vm.runInNewContext("JSON.stringify"),
            },
            require: (id: string) => {
              if (id === "node:fs") return before.fs;
              if (id === "node:path") return paths;
              if (id === "node:crypto")
                return {
                  randomUUID: before.uuid,
                  createHash: () => ({ update: (text: string) => ({ digest: () => before.hash(text) }) }),
                };
              throw new Error(`Unexpected base dependency: ${id}`);
            },
          }
        );
        const runBase = base.exports.writeVideoSkillDocument;
        if (runBase === undefined) throw new Error("Missing immutable publication export");
        const input = { ...document, ...scenario.document };
        if ("timestamp" in scenario) {
          Object.defineProperty(input, "createdAt", { value: scenario.timestamp, enumerable: true });
        }
        const after = fixture();
        const syntax = makeJsonSyntax((text) => {
          if (text === "malformed") throw syntaxError;
          const parsed = S.decodeResult(json)(text);
          if (parsed._tag === "Failure") throw parsed.failure;
          return parsed.success;
        });
        const layer = videoLibraryLayer({
          grouping: {
            paths,
            exists: after.fs.existsSync,
            isDirectory: () => true,
            isFile: (file) => after.fs.lstatSync(file).isFile(),
            link: () => {
              throw new Error("Unexpected grouping");
            },
            mkdir: () => {
              throw new Error("Unexpected grouping");
            },
            names: () => [],
            refused: (message) => carry("library.refused", new Error(message)),
            rmdir: after.fs.unlinkSync,
            unlink: after.fs.unlinkSync,
          },
          publication: {
            paths,
            exists: after.fs.existsSync,
            isFile: (file) => after.fs.lstatSync(file).isFile(),
            read: (file) => after.fs.readFileSync(file, "utf8"),
            write: (file, text) => after.fs.writeFileSync(file, text, { encoding: "utf8", flag: "wx" }),
            rename: after.fs.renameSync,
            unlink: after.fs.unlinkSync,
            uuid: after.uuid,
            isoDate: dates.isoDate,
            digest: after.hash,
            parse: (text) =>
              syntax.parse(text).pipe(
                Effect.mapBoth({
                  onFailure: (failure) => carry("parse", failure.defect),
                  onSuccess: () => nativeManifestModule.exports.parseNativeVideoManifest(text),
                })
              ),
            refused: (message) => carry("library.refused", new Error(message)),
          },
        });
        const services = yield* layer.pipe(Layer.build, Effect.scoped);
        const library = Context.get(services, VideoLibrary);
        for (let iteration = 0; iteration < (scenario.repeat === true ? 2 : 1); iteration++) {
          const expected = yield* Effect.try({
            try: () => runBase("/fixture/video.mp4", input),
            catch: (error) => carry("base", error),
          }).pipe(Effect.exit);
          const actual = yield* library
            .writeSkillDocument("/fixture/video.mp4", input)
            .pipe(Effect.provideService(Tracer.Tracer, tracer), Effect.exit);
          expect(spanNames).toEqual([]);
          expect(after.trace, scenario.name).toEqual(before.trace);
          expect(after.files, scenario.name).toEqual(before.files);
          expect(actual._tag, scenario.name).toBe(expected._tag);
          if (Exit.isSuccess(expected) && Exit.isSuccess(actual))
            expect(actual.value, scenario.name).toBe(expected.value);
          if (Exit.isFailure(expected) && Exit.isFailure(actual)) {
            const oldFailure = Cause.squash(expected.cause);
            const newFailure = Cause.squash(actual.cause);
            if (!S.is(MainFailure)(oldFailure) || !S.is(MainFailure)(newFailure))
              throw new Error("Missing failure carrier");
            if (scenario.invalidRoot === true) {
              expect(oldFailure.original, scenario.name).toHaveProperty("name", "TypeError");
              expect(newFailure.original, scenario.name).toHaveProperty("name", "TypeError");
              expect(newFailure.original, scenario.name).toHaveProperty(
                "message",
                P.isObject(oldFailure.original) ? Reflect.get(oldFailure.original, "message") : undefined
              );
            } else {
              expect(newFailure.original, scenario.name).toEqual(oldFailure.original);
            }
            if (
              oldFailure.original === original ||
              oldFailure.original === secondary ||
              oldFailure.original === syntaxError
            )
              expect(newFailure.original, scenario.name).toBe(oldFailure.original);
          }
          if (iteration === 0 && scenario.corruptOnRepeat !== undefined) {
            before.files[manifestPath] = scenario.corruptOnRepeat;
            after.files[manifestPath] = scenario.corruptOnRepeat;
          }
        }
      }
    })
  );
});
