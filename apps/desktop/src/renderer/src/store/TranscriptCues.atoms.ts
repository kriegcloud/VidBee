import {
  bindPlaybackCueSyncPorts,
  playbackCueSyncPorts,
  releasePlaybackCueSyncPorts,
} from "./transcript-playback-cues.js";
import type { PlaybackCueSyncPorts } from "./transcript-playback-cues.js";

/** Supply fresh transcript cue reads to the existing playback cue state and ownership checks.
 *
 * **Example** (Bind the reader for a visible document)
 *
 * ```ts
 * import { bindTranscriptCueReader } from "./TranscriptCues.atoms.js"
 * const release = bindTranscriptCueReader(async () => null)
 * release()
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const bindTranscriptCueReader = (read: PlaybackCueSyncPorts["getPlaybackCues"]): (() => void) => {
  const previous = playbackCueSyncPorts();
  const selected: PlaybackCueSyncPorts = { getPlaybackCues: read };
  bindPlaybackCueSyncPorts(selected);
  return () => {
    if (playbackCueSyncPorts() !== selected) return;
    if (previous === undefined) releasePlaybackCueSyncPorts();
    else bindPlaybackCueSyncPorts(previous);
  };
};
