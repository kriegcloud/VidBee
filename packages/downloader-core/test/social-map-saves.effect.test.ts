import * as NodePath from "@effect/platform-node/NodePath";
import { expect, it } from "@effect/vitest";
import { sha256 } from "@vidbee/task-queue/util/sha256";
import * as A from "effect/Array";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as S from "effect/Schema";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import { HostFailure } from "../src/Downloader.errors.js";
import { DownloadHost } from "../src/DownloadHost.service.js";
import { DownloadTimingLive } from "../src/DownloadTiming.service.js";
import { SocialMappedProfileSchema } from "../src/ProfilePersistence.model.js";
import { SocialInventoryCodecLive } from "../src/SocialInventoryCodec.service.js";
import { SocialTraversal } from "../src/SocialTraversal.service.js";
import { SocialProfileManager, socialProfileManagerLayer } from "../src/social-profile-manager.js";
import { memoryFiles } from "./fixtures/memory-files.js";
import type { SocialMappedItem } from "../src/ProfilePersistence.model.js";

const url = "https://www.threads.com/@fixture/media";
const Saved = S.fromJsonString(SocialMappedProfileSchema);
const post = (id: number): SocialMappedItem => ({
  id: `${id}`,
  url: `https://www.threads.com/@fixture/post/${id}`,
  author: "fixture",
  images: 1,
  videos: 0,
});
type OnItem = (item: SocialMappedItem) => Effect.Effect<void, HostFailure>;

/** `run` is the traversal: it hands posts to the manager and decides how the map ends. */
const start = Effect.fn("fixture.start")(function* (
  run: (onItem: OnItem, signal: AbortSignal) => Effect.Effect<{ complete: boolean }, HostFailure>
) {
  const files = memoryFiles("/inventory");
  const scope = yield* Scope.make();
  const host = Layer.succeed(DownloadHost, {
    platform: () => "linux",
    homeDirectory: () => "/fixture",
    tempDirectory: () => "/fixture",
    environment: () => ({}),
    setEnvironment: Effect.fn("fixture.setEnvironment")(() => Effect.void),
    makeAbortController: () => new AbortController(),
    uuid: () => "fixture",
  });
  const traversal = Layer.succeed(SocialTraversal, {
    map: Effect.fn("fixture.traversal")((request, onItem) => run(onItem, request.signal)),
  });
  const context = yield* Layer.buildWithScope(
    socialProfileManagerLayer({ storageDir: "/inventory" }).pipe(
      Layer.provide(
        Layer.mergeAll(files.layer, host, traversal, SocialInventoryCodecLive, DownloadTimingLive, NodePath.layer)
      )
    ),
    scope
  );
  const file = `/inventory/${sha256("threads:fixture")}.json`;
  const saved = Effect.suspend(() =>
    S.decodeEffect(Saved)(Option.getOrElse(MutableHashMap.get(files.texts, file), () => ""))
  ).pipe(
    Effect.map((profile) => ({
      ids: A.map(profile.categories.media?.items ?? [], (item) => item.id),
      state: profile.categories.media?.state,
      error: profile.categories.media?.error,
    }))
  );
  return { files, manager: Context.get(context, SocialProfileManager), saved, scope };
});
const shownIds = (manager: typeof SocialProfileManager.Service) =>
  Effect.map(manager.get(url), (profile) => A.map(profile.categories.media?.items ?? [], (item) => item.id));

it.effect("a fast map writes its file once a second and still ends with every post", () =>
  Effect.gen(function* () {
    const h = yield* start((onItem) =>
      Effect.forEach(A.range(1, 200), (id) => onItem(post(id)).pipe(Effect.andThen(TestClock.adjust(10))), {
        concurrency: 1,
        discard: true,
      }).pipe(Effect.as({ complete: true }))
    );
    yield* h.manager.mapAndWait(url, "media");
    const saved = yield* h.saved;
    expect(saved.state).toBe("complete");
    expect(saved.ids).toEqual(A.map(A.range(1, 200), String));
    // The new file, the start of the map, the first post, after one and two seconds, and the end.
    expect(h.files.count.renames).toBe(6);
  })
);

it.effect("posts that come together are saved a second later, also when no further post follows", () =>
  Effect.gen(function* () {
    const h = yield* start((onItem) =>
      Effect.forEach([1, 2, 3], (id) => onItem(post(id)), { concurrency: 1, discard: true }).pipe(
        Effect.andThen(Effect.never)
      )
    );
    yield* h.manager.map(url, "media");
    yield* TestClock.adjust(999);
    const before = yield* h.saved;
    expect(before.ids).toEqual(["1"]);
    yield* TestClock.adjust(1);
    const after = yield* h.saved;
    expect(after).toEqual({ ids: ["1", "2", "3"], state: "mapping", error: undefined });
    const { renames } = h.files.count;
    yield* TestClock.adjust(60_000);
    expect(h.files.count.renames).toBe(renames);
  })
);

for (const end of ["complete", "failure", "stop", "quit"] as const)
  it.effect(`the posts that are only in memory are shown at once and saved on ${end}`, () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<{ complete: boolean }, HostFailure>();
      const h = yield* start((onItem, signal) =>
        Effect.gen(function* () {
          signal.addEventListener("abort", () => Deferred.doneUnsafe(gate, Exit.succeed({ complete: false })));
          for (const id of [1, 2, 3]) yield* onItem(post(id));
          return yield* Deferred.await(gate);
        })
      );
      yield* h.manager.map(url, "media");
      const shown = yield* shownIds(h.manager);
      const listed = yield* h.manager.list;
      expect(shown).toEqual(["1", "2", "3"]);
      expect(listed[0]?.categories.media?.items).toHaveLength(3);
      const during = yield* h.saved;
      expect(during.ids).toEqual(["1"]);

      if (end === "complete") yield* Deferred.succeed(gate, { complete: true });
      if (end === "failure")
        yield* Deferred.fail(gate, HostFailure.make({ operation: "fixture", legacyMessage: "fixture failed" }));
      if (end === "stop") yield* h.manager.stop(url);
      if (end === "quit") yield* Scope.close(h.scope, Exit.void);
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      const after = yield* h.saved;
      expect(after.ids).toEqual(["1", "2", "3"]);
      expect(after.state).toBe({ complete: "complete", failure: "error", stop: "partial", quit: "mapping" }[end]);
      expect(after.error).toBe(end === "failure" ? "fixture failed" : undefined);
    })
  );

it.effect("a flush before the quit saves the rest, and later posts at once", () =>
  Effect.gen(function* () {
    let send: OnItem | undefined;
    const h = yield* start((onItem) =>
      Effect.gen(function* () {
        send = onItem;
        for (const id of [1, 2]) yield* onItem(post(id));
        return yield* Effect.never;
      })
    );
    yield* h.manager.map(url, "media");
    yield* h.manager.flush;
    const flushed = yield* h.saved;
    expect(flushed.ids).toEqual(["1", "2"]);
    if (send === undefined) return yield* Effect.die("the traversal did not start");
    yield* send(post(3));
    const later = yield* h.saved;
    expect(later.ids).toEqual(["1", "2", "3"]);
  })
);

it.effect("jobs of several profiles from the same millisecond are listed in the order of the requests", () =>
  Effect.gen(function* () {
    const h = yield* start(() => Effect.never);
    const owners = ["golf", "alpha", "echo", "bravo", "hotel", "delta", "foxtrot", "charlie"];
    for (const owner of owners) yield* h.manager.map(`https://www.threads.com/@${owner}/media`, "media");
    const jobs = yield* h.manager.jobs;
    expect(A.dedupe(A.map(jobs, (job) => job.enqueuedAt))).toHaveLength(1);
    expect(A.map(jobs, (job) => job.owner)).toEqual(owners);
    yield* Scope.close(h.scope, Exit.void);
  })
);

const community = "https://www.reddit.com/r/fixture";
const submission = (id: string, extra: Partial<SocialMappedItem> = {}): SocialMappedItem => ({
  id,
  url: `https://www.reddit.com/comments/${id}`,
  author: "fixture",
  images: 1,
  videos: 0,
  ...extra,
});
/** Each run hands over its posts and ends as told. */
const redditMaps = Effect.fn("fixture.redditMaps")(function* (
  runs: ReadonlyArray<{ readonly items: ReadonlyArray<SocialMappedItem>; readonly complete: boolean }>
) {
  let index = 0;
  const h = yield* start((onItem) => {
    const run = runs[index++] ?? { items: [], complete: true };
    return Effect.forEach(run.items, onItem, { concurrency: 1, discard: true }).pipe(
      Effect.as({ complete: run.complete })
    );
  });
  const results: SocialMappedItem[][] = [];
  for (const _ of runs) results.push((yield* h.manager.mapAndWait(community, "posts")).categories.posts?.items ?? []);
  return results;
});

it.effect("Reddit media that is posted again stays one item across refreshes", () =>
  Effect.gen(function* () {
    const clip = "https://www.redgifs.com/watch/clip";
    const original = submission("orig");
    const [first, second] = yield* redditMaps([
      { items: [original, original, submission("link1", { externalUrl: clip })], complete: true },
      {
        items: [
          submission("link2", { externalUrl: clip }),
          submission("cross", { externalUrl: original.url }),
          submission("new", { title: "New" }),
          original,
          original,
        ],
        complete: true,
      },
    ]);
    expect(A.map(first ?? [], (item) => [item.id, item.images])).toEqual([
      ["orig", 2],
      ["link1", 1],
    ]);
    expect(A.map(second ?? [], (item) => [item.id, item.images])).toEqual([
      ["orig", 2],
      ["link1", 1],
      ["new", 1],
    ]);
  })
);

it.effect("a map that breaks off inside a gallery keeps the saved counts of that gallery", () =>
  Effect.gen(function* () {
    const [, broken, repaired] = yield* redditMaps([
      { items: [submission("g"), submission("g"), submission("g")], complete: true },
      { items: [submission("g")], complete: false },
      { items: [submission("g"), submission("g")], complete: true },
    ]);
    expect(broken?.[0]?.images).toBe(3);
    // A finished map has counted the whole gallery, so a removed picture shows.
    expect(repaired?.[0]?.images).toBe(2);
  })
);
