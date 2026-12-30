import { withMountedClient } from "./PartyClient.entry.js";
import type {
  LocalVideoAdded,
  LocalVideoFacts,
  LocalVideoList,
  LocalVideoRevision,
  LocalVideoSource,
  LocalVideosTrashed,
} from "../../../shared/LocalVideos.model.js";
import type { VideoWindowOpen } from "../../../shared/VideoWindow.model.js";

/**
 * Commands of the video window for React code. Every call runs through the client of this document.
 *
 * **Example** (Read a folder)
 * ```ts
 * import { localVideosClient } from "./LocalVideosClient.entry.js"
 * export const read = (path: string) => localVideosClient.list({ _tag: "Folder", path, recursive: true })
 * ```
 * @category runtime
 * @since 0.0.0
 */
export const localVideosClient = {
  /** Add a file to the library without transcribing it. */
  addToLibrary: (path: string): Promise<LocalVideoAdded> =>
    withMountedClient((client) => client["LocalVideos.AddToLibrary"]({ path })),
  /** Find the videos of a folder or read the entries of named files. */
  list: (source: LocalVideoSource): Promise<LocalVideoList> =>
    withMountedClient((client) => client["LocalVideos.List"](source)),
  /** Show videos in the last used video window or in a new one. */
  open: (request: VideoWindowOpen): Promise<void> => withMountedClient((client) => client["LocalVideos.Open"](request)),
  /** Address of a still picture, or null for a file without one. */
  poster: (path: string): Promise<string | null> =>
    withMountedClient((client) => client["LocalVideos.Poster"]({ path })),
  /** Measure up to 32 videos. The answers keep the order of the request. */
  probe: (videos: ReadonlyArray<LocalVideoRevision>): Promise<ReadonlyArray<LocalVideoFacts>> =>
    withMountedClient((client) => client["LocalVideos.Probe"]({ videos })),
  /** Save a copy beside the selected video. */
  saveTranscript: (request: { readonly downloadId: string; readonly video: LocalVideoRevision }): Promise<string> =>
    withMountedClient((client) => client["LocalVideos.SaveTranscript"](request)),
  /** Show the transcript of a download in the main window. */
  showTranscript: (downloadId: string): Promise<void> =>
    withMountedClient((client) => client["LocalVideos.ShowTranscript"]({ downloadId })),
  /** Import files for transcription and show the main window. */
  transcribe: (paths: ReadonlyArray<string>): Promise<void> =>
    withMountedClient((client) => client["LocalVideos.Transcribe"]({ paths })),
  /** Move videos to the trash unless they changed since they were listed. */
  trash: (videos: ReadonlyArray<LocalVideoRevision>): Promise<LocalVideosTrashed> =>
    withMountedClient((client) => client["LocalVideos.Trash"]({ videos })),
};
