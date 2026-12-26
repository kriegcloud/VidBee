---
type: Research
title: The existing VidBee video player and what a plain file viewer can reuse
description: TranscriptVideoJsPlayer already plays a bare file path, while resume, volume memory, next and previous, and instant start of mkv files must be added around it.
---

# The existing VidBee video player

Paths are relative to `apps/desktop/src` unless they start with `node_modules` or `packages`. "R/" means
`renderer/src/`. Everything was read on commit 8c30fd09. Nothing was launched, built or tested. Items marked
UNVERIFIED were not confirmed by reading or by a command.

## 1. Answer in short

- **Reuse `TranscriptVideoJsPlayer` directly, as `PartyViewer` does.** It needs only a file URL, a title and two
  callbacks. It has no `downloadId` in its props.
- **Do not reuse `TranscriptPlaybackHost` or `playbackSessionAtom`.** They are one global instance keyed by
  `downloadId`, and starting a session writes that id into the saved playlist.
- **The stock Video.js skin already gives** keys, speed, volume, fullscreen, picture-in-picture, seek buttons and a
  captions menu. The new viewer must add autoplay, focus, next/previous, remembered volume, resume and wheel volume.
- **The conversion step is the main obstacle.** `preparePlayableMedia` never returns an `.mkv`, `.mov`, `.m4v` or
  `.avi` as it is. It writes a full copy first and playback waits for the end. Electron 43 plays most of those mkv
  files directly (measured by the parent task), so the viewer should try the original file first.
- **Two silent failures need code.** HEVC without GPU decoding gives no picture and no error event, and file names
  that contain `#` or `?` produce a wrong URL in `toLocalFileSrc`.

## 2. What the player component does

`R/components/transcript/TranscriptVideoJsPlayer.tsx` (716 lines) wraps `@videojs/react` 10.5.0 (Video.js v10).
Required props are `captionsSrc`, `isAudio`, `onSeekReady`, `onTime`, `src`, `title` (lines 93-118).

| Feature | State | Tied to a download or transcript? | Evidence |
| --- | --- | --- | --- |
| Play, pause, seek bar, -10/+10 buttons | yes, from the skin | no | `node_modules/@videojs/react/dist/dev/internal/skins/default-video/layout/controls.js` |
| Keys: Space/k, m, Left/Right and j/l (10 s), Up/Down (5% volume), 0-9, Home/End, `<` `>` speed | yes, only while focus is inside the player | no | `.../shared/skins/shared/behaviors/playback-hotkeys.js:21-89`; steps in `node_modules/@videojs/core/dist/dev/dom/media-action-value.js` |
| Keys: f fullscreen, c captions, i picture-in-picture | yes, same focus limit | no | `.../shared/video/behaviors/hotkeys.js` |
| Mouse: click pauses, double click centre is fullscreen, double click at the sides seeks | yes | no | `.../gestures.js` |
| Speed menu | yes | no | skin settings menu; app range 0.5 to 2 in `R/lib/TranscriptPlayback.model.ts:99` |
| Volume kept across files | only if the caller passes `onVolume` | no, but the atom is shared | `TranscriptVideoJsPlayer.tsx:711`; `R/store/transcript-playback.ts:477` |
| Volume and speed kept across restarts | **no**, both are plain in-memory atoms | - | `R/store/transcript-playback.ts:477,492` |
| Fullscreen | yes, of the element | no | `R/components/transcript/transcript-player.css:26-30` |
| Picture-in-picture | yes, ended when the player unmounts | no | `TranscriptVideoJsPlayer.tsx:488-500` |
| Captions | menu exists, one VTT URL through `captionsSrc` | app only makes them from transcript cues | `TranscriptPlaybackHost.tsx:150-157` |
| Resume position | in the host, not in the player | keyed by `downloadId` (any string) | `TranscriptPlaybackHost.tsx:148`; `R/lib/TranscriptPlaybackPosition.model.ts:35` |
| Next, previous, play next at the end | in the host and the bar | playlist of `downloadId`s | `TranscriptPlaybackHost.tsx:323-334` |
| Autoplay | no `autoPlay`; the caller calls `play()` from `onControlsReady` | host does it | `TranscriptVideoJsPlayer.tsx:696,322-361`; `TranscriptPlaybackHost.tsx:371-386` |
| Frame sized to the video ratio | yes, 16:9 until metadata arrives | no | `TranscriptVideoJsPlayer.tsx:241-270,588` |
| Failure notice | yes, `onFailure` | no | `TranscriptVideoJsPlayer.tsx:599-640` |
| Loop, screenshot, frame step, theatre, wheel volume, always on top | **no** | - | no matching prop or call; `rg` for `captureStream`, `mediaSession`, `setAlwaysOnTop`, `setFullScreen` in `src` is empty |

Details that matter for the new viewer:

- **Focus.** Video.js listens for keys on the player container, not on `document`
  (`node_modules/@videojs/core/dist/dev/dom/hotkey/coordinator.js`). After "Open With", no key works until the user
  clicks or tabs into the player. The viewer must focus the player when it opens.
- **Autoplay.** No `autoplayPolicy` is set (`main/index.ts:582-588`). None is needed. Electron's own default is
  `no-user-gesture-required`, and a later test played sound without a gesture (`07-playback-measurements.md`).
- **Remount.** `key={src:playbackAttempt}` (694) rebuilds the player for each file. Going to the next file therefore
  leaves element fullscreen unless the fullscreen element is a parent of the player (inferred from the DOM rule that
  removing the fullscreen element ends fullscreen; UNVERIFIED in the app).
- **Audio tracks.** The skin has an audio track menu, but it needs `HTMLMediaElement.audioTracks`. Whether Electron 43
  exposes it is UNVERIFIED, so assume the user cannot switch tracks.

**Existing styling defect.** `transcript-player.css` lines 32-130, 208-211 and 231-236 target
`.media-default-skin`, `.media-controls--root`, `.media-surface`, `.media-slider__track` and `.media-error`. A search
of the installed 10.5.0 package finds none of these names. It now emits `media-skin media-container video-skin`,
`video-controls*` and `media-dialog-popup`. The app's docked control bar and the rule that hides Video.js's own error
dialog therefore no longer apply. The visual result is UNVERIFIED. Style the new viewer against the current names and
expect it to look like the stock skin until then.

## 3. What PartyViewer had to supply

`R/pages/parties/PartyViewer.tsx:601-610` mounts the player with `captionsSrc={null}`, `isAudio`, `key={src}`,
`onFailure`, two no-op callbacks, `src` and `title`. Around it, it supplies:

- a checked path from the `Parties.OpenMedia` RPC (357-359) and `toLocalFileSrc(media.path)` (402);
- its own damaged-file notice with Retry and open file location (627-651);
- Previous and Next buttons with neighbours passed as props (312-313, 655-674).

It does **not** convert files (no `useTranscriptMediaPlayer`), autoplay, resume, continue to the next file or keep
volume and speed. `FaceViewer` in `PartyFaceDialogs.tsx:111-196` is a second bare use. It adds the pattern "seek once
when the duration is known" (126-148), which the new viewer can use for resume.

## 4. How a non-native file is prepared

Flow: `useTranscriptMediaPlayer({ filePath })` (`R/hooks/use-transcript-media-player.ts:106-177`), then
`Player.Attach` (`shared/Player.rpc.ts`), then `main/lib/player-host.ts`, then `preparePlayableMedia` in
`main/lib/playable-media.ts`. The input is only a path. No download record is needed, and any path is accepted.

`planPlayableMedia` (188-251) runs one ffprobe and decides:

| File | What happens today | Plays directly in Electron 43 here (parent's measurement) |
| --- | --- | --- |
| mp4 with H.264 8-bit, HEVC 8 or 10-bit, or AV1, and AAC or MP3 | original file, no wait beyond ffprobe | yes |
| mp4 with H.264 10-bit | full libx264 transcode | not measured |
| mp4 with ac3 audio | video copied, audio re-encoded to AAC stereo | picture only, **silent and without an error** |
| mkv with H.264 or HEVC | **always** a full copy to mp4, audio re-encoded unless AAC | yes with AAC, FLAC or Opus. With ac3, eac3 or dts the picture plays **silently** |
| mkv with VP9 or AV1 | full copy to a new container | yes |
| mov, m4v | full copy to mp4 | not measured |
| avi with mpeg4 | full libx264 transcode | no, `DEMUXER_ERROR_COULD_NOT_OPEN` |

The code comment "Chromium cannot open MKV" (184) is out of date.

- **Playback never begins before the end.** ffmpeg writes a `.part` file, it is renamed (350-372), and only then does
  the promise resolve. ffmpeg runs with `-nostats` and there is no progress channel. The user sees a text notice only
  (`TranscriptVideoJsPlayer.tsx:641-651`).
- **Wait measured** with the bundled ffmpeg and the app's own arguments on a synthetic 60 s, 1080p30, 78 MB
  H.264 + ac3 mkv in RAM, nice 10, no `-threads` limit (the app sets none either):
  - copy to mp4: 0.42 s + 0.12 s (two passes through an MPEG-TS file, 319-345), about 110 times real time;
  - full transcode: 3.19 s, about 19 times real time, and the result was 40% larger than the source.
  - Scaled up (estimate, disk time excluded): a two-hour 1080p mkv waits about 1 minute and an avi about 6 minutes.
    4K was not measured and will be slower.
- **Disk use.** The copy is full size, and the bridge file briefly doubles it.
- **Quality loss.** Only the first video and first audio track survive, subtitles are dropped (`-sn`), and surround
  sound becomes stereo at 160 kbit/s.
- **No cancel.** `detach` and `dispose` only change a counter (`player-host.ts:46-49`; comment at
  `main/lib/Player.layer.ts:15`). Stepping quickly through ten avi files starts ten transcodes.
- **Cache.** Files go to `<userData>/html5-preview` (`player-host.ts:16`, `main/ipc/legacy/PlayerSupplier.entry.ts:15`),
  named by a hash of path, mtime, size and `preview-v4` (526-532). **Nothing prunes it.** `rg` for `html5-preview` finds
  only those two settings and a temp-folder default (531), and `removeCache` deletes only failed or partial files. A changed or moved file leaves its old
  copy behind for good.

**HEVC on other machines.** On Windows the app turns off hardware video decoding (`main/index.ts:122-125`) and the plan
transcodes HEVC and AV1 there (18, 113). On Linux and macOS it assumes that the GPU can decode HEVC. On a Linux machine
without that, there is no picture and no error event (parent's `--disable-gpu` test), so `onFailure` never fires.

## 5. File URL and MIME details

- `toLocalFileSrc` (`R/lib/LocalFiles.model.ts:243-248`) uses `new URL('file://' + path)`. A Node check of the same
  expression gives `file:///v/a%20#1.mp4` for `/v/a #1.mp4`, so the player asks for `/v/a `. `?` breaks in the same
  way, and a name that really contains `%20` is decoded to a space. Any file
  with a hashtag in its name will hit this. PartyViewer and ImageDetail already have this bug. Main's `pathToFileURL`
  escapes these correctly.
- `mediaMimeType` (263-271) gives a type only for mp4, m4v, m4a, webm and mp3. For mkv, avi and mov it returns
  `undefined`, so `<source>` has no `type` and Chromium looks at the content itself. That is what direct mkv play needs.
- `webSecurity: false` (`main/index.ts:587`) lets the renderer load `file://` paths from any folder.

## 6. Global state that conflicts with a second player

| State | Where | Effect of a second player |
| --- | --- | --- |
| One hosted DOM node (`parkingEl`, `playerWrapEl`) | `R/lib/transcript-playback.ts` | the host can never show two videos; mount a separate component |
| `playbackSessionAtom` through `takePlaybackSessionAtom` | `R/store/transcript-playback.ts:417,582` | adds the id to the saved playlist `vidbee.transcript.playlist` and replaces what the user was hearing |
| `playbackControlsAtom`, `playbackClockAtom`, `playbackSlotsAtom` | same file, 522, 432, 537 | must stay owned by the host |
| `playbackVolumeAtom`, `playbackRateAtom` | 477, 492 | sharing them means a video at 2x also speeds up the transcript |
| Sound | nothing pauses the global player when a Party video plays; `.pause()` is called only at `TranscriptPlaybackBar.tsx:122`, `TranscriptPlaylistPopover.tsx:194` and inside the host and player | **both play at once.** Call `pause()` from `playbackControlsAtom` when the viewer starts |
| Tray and dock menu | `R/hooks/use-app-icon-playback-menu.ts:31-80` | Play and Next always control the transcript player |
| Playback bar at the window bottom | `app-layout.tsx:543-546` | takes height from the viewer unless hidden |
| `player-host` generation counter | `main/lib/player-host.ts:46-49` | harmless, it only affects logging |

## 7. What a normal player has and this one lacks, by how much it is missed

The comparison with mpv, VLC and Haruna is general knowledge, not measured here.

1. Starts any file at once. Here mkv, mov and avi wait for a full copy or transcode.
2. Plays on open, with keys working at once. Here there is no autoplay and no initial focus.
3. Remembers volume and mute. Here they are lost on restart, and per file in the bare use.
4. Next and previous file in the folder by key, and continue at the end. Here only the transcript playlist has it.
5. Resume where the user stopped. Here only for downloads.
6. Mouse wheel changes the volume. Missing.
7. Subtitles from a `.srt` or `.ass` next to the video or inside the mkv, and a choice of audio track. Missing.
8. Loop one file (most of this library is short portrait clips), then A-B loop. Missing.
9. Frame step (`,` and `.`) and save a frame as a picture. Missing.
10. Window that fits the video, and always on top. Missing; picture-in-picture covers part of it.
11. Smaller things: thumbnail previews on the seek bar, media information, 5 s and 60 s steps, chapters, rotate, zoom,
    audio and subtitle delay, speed beyond 2x, software decoding of HEVC.

Items 1 to 6 decide whether it feels like a player. Item 8 is cheap. Items 1 to 5 fit in a first version.

## 8. Recommended shape

1. New viewer component that mounts `TranscriptVideoJsPlayer` with a file URL. On open, pause the transcript player,
   focus the player and call `play()` from `onControlsReady`.
2. Try the original file first. Fall back to `Player.Attach` only when `onFailure` fires, or when metadata has loaded
   and `videoWidth` is 0 or no frame arrives for a file that ffprobe says has video.
3. Fix `toLocalFileSrc` by escaping each path part, with a test for `#`, `?` and `%`.
4. Own volume, mute and speed atoms saved in localStorage. Resume with `planResumeSeek` and a key made from the file's
   path, size and mtime. Skip short clips. The store keeps the newest 100 entries, shared with transcripts, so give
   the viewer its own storage key.
5. Before the fallback is used for whole folders, add cancel, progress and a size limit for `html5-preview`.

## 9. Not verified

- Look of the stock skin now that the CSS overrides do not match.
- `audioTracks` in Electron 43; whether Chromium offers MPRIS media keys here (no app code sets `mediaSession`).
- Direct play of H.264 10-bit and truehd audio. mov and m4v with AAC play. An unsupported audio codec plays silently
  without an error, so "convert only on failure" needs the probed codec.
- Conversion speed for 4K and from disk.

## 10. Decisions for the owner

1. **Files the app converts today (mkv, mov, avi).** Recommended: play the original at once and convert only when that
   fails. Alternatives: always convert as now, or hand such files to an external player.
2. **Converted copies on disk.** Recommended: keep the newest up to a size limit and delete the rest. Alternatives:
   clear them when the app quits, or never delete as now.
3. **A transcript is playing when a video opens.** Recommended: pause the transcript. Alternative: let both play.
4. **Resume for plain files.** Recommended: only for longer videos, because most of the library is short clips.
   Alternatives: always, or never.
