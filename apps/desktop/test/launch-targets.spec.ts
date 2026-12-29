import { fileURLToPath } from "node:url";
import { assert, describe, it } from "@effect/vitest";
import * as A from "effect/Array";
import { afterLastVideoWindow, launchTargets, launchWindows } from "../src/main/lib/LaunchTargets.model.js";
import { maxNamedVideos } from "../src/shared/LocalVideos.model.js";
import type { LaunchPathKind } from "../src/main/lib/LaunchTargets.model.js";

const none = { audio: [], folders: [], videos: [] };

/** What relative names stand for in the folder `/work`. */
const inWork: Record<string, string> = {
  ".": "/work",
  "../other": "/other",
  "./clip.mp4": "/work/clip.mp4",
  "clip.mp4": "/work/clip.mp4",
};

/** A start in `/work` on a computer that has exactly these paths. */
const start = (argv: ReadonlyArray<string>, disk: Record<string, LaunchPathKind>, appPath: string | null = null) =>
  launchTargets({
    appPath,
    argv: ["/opt/VidBeep/vidbee", ...argv],
    fromFileUrl: fileURLToPath,
    kind: (path) => disk[path] ?? "missing",
    resolve: (path) => inWork[path] ?? path,
  });

describe("launchTargets", () => {
  it("sorts absolute paths into videos, folders and sound", () => {
    assert.deepStrictEqual(
      start(["/v/a.mp4", "/v", "/v/b.MKV", "/v/song.mp3"], {
        "/v": "folder",
        "/v/a.mp4": "file",
        "/v/b.MKV": "file",
        "/v/song.mp3": "file",
      }),
      { audio: ["/v/song.mp3"], folders: ["/v"], videos: ["/v/a.mp4", "/v/b.MKV"] }
    );
  });

  it("reads relative paths from the folder the start came from", () => {
    assert.deepStrictEqual(start(["clip.mp4", "../other"], { "/work/clip.mp4": "file", "/other": "folder" }), {
      ...none,
      folders: ["/other"],
      videos: ["/work/clip.mp4"],
    });
  });

  it("decodes file addresses and leaves other names with % and # alone", () => {
    const disk = { "/v/a #1 50%.mp4": "file", "/v/b%20c#2.mp4": "file" } as const;
    assert.deepStrictEqual(start(["file:///v/a%20%231%2050%25.mp4", "/v/b%20c#2.mp4"], disk).videos, [
      "/v/a #1 50%.mp4",
      "/v/b%20c#2.mp4",
    ]);
  });

  it("leaves out switches, links, broken addresses and what cannot be played", () => {
    const everything = launchTargets({
      appPath: null,
      argv: [
        "/opt/clip.mp4",
        "",
        "--background",
        "-clip.mp4",
        "vidbee://download/clip.mp4",
        "https://example.com/clip.mp4",
        "file://other-computer/clip.mp4",
      ],
      fromFileUrl: fileURLToPath,
      kind: () => "file",
      resolve: (path) => path,
    });
    assert.deepStrictEqual(everything, none);
    assert.deepStrictEqual(start(["/v/gone.txt", "/v/gone.mp3"], {}), none);
  });

  it("takes a file of an unknown kind only when nothing else was named", () => {
    const disk = { "/v": "folder", "/v/.mp4": "file", "/v/a.mp4": "file", "/v/a.srt": "file", "/v/movie.rmvb": "file" };
    const kinds = disk as Record<string, LaunchPathKind>;
    assert.deepStrictEqual(start(["/v/movie.rmvb"], kinds), { ...none, videos: ["/v/movie.rmvb"] });
    assert.deepStrictEqual(start(["/v/movie.rmvb", "/v/.mp4", "/v/gone.mp4"], kinds).videos, [
      "/v/movie.rmvb",
      "/v/.mp4",
    ]);
    assert.deepStrictEqual(start(["/v/a.srt", "/v/a.mp4", "/v/movie.rmvb"], kinds), { ...none, videos: ["/v/a.mp4"] });
    assert.deepStrictEqual(start(["/v/movie.rmvb", "/v"], kinds), { ...none, folders: ["/v"] });
  });

  it("shows one video that is gone when nothing else was named", () => {
    assert.deepStrictEqual(start(["/v/gone.mp4", "/v/gone too.mp4"], {}), { ...none, videos: ["/v/gone.mp4"] });
    assert.deepStrictEqual(start(["/v/gone.mp4", "/v/a.mp4"], { "/v/a.mp4": "file" }).videos, ["/v/a.mp4"]);
  });

  it("reads a name with a dash in front after two dashes", () => {
    const disk = { "--": "file", "-clip.mp4": "file", "-other.mp4": "file", "/v/a.mp4": "file" } as const;
    assert.deepStrictEqual(start(["-other.mp4", "/v/a.mp4", "--", "-clip.mp4"], disk).videos, [
      "/v/a.mp4",
      "-clip.mp4",
    ]);
  });

  it("leaves out an address that cannot be read", () => {
    const targets = launchTargets({
      appPath: null,
      argv: ["vidbee", "file:///%zz.mp4", "/v/a.mp4"],
      fromFileUrl: () => {
        throw new URIError("URI malformed");
      },
      kind: () => "file",
      resolve: (path) => path,
    });
    assert.deepStrictEqual(targets.videos, ["/v/a.mp4"]);
  });

  it("goes by the disk and not by the name", () => {
    assert.deepStrictEqual(start(["/v/holiday.mp4"], { "/v/holiday.mp4": "folder" }).folders, ["/v/holiday.mp4"]);
  });

  it("leaves out the app itself in a development run only", () => {
    const disk = { "/work": "folder" } as const;
    assert.deepStrictEqual(start(["."], disk, "/work").folders, []);
    assert.deepStrictEqual(start(["."], disk).folders, ["/work"]);
  });

  it("names a path once", () => {
    const disk = { "/work/clip.mp4": "file" } as const;
    assert.deepStrictEqual(start(["clip.mp4", "./clip.mp4", "file:///work/clip.mp4"], disk).videos, ["/work/clip.mp4"]);
  });
});

describe("launchWindows", () => {
  const folder = (path: string, recursive: boolean) => ({ _tag: "Folder" as const, path, recursive });

  it("plays one video with its folder behind it", () => {
    assert.deepStrictEqual(launchWindows({ ...none, videos: ["/v/a.mp4"] }), [
      { newWindow: false, play: "/v/a.mp4", source: folder("/v", false) },
    ]);
  });

  it("finds the folder of a video at the root and on Windows", () => {
    const folderOf = (path: string) => A.map(launchWindows({ ...none, videos: [path] }), ({ source }) => source);
    assert.deepStrictEqual(folderOf("/a.mp4"), [folder("/", false)]);
    assert.deepStrictEqual(folderOf("/v/a\\b.mp4"), [folder("/v", false)]);
    assert.deepStrictEqual(folderOf("C:\\Videos\\a.mp4"), [folder("C:\\Videos", false)]);
    assert.deepStrictEqual(folderOf("C:\\a.mp4"), [folder("C:\\", false)]);
    assert.deepStrictEqual(folderOf("\\\\server\\share\\a.mp4"), [folder("\\\\server\\share", false)]);
  });

  it("plays several videos in one window in the named order", () => {
    assert.deepStrictEqual(launchWindows({ ...none, videos: ["/v/b.mp4", "/w/a.mp4"] }), [
      { newWindow: false, play: "/v/b.mp4", source: { _tag: "Files", paths: ["/v/b.mp4", "/w/a.mp4"] } },
    ]);
  });

  it("takes no more videos than a window can hold", () => {
    const videos = A.makeBy(maxNamedVideos + 5, (index) => `/v/${index}.mp4`);
    assert.deepStrictEqual(launchWindows({ ...none, videos }), [
      { newWindow: false, play: "/v/0.mp4", source: { _tag: "Files", paths: A.take(videos, maxNamedVideos) } },
    ]);
  });

  it("gives every folder a window and lets only the first one reuse an open window", () => {
    assert.deepStrictEqual(launchWindows({ ...none, folders: ["/a", "/b"], videos: ["/v/a.mp4"] }), [
      { newWindow: false, play: "/v/a.mp4", source: folder("/v", false) },
      { newWindow: true, play: null, source: folder("/a", true) },
      { newWindow: true, play: null, source: folder("/b", true) },
    ]);
  });

  it("opens at most eight windows and none for sound", () => {
    assert.lengthOf(launchWindows({ ...none, folders: A.makeBy(20, (index) => `/${index}`) }), 8);
    assert.deepStrictEqual(launchWindows({ ...none, audio: ["/v/song.mp3"] }), []);
  });
});

describe("afterLastVideoWindow", () => {
  const flags = [false, true];
  /** Every state on Linux in which the main window was shown whenever it is shown now. */
  const states = A.flatMap(flags, (closeToTray) =>
    A.flatMap(flags, (inBackground) =>
      A.flatMap(flags, (working) =>
        A.map(
          [
            { mainShown: false, mainWasShown: false },
            { mainShown: false, mainWasShown: true },
            { mainShown: true, mainWasShown: true },
          ],
          (main) => ({ closeToTray, inBackground, platform: "linux", working, workKnown: true, ...main })
        )
      )
    )
  );
  const leading = (outcome: string) => A.filter(states, (state) => afterLastVideoWindow(state) === outcome);
  const hidden = { inBackground: false, mainShown: false, platform: "linux", workKnown: true };

  it("ends an app that was started for its videos, even when it closes to the tray", () => {
    assert.deepStrictEqual(leading("quit"), [
      { ...hidden, closeToTray: false, mainWasShown: false, working: false },
      { ...hidden, closeToTray: false, mainWasShown: true, working: false },
      { ...hidden, closeToTray: false, mainWasShown: true, working: true },
      { ...hidden, closeToTray: true, mainWasShown: false, working: false },
    ]);
    assert.strictEqual(
      afterLastVideoWindow({ ...hidden, closeToTray: true, mainWasShown: false, platform: "win32", working: false }),
      "quit"
    );
  });

  it("sends such an app to the tray while it works", () => {
    assert.deepStrictEqual(leading("background"), [
      { ...hidden, closeToTray: false, mainWasShown: false, working: true },
      { ...hidden, closeToTray: true, mainWasShown: false, working: true },
    ]);
  });

  it("waits with the end of such an app until its work is known", () => {
    for (const state of states) {
      const known = afterLastVideoWindow(state);
      assert.strictEqual(
        afterLastVideoWindow({ ...state, workKnown: false }),
        known === "quit" && !state.mainWasShown ? "wait" : known
      );
    }
  });

  it("leaves a shown main window, one in the tray and an app in the background alone", () => {
    assert.lengthOf(leading("stay"), states.length - 6);
    assert.isTrue(A.every(states, (state) => !state.mainShown || afterLastVideoWindow(state) === "stay"));
    assert.isTrue(A.every(states, (state) => !state.inBackground || afterLastVideoWindow(state) === "stay"));
  });

  it("never ends the app on macOS", () => {
    assert.isTrue(A.every(states, (state) => afterLastVideoWindow({ ...state, platform: "darwin" }) === "stay"));
  });
});
