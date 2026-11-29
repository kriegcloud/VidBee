import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { DifferentialKit, differentialKitLayer, GitModules, gitModulesLayer } from "../src/index.js";
import type { InputVector } from "../src/index.js";

const root = new URL("../../../", import.meta.url).pathname;
const entry = "apps/desktop/src/renderer/src/lib/transcript-playlist.ts";
const scratch = new URL("../../../.cache/differential-kit-tests/", import.meta.url).pathname;
const paths = [
  entry,
  "apps/desktop/src/renderer/src/lib/TranscriptPlaylist.model.ts",
  "packages/schema/package.json",
  "packages/schema/src",
] as const;

const parserExport = (module: unknown) => {
  if (!Predicate.hasProperty(module, "parsePlaybackPlaylist") || typeof module.parsePlaybackPlaylist !== "function") {
    throw new Error("Missing transcript playlist parser");
  }
  return module.parsePlaybackPlaylist;
};

const parser = (module: unknown) => {
  const fn = parserExport(module);
  return (raw: string): unknown => Reflect.apply(fn, undefined, [raw]);
};

const playlistInputs = [
  ["a", null, "b"],
  ["a", 3, "b"],
  ["a", false, "b"],
  [" a ", null, 3, false, true, {}, ["nested"], "", "  ", "b", "a", ...A.makeBy(130, (index) => `id-${index}`)],
] as const;

const encodeRows = S.encodeEffect(S.Json.pipe(S.fromJsonString));

it.layer(Layer.merge(differentialKitLayer, gitModulesLayer({ root, scratch, paths })))((it) => {
  it.effect(
    "matches the R3 base parser on its four persisted playlist rows and kills the drop-invalid-tail plant",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      const git = yield* GitModules;
      const { base, head, commit } = yield* git.loadPair({ revision: "f28d553c", entry });
      expect(commit).toMatch(/^f28d553c/);
      const baseline = parser(base);
      const candidate = parser(head);
      const rows = yield* Effect.forEach(
        playlistInputs,
        Effect.fnUntraced(function* (cells, index) {
          const raw = yield* encodeRows(cells);
          const vector = {
            id: `persisted-${index}`,
            input: raw,
            tag: "production-reachable",
            reason: "The desktop parses this persisted JSON directly.",
          } satisfies InputVector;
          const left = yield* kit.observe({ invoke: () => baseline(raw) });
          const right = yield* kit.observe({ invoke: () => candidate(raw) });
          return { vector, base: left, head: right };
        }),
        { concurrency: 1 }
      );
      expect(kit.compare(rows)).toEqual({ differences: [], productionReachable: 0, exoticOnly: 0 });
      const first = A.headNonEmpty(rows);
      const dropped = yield* kit.observe({ invoke: () => ["a"] });
      expect(kit.compare([{ ...first, head: dropped }]).differences).toMatchObject([{ field: "value" }]);
    })
  );

  it.effect(
    "evaluates a fresh module instance on both sides and for every pair",
    Effect.fnUntraced(function* () {
      const git = yield* GitModules;
      const first = yield* git.loadPair({ revision: "7826f34a", entry });
      const second = yield* git.loadPair({ revision: first.commit, entry });
      expect(first.base).not.toBe(first.head);
      expect(parserExport(first.base)).not.toBe(parserExport(first.head));
      expect(parserExport(first.base)).not.toBe(parserExport(second.base));
      expect(parserExport(first.head)).not.toBe(parserExport(second.head));
      expect(parser(second.base)('["base","head"]')).toEqual(["base", "head"]);
    })
  );
});

it.layer(NodeServices.layer)((it) => {
  it.effect(
    "materializes each resolved commit once and releases its disk snapshots on scope close",
    Effect.fnUntraced(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      yield* fs.makeDirectory(scratch, { recursive: true });
      const cache = yield* fs.makeTempDirectoryScoped({ directory: scratch, prefix: "cache-test-" });
      const exercise = Effect.gen(function* () {
        const context = yield* Layer.build(gitModulesLayer({ root, scratch: cache, paths }));
        const git = Context.get(context, GitModules);
        const first = yield* git.loadPair({ revision: "f28d553c", entry });
        yield* git.loadPair({ revision: first.commit, entry });
        const second = yield* git.loadPair({ revision: "7826f34a", entry });
        const [scope] = yield* fs.readDirectory(cache);
        expect(scope).toBeDefined();
        if (scope === undefined) return;
        const snapshots = yield* fs.readDirectory(path.join(cache, scope));
        expect(snapshots).toHaveLength(2);
        expect(A.some(snapshots, Str.startsWith(first.commit))).toBe(true);
        expect(A.some(snapshots, Str.startsWith(second.commit))).toBe(true);
      });
      yield* Effect.scoped(exercise);
      const remaining = yield* fs.readDirectory(cache);
      expect(remaining).toEqual([]);
    })
  );
});

it.layer(gitModulesLayer({ root, scratch, paths: [entry, paths[1]] }))((it) => {
  it.effect(
    "rejects a historical graph that would otherwise resolve a workspace package from head",
    Effect.fnUntraced(function* () {
      const git = yield* GitModules;
      const exit = yield* Effect.exit(git.loadPair({ revision: "7826f34a", entry }));
      expect(Exit.isFailure(exit)).toBe(true);
      expect(Exit.isFailure(exit) && exit.cause.toString()).toContain("Git graph has an undeclared source path");
    })
  );
});

it.layer(
  gitModulesLayer({
    root,
    scratch,
    paths: [entry],
    options: {
      plugins: [
        {
          name: "dynamic-workspace-plant",
          setup: (build) => {
            build.onLoad({ filter: /transcript-playlist\.ts$/ }, () => ({
              contents: 'const id = ["@vidbee/schema", "LiteralKit"].join("/"); module.exports = require(id);',
              loader: "js",
            }));
          },
        },
      ],
    },
  })
)((it) => {
  it.effect(
    "rejects a runtime workspace require that bypasses the historical bundle",
    Effect.fnUntraced(function* () {
      const git = yield* GitModules;
      const exit = yield* Effect.exit(git.loadPair({ revision: "f28d553c", entry }));
      expect(Exit.isFailure(exit)).toBe(true);
      expect(Exit.isFailure(exit) && exit.cause.toString()).toContain("Dynamic workspace require must be bundled");
    })
  );
});
