import { execFileSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "@effect/vitest";
import { TaskQueueAPI } from "@vidbee/task-queue-legacy";
import { MemoryPersistAdapter } from "@vidbee/task-queue-legacy/persist";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vitest";
import { fakeTimers, turn } from "../../../packages/task-queue-legacy/test/fixtures";
import { AutoTranscriptionCoordinator } from "../../../packages/transcription-legacy/src/coordinator";
import { MemoryTranscriptStore } from "../../../packages/transcription-legacy/src/memory-store";
import { addVideoToLibrary, importableFiles, localVideos } from "../src/main/lib/legacy/LocalVideos.driver";
import { localPosterCache } from "../src/main/lib/local-poster";
import { posterSourceKey } from "../src/main/lib/local-poster-args";
import type { ExecutorEvents } from "@vidbee/task-queue-legacy/executor";
import type { LocalVideo } from "../src/shared/LocalVideos.model";

const app = vi.hoisted(() => {
  const state: {
    ffmpeg: string;
    profile: string;
    queue: import("@vidbee/task-queue-legacy").TaskQueueAPI | null;
    queueReady: (signal: AbortSignal) => Promise<void>;
    transcripts: () => Record<string, { record: { resultKind: string } | null }>;
    trash: (path: string) => Promise<void>;
    warnings: Array<unknown>;
  } = {
    ffmpeg: "",
    profile: "",
    queue: null,
    queueReady: () => Promise.resolve(),
    transcripts: () => ({}),
    trash: () => Promise.resolve(),
    warnings: [],
  };
  return state;
});
vi.mock("electron", () => ({
  app: { getPath: () => app.profile },
  shell: { trashItem: (path: string) => app.trash(path) },
}));
vi.mock("../src/main/utils/logger", () => ({
  scopedLoggers: {
    storage: { warn: (_message: string, error: unknown) => app.warnings.push(error) },
    thumbnail: { debug: () => undefined },
  },
}));
vi.mock("../src/main/lib/ffmpeg-manager", () => ({
  ffmpegManager: { ensureInitialized: () => Promise.resolve(app.ffmpeg) },
}));
// Only the start of the app may start the queue, so `startDesktopTaskQueue` is missing here.
vi.mock("../src/main/lib/task-queue-host", () => ({
  waitForDesktopTaskQueueReady: (signal: AbortSignal) => app.queueReady(signal),
}));
vi.mock("../src/main/lib/transcript-host", () => ({ getTranscriptStatusMap: () => app.transcripts() }));
vi.mock("../src/main/lib/queue-ref", () => ({
  getDesktopTaskQueueRef: () => app.queue,
  peekDesktopTaskQueueRef: () => app.queue,
}));

/** The clips every test copies from. */
let clips = "";
/** An empty folder for one test. */
let root = "";
const ffmpeg = (...args: ReadonlyArray<string>) =>
  execFileSync(app.ffmpeg, ["-v", "error", "-y", ...args], { cwd: clips });

beforeAll(() => {
  const tools = (process.env.PATH ?? "")
    .split(delimiter)
    .find((directory) => ["ffmpeg", "ffprobe"].every((name) => existsSync(join(directory, name))));
  if (tools === undefined) throw new Error("These tests need ffmpeg and ffprobe.");
  app.ffmpeg = join(tools, "ffmpeg");
  // The path of a temporary folder may hold a link, and the driver answers with the path it was given.
  clips = realpathSync(mkdtempSync(join(tmpdir(), "vidbee-local-videos-")));
  const picture = ["-f", "lavfi", "-i", "testsrc=size=64x48:rate=5"];
  const h264 = ["-c:v", "libx264", "-pix_fmt", "yuv420p"];
  ffmpeg(...picture, "-f", "lavfi", "-i", "sine", "-t", "1", ...h264, "-c:a", "aac", "plain.mp4");
  ffmpeg("-display_rotation", "90", "-i", "plain.mp4", "-c", "copy", "rotated.mp4");
  ffmpeg(...picture, "-t", "1", "-vf", "setsar=4/3", ...h264, "wide-pixels.mkv");
  ffmpeg("-f", "lavfi", "-i", "sine", "-t", "1", "-c:a", "aac", "sound.mp4");
  ffmpeg("-f", "lavfi", "-i", "color=red:size=96x96", "-frames:v", "1", "cover.jpg");
  const cover = ["-map", "0", "-map", "1", "-c", "copy", "-disposition:v:0", "attached_pic"];
  ffmpeg("-i", "cover.jpg", "-i", "plain.mp4", ...cover, "covered.mp4");
  ffmpeg("-f", "lavfi", "-i", "testsrc=size=1280x720:rate=5", "-t", "2", ...h264, "large.mp4");
}, 60_000);
afterAll(() => rmSync(clips, { force: true, recursive: true }));

beforeEach(() => {
  root = mkdtempSync(join(clips, "test-"));
  app.profile = mkdtempSync(join(clips, "profile-"));
  app.queue = null;
  app.queueReady = () => Promise.resolve();
  app.transcripts = () => ({});
  app.trash = () => Promise.resolve();
  app.warnings = [];
});

const put = (name: string, clip = "plain.mp4") => {
  const path = join(root, name);
  copyFileSync(join(clips, clip), path);
  return path;
};
const listFolder = (path = root) => localVideos.list({ _tag: "Folder", path, recursive: true });
const namesOf = (videos: ReadonlyArray<LocalVideo>) => videos.map(({ name }) => name).sort();
const revisionOf = (path: string) => {
  const { mtimeMs, size } = statSync(path);
  return { mtimeMs, path, size };
};
const probeOne = (path: string) => Effect.map(localVideos.probe([revisionOf(path)]), ([facts]) => facts);

/** A queue with nothing but memory behind it. Downloads never finish by themselves. */
const makeQueue = async (persist = new MemoryPersistAdapter()) => {
  const running: Array<{ attemptId: string; events: ExecutorEvents; taskId: string }> = [];
  const queue = new TaskQueueAPI({
    persist,
    ...fakeTimers(),
    executor: {
      run: ({ attemptId, taskId }, events) => {
        running.push({ attemptId, events, taskId });
        return { cancel: () => Promise.resolve(), pause: () => Promise.resolve() };
      },
    },
    filePresent: () => true,
  });
  await queue.start();
  return { queue, running };
};
const imported = (queue: TaskQueueAPI, url: string, filePath: string, memberPaths?: Array<string>) =>
  queue.importCompleted({
    input: { kind: "video", url },
    output: { durationMs: null, filePath, sha256: null, size: 1, ...(memberPaths && { memberPaths }) },
  });

describe("list", () => {
  it.effect("finds and measures files with odd names", () =>
    Effect.gen(function* () {
      const names = [
        " spaces .mp4",
        "#1 50% of what?.mp4",
        "%03d.mp4",
        "-leading.mp4",
        "[a] *b*.mp4",
        "file:c.mp4",
        "quote'\".mp4",
        "two\nlines.mp4",
        "Übergröße 映画.MP4",
      ];
      for (const name of names) put(name);
      const { videos } = yield* listFolder();
      expect(namesOf(videos)).toEqual([...names].sort());
      const facts = yield* localVideos.probe(videos);
      expect(facts).toEqual(
        videos.map(({ path }) => ({
          _tag: "Known",
          audioCodec: "aac",
          durationMs: 1000,
          height: 48,
          path,
          videoCodec: "h264",
          width: 64,
        }))
      );
      for (const { path } of videos) expect(yield* localVideos.poster(path)).toMatch(/^vidbee:\/\/thumbnails\//);
    })
  );

  it.effect("shows a linked file and counts the links to folders that it does not follow", () =>
    Effect.gen(function* () {
      mkdirSync(join(root, "inner"));
      put("inner/real.mp4");
      symlinkSync(join(root, "inner/real.mp4"), join(root, "link.mp4"));
      symlinkSync(root, join(root, "inner/up"));
      symlinkSync(join(root, "inner"), join(root, "folder.mp4"));
      symlinkSync(join(root, "nothing"), join(root, "broken.mp4"));
      symlinkSync(join(root, "self.mp4"), join(root, "self.mp4"));
      const list = yield* listFolder();
      expect(namesOf(list.videos)).toEqual(["link.mp4", "real.mp4"]);
      expect(list).toMatchObject({ folders: 2, linkedFolders: 2, otherVideos: 0, truncated: false, unreadable: 0 });
    })
  );

  it.effect("lists the newest file first", () =>
    Effect.gen(function* () {
      utimesSync(put("a.mp4"), 100, 100);
      utimesSync(put("b.mp4"), 300, 300.5);
      utimesSync(put("c.mp4"), 200, 200);
      const { videos } = yield* listFolder();
      expect(videos.map(({ mtimeMs, name }) => [name, mtimeMs])).toEqual([
        ["b.mp4", 300_500],
        ["c.mp4", 200_000],
        ["a.mp4", 100_000],
      ]);
    })
  );

  it.effect("says why a folder cannot be opened", () =>
    Effect.gen(function* () {
      const gone = yield* Effect.flip(listFolder(join(root, "gone")));
      expect(gone.message).toBe("This folder no longer exists.");
      const clip = yield* Effect.flip(listFolder(put("clip.mp4")));
      expect(clip.message).toBe("This is not a folder.");
    })
  );

  // The administrator may read every folder.
  it.effect.skipIf(process.getuid?.() === 0)("counts a locked folder and says so when it is the source", () =>
    Effect.gen(function* () {
      const locked = join(root, "locked");
      mkdirSync(locked);
      put("locked/inner.mp4");
      put("open.mp4");
      chmodSync(locked, 0);
      yield* Effect.addFinalizer(() => Effect.sync(() => chmodSync(locked, 0o700)));
      const list = yield* listFolder();
      expect(namesOf(list.videos)).toEqual(["open.mp4"]);
      expect(list.unreadable).toBe(1);
      const error = yield* Effect.flip(listFolder(locked));
      expect(error.message).toBe("You do not have permission to open this folder.");
    })
  );
});

describe("probe", () => {
  it.effect("reads rotation, pixel shape, cover art and files without a picture", () =>
    Effect.gen(function* () {
      const known = { _tag: "Known", audioCodec: "aac", durationMs: 1000, height: 48, videoCodec: "h264", width: 64 };
      expect(yield* probeOne(put("rotated.mp4", "rotated.mp4"))).toMatchObject({ ...known, height: 64, width: 48 });
      expect(yield* probeOne(put("wide.mkv", "wide-pixels.mkv"))).toMatchObject({
        ...known,
        audioCodec: null,
        width: 85,
      });
      expect(yield* probeOne(put("covered.mp4", "covered.mp4"))).toMatchObject(known);
      expect(yield* probeOne(put("sound.mp4", "sound.mp4"))).toMatchObject({ _tag: "Unreadable" });
      const text = join(root, "text.mp4");
      writeFileSync(text, "no video");
      expect(yield* probeOne(text)).toEqual({ _tag: "Unreadable", path: text });
      expect(yield* localVideos.probe([{ mtimeMs: 1, path: join(root, "gone.mp4"), size: 1 }])).toEqual([
        { _tag: "Unreadable", path: join(root, "gone.mp4") },
      ]);
    })
  );

  // The administrator may read every file.
  it.effect.skipIf(process.getuid?.() === 0)("tells a file that the user may not open, and does not add it", () =>
    Effect.gen(function* () {
      const locked = put("locked.mp4");
      chmodSync(locked, 0);
      expect(yield* probeOne(locked)).toEqual({ _tag: "Denied", path: locked });
      const { queue } = yield* Effect.promise(() => makeQueue());
      app.queue = queue;
      const refused = yield* Effect.flip(addVideoToLibrary(locked));
      expect(refused.message).toBe("This file no longer exists, is empty or cannot be read.");
      expect(queue.list({ limit: 200 }).tasks).toEqual([]);

      chmodSync(locked, 0o600);
      expect(yield* probeOne(locked)).toMatchObject({ _tag: "Known", path: locked });
    })
  );

  it.effect("ends ffprobe when the caller leaves", () =>
    Effect.gen(function* () {
      // ffprobe waits for more of a pipe that stays open, until it is ended.
      const pipe = join(root, "endless.mp4");
      execFileSync("mkfifo", [pipe]);
      const waiting = yield* Effect.forkChild(localVideos.probe([{ mtimeMs: 1, path: pipe, size: 1 }]));
      const writer = yield* Effect.promise(() =>
        vi.waitFor(() => openSync(pipe, constants.O_WRONLY | constants.O_NONBLOCK), { interval: 10, timeout: 10_000 })
      );
      yield* Effect.addFinalizer(() => Effect.sync(() => closeSync(writer)));
      writeSync(writer, " ");
      yield* Fiber.interrupt(waiting);
      yield* Effect.promise(() =>
        vi.waitFor(() => expect(() => writeSync(writer, " ")).toThrow("EPIPE"), { interval: 10, timeout: 10_000 })
      );
      expect(yield* probeOne(put("clip.mp4"))).toMatchObject({ _tag: "Known" });
    })
  );
});

describe("poster", () => {
  const picture = (url: string | null) => join(app.profile, String(url).replace("vidbee://", ""));

  it.effect("makes a still of 640 pixels and leaves the small poster as it was", () =>
    Effect.gen(function* () {
      const path = put("large.mp4", "large.mp4");
      const still = yield* localVideos.poster(path);
      const small = yield* Effect.promise(() => localPosterCache.getPosterUrl({ filePath: path }));
      const key = posterSourceKey(path, statSync(path));
      expect(basename(picture(small))).toBe(`poster-${key}.jpg`);
      expect(basename(picture(still))).toBe(`poster-${key}-640.jpg`);
      expect(yield* probeOne(picture(small))).toMatchObject({ height: 180, width: 320 });
      expect(yield* probeOne(picture(still))).toMatchObject({ height: 360, width: 640 });
      // A second look uses the same picture.
      const before = statSync(picture(still)).mtimeMs;
      expect(yield* localVideos.poster(path)).toBe(still);
      expect(statSync(picture(still)).mtimeMs).toBe(before);
    })
  );

  it.effect("draws a still with square pixels, because a page ignores the pixel shape of a picture", () =>
    Effect.gen(function* () {
      const still = yield* localVideos.poster(put("wide.mkv", "wide-pixels.mkv"));
      const size = ["-v", "error", "-show_entries", "stream=width,height,sample_aspect_ratio", "-of", "csv=p=0"];
      const ffprobe = join(dirname(app.ffmpeg), "ffprobe");
      expect(execFileSync(ffprobe, [...size, picture(still)], { encoding: "utf8" }).trim()).toBe("84,48,1:1");
    })
  );

  it.effect("does not enlarge a small video and knows the extensions the old posters leave out", () =>
    Effect.gen(function* () {
      for (const name of ["a.3gp", "b.mpg", "c.mpeg", "d.WMV"]) {
        const still = yield* localVideos.poster(put(name));
        expect(yield* probeOne(picture(still))).toMatchObject({ height: 48, width: 64 });
      }
    })
  );

  it.effect("answers null without a picture", () =>
    Effect.gen(function* () {
      expect(yield* localVideos.poster(put("sound.mp4", "sound.mp4"))).toBeNull();
      expect(yield* localVideos.poster(join(root, "gone.mp4"))).toBeNull();
    })
  );
});

describe("trash", () => {
  it.effect("hands the file to the system and keeps one that changed or that the system refuses", () =>
    Effect.gen(function* () {
      const bin = mkdtempSync(join(clips, "bin-"));
      app.trash = (path) =>
        basename(path) === "refused.mp4"
          ? Promise.reject(new Error("Operation not supported"))
          : Promise.resolve(renameSync(path, join(bin, basename(path))));
      const seen = ["good.mp4", "changed.mp4", "refused.mp4"].map((name) => revisionOf(put(name)));
      put("changed.mp4", "large.mp4");
      const result = yield* localVideos.trash([...seen, { mtimeMs: 1, path: join(root, "gone.mp4"), size: 1 }]);
      expect(result).toEqual({
        failed: [
          { path: join(root, "changed.mp4"), reason: "changed" },
          { path: join(root, "refused.mp4"), reason: "refused" },
          { path: join(root, "gone.mp4"), reason: "missing" },
        ],
        trashed: [join(root, "good.mp4")],
      });
      expect(existsSync(join(bin, "good.mp4"))).toBe(true);
      expect(namesOf((yield* listFolder()).videos)).toEqual(["changed.mp4", "refused.mp4"]);
    })
  );

  // The administrator may read every file.
  it.effect.skipIf(process.getuid?.() === 0)("does not call a video gone that it cannot read any more", () =>
    Effect.gen(function* () {
      const locked = join(root, "locked");
      mkdirSync(locked);
      const seen = revisionOf(put("locked/clip.mp4"));
      // The folder still tells its names, but not what they are.
      chmodSync(locked, 0o444);
      yield* Effect.addFinalizer(() => Effect.sync(() => chmodSync(locked, 0o700)));
      const inside = { mtimeMs: 1, path: join(put("file.mp4"), "inside.mp4"), size: 1 };
      expect(yield* localVideos.trash([seen, inside])).toEqual({
        failed: [
          { path: seen.path, reason: "refused" },
          { path: inside.path, reason: "missing" },
        ],
        trashed: [],
      });
    })
  );
});

describe("library", () => {
  const libraryOf = Effect.map(
    Effect.suspend(() => listFolder()),
    ({ videos }) => Object.fromEntries(videos.map(({ library, name }) => [name, library]))
  );

  it.effect("knows the item of a file, also behind the first page and inside a post", () =>
    Effect.gen(function* () {
      const { queue } = yield* Effect.promise(() => makeQueue());
      app.queue = queue;
      const ids = yield* Effect.promise(async () => {
        const saved = await imported(queue, "https://example.com/saved", put("saved.mp4"));
        const local = await imported(queue, `file://${put("local 1%.mp4")}`, "");
        const post = await imported(queue, "https://example.com/post", put("first.mp4"), [
          join(root, "first.mp4"),
          put("second.mp4"),
        ]);
        for (let index = 0; index < 205; index += 1) {
          await imported(queue, `https://example.com/${index}`, `/elsewhere/${index}.mp4`);
        }
        return { local: local.id, post: post.id, saved: saved.id };
      });
      put("unknown.mp4");
      app.transcripts = () => ({
        [ids.local]: { record: { resultKind: "no-speech" } },
        [ids.post]: { record: null },
        [ids.saved]: { record: { resultKind: "transcript" } },
      });
      expect(yield* libraryOf).toEqual({
        "first.mp4": { downloadId: ids.post, transcript: false },
        "local 1%.mp4": { downloadId: ids.local, transcript: false },
        "saved.mp4": { downloadId: ids.saved, transcript: true },
        "second.mp4": { downloadId: ids.post, transcript: false },
        "unknown.mp4": null,
      });
    })
  );

  it.effect("gives the transcript of a post to its own file only", () =>
    Effect.gen(function* () {
      const { queue } = yield* Effect.promise(() => makeQueue());
      app.queue = queue;
      const members = ["first.mp4", "second.mp4"].map((name) => put(name));
      const [first = "", second = ""] = members;
      const post = yield* Effect.promise(() => imported(queue, "https://example.com/post", first, members));
      const transcript = { record: { resultKind: "transcript" } };
      app.transcripts = () => ({ [post.id]: transcript });
      const ofPost = { "first.mp4": { downloadId: post.id, transcript: true } };
      expect(yield* libraryOf).toEqual({ ...ofPost, "second.mp4": { downloadId: post.id, transcript: false } });

      // To transcribe the second file, VidBeep imports it.
      const own = yield* Effect.promise(() => imported(queue, `file://${second}`, second));
      app.transcripts = () => ({ [own.id]: transcript, [post.id]: transcript });
      expect(yield* libraryOf).toEqual({ ...ofPost, "second.mp4": { downloadId: own.id, transcript: true } });
      expect(yield* addVideoToLibrary(second)).toEqual({ created: false, downloadId: own.id });
    })
  );

  it.effect("lists the videos before the library is ready", () =>
    Effect.gen(function* () {
      put("clip.mp4");
      expect(yield* libraryOf).toEqual({ "clip.mp4": null });
      const { queue } = yield* Effect.promise(() => makeQueue());
      yield* Effect.promise(() => imported(queue, "https://example.com/a", join(root, "clip.mp4")));
      app.queue = queue;
      expect(app.warnings).toEqual([]);
      const failure = new Error("SQLITE_BUSY");
      app.transcripts = () => {
        throw failure;
      };
      expect(yield* libraryOf).toEqual({ "clip.mp4": null });
      expect(app.warnings).toEqual([failure]);
    })
  );
});

describe("importableFiles", () => {
  it.effect("hands on the files that the import can read, in their order", () =>
    Effect.gen(function* () {
      const good = [put("b.mp4"), put("a.MP4")];
      const empty = join(root, "empty.mp4");
      writeFileSync(empty, "");
      const others = [put("clip.rmvb"), put("clip"), empty, join(root, "gone.mp4")];
      expect(yield* importableFiles([...others, ...good])).toEqual(good);
      const error = yield* Effect.flip(importableFiles(others));
      expect(error.message).toBe("None of these files is a video or audio file that can be read.");
    })
  );

  it.effect.skipIf(process.getuid?.() === 0)("leaves out a file that the user may not open", () =>
    Effect.gen(function* () {
      const locked = put("locked.mp4");
      chmodSync(locked, 0o000);
      yield* Effect.flip(importableFiles([locked]));
      const open = put("open.mp4");
      expect(yield* importableFiles([locked, open])).toEqual([open]);
    })
  );
});

describe("addVideoToLibrary", () => {
  const filesIn = (queue: TaskQueueAPI) => queue.list({ limit: 200 }).tasks.map((task) => task.output?.filePath);

  it.effect("adds a file once and leaves it where it is", () =>
    Effect.gen(function* () {
      const { queue } = yield* Effect.promise(() => makeQueue());
      app.queueReady = async () => {
        await turn();
        app.queue = queue;
      };
      const path = put("#1 clip.mp4");
      const before = revisionOf(path);
      const [first, second] = yield* Effect.all([addVideoToLibrary(path), addVideoToLibrary(path)], {
        concurrency: "unbounded",
      });
      expect(first.created).toBe(true);
      expect(second).toEqual({ created: false, downloadId: first.downloadId });
      expect(filesIn(queue)).toEqual([path]);
      expect(queue.get(first.downloadId)).toMatchObject({ input: { kind: "video" }, status: "completed" });
      expect(revisionOf(path)).toEqual(before);
      const { videos } = yield* listFolder();
      expect(videos[0]?.library).toEqual({ downloadId: first.downloadId, transcript: false });
    })
  );

  it.effect("finds the post a file already belongs to", () =>
    Effect.gen(function* () {
      const { queue } = yield* Effect.promise(() => makeQueue());
      app.queue = queue;
      const member = put("second.mp4");
      const { id } = yield* Effect.promise(() => imported(queue, "https://example.com/post", "/v/first.mp4", [member]));
      expect(yield* addVideoToLibrary(member)).toEqual({ created: false, downloadId: id });
      expect(filesIn(queue)).toEqual(["/v/first.mp4"]);
    })
  );

  it.effect("says why a file cannot be added", () =>
    Effect.gen(function* () {
      const { queue } = yield* Effect.promise(() => makeQueue());
      app.queue = queue;
      const text = join(root, "notes.txt");
      writeFileSync(text, "text");
      const messageOf = (path: string) => Effect.map(Effect.flip(addVideoToLibrary(path)), ({ message }) => message);
      expect(yield* messageOf(text)).toBe("This is not a video or audio file.");
      expect(yield* messageOf(join(root, "gone.mp4"))).toBe("This file no longer exists, is empty or cannot be read.");
      app.queueReady = () => Promise.reject(new Error("SQLITE_BUSY"));
      expect(yield* messageOf(put("clip.mp4"))).toBe("This file could not be added to the library.");
      expect(filesIn(queue)).toEqual([]);
    })
  );

  it.effect("gives up after a minute when the library does not start", () =>
    Effect.gen(function* () {
      const left: Array<AbortSignal> = [];
      app.queueReady = (signal) =>
        new Promise(() => signal.addEventListener("abort", () => left.push(signal), { once: true }));
      const path = put("clip.mp4");
      const clicks = yield* Effect.forkChild(
        Effect.all([Effect.flip(addVideoToLibrary(path)), Effect.flip(addVideoToLibrary(path))], {
          concurrency: "unbounded",
        }),
        { startImmediately: true }
      );
      yield* TestClock.adjust("59 seconds");
      expect(left).toEqual([]);
      // The second click does not wait for the end of the first.
      yield* TestClock.adjust("1 second");
      const errors = yield* Fiber.join(clicks);
      const message = "This file could not be added to the library.";
      expect(errors.map((error) => error.message)).toEqual([message, message]);
      expect(left).toHaveLength(2);

      const { queue } = yield* Effect.promise(() => makeQueue());
      app.queue = queue;
      app.queueReady = () => Promise.resolve();
      expect((yield* addVideoToLibrary(path)).created).toBe(true);
    })
  );

  it.effect("never starts a transcription, not even after a restart", () =>
    Effect.gen(function* () {
      const persist = new MemoryPersistAdapter();
      const asked: Array<string> = [];
      /** The app with transcription after each download switched on. */
      const launch = async () => {
        const started = await makeQueue(persist);
        const coordinator = new AutoTranscriptionCoordinator({
          isEnabled: () => true,
          isModelsReady: () => true,
          logger: { warn: () => undefined },
          queue: started.queue,
          resolveSourceFile: (task) => {
            asked.push(task.id);
            return task.output?.filePath ?? null;
          },
          store: new MemoryTranscriptStore(),
        });
        coordinator.start();
        app.queue = started.queue;
        return { ...started, coordinator };
      };
      const settle = Effect.promise(async () => {
        for (let index = 0; index < 20; index += 1) await turn();
      });

      const first = yield* Effect.promise(launch);
      const { downloadId } = yield* addVideoToLibrary(put("mine.mp4"));
      yield* settle;
      expect(asked).toEqual([]);

      // A finished download shows that the switch works.
      const download = yield* Effect.promise(() =>
        first.queue.add({ input: { kind: "video", url: "https://example.com/a" } })
      );
      const run = first.running[0];
      run?.events.onFinish({
        attemptId: run.attemptId,
        closedAt: 1,
        result: {
          output: { durationMs: null, filePath: put("download.mp4"), sha256: null, size: 1 },
          type: "success",
        },
        stderrTail: "",
        stdoutTail: "",
        taskId: run.taskId,
      });
      yield* settle;
      expect(asked).toEqual([download.id]);
      expect(first.queue.list({ parentId: download.id }).tasks).toHaveLength(1);
      expect(first.queue.list({ parentId: downloadId }).tasks).toHaveLength(0);
      first.coordinator.stop();
      yield* Effect.promise(() => first.queue.stop());

      asked.length = 0;
      const second = yield* Effect.promise(launch);
      yield* settle;
      expect(second.queue.get(downloadId)?.status).toBe("completed");
      expect(asked).toEqual([]);
      expect(second.queue.list({ parentId: downloadId }).tasks).toHaveLength(0);
      second.coordinator.stop();
      yield* Effect.promise(() => second.queue.stop());
    })
  );
});
