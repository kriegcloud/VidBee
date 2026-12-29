import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import * as O from "effect/Option";
import * as P from "effect/Predicate";
import * as Str from "effect/String";
import { maxNamedVideos } from "../../shared/LocalVideos.model.js";
import { localMediaKind } from "./LocalMediaDialog.model.js";
import type { VideoWindowOpen } from "../../shared/VideoWindow.model.js";

const $I = $DesktopId.create("main/lib/LaunchTargets.model");

/** A file manager can hand over a whole selection. More windows than this from one start help nobody. */
const maxLaunchWindows = 8;

/**
 * What a path of a start leads to.
 *
 * **Example** (Recognize a kind)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { LaunchPathKind } from "./LaunchTargets.model.js"
 * S.is(LaunchPathKind)("folder") // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LaunchPathKind = LiteralKit(["file", "folder", "missing"]).pipe(
  $I.annoteSchema("LaunchPathKind", { description: "What a path in the arguments of a start leads to." })
);
/**
 * Decoded kind. See {@link LaunchPathKind} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type LaunchPathKind = typeof LaunchPathKind.Type;

/**
 * The arguments of one start and the rules of the computer it happened on.
 *
 * **Details**
 *
 * `argv` begins with the program itself. `appPath` is the folder of the app in a development run, where it is an
 * argument too, and null in an installed app. `resolve` makes a path absolute from the folder the start came from.
 * `fromFileUrl` may throw for an address that names no local file.
 *
 * **Example** (A start in a development run)
 *
 * ```ts
 * import type { LaunchStart } from "./LaunchTargets.model.js"
 * export const start: LaunchStart = {
 *   appPath: "/work/app",
 *   argv: ["/usr/bin/electron", "/work/app", "/videos/clip.mp4"],
 *   fromFileUrl: (url) => new URL(url).pathname,
 *   kind: () => "file",
 *   resolve: (path) => path,
 * }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface LaunchStart {
  readonly appPath: string | null;
  readonly argv: ReadonlyArray<string>;
  readonly fromFileUrl: (url: string) => string;
  readonly kind: (path: string) => LaunchPathKind;
  readonly resolve: (path: string) => string;
}

/**
 * What the arguments of a start name: videos and folders to show, and sound files to import.
 *
 * **Example** (A start from a file manager with one video)
 *
 * ```ts
 * import type { LaunchTargets } from "./LaunchTargets.model.js"
 * export const one: LaunchTargets = { videos: ["/videos/clip.mp4"], folders: [], audio: [] }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface LaunchTargets {
  readonly audio: ReadonlyArray<string>;
  readonly folders: ReadonlyArray<string>;
  readonly videos: ReadonlyArray<string>;
}

const isFileUrl = (argument: string) => /^file:\/\//i.test(argument);
/** `vidbee://` and the sign-in callback have handlers of their own. */
const isOtherUrl = (argument: string) => /^[a-z][a-z\d+.-]*:\/\//i.test(argument);

/**
 * Sort the arguments of a start into videos, folders and sound files. Switches, links and everything else are left out.
 *
 * **Details**
 *
 * After `--` a name may begin with a dash. A file of an unknown kind and a video that is gone count only when the start
 * named nothing else, so that a selection with subtitles in it shows the videos, and a single file never leads to
 * nothing: the window plays it or says what is wrong with it.
 *
 * **Example** (Open one video with a switch before it)
 *
 * ```ts
 * import { launchTargets } from "./LaunchTargets.model.js"
 * launchTargets({
 *   appPath: null,
 *   argv: ["vidbee", "--no-sandbox", "clip.mp4"],
 *   fromFileUrl: (url) => new URL(url).pathname,
 *   kind: () => "file",
 *   resolve: (path) => `/videos/${path}`,
 * }) // => { audio: [], folders: [], videos: ["/videos/clip.mp4"] }
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const launchTargets = (start: LaunchStart): LaunchTargets => {
  const fromFileUrl = O.liftThrowable(start.fromFileUrl);
  const absolute = (argument: string): ReadonlyArray<string> => {
    if (isFileUrl(argument)) return O.toArray(fromFileUrl(argument));
    return Str.isEmpty(argument) || isOtherUrl(argument) ? [] : [start.resolve(argument)];
  };
  const [options, names] = A.splitWhere(A.drop(start.argv, 1), (argument) => argument === "--");
  const named = A.appendAll(A.filter(options, P.not(Str.startsWith("-"))), A.drop(names, 1));
  const paths = A.filter(A.dedupe(A.flatMap(named, absolute)), (path) => path !== start.appPath);
  const { file = [], folder = [], missing = [] } = A.groupBy(paths, start.kind);
  const { audio = [], other = [], video = [] } = A.groupBy(file, (path) => localMediaKind(path) ?? "other");
  if (audio.length + folder.length + video.length > 0) return { audio, folders: folder, videos: video };
  const gone = A.filter(missing, (path) => localMediaKind(path) === "video");
  return { audio, folders: folder, videos: other.length > 0 ? other : A.take(gone, 1) };
};

/** The folder of an absolute path. A Windows path has both separators, a file name elsewhere may contain a backslash. */
const folderOf = (path: string): string => {
  const windows = !Str.startsWith("/")(path);
  const folder = Str.replace(windows ? /[\\/][^\\/]*$/ : /\/[^/]*$/, "")(path);
  if (Str.isEmpty(folder)) return "/";
  return windows && Str.endsWith(":")(folder) ? `${folder}\\` : folder;
};

const videoRequests = (videos: ReadonlyArray<string>): ReadonlyArray<Omit<VideoWindowOpen, "newWindow">> => {
  const [first] = videos;
  if (P.isUndefined(first)) return [];
  return videos.length === 1
    ? [{ source: { _tag: "Folder", path: folderOf(first), recursive: false }, play: first }]
    : [{ source: { _tag: "Files", paths: A.take(videos, maxNamedVideos) }, play: first }];
};

/**
 * The windows that show the targets of a start. One video plays with its folder behind it. Several videos open
 * together, and the one that was named first plays. Every folder opens on its gallery. Only the first window may be one that is open already.
 *
 * **Example** (Nothing to show)
 *
 * ```ts
 * import { launchWindows } from "./LaunchTargets.model.js"
 * launchWindows({ videos: [], folders: [], audio: [] }) // => []
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const launchWindows = (targets: LaunchTargets): ReadonlyArray<VideoWindowOpen> =>
  A.map(
    A.take(
      A.appendAll(
        videoRequests(targets.videos),
        A.map(targets.folders, (path) => ({
          source: { _tag: "Folder" as const, path, recursive: true },
          play: null,
        }))
      ),
      maxLaunchWindows
    ),
    (request, index) => ({ ...request, newWindow: index > 0 })
  );

/**
 * What the app does when its last video window is closed.
 *
 * **Details**
 *
 * `stay` leaves everything as it is. `background` keeps the app in the tray until it is told to quit. `quit` ends it.
 *
 * **Example** (Recognize an outcome)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { AfterVideos } from "./LaunchTargets.model.js"
 * S.is(AfterVideos)("quit") // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const AfterVideos = LiteralKit(["stay", "background", "wait", "quit"]).pipe(
  $I.annoteSchema("AfterVideos", { description: "What the app does when its last video window is closed." })
);
/**
 * Decoded outcome. See {@link AfterVideos} for the codec.
 *
 * @category models
 * @since 0.0.0
 */
export type AfterVideos = typeof AfterVideos.Type;

/**
 * What decides whether the app goes on without a video window.
 *
 * **Details**
 *
 * `inBackground` is true for an app that is meant to run without a window, for example because the login started it.
 * `mainShown` counts a minimized main window as shown, and `mainWasShown` stays true after the main window was hidden.
 * `working` is true while a download or a transcription runs, or waits for its turn. `workKnown` is false until the
 * app has read the work that an earlier run has left.
 *
 * **Example** (The app was started for one video)
 *
 * ```ts
 * import type { AfterVideosState } from "./LaunchTargets.model.js"
 * export const started: AfterVideosState = {
 *   closeToTray: true, inBackground: false, mainShown: false, mainWasShown: false, platform: "linux", working: false,
 *   workKnown: true
 * }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface AfterVideosState {
  readonly closeToTray: boolean;
  readonly inBackground: boolean;
  readonly mainShown: boolean;
  readonly mainWasShown: boolean;
  readonly platform: string;
  readonly working: boolean;
  readonly workKnown: boolean;
}

/**
 * Tell what happens after the last video window. An app that was started only for its videos ends with them, like any
 * other video player, because closing to the tray is about the main window. It finishes its work in the tray first, and
 * it waits with the decision until it knows its work.
 *
 * **Example** (Closing to the tray does not keep an app whose main window was never open)
 *
 * ```ts
 * import { afterLastVideoWindow } from "./LaunchTargets.model.js"
 * afterLastVideoWindow({
 *   closeToTray: true, inBackground: false, mainShown: false, mainWasShown: false, platform: "linux", working: false,
 *   workKnown: true
 * }) // => "quit"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const afterLastVideoWindow = (state: AfterVideosState): AfterVideos => {
  const hiddenToTray = state.closeToTray && state.mainWasShown;
  if (state.platform === "darwin" || state.inBackground || state.mainShown || hiddenToTray) {
    return "stay";
  }
  if (state.mainWasShown) {
    return "quit";
  }
  if (state.working) {
    return "background";
  }
  return state.workKnown ? "quit" : "wait";
};
