import { assert, describe, it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { constant, flow } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as R from "effect/Record";
import * as Ref from "effect/Ref";
import * as Str from "effect/String";
import { layer } from "../src/main/lib/LocalVideos.layer.js";
import { LocalVideos, LocalVideosHost } from "../src/main/lib/LocalVideos.service.js";
import { DesktopOperationError } from "../src/shared/DesktopOperation.errors.js";
import type { LocalVideoEntry } from "../src/main/lib/LocalVideos.service.js";
import type { LocalVideo, LocalVideoRevision, LocalVideoSource } from "../src/shared/LocalVideos.model.js";

type Host = LocalVideosHost["Service"];

const file = (name: string): LocalVideoEntry => ({ kind: "file", name });
const directory = (name: string): LocalVideoEntry => ({ kind: "directory", name });

/** The entries of one folder, made from the full paths of all files. */
const childrenOf = (files: ReadonlyArray<string>, folder: string) => {
  const prefix = folder === "/" ? folder : `${folder}/`;
  const entries = A.map(A.filter(files, Str.startsWith(prefix)), (path) => {
    const [name = "", ...deeper] = Str.split(Str.slice(prefix.length)(path), "/");
    return deeper.length === 0 ? file(name) : directory(name);
  });
  return A.dedupeWith(entries, (left, right) => left.name === right.name);
};

const broken = (message: string) => Effect.fail(DesktopOperationError.make({ message, operation: "Test" }));

/** Files by path with their size and time. `more` replaces parts of the disk for one test. */
const start = (files: Readonly<Record<string, readonly [size: number, mtimeMs: number]>>, more: Partial<Host> = {}) =>
  Layer.succeed(LocalVideosHost, {
    denied: constant(Effect.succeed(false)),
    library: Effect.succeed(constant(null)),
    poster: constant(Effect.succeed(null)),
    probe: constant(Effect.succeed(plain)),
    readDirectory: flow((path: string) => childrenOf(R.keys(files), path), Effect.succeed),
    stat: flow((path: string) => {
      const found = files[path];
      return found === undefined ? null : { kind: "file" as const, mtimeMs: found[1], size: found[0] };
    }, Effect.succeed),
    trash: constant(Effect.void),
    ...more,
  }).pipe(
    Layer.merge(Path.layer),
    (disk) => Layer.provide(layer, disk),
    Layer.build,
    Effect.map(Context.get(LocalVideos))
  );

/** Runs the effect and compares its answer. */
const gives = <X, E, Q>(effect: Effect.Effect<X, E, Q>, expected: X) =>
  Effect.map(effect, (actual) => assert.deepStrictEqual(actual, expected));

const folder = (path: string, recursive = true): LocalVideoSource => ({ _tag: "Folder", path, recursive });
const pathsOf = (videos: ReadonlyArray<LocalVideo>) => A.map(videos, (video) => video.path);
const revision = (path: string, size = 10, mtimeMs = 1): LocalVideoRevision => ({ mtimeMs, path, size });

/** Counts how many of these effects run at once. */
const gauge = Effect.map(Ref.make({ most: 0, now: 0 }), (state) => ({
  most: Effect.map(Ref.get(state), ({ most }) => most),
  watch: <X, E>(effect: Effect.Effect<X, E>) =>
    Effect.acquireUseRelease(
      Ref.update(state, ({ most, now }) => ({ most: Math.max(most, now + 1), now: now + 1 })),
      () => effect,
      () => Ref.update(state, ({ most, now }) => ({ most, now: now - 1 }))
    ),
}));

/** Lets every fiber that can go on do so. */
const settle = Effect.repeat(Effect.yieldNow, { times: 50 });

// What ffprobe printed for small clips.
const plain = `{"streams":[
  {"codec_name":"h264","codec_type":"video","width":64,"height":48,"sample_aspect_ratio":"1:1","duration":"1.000000",
   "disposition":{"attached_pic":0},"tags":{}},
  {"codec_name":"aac","codec_type":"audio","duration":"1.000000","disposition":{"attached_pic":0},"tags":{}}],
  "format":{"duration":"1.024000"}}`;
const sideways = `{"streams":[{"codec_name":"h264","codec_type":"video","width":64,"height":48,
  "sample_aspect_ratio":"4:3","duration":"1.000000","side_data_list":[{},{"rotation":-90}]}],"format":{}}`;
const oldSideways = `{"streams":[{"codec_name":"mpeg4","codec_type":"video","width":64,"height":48,
  "duration":"N/A","tags":{"rotate":"270"}}],"format":{"duration":"2.5"}}`;
const upsideDown = `{"streams":[{"codec_name":"h264","codec_type":"video","width":64,"height":48,
  "sample_aspect_ratio":"0:1","side_data_list":[{"rotation":180}]}],"format":{}}`;
const covered = `{"streams":[
  {"codec_name":"mjpeg","codec_type":"video","width":600,"height":600,"disposition":{"attached_pic":1}},
  {"codec_name":"vp9","codec_type":"video","width":64,"height":48,"disposition":{"attached_pic":0}}],
  "format":{"duration":"1"}}`;
const coverOnly = `{"streams":[{"codec_name":"aac","codec_type":"audio","duration":"1.000000"},
  {"codec_name":"mjpeg","codec_type":"video","width":600,"height":600,"disposition":{"attached_pic":1}}],
  "format":{"duration":"1.000000"}}`;

describe("LocalVideos.list", () => {
  it.effect("finds the videos of a folder and its subfolders, newest first", () =>
    Effect.gen(function* () {
      const videos = yield* start({
        "/v/old.mp4": [5, 1],
        "/v/b.WebM": [7, 3],
        "/v/a.mov": [6, 3],
        "/v/notes.txt": [5, 9],
        "/v/song.mp3": [5, 9],
        "/v/.hidden.mp4": [5, 9],
        "/v/.cache/inner.mp4": [5, 9],
        "/v/trip/day 1/new.mkv": [8, 4],
      });
      const list = yield* videos.list(folder("/v"));
      assert.deepStrictEqual(pathsOf(list.videos), ["/v/trip/day 1/new.mkv", "/v/a.mov", "/v/b.WebM", "/v/old.mp4"]);
      assert.deepStrictEqual(list.videos[0], {
        folder: "trip/day 1",
        library: null,
        mtimeMs: 4,
        name: "new.mkv",
        path: "/v/trip/day 1/new.mkv",
        size: 8,
      });
      assert.strictEqual(list.name, "v");
      assert.strictEqual(list.folders, 2);
      assert.strictEqual(list.unreadable, 0);
      assert.isFalse(list.truncated);

      const flat = yield* videos.list(folder("/v", false));
      assert.deepStrictEqual(pathsOf(flat.videos), ["/v/a.mov", "/v/b.WebM", "/v/old.mp4"]);
      assert.strictEqual(flat.folders, 1);
      assert.isFalse(flat.truncated);
    })
  );

  it.effect("names the root by its path", () =>
    Effect.gen(function* () {
      const videos = yield* start({ "/clip.mp4": [5, 1] });
      const list = yield* videos.list(folder("/", false));
      assert.strictEqual(list.name, "/");
      assert.deepStrictEqual(pathsOf(list.videos), ["/clip.mp4"]);
    })
  );

  it.effect("leaves out links to folders, empty files and files that went away", () =>
    Effect.gen(function* () {
      const videos = yield* start(
        { "/v/good.mp4": [5, 1], "/v/unfinished.mp4": [0, 2] },
        {
          readDirectory: () =>
            Effect.succeed([
              file("good.mp4"),
              file("unfinished.mp4"),
              file("vanished.mp4"),
              { kind: "other", name: "up" },
              { kind: "other", name: "link.mp4" },
              directory(".git"),
            ]),
        }
      );
      const list = yield* videos.list(folder("/v"));
      assert.deepStrictEqual(pathsOf(list.videos), ["/v/good.mp4"]);
      assert.isFalse(list.truncated);
    })
  );

  it.effect("counts the linked folders and the videos of other kinds that it leaves out", () =>
    Effect.gen(function* () {
      const names = [
        "clip.mp4",
        "00001.MTS",
        "a.FLV",
        "b.m2ts",
        "tape.vob",
        ".hidden.flv",
        "types.mts",
        "main.ts",
        "a.srt",
      ];
      const videos = yield* start(
        {},
        {
          readDirectory: (path) =>
            Effect.succeed(
              path === "/v"
                ? [
                    ...A.map(names, file),
                    { kind: "linkedDirectory", name: "nas" },
                    { kind: "linkedDirectory", name: ".wine" },
                    { kind: "linkedDirectory", name: "folder.flv" },
                    directory("trip"),
                  ]
                : [file("old.rm"), { kind: "linkedDirectory", name: "up" }]
            ),
          stat: () => Effect.succeed({ kind: "file", mtimeMs: 1, size: 1 }),
        }
      );
      const all = yield* videos.list(folder("/v"));
      assert.deepStrictEqual(pathsOf(all.videos), ["/v/clip.mp4"]);
      assert.strictEqual(all.linkedFolders, 3);
      assert.strictEqual(all.otherVideos, 5);

      // Without subfolders nobody expects what lies behind a link.
      const flat = yield* videos.list(folder("/v", false));
      assert.strictEqual(flat.linkedFolders, 0);
      assert.strictEqual(flat.otherVideos, 4);
    })
  );

  it.effect("counts a folder it cannot read, but fails for the source", () =>
    Effect.gen(function* () {
      const files = { "/v/good.mp4": [5, 1], "/v/locked/inner.mp4": [5, 1] } as const;
      const videos = yield* start(files, {
        readDirectory: (path) =>
          Str.endsWith("locked")(path) ? broken("No entry.") : Effect.succeed(childrenOf(R.keys(files), path)),
      });
      const list = yield* videos.list(folder("/v"));
      assert.deepStrictEqual(pathsOf(list.videos), ["/v/good.mp4"]);
      assert.strictEqual(list.unreadable, 1);

      const error = yield* Effect.flip(videos.list(folder("/v/locked")));
      assert.strictEqual(error.message, "No entry.");
      assert.strictEqual(error.operation, "LocalVideos.List");
    })
  );

  it.effect("reads eight folders at once and the library once", () =>
    Effect.gen(function* () {
      const reads = yield* gauge;
      const library = yield* Ref.make(0);
      const folders = A.makeBy(30, (index) => `${index}`);
      const videos = yield* start(
        {},
        {
          library: Effect.as(
            Ref.update(library, (count) => count + 1),
            (path: string) => (path === "/v/3/clip.mp4" ? { downloadId: "known", transcript: true } : null)
          ),
          readDirectory: (path) =>
            path === "/v"
              ? Effect.succeed(A.map(folders, directory))
              : reads.watch(Effect.as(settle, [file("clip.mp4")])),
          stat: () => Effect.succeed({ kind: "file", mtimeMs: 1, size: 1 }),
        }
      );
      const list = yield* videos.list(folder("/v"));
      assert.strictEqual(list.videos.length, 30);
      yield* gives(reads.most, 8);
      yield* gives(Ref.get(library), 1);
      assert.deepStrictEqual(
        A.filter(list.videos, (video) => video.library !== null),
        [
          {
            folder: "3",
            library: { downloadId: "known", transcript: true },
            mtimeMs: 1,
            name: "clip.mp4",
            path: "/v/3/clip.mp4",
            size: 1,
          },
        ]
      );
    })
  );

  it.effect("stops after 5000 videos and says so", () =>
    Effect.gen(function* () {
      const listOf = (count: number) =>
        Effect.flatMap(
          start(
            {},
            {
              readDirectory: () => Effect.succeed(A.makeBy(count, (index) => file(`${index}.mp4`))),
              stat: () => Effect.succeed({ kind: "file", mtimeMs: 1, size: 1 }),
            }
          ),
          (videos) => videos.list(folder("/v"))
        );
      const full = yield* listOf(5000);
      assert.strictEqual(full.videos.length, 5000);
      assert.isFalse(full.truncated);
      const over = yield* listOf(5001);
      assert.strictEqual(over.videos.length, 5000);
      assert.isTrue(over.truncated);
    })
  );

  it.effect("stops after 2000 folders and says so", () =>
    Effect.gen(function* () {
      const read = yield* Ref.make(0);
      const videos = yield* start(
        {},
        {
          readDirectory: (path) =>
            Effect.as(
              Ref.update(read, (count) => count + 1),
              path === "/v" ? A.makeBy(2005, (index) => directory(`${index}`)) : []
            ),
        }
      );
      const list = yield* videos.list(folder("/v"));
      yield* gives(Ref.get(read), 2000);
      assert.isTrue(list.truncated);
    })
  );

  it.effect("goes twelve folders deep and says when there is more", () =>
    Effect.gen(function* () {
      const chain = (depth: number) =>
        start(
          {},
          {
            readDirectory: (path) =>
              Effect.succeed(
                Str.split(path, "/").length - 2 < depth ? [file("clip.mp4"), directory("in")] : [file("clip.mp4")]
              ),
            stat: () => Effect.succeed({ kind: "file", mtimeMs: 1, size: 1 }),
          }
        );
      const all = yield* Effect.flatMap(chain(12), (videos) => videos.list(folder("/v")));
      assert.strictEqual(all.videos.length, 13);
      assert.isFalse(all.truncated);
      const endless = yield* Effect.flatMap(chain(100), (videos) => videos.list(folder("/v")));
      assert.strictEqual(endless.videos.length, 13);
      assert.isTrue(endless.truncated);
    })
  );

  it.effect("keeps the order of named files and skips missing ones", () =>
    Effect.gen(function* () {
      const videos = yield* start({ "/v/a.mp4": [5, 1], "/v/b.mp4": [5, 9], "/w/c.mp4": [5, 5] });
      const list = yield* videos.list({ _tag: "Files", paths: ["/v/a.mp4", "/v/gone.mp4", "/v/b.mp4", "/v/a.mp4"] });
      assert.deepStrictEqual(pathsOf(list.videos), ["/v/a.mp4", "/v/b.mp4"]);
      assert.deepStrictEqual(
        A.map(list.videos, (video) => video.folder),
        ["", ""]
      );
      assert.strictEqual(list.name, "v");
      assert.strictEqual(list.folders, 1);

      const mixed = yield* videos.list({ _tag: "Files", paths: ["/w/c.mp4", "/v/a.mp4"] });
      assert.deepStrictEqual(pathsOf(mixed.videos), ["/w/c.mp4", "/v/a.mp4"]);
      assert.strictEqual(mixed.name, "");
      assert.strictEqual(mixed.folders, 2);

      const error = yield* Effect.flip(videos.list({ _tag: "Files", paths: ["/v/gone.mp4"] }));
      assert.strictEqual(error.message, "None of these files exist any more.");
    })
  );
});

describe("LocalVideos.probe", () => {
  const factsOf = (text: string) =>
    Effect.flatMap(start({}, { probe: () => Effect.succeed(text) }), (videos) =>
      Effect.map(videos.probe([revision("/v/clip.mp4")]), ([facts]) => facts)
    );
  const known = {
    _tag: "Known",
    audioCodec: null,
    durationMs: null,
    height: 48,
    path: "/v/clip.mp4",
    videoCodec: "h264",
    width: 64,
  } as const;

  it.effect("reads size, length and codecs", () =>
    gives(factsOf(plain), { ...known, audioCodec: "aac", durationMs: 1000 })
  );

  it.effect("applies the shape of a pixel and then the rotation", () =>
    Effect.gen(function* () {
      yield* gives(factsOf(sideways), { ...known, durationMs: 1000, height: 85, width: 48 });
      yield* gives(factsOf(upsideDown), known);
    })
  );

  it.effect("reads the rotate tag of old files and the length of the whole file", () =>
    gives(factsOf(oldSideways), { ...known, durationMs: 2500, height: 64, videoCodec: "mpeg4", width: 48 })
  );

  it.effect("skips the cover picture", () =>
    Effect.gen(function* () {
      yield* gives(factsOf(covered), { ...known, durationMs: 1000, videoCodec: "vp9" });
      yield* gives(factsOf(coverOnly), { _tag: "Unreadable", path: "/v/clip.mp4" });
    })
  );

  it.effect("answers for every file in the order asked, also when one is broken", () =>
    Effect.gen(function* () {
      const videos = yield* start(
        {},
        {
          probe: (path) => {
            if (path === "/v/slow.mp4") return Effect.as(settle, plain);
            if (path === "/v/failed.mp4") return broken("Invalid data");
            return Effect.succeed(path === "/v/text.mp4" ? "not JSON" : plain);
          },
        }
      );
      const facts = yield* videos.probe(
        A.map(["/v/slow.mp4", "/v/failed.mp4", "/v/text.mp4", "/v/fast.mp4"], (path) => revision(path))
      );
      assert.deepStrictEqual(
        A.map(facts, ({ _tag, path }) => `${_tag} ${path}`),
        ["Known /v/slow.mp4", "Unreadable /v/failed.mp4", "Unreadable /v/text.mp4", "Known /v/fast.mp4"]
      );
    })
  );

  it.effect("tells a file that may not be opened from a broken one", () =>
    Effect.gen(function* () {
      const videos = yield* start(
        {},
        {
          denied: (path) => Effect.succeed(path !== "/v/broken.mp4"),
          probe: (path) => (path === "/v/open.mp4" ? Effect.succeed(plain) : broken("ffprobe failed")),
        }
      );
      const facts = yield* videos.probe(
        A.map(["/v/open.mp4", "/v/broken.mp4", "/v/locked.mp4"], (path) => revision(path))
      );
      assert.deepStrictEqual(facts, [
        { ...known, audioCodec: "aac", durationMs: 1000, path: "/v/open.mp4" },
        { _tag: "Unreadable", path: "/v/broken.mp4" },
        { _tag: "Denied", path: "/v/locked.mp4" },
      ]);
    })
  );

  it.effect("does not answer from memory for a file that may not be opened any more", () =>
    Effect.gen(function* () {
      const locked = yield* Ref.make(false);
      const videos = yield* start(
        {},
        {
          denied: constant(Ref.get(locked)),
          probe: constant(
            Effect.flatMap(Ref.get(locked), (is) => (is ? broken("ffprobe failed") : Effect.succeed(plain)))
          ),
        }
      );
      const clip = [revision("/v/clip.mp4")];
      const [before] = yield* videos.probe(clip);
      assert.strictEqual(before?._tag, "Known");
      yield* Ref.set(locked, true);
      yield* gives(videos.probe(clip), [{ _tag: "Denied", path: "/v/clip.mp4" }]);
      yield* Ref.set(locked, false);
      yield* gives(videos.probe(clip), before === undefined ? [] : [before]);
    })
  );

  it.effect("measures a file again only after it changed or after a failure", () =>
    Effect.gen(function* () {
      const runs = yield* Ref.make<ReadonlyArray<string>>([]);
      const videos = yield* start(
        {},
        {
          probe: (path) =>
            Effect.andThen(
              Ref.update(runs, A.append(path)),
              path === "/v/failed.mp4" ? broken("Too many open files") : Effect.succeed(plain)
            ),
        }
      );
      const first = yield* videos.probe([revision("/v/clip.mp4")]);
      yield* gives(videos.probe([revision("/v/clip.mp4")]), first);
      yield* gives(Ref.get(runs), ["/v/clip.mp4"]);
      yield* videos.probe([revision("/v/clip.mp4", 11)]);
      yield* videos.probe([revision("/v/clip.mp4", 11, 2)]);
      yield* gives(Ref.getAndSet(runs, []), ["/v/clip.mp4", "/v/clip.mp4", "/v/clip.mp4"]);
      yield* videos.probe([revision("/v/failed.mp4")]);
      yield* videos.probe([revision("/v/failed.mp4")]);
      yield* gives(Ref.get(runs), ["/v/failed.mp4", "/v/failed.mp4"]);
    })
  );

  it.effect("runs four at once for all callers together and frees them when a caller leaves", () =>
    Effect.gen(function* () {
      const runs = yield* gauge;
      const open = yield* Deferred.make<void>();
      const videos = yield* start({}, { probe: () => runs.watch(Effect.as(Deferred.await(open), plain)) });
      const batch = (name: string) => A.makeBy(6, (index) => revision(`/${name}/${index}.mp4`));
      const leaving = yield* Effect.forkChild(videos.probe(batch("leaving")));
      yield* settle;
      const staying = yield* Effect.forkChild(videos.probe(batch("staying")));
      yield* settle;
      yield* gives(runs.most, 4);
      yield* Fiber.interrupt(leaving);
      yield* settle;
      yield* Deferred.succeed(open, undefined);
      const facts = yield* Fiber.join(staying);
      assert.isTrue(A.every(facts, ({ _tag }) => _tag === "Known"));
      assert.strictEqual(facts.length, 6);
      yield* gives(runs.most, 4);
    })
  );
});

describe("LocalVideos.poster", () => {
  it.effect("passes on the address, the missing picture and the reason of a failure", () =>
    Effect.gen(function* () {
      const videos = yield* start(
        {},
        {
          poster: (path) =>
            path === "/v/locked.mp4"
              ? broken("The disk is full.")
              : Effect.succeed(path === "/v/clip.mp4" ? "vidbee://still.jpg" : null),
        }
      );
      yield* gives(videos.poster("/v/clip.mp4"), "vidbee://still.jpg");
      yield* gives(videos.poster("/v/sound.mp4"), null);
      const error = yield* Effect.flip(videos.poster("/v/locked.mp4"));
      assert.strictEqual(error.message, "The disk is full.");
    })
  );
});

describe("LocalVideos.trash", () => {
  it.effect("trashes only the file the user saw and goes on after a failure", () =>
    Effect.gen(function* () {
      const asked = yield* Ref.make<ReadonlyArray<string>>([]);
      const videos = yield* start(
        { "/v/replaced.mp4": [11, 1], "/v/touched.mp4": [10, 2], "/v/busy.mp4": [10, 1], "/v/good.mp4": [10, 1] },
        {
          trash: (path) =>
            Effect.andThen(Ref.update(asked, A.append(path)), path === "/v/busy.mp4" ? broken("Busy") : Effect.void),
        }
      );
      const result = yield* videos.trash(
        A.map(["/v/gone.mp4", "/v/replaced.mp4", "/v/touched.mp4", "/v/busy.mp4", "/v/good.mp4"], (path) =>
          revision(path)
        )
      );
      assert.deepStrictEqual(result, {
        failed: [
          { path: "/v/gone.mp4", reason: "missing" },
          { path: "/v/replaced.mp4", reason: "changed" },
          { path: "/v/touched.mp4", reason: "changed" },
          { path: "/v/busy.mp4", reason: "refused" },
        ],
        trashed: ["/v/good.mp4"],
      });
      yield* gives(Ref.get(asked), ["/v/busy.mp4", "/v/good.mp4"]);
    })
  );

  it.effect("keeps a path that cannot be read and does not call it missing", () =>
    Effect.gen(function* () {
      const videos = yield* start({}, { stat: () => Effect.succeed({ kind: "other", mtimeMs: 1, size: 10 }) });
      const result = yield* videos.trash([revision("/share/clip.mp4")]);
      assert.deepStrictEqual(result, { failed: [{ path: "/share/clip.mp4", reason: "refused" }], trashed: [] });
    })
  );

  it.effect("forgets the facts of a trashed file", () =>
    Effect.gen(function* () {
      const runs = yield* Ref.make(0);
      const videos = yield* start(
        { "/v/clip.mp4": [10, 1] },
        {
          probe: () =>
            Effect.as(
              Ref.update(runs, (count) => count + 1),
              plain
            ),
        }
      );
      yield* videos.probe([revision("/v/clip.mp4")]);
      yield* videos.trash([revision("/v/clip.mp4")]);
      yield* videos.probe([revision("/v/clip.mp4")]);
      yield* gives(Ref.get(runs), 2);
    })
  );
});
