import * as Result from "effect/Result";
import * as S from "effect/Schema";
import { atom } from "jotai";
import { VideoProjection } from "./Metadata.atoms.js";
import { metadataIfBridged, metadataRevisionAtom } from "./RendererBinding.atoms.js";
import type { MetadataSnapshot } from "./Metadata.atoms.js";

const projectVideo = (value: unknown): unknown => {
  const decoded = S.decodeUnknownResult(VideoProjection)(value);
  if (Result.isFailure(decoded) || decoded.success === null || typeof decoded.success !== "object") return null;
  return decoded.success;
};

const readSnapshot = (get: (next: typeof metadataRevisionAtom) => number): MetadataSnapshot | undefined => {
  const session = metadataIfBridged();
  if (session === undefined) return undefined;
  get(metadataRevisionAtom);
  return session.snapshot();
};

/**
 * Projects the bound metadata session's video. The byte-stable `video.ts` atom stays the production path.
 *
 * **Example** (Name the projection)
 *
 * ```ts
 * import { currentVideoInfoAtom } from "./video.strict.js"
 * export const video = currentVideoInfoAtom;
 * void video
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const currentVideoInfoAtom = atom((get) => {
  const snapshot = readSnapshot(get);
  return snapshot === undefined ? null : projectVideo(snapshot.video);
});

/**
 * Projects the bound metadata session's source URL.
 *
 * **Example** (Name the source projection)
 *
 * ```ts
 * import { currentVideoInfoSourceUrlAtom } from "./video.strict.js"
 * export const source = currentVideoInfoSourceUrlAtom;
 * void source
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const currentVideoInfoSourceUrlAtom = atom((get) => {
  const snapshot = readSnapshot(get);
  return snapshot === undefined ? null : snapshot.sourceUrl;
});

/**
 * Projects the bound metadata session's loading flag.
 *
 * **Example** (Name the loading projection)
 *
 * ```ts
 * import { videoInfoLoadingAtom } from "./video.strict.js"
 * export const loading = videoInfoLoadingAtom;
 * void loading
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const videoInfoLoadingAtom = atom((get) => {
  const snapshot = readSnapshot(get);
  return snapshot === undefined ? false : snapshot.loading;
});

/**
 * Projects the bound metadata session's error.
 *
 * **Example** (Name the error projection)
 *
 * ```ts
 * import { videoInfoErrorAtom } from "./video.strict.js"
 * export const error = videoInfoErrorAtom;
 * void error
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const videoInfoErrorAtom = atom((get) => {
  const snapshot = readSnapshot(get);
  return snapshot === undefined ? null : snapshot.error;
});

/**
 * Projects the bound metadata session's yt-dlp command. A missing command stays the value the session stored.
 *
 * **Example** (Name the command projection)
 *
 * ```ts
 * import { videoInfoCommandAtom } from "./video.strict.js"
 * export const command = videoInfoCommandAtom;
 * void command
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const videoInfoCommandAtom = atom((get) => {
  const snapshot = readSnapshot(get);
  if (snapshot === undefined) return null;
  return snapshot.command;
});
