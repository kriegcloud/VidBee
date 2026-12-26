import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Iterable from "effect/Iterable";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as N from "effect/Number";
import * as O from "effect/Option";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as S from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Str from "effect/String";
import { DesktopOperationError } from "../../shared/DesktopOperation.errors.js";
import { localMediaKind } from "./LocalMediaDialog.model.js";
import { LocalVideos, LocalVideosHost } from "./LocalVideos.service.js";
import type {
  LocalVideo,
  LocalVideoFacts,
  LocalVideoRevision,
  LocalVideoSource,
  LocalVideosTrashed,
  LocalVideoTrashFailure,
} from "../../shared/LocalVideos.model.js";
import type { LocalVideoEntry } from "./LocalVideos.service.js";

/** These limits end the search when somebody opens a whole disk. */
const maxVideos = 5000;
const maxFolders = 2000;
const maxDepth = 12;
const foldersAtOnce = 8;
const filesAtOnce = 32;
const probesAtOnce = 4;
const maxRemembered = 10_000;

/** Video files that VidBeep does not show. `.ts` and a small `.mts` are left alone: most of them are source code. */
const isOtherVideo = (name: string): boolean =>
  /\.(?:asf|divx|f4v|flv|m2ts|mxf|ogm|ogv|qt|rm|rmvb|vob)$/i.test(name) || Str.endsWith(".MTS")(name);

/** The part of ffprobe's answer that is read here. Matroska has no length per stream, old files have a rotate tag. */
const ProbeText = S.fromJsonString(
  S.Struct({
    format: S.optionalKey(S.Struct({ duration: S.optionalKey(S.String) })),
    streams: S.Array(
      S.Struct({
        codec_name: S.optionalKey(S.String),
        codec_type: S.optionalKey(S.String),
        disposition: S.optionalKey(S.Struct({ attached_pic: S.optionalKey(S.Finite) })),
        duration: S.optionalKey(S.String),
        height: S.optionalKey(S.Finite),
        sample_aspect_ratio: S.optionalKey(S.String),
        side_data_list: S.Struct({ rotation: S.optionalKey(S.Finite) }).pipe(S.Array, S.optionalKey),
        tags: S.optionalKey(S.Struct({ rotate: S.optionalKey(S.String) })),
        width: S.optionalKey(S.Finite),
      })
    ),
  })
);
type Probe = typeof ProbeText.Type;

const positive = (text: string | undefined): O.Option<number> =>
  text === undefined ? O.none() : O.filter(N.parse(text), (value) => value > 0);

/** Width of one pixel divided by its height. ffprobe writes "0:1" or "N/A" when the file does not say. */
const pixelShape = (ratio: string | undefined): number => {
  const [width, height] = Str.split(ratio ?? "", ":");
  return O.getOrElse(
    O.zipWith(positive(width), positive(height), (across, down) => across / down),
    () => 1
  );
};

const factsOf = (path: string, { format, streams }: Probe): LocalVideoFacts => {
  const video = O.getOrUndefined(
    A.findFirst(streams, (stream) => stream.codec_type === "video" && stream.disposition?.attached_pic !== 1)
  );
  const width = Math.round((video?.width ?? 0) * pixelShape(video?.sample_aspect_ratio));
  const height = Math.round(video?.height ?? 0);
  if (video === undefined || width < 1 || height < 1) return { _tag: "Unreadable", path };
  const matrix = A.findFirst(video.side_data_list ?? [], (data) => data.rotation !== undefined);
  const turned = O.match(matrix, {
    onNone: () => Number(video.tags?.rotate ?? 0),
    onSome: (data) => data.rotation ?? 0,
  });
  const onItsSide = Math.abs(turned) % 180 === 90;
  const seconds = O.orElse(positive(video.duration), () => positive(format?.duration));
  return {
    _tag: "Known",
    path,
    width: onItsSide ? height : width,
    height: onItsSide ? width : height,
    durationMs: O.getOrNull(O.map(seconds, (value) => Math.round(value * 1000))),
    videoCodec: video.codec_name ?? "",
    audioCodec: O.getOrNull(
      O.flatMapNullishOr(
        A.findFirst(streams, (stream) => stream.codec_type === "audio"),
        (stream) => stream.codec_name
      )
    ),
  };
};

const byNewest = Order.combine(
  Order.mapInput(Order.flip(Order.Number), (video: LocalVideo) => video.mtimeMs),
  Order.mapInput(Order.String, (video: LocalVideo) => video.path)
);

const failed = (operation: string, message: string) =>
  DesktopOperationError.make({ operation: `LocalVideos.${operation}`, message });

/** A video file before anything but its name is known. */
interface Found {
  readonly folder: string;
  readonly path: string;
}

/**
 * Finds, measures and trashes the videos of a folder.
 *
 * **Details**
 *
 * One instance serves the whole application, so its limit of four measurements at once holds for every window and every
 * agent together. What it measured stays in memory until the file changes.
 *
 * **Example** (Build the service)
 *
 * ```ts
 * import { layer } from "./LocalVideos.layer.js"
 * void layer
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer: Layer.Layer<LocalVideos, never, LocalVideosHost | Path.Path> = Layer.effect(
  LocalVideos,
  Effect.gen(function* () {
    const host = yield* LocalVideosHost;
    const paths = yield* Path.Path;
    const probes = yield* Semaphore.make(probesAtOnce);
    const remembered = MutableHashMap.empty<string, { facts: LocalVideoFacts; mtimeMs: number; size: number }>();

    /** Reads the folders level by level, so the limits cut off what lies deepest. */
    const search = Effect.fnUntraced(function* (root: string, recursive: boolean) {
      const files: Array<Found> = [];
      let folders = 1;
      let linkedFolders = 0;
      let otherVideos = 0;
      let unreadable = 0;
      let truncated = false;
      let level: ReadonlyArray<Found & { readonly entries: ReadonlyArray<LocalVideoEntry> }> = [
        { folder: "", path: root, entries: yield* host.readDirectory(root) },
      ];
      for (let depth = 0; level.length > 0; depth += 1) {
        const below: Array<Found> = [];
        for (const { entries, folder, path } of level) {
          for (const { kind, name } of entries) {
            if (Str.startsWith(".")(name)) continue;
            if (kind === "file" && localMediaKind(name) === "video")
              files.push({ folder, path: paths.join(path, name) });
            if (kind === "file" && isOtherVideo(name)) otherVideos += 1;
            if (kind === "linkedDirectory" && recursive) linkedFolders += 1;
            if (kind === "directory" && recursive) {
              below.push({ folder: paths.join(folder, name), path: paths.join(path, name) });
            }
          }
        }
        const next = A.take(below, depth < maxDepth && files.length < maxVideos ? maxFolders - folders : 0);
        truncated ||= next.length < below.length;
        folders += next.length;
        const read = yield* Effect.forEach(
          next,
          (at) => Effect.option(Effect.map(host.readDirectory(at.path), (entries) => ({ ...at, entries }))),
          { concurrency: foldersAtOnce }
        );
        level = A.getSomes(read);
        unreadable += read.length - level.length;
      }
      return {
        files: A.take(files, maxVideos),
        leftOut: { linkedFolders, otherVideos, unreadable, truncated: truncated || files.length > maxVideos },
      };
    });

    /** The files that still exist, in the same order. */
    const look = Effect.fnUntraced(function* (files: ReadonlyArray<Found>) {
      const known = yield* host.library;
      const seen = yield* Effect.forEach(
        files,
        ({ folder, path }) =>
          Effect.map(
            host.stat(path),
            (info): O.Option<LocalVideo> =>
              info?.kind === "file"
                ? O.some({
                    path,
                    size: info.size,
                    mtimeMs: info.mtimeMs,
                    name: paths.basename(path),
                    folder,
                    library: known(path),
                  })
                : O.none()
          ),
        { concurrency: filesAtOnce }
      );
      return A.getSomes(seen);
    });

    const titleOf = (folder: string) => paths.basename(folder) || folder;

    const list = Effect.fn("LocalVideos.list")(function* (source: LocalVideoSource) {
      if (source._tag === "Files") {
        const videos = yield* look(A.map(A.dedupe(source.paths), (path) => ({ folder: "", path })));
        if (videos.length === 0) return yield* failed("List", "None of these files exist any more.");
        const parents = HashSet.fromIterable(A.map(videos, (video) => paths.dirname(video.path)));
        const name = HashSet.size(parents) === 1 ? O.map(Iterable.head(parents), titleOf) : O.none();
        return {
          name: O.getOrElse(name, () => ""),
          videos,
          folders: HashSet.size(parents),
          linkedFolders: 0,
          otherVideos: 0,
          unreadable: 0,
          truncated: false,
        };
      }
      const { files, leftOut } = yield* search(source.path, source.recursive).pipe(
        Effect.mapError((error) => failed("List", error.message))
      );
      // An empty file is a download that has not begun.
      const existing = yield* look(files);
      const videos = A.filter(existing, (video) => video.size > 0);
      return {
        name: titleOf(source.path),
        videos: A.sort(videos, byNewest),
        folders: HashSet.size(HashSet.fromIterable(A.map(videos, (video) => video.folder))),
        ...leftOut,
      };
    });

    const remember = ({ mtimeMs, path, size }: LocalVideoRevision, facts: LocalVideoFacts) => {
      MutableHashMap.remove(remembered, path);
      const oldest = remembered.pipe(MutableHashMap.keys, Iterable.head);
      if (O.isSome(oldest) && MutableHashMap.size(remembered) >= maxRemembered) {
        MutableHashMap.remove(remembered, oldest.value);
      }
      MutableHashMap.set(remembered, path, { facts, mtimeMs, size });
    };

    const measure = Effect.fnUntraced(function* (video: LocalVideoRevision) {
      const before = O.getOrUndefined(MutableHashMap.get(remembered, video.path));
      const isKnown = before?.size === video.size && before.mtimeMs === video.mtimeMs;
      // The permission to read a file can go without a change of its time.
      if (isKnown && !(yield* host.denied(video.path))) return before.facts;
      const answer = yield* Semaphore.withPermit(probes, host.probe(video.path)).pipe(
        Effect.flatMap(S.decodeUnknownEffect(ProbeText)),
        Effect.option
      );
      // A failed run may be over in a moment, so only an answer is kept.
      if (O.isNone(answer)) {
        const denied = yield* host.denied(video.path);
        return { _tag: denied ? "Denied" : "Unreadable", path: video.path } satisfies LocalVideoFacts;
      }
      const facts = factsOf(video.path, answer.value);
      remember(video, facts);
      return facts;
    });

    /** Why the file stays, or null when it is in the trash. */
    const trashOne = Effect.fnUntraced(function* (video: LocalVideoRevision) {
      const now = yield* host.stat(video.path);
      if (now === null) return "missing" satisfies LocalVideoTrashFailure;
      // The video may still be there, so the window must not drop it.
      if (now.kind === "other") return "refused" satisfies LocalVideoTrashFailure;
      if (now.kind !== "file" || now.size !== video.size || now.mtimeMs !== video.mtimeMs) {
        return "changed" satisfies LocalVideoTrashFailure;
      }
      if (!(yield* Effect.isSuccess(host.trash(video.path)))) return "refused" satisfies LocalVideoTrashFailure;
      MutableHashMap.remove(remembered, video.path);
      return null;
    });

    return LocalVideos.of({
      list,
      poster: Effect.fn("LocalVideos.poster")(function* (path) {
        return yield* host.poster(path).pipe(Effect.mapError((error) => failed("Poster", error.message)));
      }),
      probe: Effect.fn("LocalVideos.probe")(function* (videos) {
        return yield* Effect.forEach(videos, measure, { concurrency: "unbounded" });
      }),
      trash: Effect.fn("LocalVideos.trash")(function* (videos) {
        const trashed: Array<string> = [];
        const kept: Array<LocalVideosTrashed["failed"][number]> = [];
        for (const video of videos) {
          const reason = yield* trashOne(video);
          if (reason === null) trashed.push(video.path);
          else kept.push({ path: video.path, reason });
        }
        return { trashed, failed: kept };
      }),
    });
  })
);
