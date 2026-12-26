---
type: Research
title: Main-process support for a folder of videos
description: What VidBee already has for choosing, listing, probing and changing video files, what is missing, and how a new RPC group is added.
---

# Main-process support for a folder of videos

Source paths are relative to `apps/desktop/` unless they start with a root folder name. Read at commit `8c30fd09` on 2026-12-25. Nothing was built, tested or launched. "Verified by command" means a one-off read-only or synthetic check.

## Short answer

- The folder dialog, open, reveal, poster and probe parts exist. **No code lists the videos of a folder, stores video dimensions, renames a file or uses the system trash.**
- The Parties guess in the brief is wrong: Parties neither walks folders for videos nor stores width, height or duration.
- The renderer may already load any `file://` path. Listing needs a new RPC. Playing does not.
- Build one small group `VideoFolders` with `List` (names, sizes, dates, at once), `Probe` (batches of up to 32) and `Trash`. Copy the way `DownloadGroups` (commit `fc632b34`, 2026-12-25) was added.
- Two existing defects affect this feature: `toLocalFileSrc` breaks on `#`, `?` and escapes such as `%25` in file names, and `probeLocalMedia` ignores rotation and cover-art streams.

## 1. Choosing a folder and acting on files

| Need | Existing piece | State |
| --- | --- | --- |
| Choose a folder | `Files.SelectDirectory` in `src/shared/Files.rpc.ts`; `src/main/lib/Files.layer.ts:317-324`; `directoryDialogProperties` in `src/main/lib/FilesPolicy.model.ts:271` | Reuse. Returns path or null |
| Show in file manager, copy | `Files.OpenFileLocation` (`Files.layer.ts:478-500` reveals a file, opens a directory); `Files.CopyFileToClipboard` | Reuse |
| Open in default app | `Files.OpenFile`; `Files.layer.ts:508-519` | Reuse. If VidBee becomes the default video app, this opens VidBee again |
| Delete | `Files.DeleteFile`; `Files.layer.ts:656-708` | **Permanent** `unlink` (`:674-680`), also removes an empty directory (`:683-693`) |
| Trash | none. `rg trashItem` over `src` and `packages` returns 0 hits | New, `shell.trashItem` |
| Rename | none for plain files. `Parties.Rename` renames a party | New if wanted |
| Move | only `Parties.MoveMedia` for party items (`src/main/lib/parties/PartyOperations.ts:51`) | Not reusable |
| Open With path | `src/main/index.ts:496` accepts an argument only if `localMediaKind(arg) !== null && existsSync(arg)` | A folder argument is dropped today |

`planDownloadHistoryFileDeletion` (`src/shared/DownloadFileDeletion.model.ts`) works on history rows: it keeps files that other rows use. It is not a delete policy for arbitrary files. A trashed file can still belong to a history row or a party item, so the gallery needs its own rule (section 10, decision 1).

`import-local-media.ts:160-235` is the wrong entry for playing: it stores each file as a completed download with `durationMs: null` (`:229`) and enqueues transcription. A folder view must not call it.

## 2. Listing files

No generic listing exists. Nearest code:

- `LocalPoster.layer.ts:165-182` `firstMedia`: `readdir`, filter by extension, `stat` each entry in sequence, sort, return only the first. Useful as a pattern, but private to that layer.
- Parties: `src/main/lib/parties/PartyScan.ts:200` `matchCompleted` walks completed **queue tasks**, not folders; `src/main/lib/legacy/PartyDownloads.driver.ts:81-95` reads `*-profiles` JSON folders, not media.
- `src/main/lib/video-library-files.ts:21-90` `groupVideoFiles` **moves** a video into its own folder with companions.

`docs/video-library-folders.md` explains the measured "median 1 video per folder": VidBee puts each finished download into `<channel>/<video filename>/`. A flat listing of a channel folder is therefore nearly empty. Subfolders matter (decision 2).

No file watcher exists (`rg "fs\.watch|chokidar"` over `src` and `packages` returns nothing).

## 3. Media kind: four extension lists that disagree

| Where | Video extensions |
| --- | --- |
| `src/main/lib/LocalMediaDialog.model.ts:40-55`, used by `localMediaKind` (`:160`) | 3gp avi m4v mkv mov mp4 mpeg mpg webm wmv |
| `src/main/lib/import-local-media.ts:23-34` (legacy copy) | same ten |
| `src/renderer/src/lib/MediaKind.model.ts:94-110` | mp4 m4v mkv webm mov avi flv wmv ts m2ts mts mpg mpeg 3gp ogv |
| `src/main/lib/LocalPoster.layer.ts:25`, `local-poster-args.ts:10` | mp4 mkv webm mov m4v avi ts flv |

A `.flv` or `.ts` would be refused at launch but get a poster. A `.wmv` or `.3gp` would be listed without one. Put one `LiteralKit` list in `src/shared/` and let the new code and the launch check use it. `.ts` is also TypeScript: only a probe can tell, so an entry that has no video stream must leave the grid.

## 4. Probing width, height and duration

- `src/main/lib/media-probe.ts:20-45` `probeLocalMedia(file, signal?)` runs the bundled `ffprobe` with `-protocol_whitelist file,pipe` and a 30 s timeout. It returns format duration and stream width, height and codec. Callers: `agent-capability-host.ts:273`, `media-transform-executor.ts:196`, `video-dubbing.ts`.
- Gaps: no cache, no concurrency limit, `JSON.parse(...) as LocalMediaProbe` without a schema (`:44`), no pixel format.
- **Rotation is lost.** Verified by command: a synthetic 640x360 clip with a 90 degree display matrix gives `width 640, height 360` and an empty `side_data_list`. Adding `stream_side_data=rotation` returns `rotation: 90`. Phone clips would get a landscape tile for a portrait video.
- **Cover art looks like video.** The query omits `stream_disposition=attached_pic`, so an embedded picture is also `codec_type: video`. Verified by command that `stream_disposition=attached_pic` returns the flag.
- `src/main/lib/PlayableMedia.layer.ts:229-233` probes codec and `pix_fmt` to choose `original`, `remux` or `transcode`. It does not return dimensions. Keep it for the player; do not probe each tile with both.
- `ffprobe` is bundled beside `ffmpeg` (`src/main/lib/Ffmpeg.service.ts:28-31` fails if either is absent).

Cost from the given measurement: 361 probes at 4 in parallel took 4.8 s, so a batch of 32 takes about 0.43 s and the largest folder (138) about 1.8 s. A cached second visit needs only `stat`.

The `<video>` element could deliver the same facts, but only for mounted tiles. A masonry layout needs the ratio before a tile is mounted, so probing in main is the right source.

## 5. Posters

`LocalPoster` (`src/main/lib/LocalPoster.service.ts:28-33`, `pathFor(request)`) through `Thumbnail.GetLocalPoster`:

| Property | Value | Evidence |
| --- | --- | --- |
| Size and format | JPEG, width at most 320, height follows | `LocalPoster.layer.ts:26`, `:87-102` |
| Frame | 1 s, then 0 s if that fails | `:27`, `:105`, `:207` |
| Location | `<userData>/thumbnails/poster-<key>.jpg`, returned as a `vidbee://thumbnails/...` address | `:160`, `:255`, `:219` |
| Key | sha1 of `path:mtimeMs:size` | `local-poster-args.ts:68-72` |
| Limit | 2 renders at once, 20 s each | `:28-29`, `:239` |
| Same file asked twice | one shared render | `:250-253` |
| Pruning | **none** | `rg "prune\|evict\|maxAge\|LRU"` over both poster and thumbnail files: 0 hits |

The renderer side is `useLocalPoster` (`src/renderer/src/hooks/use-local-poster.ts`). It waits in `queuePoster`, at most 8 requests at once, newest first (`src/renderer/src/lib/media-requests.ts:18-66`), because main refuses more than 64 native operations per window (`src/main/ipc/ElectronRpcAdmission.service.ts:85`).

320 px is too coarse for a wide tile on a HiDPI screen. If the grid shows tiles above about 160 CSS px at 2x, add an optional width (320 or 640) to `LocalPosterRequest` and to the key. The key contains no width today, so changing the constant alone would keep serving old 320 px files. Since a first video frame appears in 15 to 32 ms, posters are for the still grid and for files Chromium cannot decode, not for hover.

## 6. Path access policy

- There is no allowlist. `sanitizePath` (`FilesPolicy.model.ts:158`) only trims spaces and quotes at both ends. `Files.OpenFile`, `FileExists` and `DeleteFile` accept any path.
- The window runs with `sandbox: false`, `contextIsolation: true`, `webSecurity: false` (`src/main/index.ts:584-587`). The CSP allows `file:` in `img-src`, `media-src` and `connect-src` (`src/renderer/index.html:7`).
- `vidbee://` serves only the renderer files and userData (`src/main/index.ts:973-1016`). It cannot serve a gallery folder and does not need to.
- So a new listing RPC grants the renderer nothing new in kind, but it makes discovery easy. Return only video files and folder names, never other file names or content.

**Defect to fix first.** `toLocalFileSrc` (`src/renderer/src/lib/LocalFiles.model.ts:243-248`) builds `new URL("file://" + path)` without encoding. Verified by command with the same expression:

```text
/v/a #tag.mp4   -> file:///v/a%20#tag.mp4    (#tag.mp4 becomes the fragment)
/v/what?.mp4    -> file:///v/what?.mp4       (.mp4 becomes the query)
/v/100%25.mp4   -> file:///v/100%25.mp4      (names the file 100%.mp4)
```

Titles with hashtags are common in social media downloads. `parseLocalFileLink` (`:170-199`) in the same file already escapes `#` and `?`. The party viewer and the transcript player also use the broken helper (`PartyViewer.tsx:402`, `TranscriptPlaybackHost.tsx:149`). Fix the helper, not only the gallery.

## 7. Adding an RPC group, with `DownloadGroups` as the example

`DownloadGroups` is the newest group. Party faces (`a53b0414`, same day) added two methods to the existing `PartyRpcs`. Older groups (`Files`, `Thumbnail`) wrap replies in `Completion` with `DownloadsFailure` through `makeCompletionRpc` (`src/main/ipc/CompletionRpc.layer.ts:29`), because they keep old IPC behaviour. **New groups use a plain success and `DesktopOperationError`** (`src/shared/DesktopOperation.errors.ts:17`).

Code, in design order:

1. `src/shared/VideoFolders.model.ts`: schemas (`DownloadGroups.model.ts` is the pattern).
2. `src/main/lib/VideoFolders.service.ts`: `Context.Service` contract (pattern `LocalPoster.service.ts:28`).
3. `src/main/lib/VideoFolders.layer.ts`: Layer over a host interface for `readdir`, `stat`, `ffprobe` and `trash`, with `makeLimiter(4)` from `Concurrency.layer.ts:34`. The Electron and `node:fs` adapter goes into a driver file.
4. `src/shared/VideoFolders.rpc.ts`: `RpcGroup.make(Rpc.make("VideoFolders.List", { payload, success, error }))` (`DownloadGroups.rpc.ts:20-31`).
5. `src/shared/Desktop.rpc.ts:85`: add the group to `DesktopPartiesRpcs`.
6. `src/main/ipc/VideoFoldersRpc.layer.ts`: `VideoFoldersRpcs.toLayer(VideoFoldersRpcs.of({...}))` (`DownloadGroupsRpc.layer.ts:21-33`).
7. `src/main/FoundationServer.entry.ts:78-80`: widen the `parties` layer type.
8. `src/main/index.ts:1148-1151`: add the handlers to `Layer.merge(partyHandlers, downloadGroupHandlers(...))`.
9. `src/renderer/src/runtime/VideoFoldersClient.entry.ts`: functions around `withMountedClient` (`PartyClient.entry.ts:130-142`). Its error type already includes `DesktopOperationError`.

`ElectronRpcServer.driver.ts`, `foundation-boot.ts`, `ElectronRpc.model.ts` and `RendererCapabilities.*` changed when Parties was first mounted (`c98119e4`). `DownloadGroups` needed none of them, because it joined the same mount.

Registries, all changed by `fc632b34` unless noted:

| File | Entry |
| --- | --- |
| `port-units.json` and `port-units.baseline.json` | one row per new file: `file`, `partition: "strict"`, `capability`, `environments` |
| `tsconfig.ported.node.json`, `.web.json`, `.test.json` | each strict file in the projects of its environments |
| root `biome.jsonc` and `biome.legacy.jsonc` | include in the first, exclude with `!**/...` in the second |
| `scripts/desktop-foundation/tsconfig.strict-shared.json` | the two `src/shared` files |
| `docs/effect-port/reports/9.0-shared-ledger.json` | generated: `node scripts/desktop-foundation/shared-ledger.mjs --write` (last lines of that script). It counts every `export const X` with `export type X` in `src/shared` |
| `docs/effect-port/PLAN.md` | dated amendment for the added procedures |
| root `package.json` | `check:desktop:ported` file list, and `test` if a new spec needs a runner |
| `packages/i18n/src/locales` | 14 locale files for new texts |

Tests that fail until updated:

- `test/mcp-parity.spec.ts`: reads every `src/shared/**/*.rpc.ts` (`:18-31`), so the row is needed at once.
- `test/parties/PartyIntegration.spec.mjs:491`: the exact key list of `DesktopPartiesRpcs`, and its mounts (`:107`).
- `test/parties/PartyTransport.spec.mjs:45`: only if the new client is tested there.
- `test/downloads-contract-census.spec.ts:1035-1060`: pins line numbers of `send` calls in `src/main/index.ts` and of existing call sites in the renderer. Any line added above them needs a move table. Keep edits to `index.ts` minimal and put new code in new files.

**Streams.** All eleven `stream: true` procedures in `src/shared/*.rpc.ts` are long-lived `Subscription(...)` watches with a registration token (`DocumentDelivery.model.ts:148`). None is a finite result stream, and none lives in `PartyRpcs` or `DownloadGroupsRpcs`. The client can own plain streams (`ElectronRpcClient.layer.ts:609-652`, `consume` `:712-773`), and its documentation shows `Rpc.make("Watch", { success: S.String, stream: true })` (`:803`). That a finite plain stream works through this transport is **UNVERIFIED**. Batched `Probe` calls need no new transport behaviour, are easy to cancel by not sending the next one, and let visible tiles go first. Use batches.

**Mount condition.** The merged group is mounted only if `desktopSubscriptionTransport()` returns a transport (`src/main/index.ts:1139-1154`). Otherwise `withMountedClient` rejects with `UnknownProcedure`. When that happens in practice is UNVERIFIED. The gallery needs an error state for it.

## 8. MCP parity rule

`goals/mcp-agent-parity/SPEC.md:26-29` and `PLAN.md:35` (there is no `docs/goals`): one implementation, one schema (`defineMcpSchemaTool`, `src/main/mcp/tool.ts:141`), the same safeguards, and a dialog becomes an absolute-path field. "A new window action needs a row in the table before the tests pass." New open rows are refused (`test/mcp-parity/Parity.check.ts`), and `windowOnly` accepts only the twelve reasons in `Parity.model.ts:5-18`.

| Procedure | Row in `test/mcp-parity/Parity.table.ts` |
| --- | --- |
| `VideoFolders.List` | `tool('list_folder_videos directory')`, read-only, paged with `mcpPage` |
| `VideoFolders.Probe` | `tool('list_folder_videos details=true')`; the check accepts a boolean field with that value |
| `VideoFolders.Trash` | `tool('preview_trash_videos trash_videos')`; preview returns a revision as `file-tools.ts:115-122` does |
| `Files.SelectDirectory` (`:137`) | add `list_folder_videos directory` to its uses |
| opening the gallery or player on screen | `windowOnly('navigation')` or `windowOnly('playback surface')` if it is an RPC |

Reuse the `absolute` path schema of `src/main/mcp/file-tools.ts:27-32`. `file-tools.ts:93` states "Never take a deletion path from the caller": a trash tool with free paths would break that rule, so bind it to entries of a previous listing. A new tool also changes the recorded `mcp--tools-list` golden (`goals/mcp-agent-parity/history/2026-12-25-app-goldens.md`).

## 9. Schema sketch

Not compiled. Add `$I.annoteSchema(name, { description })` and an exported type to each. Names and combinators are those used in `DownloadGroups.model.ts`, `PartyFolders.model.ts` and `DocumentDelivery.model.ts`. JSDoc with an example, `@category` and `@since` is required for each export.

```ts
const $I = $DesktopId.create("shared/VideoFolders.model");
const Path = S.NonEmptyString.check(S.isMaxLength(4096));
const Whole = S.Int.check(S.isGreaterThanOrEqualTo(0));

/** Path, size and time together say whether cached facts still hold. */
export const VideoRevision = S.Struct({ path: Path, size: Whole, mtimeMs: S.Finite });
export const VideoEntry = S.Struct({ ...VideoRevision.fields, name: S.NonEmptyString });

/** Pixel size as shown, after rotation. A missing duration is null, never 0. */
export const VideoFacts = S.Struct({
  width: Whole, height: Whole, durationMs: S.NullOr(Whole),
  videoCodec: S.String, audioCodec: S.NullOr(S.String),
});
export const ProbeResult = S.Union([
  S.TaggedStruct("Probed", { ...VideoRevision.fields, facts: VideoFacts }),
  S.TaggedStruct("Unreadable", { path: Path, reason: LiteralKit(["missing", "not-video", "timeout", "failed"]) }),
]);
export const FolderListing = S.Struct({
  path: Path, name: S.String,
  videos: S.Array(VideoEntry),
  known: S.Array(ProbeResult),                       // cached facts, so a second visit is complete at once
  folders: S.Array(S.Struct({ path: Path, name: S.String, videoCount: Whole })),
  truncated: S.Boolean,
});
// VideoFolders.List  { path, includeSubfolders }               -> FolderListing
// VideoFolders.Probe { videos: 1..32 VideoRevision }           -> S.Array(ProbeResult), input order
// VideoFolders.Trash { videos: 1..500 VideoRevision }          -> { trashed: Path[], failed: { path, reason }[] }

export class VideoFolders extends Context.Service<VideoFolders, {
  readonly list: (input: ListInput) => Effect.Effect<FolderListing, DesktopOperationError>;
  readonly probe: (videos: ReadonlyArray<VideoRevision>) => Effect.Effect<ReadonlyArray<ProbeResult>>;
  readonly trash: (videos: ReadonlyArray<VideoRevision>) => Effect.Effect<TrashResult, DesktopOperationError>;
}>()($I`VideoFolders`) {}
```

Flow: `List` returns names; the grid shows tiles with a neutral ratio; the renderer sends `Probe` for visible entries, then the rest in batches of 32, two at a time; badges and ratios fill in. Apply ratios for a whole batch in one state update so the masonry shifts once per batch. `failed` for one file never fails the batch.

Rules for the Layer: `stat` follows links and only regular files count; skip hidden files and zero bytes (as the poster code does, `LocalPoster.layer.ts:195`); compare `size` and `mtimeMs` before `trash`, so a replaced file is not trashed; bound the facts cache (`HashMap`, for example 5,000 entries in memory). A disk cache is not needed for the first version: the largest folder costs 1.8 s once per app start.

## 10. Decisions for the owner

1. Removing a video: system trash (recommended), permanent delete as today, or no removal in version one.
2. Subfolders: show subfolder tiles with a switch "include subfolders" (recommended), always recursive, or flat only. With a median of 1 video per folder, flat only shows an empty page for most channel folders.
3. Agent access: `list_folder_videos` for any absolute folder path (recommended, as the parity goal asks), or only folders below the download library.

## 11. Not checked

- A finite `stream: true` reply over the Electron transport, and the mount condition in section 7.
- `shell.trashItem` on external or network drives. It can fail there, so the per-file `failed` list is needed.
