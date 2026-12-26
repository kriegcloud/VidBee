---
type: Research
title: How a player and a folder gallery fit the rest of VidBeep
description: What records, Parties, settings, repository checks and past decisions mean for playing files and browsing folders, with three slices.
---

# How a player and a folder gallery fit the rest of VidBeep

Read on 2026-12-25 at `8c30fd09`. Only `bun run packets:check` was run, and it passed. Paths starting with
`main/`, `shared/` and `renderer/` are under `apps/desktop/src/` (`renderer/` means `renderer/src/`).

## Answer

- No recorded decision forbids a player or a folder gallery. Several fix how it must behave.
- A plain file is not a VidBeep record and has no party. It becomes one only when imported.
- The action **Transcribe** needs no new procedure. `Transcript.ImportLocal` does it, without a copy.
- Match folder files to records with one map in the renderer. Do not call `findExisting` per file.
- The default library gives each video its own folder, so a gallery of direct children looks empty.
- Put new procedures in a new group at the outer mount. Extending `Files.*` changes frozen contracts.

## Constraints already decided

| Rule | Source |
| --- | --- |
| Files move only on explicit selection. No background rename. | `explorations/parties-media/decisions/2026-12-16-directory.md`, `goals/parties-media/SPEC.md:15-17` |
| Being linked to a party and appearing in a file are separate answers. | `explorations/party-media-links/decisions/2026-12-24-link-meaning.md` |
| A party link stores a download and its files. It survives clearing history. | `explorations/party-media-links/README.md:33` |
| The gallery stays still. A 67 px jump was a defect. Selection moves the first tile by 0 px. | `docs/plans/party-library/13-interface-plan.md:60,111` |
| Preview and selection are different controls. | `13-interface-plan.md:111` |
| **Close viewer** takes focus on entry, closing returns it to the tile, Back restores scroll and filters. | `14-interface-verification.md:46-47`, `12-interface-inventory.md:57,60` |
| App screens use the **True-black flat** direction with a black media ground. | `13-interface-plan.md:105` |
| A goal needs a brief with five parts and Benjamin's recorded confirmation, or a named request. | `explorations/README.md:28-41` |

The shared player `renderer/components/transcript/TranscriptVideoJsPlayer.tsx` has known faults in a
narrow pane and an oddly named time control (`14-interface-verification.md:197-199, 604-657`).

## Launch path today

- `isLaunchMediaArg` (`main/index.ts:489`) accepts an existing path with a known extension. A folder
  and a `file://` address are ignored.
- `flushPendingMediaImports` (:513) waits for the window **and** the task queue, then calls
  `importLocalMediaForTranscription` (:530). Transcription starts at once.
- `handleMediaArgv(process.argv)` runs **twice** at startup (:1220 and :1247). Import tolerates it
  because it finds the record it just made. A player would open the file twice.
- Other callers are `second-instance` (:1035) and `open-file` (:1080).
- Playing needs the window only, so it must not wait for `isTaskQueueReady` (set at :1216).
- The import result opens the transcript page (`renderer/hooks/use-import-local-media.ts:53`, `renderer/app-layout.tsx:439`).

## How files, records and Parties relate

| Thing | Where | Key |
| --- | --- | --- |
| Download record | Task in `TaskStore`, SQLite `tasks`; history is a projection | task id |
| Transcript | `transcripts`, index `idx_transcripts_download` (`packages/db/src/transcripts.ts:78`) | download id |
| Party media | `content` and `occurrence(path, stamp, current, available)` (`main/lib/parties/PartySchema.ts:61-69`) | path |
| Party link | `party_link(task_id, party_id)`, `party_item` (:758,:766) | task id |
| Plain file | nowhere | none |

An `occurrence` is only created for a file of a download. Both ways in need a task
(`PartyScan.ts:402`, `PartyEvidence.ts:714`); the third refreshes an existing row (:939).

### Finding the record for a path

| Way | Cost | Use |
| --- | --- | --- |
| `findExisting` (`main/lib/LocalImport.layer.ts:104-127`) | Pages 200 tasks at a time over the whole queue, per path. A folder costs files × tasks. | Import only |
| One path map from `downloadRecordsAtom` (`renderer/store/downloads`) | One pass over records the window already holds. No call to main. | **Gallery cards** |
| `location(path)` (`PartyEvidence.ts:557`) | Point lookup on unique index `occurrence_current` (`PartySchema.ts:69`) | Party of a file |
| SQL on `tasks` | Table scan. Its indexes cover status, group, retry and parent only (`packages/db/src/task-queue.ts:92-117`). | Avoid |

History rows omit `memberPaths`, the extra files of a multi-file download (`docs/effect-port/PLAN.md:620`).
Those files need the `occurrence` lookup or one pass over tasks in main. `findExisting` compares resolved
paths without following symlinks, and a map must do the same. UNVERIFIED: I timed neither lookup.

## What import does

`makeLocalImport` (`main/lib/LocalImport.layer.ts:68-273`), per path and in series:

1. Reject an unknown extension as `not-media` (:152) and an absent file as `missing` (:156).
2. Reuse a completed task for that path (:161).
3. Otherwise `importCompleted` records a finished task with `source: "local-import"` (:177, :236). The file stays put.
4. `enqueueImported` starts transcription (:240), also for a reused record.

So **Transcribe** on a playing file is `useImportLocalMedia().importMediaPaths([path])`. It adds
the history row and opens the transcript page.

**A later move.** A video record whose file lies inside the configured download folder or a party folder
is moved to `<folder>/<name>/<name>.mp4`. `ownedVideo` (`main/lib/video-library-host.ts:56`) checks
kind, status and place, not whether the record was a local import. Files outside stay
(`docs/video-library-folders.md:20-23`). A loose file in the library can therefore move after
**Transcribe** while it plays, so the page should then follow the record id. The effect on an open
`<video>` is UNVERIFIED.

**Default folder layout.** `~/Downloads/VidBee/<channel>/<video filename>/<video filename>.mp4`, with
captions and notes beside it (`docs/video-library-folders.md:7-18`). The base is the `downloadPath` setting or
`main/lib/DesktopQueueHost.layer.ts:506`. This fits the measured median of one video per folder.

## Settings

- `shared/Settings.model.ts:56` lists 42 keys. None concerns a player or gallery.
- Adding one: an **optional** field in `AppSettings` (`shared/types/Desktop.model.ts:953`), then the key in
  `SettingKey` (:56), `SettingUpdate` (:127) and `SettingValue` in `Settings.model.ts`.
- The last one added, `tiktokSignIn`, also touched `shared/types/ipc.ts:80` (kept out of the frozen
  type), `compatibility/shared/agent-settings.ts:165`, `main/mcp/settings-tools.ts`, the settings page,
  three settings tests, two MCP goldens and 14 locales.
- Recommendation: no setting in these slices. Keep volume, sort and tile size in renderer storage.

## Names and labels

- The product is **VidBeep** in the window: `productName` (`apps/desktop/electron-builder.yml:2`), 114 uses in
  `en.json`. The 15 uses of VidBee there are the VidBee Cloud service or older leftovers. Ids, folders
  and the `vidbee://` scheme keep the old name. Labels should say VidBeep, not VidBee.
- Reuse existing texts in `packages/i18n/src/locales/en.json`: **Open File Location** (:411),
  **Open Folder** (:412), **Delete File** (:419), **Transcribe** (:1718).
- Change `en.json` first, then translate all 14 locales. `apps/desktop/scripts/check-locales.js` rejects
  missing, empty, extra and copied English strings over 12 characters.
- Schemas in `X.model.ts`, procedures in `X.rpc.ts`, contract in `X.service.ts`, implementation in `X.layer.ts`.

## Extension, CLI, agents and upstream

- A search of `apps/cli` and `apps/extension` for import, open-file and launch-argument code found
  nothing, so neither needs a change. CI still checks both and builds the extension.
- Agents are affected. `apps/desktop/test/mcp-parity/Parity.table.ts` must list every procedure with a
  tool or a reason. `import_media` and `open_download_file` already exist.
- Upstream compatibility does not matter. `README.md:26-29` calls this a personal hard fork without
  releases, verified on Linux only. The frozen legacy interface inside the repository does matter.

## Adding a procedure

**Do not extend `Files.*`.** `Files.SaveImageCopy` (`7c03ec94`) touched 57 files, including the frozen
interface fixture and its digest, and needed an approved amendment.

**Add a group at the outer mount.** `DesktopPartiesRpcs = DesktopTranscriptRpcs.merge(PartyRpcs,
DownloadGroupsRpcs)` (`shared/Desktop.rpc.ts:85`). `docs/effect-port/PLAN.md:656` records that this
leaves the frozen interface unchanged. Copy commit `fc632b34`. The name `Player` is taken by the
transcript player (`shared/Player.rpc.ts:26-40`), so use another, for example `Playback` and `VideoFolder`.

Bookkeeping for each new ported file:

- `apps/desktop/port-units.json`, `port-units.baseline.json`, `tsconfig.ported.{node,web,test}.json`
- `biome.jsonc` (include), `biome.legacy.jsonc` (exclude), `check:desktop:ported` in `package.json:61`
- for `shared/`: `tsconfig.strict-shared.json` and `docs/effect-port/reports/9.0-shared-ledger.json`
- a row in the amendment table of `docs/effect-port/PLAN.md`
- tests that list groups: `PartyTransport.spec.mjs`, `PartyIntegration.spec.mjs`, `i4b-prep/renderer.spec.mjs`

## Gates for a pull request

| Gate | Where | Covers |
| --- | --- | --- |
| `bun run check` | CI | Shared ledger, type parity, doc examples, Effect rules, both Biome presets, `check:i18n`, all type checks, `port:check`, `check:desktop:ported` |
| `bun run test` | CI | Parties, transport, services, foundation, audit, packages, contract census, MCP parity |
| `bun run port:check` | CI, pre-commit | Ported files list does not shrink |
| `bun run deps:check` | CI | Dependency catalog |
| Linux package, extension build | CI | Builds |
| `bun run packets:check` | **Local only** | Explorations and goals structure |
| `bun run test:golden` | CI (`build.yml`) | Recorded outputs, MCP tool list |
| `bun run docs:check`, `test:foundation:packaged` | **Local only** | Doc examples, packaged journeys |

`test:golden` is recorded as failing here on an untouched `main`, because the installed Brave asks for an
extra name (`docs/audits/2026-12-25-parties-quality-loop.md`, Backlog P2). Compare its other results.

## Traps recorded in history

1. **Census lines.** `test/downloads-contract-census.spec.ts:1013,1035` pins line numbers of calls in
   `app-layout.tsx` and `main/index.ts`. Both change here, so expect to record moves (`2cbe0d16`, `7a1beb0b`).
2. **Shared ledger.** Any edit in `shared/` needs a refreshed digest (`cb96e7e1`, `5099ccb2`).
3. **MCP parity.** A window action without a tool or a reason fails (`153f704b`). A new tool changes `mcp--tools-list.json`.
4. **Large replies.** One oversized reply raises `CodecCapacity` and ends all calls of the window
   (`PLAN.md:569`). Page the folder listing.
5. **Overlays.** The sidebar draws above overlays inside the main view. A full-window player needs a portal (`7c03ec94`).
6. **Doc examples.** Each `ts` block in ported files needs an `**Example** (…)` title and must compile. `@example` throws.
7. **Slow tests.** The first renderer test of a file needs 20 seconds (`88d5db6d`). `[test-slot] waiting` is normal.
8. **Layout.** Isolate Arabic names, check long German labels (`96d45b08`), keep controls still (`8add2320`).
9. **Library schema.** A new Parties schema version needs new packaged fixtures (`e43ca1d8`). These slices need none.

## Three slices

Each slice also needs 14 locales, `Parity.table.ts`, census moves, the bookkeeping above and tests.

### 1. Open a video and play it

VidBeep appears in **Open With** and plays the file. One button, **Transcribe**, turns it into a record.

| Part | Files |
| --- | --- |
| Launch | `main/index.ts`: send videos to a play request, drop the repeated startup argument, accept `file://`, do not wait for the queue |
| Launcher | `linux.mimeTypes` in `apps/desktop/electron-builder.yml:153` (read by `app-builder-lib` `LinuxTargetHelper.js:260`). The installed `vidbee.desktop` needs the same line: I found nothing in the repository that writes it |
| Contract | NET-NEW `shared/Playback.model.ts`, `Playback.rpc.ts`, `main/ipc/PlaybackRpc.layer.ts`, `renderer/runtime/PlaybackClient.entry.ts`; edit `shared/Desktop.rpc.ts`, `main/FoundationServer.entry.ts` |
| Page | NET-NEW `renderer/pages/VideoPlayer.tsx`; edit `renderer/router.tsx`, `renderer/app-layout.tsx` |

Accept when a cold start and a running app each open one player, no task is created, and a file that cannot
play says so, including HEVC without a GPU, which gives neither picture nor error event (known measurement).

### 2. Open a folder as a gallery

Masonry grid with poster, duration, resolution and muted play on hover. A click opens the slice 1 player.

| Part | Files |
| --- | --- |
| Listing | NET-NEW `shared/VideoFolder.model.ts`, `VideoFolder.rpc.ts`, `main/lib/VideoFolder.service.ts`, `VideoFolder.layer.ts`, `main/ipc/VideoFolderRpc.layer.ts`, a client. Paged, ffprobe with a cache by path, size and time |
| Posters | Reuse `main/lib/LocalPoster.layer.ts` (320 px, two at a time, cached) |
| Page | NET-NEW `renderer/pages/VideoFolder.tsx` and tile component; edit router and layout |
| Entry | Folder argument in `main/index.ts`, `inode/directory` in the launcher, `Files.SelectDirectory` for **Open folder** |

Accept when a channel folder with one video per subfolder shows every video and nothing shifts while posters arrive.

### 3. Connect the gallery to records

| Part | Files |
| --- | --- |
| Record of a file | NET-NEW pure path map over `downloadRecordsAtom`; party through a small addition to `shared/VideoFolder.rpc.ts` that calls `location(path)` |
| Card menu | **Open transcript** or **Transcribe**, **Open File Location**, copy, **Delete File**; party link through `partyLinkRequestAtom` for records only |
| Selection | Reserved action bar. Reuse `Files.*` and `Transcript.ImportLocal` |

Accept when a downloaded file opens its transcript, a plain file offers **Transcribe**, and deleting a record's file asks first.

UNVERIFIED for all slices: whether Dolphin lists VidBeep after the MIME change. That needs the packaged build.
