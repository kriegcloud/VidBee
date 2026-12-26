---
type: Research
title: Opening files and folders from the operating system
description: What VidBee does today when Dolphin hands it a video or a folder, and what must change so it plays the video or opens the gallery.
---

# Opening files and folders from the operating system

Read from source at `8c30fd09`. The app was not started and no tests or builds were run. `index.ts` below means `apps/desktop/src/main/index.ts`.

## Verdict

1. VidBee already accepts video paths at cold start and through `second-instance`, but the result is wrong for "Open With". It **imports and transcribes** the file instead of playing it.
2. Folders do nothing. `file://` URIs are dropped silently. Dolphin sends plain paths, so only the GNOME-family launchers hit the URI problem.
3. The launcher needs one `MimeType` line. electron-builder's key for it is `linux.mimeTypes`. The installed launcher on this machine is a separate hand-kept file that never receives electron-builder changes.
4. Nothing in the renderer shows before yt-dlp is ready (`KernelGate`), so a player must sit outside that gate.
5. A separate light player window is feasible. The share-capture window is a working precedent.

## 1. What happens today

### Entry points

| Route | Code | Result |
| --- | --- | --- |
| Cold start argv | `handleMediaArgv(process.argv)` at `index.ts:1220` and again at `1247` | import, twice (see below) |
| Second launch | `second-instance` `index.ts:1026-1037`: deep links, `handleMediaArgv(argv)` 1035, `activateMainWindow()` 1036 | import, main window raised |
| macOS `open-file` | `index.ts:1078-1081`: `preventDefault()`, `queueMediaImport(filePath)` | same import |

The losing instance calls `app.exit(0)` (`index.ts:1038-1042`). `VIDBEE_ALLOW_MULTIPLE_INSTANCES=1` skips the lock (`1022-1023`).

### The filter

`isLaunchMediaArg` (`index.ts:489-497`) rejects empty args, `-…` and `vidbee://…`, then returns `localMediaKind(arg) !== null && existsSync(arg)`. `localMediaKind` (`lib/import-local-media.ts:102`) looks at the extension only. Video extensions are 3gp avi m4v mkv mov mp4 mpeg mpg webm wmv. Missing: ts, m2ts, flv, ogv.

A Node simulation of that function gave:

| Argument | Accepted |
| --- | --- |
| Plain path, also with spaces and `#` | yes |
| `file:///…` URI of the same file | **no** (`existsSync` on the raw URI) |
| Folder, as path or URI | **no** (no media extension) |
| Folder named `folder.mp4` | **yes** (no `isFile` check) |

- `second-instance` takes only `(_event, argv)`. Electron's `workingDirectory` argument is ignored, so a relative path typed in a terminal resolves against the first instance's folder.
- `queueMediaImport` (`502-508`) has a weaker gate than the filter: a missing file with a media extension is still queued.

### The queue and the import

`flushPendingMediaImports` (`index.ts:513-541`) waits for `isRendererReady && isTaskQueueReady` (514), raises the main window, awaits `startDesktopTaskQueue()` (529), calls `importLocalMediaForTranscription(paths)` (530), then `sendToRenderer('media:imported', result)` (537). Errors are only logged.

`importLocalMediaFiles` (`lib/import-local-media.ts:160`, native twin `makeLocalImport` in `lib/LocalImport.layer.ts`):
- **The file is not copied or moved.** The record stores the original path.
- It pages through the whole queue, 200 rows at a time, to find an existing record (`findExisting`, `LocalImport.layer.ts:103-126`).
- It creates a **completed download record** through `queue.importCompleted` with `source: 'local-import'` (`import-local-media.ts:223`, `LocalImport.layer.ts:177`). It appears in the download history.
- **Transcription starts by itself**: it always calls `enqueueTranscription({ trigger: 'manual', … })`. The setting `autoTranscribeAfterDownload` does not stop this; it only gates `AutoTranscriptionCoordinator` (`lib/legacy/transcript-host.ts:354-386`).
- With `transcriptionProvider = 'cloud'`, opening a file queues a **cloud** transcription.
- Opening the same file again reuses a finished or active transcript but retries a failed or cancelled one (`packages/transcription/src/Enqueue.layer.ts`, `enqueue`).

Renderer: `app-layout.tsx:439` receives `media:imported`. `importApplicationSteps` (`hooks/RendererDownload.program.ts:222-241`) adds the history items, loads transcripts, navigates to `/downloads/$downloadId/transcript` and shows a "transcription started" toast.

### Faults found on the way

- **Double import at cold start.** The same argv is queued at 1220 and 1247. The first batch has normally left `pendingMediaPaths` by then, so the per-call duplicate check cannot see it. Expected effect: two navigations and two toasts. From code reading, not run: UNVERIFIED at runtime.
- **Lost event.** `app:renderer-ready` is sent when `KernelGate` mounts (`renderer/src/App.tsx:35`), but `app-layout`, the only `media:imported` listener, mounts after the kernel is ready. If the kernel never becomes ready, the import runs and the renderer never hears of it. UNVERIFIED at runtime.

## 2. What Dolphin and other launchers send

Desktop Entry spec (specifications.freedesktop.org, exec-variables): `%f` is one local path, `%F` a list of local paths, `%u`/`%U` URLs, where "Local files may either be passed as file: URLs or as file path". Only one of the four is allowed in an `Exec` line.

| Launcher | Sends for a local file with `%U` | Evidence |
| --- | --- | --- |
| KDE (Dolphin, KIO 6.33.0 installed) | **plain path** | `src/core/desktopexecparser.cpp:130`, tag v6.33.0: `url.isLocalFile() && fragment and query null ? QDir::toNativeSeparators(url.toLocalFile()) : url.toString()` |
| GIO (Nemo, GNOME, GLib 2.90.3 installed) | **usually a plain path, a `file://` URI when it has no local path**. Accept both | `gio/gdesktopappinfo.c` `expand_macro_single`, cases `u`/`U`: `g_strdup (uri)` |

- So `%U` is right as it stands and must stay: `vidbee://` links need it. VidBee must accept both forms, decoding URIs with `fileURLToPath`. `resolve('file:///x')` gives `/cwd/file:/x`, which is wrong.
- With several files selected, `%U` passes them all to one process, so one launch can carry many paths.
- KIO assumes a non-KDE app with `%U` and no `X-KDE-Protocols` also accepts http, https and ftp (`supportedProtocols()`, same file). Dolphin may then pass a remote URL as it is. The parser must reject what it cannot open with a visible message.

### Who becomes the default

`MimeType` carries no priority. Defaults live in `mimeapps.list`. On this machine `~/.config/mimeapps.list` sets the common video types to `vlc.desktop` and `inode/directory` to `org.kde.dolphin.desktop`. `xdg-mime query default` confirms vlc for mp4, matroska and webm, and dolphin for folders.

**Adding types to VidBee therefore only adds an "Open With" entry here.** On a machine without an explicit folder default, an app claiming `inode/directory` could be picked as the folder handler. Zed, Nemo, Filelight, Gwenview and Kate already declare it in `/usr/share/applications`; Haruna, mpv and VLC do not.

### MIME types to declare

From `/usr/share/mime/globs2` (shared-mime-info 2.5.1). The canonical names have changed for two formats. `/usr/share/mime/aliases` maps `video/x-matroska` to `video/matroska`, and `video/x-msvideo` and `video/avi` to `video/vnd.avi`. Declare old and new names, since older systems do not know the new ones.

```
video/mp4 video/x-m4v video/quicktime video/webm video/matroska video/x-matroska
video/vnd.avi video/x-msvideo video/mpeg video/3gpp video/x-ms-wmv inode/directory
```

Correction after the build: declare only the older names of Matroska and AVI. Few players list `video/matroska` and `video/vnd.avi`, so a program that compares names, such as `xdg-mime`, would take VidBeep as the default for them. Dolphin and GIO resolve the aliases and find the entry by the older names.

- Haruna 1.9.1 declares mp4, x-matroska, mpeg, ogg, quicktime, vnd.avi, mp2t, webm and x-ms-wmv, with `Exec=haruna %U`. mpv and VLC have much longer lists, also with `%U`.
- Do not copy those lists. Chromium cannot decode everything they name: mpeg4 in avi fails with `DEMUXER_ERROR_COULD_NOT_OPEN` (measured, from the brief). Declare avi, wmv, mpeg and 3gp only if the player has a clear "open in another player" fallback. Report 02 and 07 cover decoding.

## 3. Launcher file and packaging

**electron-builder** (installed `app-builder-lib` 26.18.0, `out/targets/LinuxTargetHelper.js`):
- `apps/desktop/electron-builder.yml` `linux:` has executableName, targets AppImage and deb, maintainer and `category: Utility`. It has no `mimeTypes`, `fileAssociations` or `desktop`.
- MimeType is built at 260-273 from `linux.mimeTypes`, each `fileAssociations[].mimeType` and one `x-scheme-handler/…` per `protocols` entry.
- That step overwrites the merged `linux.desktop.entry` (238-255). VidBee has `protocols`, so **a `linux.desktop.entry.MimeType` would be lost**.
- `fileAssociations` also writes its own shared-mime XML for each type (125-142) and applies to Windows and macOS. For standard types **use `linux.mimeTypes`**.
- `Exec` gets ` %U` by default (222-224). Setting `linux.desktop.entry.Exec` throws (207-208).
- macOS would need `fileAssociations` for "Open With". The `open-file` handler already exists.

**Installed launcher**, `~/.local/share/applications/vidbee.desktop`: `Exec=…/.local/bin/vidbee %U`, `MimeType=x-scheme-handler/vidbee;`, `Categories=AudioVideo;Video;`. The `vidbee` wrapper ends in `exec "$executable" "$@"`, so paths pass through unchanged.

**Sibling lane** (`feat/workstation-install`, read at `3ef0a99c`): `scripts/workstation-install/switch.mjs` does **not** generate this file. It refuses to run without an `X-AppImage-Version` line (159-161), rewrites only that line (229) and records `desktopSha256` (233). A search of its scripts finds no `MimeType`, `Exec` or `update-desktop-database`. So:
- A `MimeType` added by hand survives installs.
- A change to `electron-builder.yml` never reaches this machine's launcher.

**Proposal, no conflict with that lane:** keep the list once, in `electron-builder.yml` `linux.mimeTypes`. After the lane merges, `switch.mjs` also replaces the `MimeType=` line from that list in the same write as the version line (so `desktopSha256` stays right), then runs `update-desktop-database ~/.local/share/applications`. That cache (`mimeinfo.cache`) lists vidbee only for its link scheme today. Whether Plasma then needs `kbuildsycoca6` is UNVERIFIED. Never write `mimeapps.list`.

## 4. Cold start: what a file waits for

Order in `app.whenReady()` (`index.ts`):

1. `startFoundationTransport` 1140, `startPartyHost` 1156, ffmpeg initialisation 1159, yt-dlp `kernelService.prepare()` 1166
2. `createWindow()` 1175
3. `await Promise.all([ffmpegInitialization, kernelPreparation])` 1179
4. `runDesktopTaskQueueMigration()` 1188, `await startDesktopTaskQueue()` 1194, `await startVideoLibraryFiles()` 1201
5. `isTaskQueueReady = true` 1216, and only then `handleMediaArgv` 1220

The renderer waits too: `KernelGate` shows only `KernelPreparationScreen` until `status.ready` (`App.tsx:38`).

**Playing needs none of steps 3 to 5.** It needs the window, the renderer bundle and the GPU process. `<video>` on `file://` then shows a frame in about 15 to 32 ms (measured, from the brief). No VidBee start time is recorded in docs, goals or explorations (grep); the total is UNVERIFIED and should be measured with a throwaway profile.

An argv parser can run right after `requestSingleInstanceLock`, so the choice "player or main window" is known before `createWindow()`.

## 5. A separate player window

**Feasible with small changes.** What already allows it:

| Part | Evidence |
| --- | --- |
| Any number of windows may register for RPC | `registerFoundationWindow(contents, role)` in `legacy/foundation-windows.ts`, keyed by webContents id |
| Up to 16 connected documents | `SessionCapacity` in `ipc/ElectronRpcServer.driver.ts` `makeElectronWire` |
| A hash route is admitted | `permittedUrl` there compares protocol, host and path only, so `vidbee://renderer/index.html#player…` passes |
| A page outside `KernelGate` | `renderer/src/main.tsx:128`: `isShareCaptureHash(…) ? <ShareCapturePage /> : <App />` |
| Preload | `preload/index.ts` has no window-specific logic |
| `file://` in `<video>` | the main window uses `webSecurity: false` (`createWindow`, `index.ts:567` ff); the player needs the same or a media protocol |

What breaks unless changed:

- **`isAppWindow`** (`lib/share-capture-window.ts:308`) means "not the capture window". `getAllWindows().find(isAppWindow)` in `tray.ts:21`, `lib/app-icon-menu.ts:70`, `lib/agent-notifications.ts:29,33` and `index.ts:1251,1311` could return the player. A main-window test is needed.
- **`second-instance` always calls `activateMainWindow()`** (1036), which would put the main window over the player. It must be skipped when the argv was a file or folder.
- **Closing the main window quits the app** when `closeToTray` is off (`index.ts:645-646`), which would also kill an open player.
- **A start with only a player window** is new. With `closeToTray` on, `window-all-closed` leaves the app running with no window (`1303-1316`), and tray and notification code expects a main window. The simplest form is to create the main window hidden, or on demand, after the player shows.
- **Broadcasts reach every window**: `settings-host.ts:16`, `ai-store.ts:189`, `agent-chat-runner.ts:210`, `legacy/transcript-host.ts:1126,1265` and others loop over `getAllWindows()`. Harmless, but extra traffic for a player.
- **Native dialogs and window controls use `getFocusedWindow()`** (`legacy/window-service.ts:17`, `ipc/services/file-system-service.ts`). Minimise, maximise and close should work from a focused player; not run, UNVERIFIED.
- **Rights.** `visible` admits everything except `ShareCapture.*` (`ipc/RegistrationPolicy.model.ts:172-185`, `allowsCaptureProcedure`). A narrower `player` role is possible but means extending the role union in three files: `foundation-windows.ts`, `ElectronRpcServer.driver.ts` and `RegistrationPolicy.model.ts`.

**Folders** fit the main window better: the gallery needs navigation, settings and bulk actions. It must also be reachable before yt-dlp is ready, so its route has to sit outside `KernelGate` too, or `KernelGate` must cover only the download routes.

## 6. Proposed shape

1. Schema first: `LaunchTarget` = file | folder | deep link | rejected(reason).
2. One pure parser, argv + working directory → `LaunchTarget[]`. It accepts paths and `file://` URIs, resolves relative paths against `workingDirectory`, and uses `stat` (`isFile` / `isDirectory`), not the name, to tell files from folders.
3. All three entry points use it, once. The duplicate call at 1247 goes away.
4. An open queue that waits only for its own window, not for `isTaskQueueReady` or yt-dlp.
5. The import path stays for explicit use: file picker and drag-and-drop, MCP `import_media` (`mcp/transcript-tools.ts:422`), and a "Transcribe" action in the player.

Characterization tests pin the text of `index.ts` and the import path (`bootstrap-activation-i3a.spec.mjs`, `local-import-host-d2.spec.ts`, `local-import-activation-i3a.spec.mjs`), so they need review when this changes.

## 7. Decisions for the owner

| Question | Recommendation |
| --- | --- |
| Should "Open With" only play the file? | **Yes: no history record, no transcription, a "Transcribe" button in the player.** Today's behaviour can send a file to a cloud provider without being asked. |
| Separate player window or main window? | **Separate light window**, like VLC. A main-window route is less code but shows the main window and its state. |
| Offer VidBee for folders in Dolphin? | **Yes, as a choice only**, never as the default folder handler. |
| Make VidBee the default video player? | **No.** The installer leaves `mimeapps.list` alone; he can switch it in System Settings. |

## 8. Not verified

- Start time of the installed app until a file could play.
- The double import and the lost `media:imported` event, seen in code but not run.
- Whether Plasma picks up a new `MimeType` without `kbuildsycoca6`.
- Window controls from a second window.
- The `Exec` line of an integrated AppImage (the installed launcher is hand-kept).
