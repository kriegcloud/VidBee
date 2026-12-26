import * as NodePath from "@effect/platform-node/NodePath";
import { expect, layer } from "@effect/vitest";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { DownloadHost } from "../src/DownloadHost.service.js";
import { DownloadProcess } from "../src/DownloadProcess.service.js";
import { DownloadTimingLive } from "../src/DownloadTiming.service.js";
import { InstagramProfileInspector, instagramProfileInspectorLayer } from "../src/instagram-profile.js";
import { InstagramInventoryJson } from "../src/ProfilePersistence.model.js";
import { memoryFiles } from "./fixtures/memory-files.js";
import type { InstagramProfileInspectorOptions } from "../src/instagram-profile.js";

const PROFILES = 30;
const idOf = (index: number) => `instagram_${Str.padStart(64, "0")(index.toString(16))}`;
const itemUrl = "https://www.instagram.com/p/one/";
type Finished = ReturnType<NonNullable<InstagramProfileInspectorOptions["completedDownloads"]>>;
const fixture = (expiresAt: number, finished: Finished = []) => {
  const files = memoryFiles("/inventory");
  let missingChecks = 0;
  let history = finished;
  const seed = Effect.forEach(
    A.range(1, PROFILES),
    Effect.fnUntraced(function* (index) {
      const username = `fixture${Str.padStart(2, "0")(String(index))}`;
      const text = yield* S.encodeEffect(InstagramInventoryJson)({
        inspectionId: idOf(index),
        expiresAt,
        complete: true,
        profile: { username, profileUrl: `https://www.instagram.com/${username}/` },
        categories: [
          {
            category: "posts",
            state: "ready",
            sourceCount: 1,
            assetCount: 1,
            items: [{ id: "one", url: itemUrl, assetCount: 1 }],
          },
        ],
        totalSourceCount: 1,
        totalAssetCount: index,
      });
      MutableHashMap.set(files.texts, `/inventory/${idOf(index)}.json`, text);
    }),
    { concurrency: 1, discard: true }
  );
  const host = Layer.succeed(DownloadHost, {
    platform: () => "linux",
    homeDirectory: () => "/fixture",
    tempDirectory: () => "/fixture",
    environment: () => ({}),
    setEnvironment: Effect.fn("fixture.setEnvironment")(() => Effect.void),
    makeAbortController: () => new AbortController(),
    uuid: () => "fixture",
  });
  const process = Layer.succeed(DownloadProcess, {
    start: Effect.fn("fixture.start")(() => Effect.die("listing starts no process")),
  });
  const inspectorLayer = instagramProfileInspectorLayer({
    clock: () => 1000,
    storageDir: "/inventory",
    resolveBinaryPath: () => "fixture",
    completedDownloads: () => history,
    missingDownload: () => {
      missingChecks += 1;
      return false;
    },
  }).pipe(Layer.provide(Layer.mergeAll(files.layer, host, process, DownloadTimingLive, NodePath.layer)));
  const setHistory = (next: Finished): void => {
    history = next;
  };
  return { files, layer: inspectorLayer, missingChecks: () => missingChecks, seed, setHistory };
};

{
  const h = fixture(1001);
  layer(h.layer)((it) => {
    it.effect("listing reads each saved profile once, checks no media and writes nothing", () =>
      Effect.gen(function* () {
        yield* h.seed;
        const inspector = yield* InstagramProfileInspector;
        const first = yield* inspector.list;
        const again = yield* inspector.list;
        expect(first).toHaveLength(PROFILES);
        expect(first[0]).toEqual({
          inspectionId: idOf(1),
          profile: { username: "fixture01", profileUrl: "https://www.instagram.com/fixture01/" },
          totalSourceCount: 1,
          totalAssetCount: 1,
          mapping: undefined,
        });
        expect(again).toEqual(first);
        expect(h.files.count).toEqual({ reads: PROFILES, renames: 0 });
        expect(h.missingChecks()).toBe(0);
        // Listing kept only the summaries: reading a profile takes its file.
        const entry = yield* inspector.get(idOf(1));
        expect(entry?.inspection.categories[0]?.items?.[0]?.downloaded).toBeUndefined();
        expect(h.files.count).toEqual({ reads: PROFILES + 1, renames: 0 });
      })
    );
  });
}
{
  const done: Finished = [{ url: itemUrl, category: "posts", assetCount: 1 }];
  const h = fixture(1001);
  layer(h.layer)((it) => {
    it.effect("a listed download keeps its mark after the history is cleared, and is written once", () =>
      Effect.gen(function* () {
        yield* h.seed;
        const inspector = yield* InstagramProfileInspector;
        const opened = yield* inspector.get(idOf(1));
        expect(opened?.inspection.categories[0]?.items?.[0]?.downloaded).toBeUndefined();
        yield* inspector.list;
        expect(h.files.count).toEqual({ reads: PROFILES, renames: 0 });

        h.setHistory(done);
        const first = yield* inspector.list;
        expect(first).toHaveLength(PROFILES);
        // The open profile is marked in memory; the others are read again. Each is written once.
        expect(h.files.count).toEqual({ reads: 2 * PROFILES - 1, renames: PROFILES });
        yield* inspector.list;
        expect(h.files.count).toEqual({ reads: 2 * PROFILES - 1, renames: PROFILES });

        h.setHistory([]);
        yield* inspector.list;
        for (const index of [1, 2]) {
          const entry = yield* inspector.get(idOf(index));
          expect(entry?.inspection.categories[0]?.items?.[0]?.downloaded).toBe(true);
        }
        expect(h.files.count).toEqual({ reads: 2 * PROFILES, renames: PROFILES });
      })
    );
  });
}
{
  const h = fixture(1001, [{ url: itemUrl, category: "posts", assetCount: 1 }]);
  layer(h.layer)((it) => {
    it.effect("the first list marks the downloads that are already finished", () =>
      Effect.gen(function* () {
        yield* h.seed;
        const inspector = yield* InstagramProfileInspector;
        yield* inspector.list;
        yield* inspector.list;
        expect(h.files.count).toEqual({ reads: PROFILES, renames: PROFILES });
        h.setHistory([]);
        const entry = yield* inspector.get(idOf(3));
        expect(entry?.inspection.categories[0]?.items?.[0]?.downloaded).toBe(true);
      })
    );
  });
}
{
  const h = fixture(1000);
  layer(h.layer)((it) => {
    it.effect("a profile that expires now is not listed, on the first read or later", () =>
      Effect.gen(function* () {
        yield* h.seed;
        const inspector = yield* InstagramProfileInspector;
        const first = yield* inspector.list;
        const again = yield* inspector.list;
        expect(first).toEqual([]);
        expect(again).toEqual([]);
      })
    );
  });
}
{
  const h = fixture(1001);
  layer(h.layer)((it) => {
    it.effect("an unreadable saved profile still fails the list", () =>
      Effect.gen(function* () {
        yield* h.seed;
        MutableHashMap.set(h.files.texts, `/inventory/${idOf(7)}.json`, "{");
        const inspector = yield* InstagramProfileInspector;
        const failure = yield* Effect.flip(inspector.list);
        expect(failure.legacyMessage).toContain("could not be read");
      })
    );
  });
}
