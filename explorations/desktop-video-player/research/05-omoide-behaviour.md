---
type: Research
title: Omoide gallery behaviour and what it learned
description: Behaviour specification of the Omoide media gallery and viewer with exact constants, recorded reasons, defects to avoid and the licence limit for VidBee.
---

# Omoide gallery behaviour and what it learned

Source: Omoide checkout at `c6d3c0c` (2026-12-25), read only. Paths without a prefix are under
`Omoide/frontend/src/`. Paths starting with `apps/` or `packages/` are VidBee.
Fit column: **Now** = belongs in a plain-folder gallery, **Later** = useful but not needed first,
**No** = needs the Omoide database or its image tools.

## 1. Main points

1. Nearly all of the wanted behaviour works on a plain list of files. Only the person, album, dataset, tag,
   repair and record actions need the Omoide database.
2. The expensive lessons in its history are about tiles that move: uneven columns, reshuffles after a delete or
   an opened menu, and scroll jumps. All came from placing tiles before their height was known, or from the
   container width changing. VidBee can probe the folder first (361 files in 4.8 s, 138 in the largest folder),
   so every position can be fixed before the first tile is drawn.
3. Do not take over the tile shape limit. Omoide clamps height/width to 0.65..1.5, which cuts about 16% off the
   height of every 9:16 video. About 85% of the owner's library is portrait.
4. Do not take over its Up/Down keys. In a mixed masonry they land in another column almost every time (section 5).
5. The hover preview hides the thumbnail before the video has a frame and has no error handler. An undecodable
   file therefore turns into a blank tile.
6. VidBee already has a marquee hook, an ordered selection hook, a context menu and formatters. Omoide's
   selection code is not needed, even as a model.
7. Omoide code must not be copied. PolyForm Noncommercial cannot go into an MIT repository (section 7).

## 2. Interaction specification

### Gallery tile

| Interaction | What Omoide does | Constants and evidence | Recorded reason | Fit |
| --- | --- | --- | --- | --- |
| Hover | After a short delay mounts a muted, looping, inline player from the start of the file and hides the thumbnail. Leaving cancels the delay and removes the player at once. One preview at a time follows from the pointer. | delay 200 ms (components/MediaCard.tsx:168-176), leave :178-185, cleanup on unmount :149-155, reset when the card is reused :157-162, loop/muted/preload metadata :332-341, thumbnail fade 0.3 s :311-324 | Player code is loaded on first hover (commit 3f051d8). No reason recorded for 200 ms | Now |
| Hover by keyboard focus | None. Preview is bound to mouse events only. | MediaCard.tsx:273-274 | none | Now (improve) |
| Click, nothing selected | Opens the viewer as a dialog over the grid. | hooks/useMarqueeSelection.ts:500-563 | none | Now |
| Click while selecting | Toggles the tile. | same | none | Now |
| Ctrl or Cmd click | Toggles and enters select mode. No mode button is needed first. | same | "implicit grid selection gestures" (0d62e19) | Now |
| Shift click | Adds the range from the anchor in visual order (rows, then columns). The anchor stays. Without an anchor it toggles and sets one. | row band 24 px (:50-51, :533) | same, extended to the checkbox in b701b2e | Now |
| Double click while selecting | Undoes the first click, including a Shift range, and opens the item. | components/SelectableTileFrame.tsx:131-137, :158-167 | open an item without leaving the selection (b701b2e) | Later |
| Open button on a tile while selecting | Small button at the top right that bypasses selection. | SelectableTileFrame.tsx:285-306 | same | Later |
| Checkbox | Always toggles, Shift keeps its range meaning. Shown on hover or focus, always while selecting or selected, and always on devices without hover. | 32 px (:38), corner inset max(6, 0.3 x radius) (:52-60), visibility :215-224, :273 | inset so a round corner does not clip it | Now |
| Selected look | Outline inside the tile, so nothing moves. | 3 px (:206-208) | none | Now |
| Long press | Does not exist. Touch users get the always visible checkbox. | search for longpress/long-press in frontend/src found nothing | none | No |
| Drag a video tile out | Off for videos, on for images. | MediaCard.tsx:122-123, :187-207 | none | Later |
| Duration badge | Bottom left, icon plus m:ss or h:mm:ss. Stays while the preview plays. | MediaCard.tsx:408-425, utils/duration.ts:1-12 | total is rounded first, rounding only seconds gave "0:60" (0c3f217) | Now |
| Resolution badge | Bottom right, width x height, monospaced 0.7rem. | MediaCard.tsx:430-441 | rotated phone video must use the displayed size (CHANGELOG.md:149) | Now |
| Play icon | Opacity 0.6, 1 on hover, 0 while playing. | MediaCard.tsx:352-384 | none | Now |
| Favourite heart | Top left. | MediaCard.tsx:244-250 | overlapped the checkbox on small tiles (f568759) | Later |

### Selecting many

| Interaction | What Omoide does | Constants and evidence | Recorded reason | Fit |
| --- | --- | --- | --- | --- |
| Marquee start | Left button, not touch. Plain drag only from empty grid space, or anywhere once selecting. Ctrl, Shift or Alt allows a start on a tile. | threshold 6 px (useMarqueeSelection.ts:47), :365-372, :382-383, components/MediaListPage.tsx:98 | image tiles use a plain drag for drag-out | Now, use VidBee's hook |
| Marquee effect | Adds to the selection held at the start, Alt subtracts, shrinking the box restores. | :257-259, :316, :396-399 | "additive marquee drags" (387911e) | Now, see decision 5 |
| Marquee auto-scroll | Speed rises with depth in the edge zone. | zone 80 px, up to 48 px per frame, quadratic (:48-49, :55-63) | "smooth marquee auto-scroll" (b701b2e) | Now, use VidBee's hook |
| Marquee end | The click after a drag is swallowed. Window blur ends the drag. | :295-300, :307, :405 | none | Now |
| Ctrl+A | Selects all loaded items. If all are selected it clears. | :434-466, hotkeys/keymap.ts:50-53 | "Ctrl+A toggle" (387911e) | Now |
| Escape | First press clears the selection, second leaves select mode. | hotkeys/HotkeyProvider.tsx:15-18 | none | Now, one press for both |
| Bulk bar position | Fixed at the bottom centre, fades in when something is selected. | 24 px from the bottom, components/SelectionActionBar.tsx:155-175 | none | Now |
| Bulk bar count | "N selected, M loaded", and a hint to load more if the list is not complete. | :179-180 | avoids a false "all" | Now, count only |
| Bulk: delete files | Confirms, hides the tiles at once, gives the selection back if it fails. | :71-95, commit 9cfc527 | a failed bulk delete lost the selection | Now, as move to trash |
| Bulk: move to folder, clear | Sends the ids captured when the dialog opened. | :181-281 | ids captured so later clicks do not change them | Now (clear), Later (move) |
| Bulk: remove records, blacklist, dataset, repair, album, last edit, processors, person, detach | Database or image tool actions. | :176-281 | n/a | No |
| Bulk hotkeys | Delete, Shift+Delete, x, a, m, l, t, r. | :96-104, keymap.ts:55-64 | n/a | Now (Delete only) |

### Keyboard and context menu

| Interaction | What Omoide does | Constants and evidence | Recorded reason | Fit |
| --- | --- | --- | --- | --- |
| Tab | One tile is in the tab order, arrows move it (roving focus). | hotkeys/GridKeyboardNavigation.tsx:38-47 | none | Now |
| Arrow keys | Groups tiles into rows by equal top, moves within or between rows. No Home, End or Page keys. | tolerance 4 px (:13), keymap.ts:44-48 | none | Now, with another rule (section 5) |
| Enter | Opens the focused tile, also while selecting. | SelectableTileFrame.tsx:184-199 | open while selecting (b701b2e) | Now |
| Space | Opens when not selecting, toggles when selecting. | same | same | Now, let Space always toggle |
| Focus after delete | Goes to the tile now at the same index, after open dialogs close. | GridKeyboardNavigation.tsx:49-105 | none | Now |
| Right click | Opens the tile's own menu at the pointer. Shift+right click keeps the native menu. Menu key and Shift+F10 open it at the tile corner. While selecting the tile menu is off. | components/tileContextMenu.ts:43-61, SelectableTileFrame.tsx:175-183, :321-325, commit 49196bf | none | Now, also while selecting |
| Menu: open in default application, rename, delete file | File actions. Delete is permanent and says so. | components/MediaCardMenu.tsx:184-195, :232-300, :356-373 | delete target captured when the dialog opens (:118-120) | Now, trash instead of permanent |
| Menu: move to folder, favourite | Move needs a folder picker, favourite is a database flag. | same | n/a | Later |
| Menu: edit, repair, assign or unmatch person, dataset, delete record | Edit is off for videos, repair is for images. | :236-300 | n/a | No |
| Missing in Omoide's card menu | Show in folder and copy path. Omoide has open folder only in the viewer header. | components/MediaHeader.tsx:158-162 | n/a | Now |

### Scrolling and viewer

| Interaction | What Omoide does | Constants and evidence | Recorded reason | Fit |
| --- | --- | --- | --- | --- |
| Infinite scroll | Loads the next page 1.5 screens before the end. | rootMargin 150% (hooks/infiniteScroll.ts:7-8) | later loading filled short columns above the viewport (9d805d6) | No, load the whole folder |
| Windowed grid | Draws tiles near the viewport only. | 500 px extra, end at 300 px (components/Gallery.tsx:92-94, :126) | ten thousand items | Later |
| New files while open | Shows a "New items" chip. The grid does not reflow by itself. | MediaListPage.tsx:154-161 | no surprise movement | Now, for the folder watcher |
| Sort | Newest first or recently added, kept in the URL. | MediaListPage.tsx:34-37, :135-143 | none | Now (name, date, length, size) |
| Scroll position on return | The grid stays mounted behind the viewer, so nothing has to be restored. On history back a cached list is reused and scroll is not reset. | pages/MediaDetailPage.tsx:61, :511-538, MediaListPage.tsx:105-109, components/ScrollToTop.tsx:8-14, CHANGELOG.md:51 | duplicate history and lost position | Now, keep the grid mounted |
| Previous/next in the viewer | Order of the grid, no wrap, starts playing by itself, replaces history. Stops at the last loaded item. | MediaDetailPage.tsx:158-223, :318-331 | closing must return to the grid in one step | Now, whole folder in sort order |
| Viewer keys | Left/Right previous/next, f, e, i, Delete, Escape, ? for help. | :485-507 | none | Now, but keys differ (decision 2) |
| Viewer buttons and swipe | Side arrows on desktop, swipe on touch. | swipe over 50 px (:385-394) | none | Now (buttons), Later (swipe) |
| Opening a video | Shows the poster and a play button. A second click starts it. | components/VideoPlayer.tsx:72-73, :384-391 | none | No, must play at once |
| Volume | Remembered between videos. | VideoPlayer.tsx:29-52, :253-284 | none | Now |
| Black picture with sound | Treats a video width of 0 after metadata as undecodable and offers a converted version. | VideoPlayer.tsx:241-250, :347-382 | HEVC plays sound only in some browsers (CHANGELOG.md:268) | Now (detect), Later (convert) |
| Converted playback | ffmpeg on the fly, seeking restarts the stream. | components/StreamingVideo.tsx:38-43, :65-74 | same | Later |
| Scrub preview | Small frame above the native control bar, placed with fixed offsets. | 48 and 225 px (VideoPlayer.tsx:112-113) | none | Later, needs own controls |
| Delete in the viewer | Closes the viewer. | MediaDetailPage.tsx:449-466 | none | Now, but go to the next video |

## 3. Layout constants

| Constant | Value | Evidence | Recorded reason |
| --- | --- | --- | --- |
| Gap | 4 px | components/galleryLayout.ts:7 | none |
| Smallest tile | 260 px, not guaranteed | :5, :9 | none |
| Largest tile | 360 px | :2 | a 9:16 tile (640 px tall) fits a laptop viewport |
| Columns | max(min(5, by smallest), by largest), limited to 1..12 | :9-12 | wide windows get more columns, not larger tiles |
| Tile height/width | 0.65 .. 1.5, centre crop | MediaCard.tsx:279-282, :309 | "keep more visible in masonry" |
| Short folder | Tile keeps its normal width, container is narrowed | galleryLayout.ts:20-24 | one file used to fill the row (a77c6fc) |
| Placement | Shortest column, tile keeps its column, new deal only if the column count changes | galleryLayout.ts:49-74 | deletes reshuffled everything (2b947af) |
| First paint | Hidden until the width is measured | Gallery.tsx:32-44, :116 | one frame with a full-width column |

Columns and tile width computed by running `galleryLayout`: 600 px 2 x 298, 1024 px 3 x 339, 1280 px 4 x 317,
1440 px 5 x 285, 1920 px 6 x 317, 2560 px 8 x 317, 3840 px 11 x 346. At 400 px it gives 2 x 198, below the
"smallest" 260, because the largest-tile rule wins.

**For VidBee.** Keep 4 px, 260 and 360, the short-folder rule and sticky shortest-column placement. Widen the shape
limit to about 0.5..1.8 so 16:9 (0.5625) and 9:16 (1.778) are shown whole. At 360 px wide a 9:16 tile is then
640 px tall, which is what the recorded reason assumed. Under Omoide's clamp the tallest tile is really 540 px.

## 4. Lessons recorded in the Omoide history

| Commit or entry | What went wrong | Rule for VidBee |
| --- | --- | --- |
| 2b947af | Opening a menu hid the scrollbar, the width changed by 10 px and all columns moved. | Reserve the scrollbar gutter, no scroll lock for menus (theme.ts:66, :132-133). |
| 2b947af | Dealing tiles by index moved every later tile after a delete. | Sticky columns. |
| 9d805d6 | Columns ended at very different heights. | Shortest column, using the real shape of each tile. |
| c044e84 | Heights were measured at a 1 px width and cached, so the list jumped or went blank. | Compute heights from probed sizes, measure only the container. |
| ed2bd74, 1026b6f | The browser's scroll anchoring fought the code's own changes. The list scrolled by itself. | Set `overflow-anchor: none` on the grid if tiles are windowed or resized. |
| ed2bd74 | An action fetched page 1 again and dropped the loaded pages. | Update the list in place, never rebuild it after an action. |
| 1e64ac2 | A scroll box inside a scrolling page gave two scrollbars. | One scroll owner. |
| 9cfc527 | A failed bulk delete lost the selection. | Give it back unless a new selection has started. |
| a179872, f568759 | Controls over the picture were unreadable or overlapped. | Fixed-size controls, own backing, one corner each. |
| CHANGELOG.md:159 | Very short videos had no preview frame. | Fall back to the first frame, keep the old poster if a new one fails. |
| 1d1a59a | Each page had its own grid with its own faults. | One gallery component. |

## 5. Weaknesses to avoid

- **Blank hover tile.** The thumbnail fades out when the player mounts, not when it has a frame, and the hover
  player has no error handler (MediaCard.tsx:311-348). VidBee should fade on the first presented frame, keep the
  poster on error, and also treat `videoWidth === 0` or no frame after a time limit as failure. The known case where
  HEVC gives no video and no error event makes the time limit necessary.
- **Up/Down in masonry.** Rows are tiles whose tops differ by less than 4 px. In a model with 138 tiles, 5 columns
  and 85% portrait, Down stayed in its column in 4 of 137 moves and jumped more than one column in 79. With all tiles
  alike it stayed in 133 of 135. Use column data instead: Up/Down within the column, Left/Right to the tile beside it.
- **Two placement rules.** The windowed grid deals by index (galleryLayout.ts:31), the normal one by height. In the
  same model the difference between longest and shortest column was 1826 px by index and 269 px by height.
  The video page passes no shape hint (MediaListPage.tsx:201-211), so its first deal is by index too.
- **Hint and tile disagree.** The hint uses the true shape (components/CursorMediaGrid.tsx:179), the tile the clamped
  one. Take both from one function.
- **Auto-scroll per frame.** 48 px per frame is 2.4 times faster at 144 Hz than at 60 Hz. VidBee's own hook has the same
  property at 20 px per frame. Scale by elapsed time if it is touched.
- **Hardly any room to start a marquee.** With 4 px gaps, a plain drag must start on a tile, which Omoide refuses.
  VidBee's hook allows it.
- **Select mode with nothing selected.** Unselecting the last tile keeps the mode, so the next click toggles instead of
  opening while no bar is visible (context/SelectionContext.tsx:95-103, :111-114). Derive the mode from "count > 0".
- **Right click while selecting** shows the native menu. It should show the bulk menu.
- **Permanent delete**, no trash. **Fixed 16:9 player box** (VideoPlayer.tsx:326) makes portrait video small. Fit to the window instead.
- **Screen readers** hear "Select item 123", an id (SelectableTileFrame.tsx:119-121). Use the file name.
- **Decoder release.** react-player 2.16.0 removes `src` on unmount but does not call `load()`
  (node_modules/react-player/lib/players/FilePlayer.js:129-135, :269-274). VidBee should pause, remove `src`, call `load()`.
  Whether Omoide ever ran out of decoders is UNVERIFIED, its history has no such fix.

A useful property: if all heights are known and tiles are placed in list order into the shortest column, tops never
decrease along the list. List order is then also reading order, so Shift ranges, previous/next and Tab order can all use
the plain sorted file list. (Derived from the algorithm. A sticky layout after deletes can deviate slightly.)

## 6. What VidBee already has

| Need | Existing piece | Note |
| --- | --- | --- |
| Marquee | `useListMarqueeSelection` packages/ui/src/lib/use-list-marquee.ts:63 | Takes `geometryRows` (:43), which fits computed positions. 8 px threshold, 56 px edge (list-marquee.ts:1, :72). Plain drag replaces, Ctrl/Cmd adds (:289). No Alt. |
| Marquee box | `ListMarqueeBox` packages/ui/src/components/ui/list-marquee-box.tsx:10 | |
| Selection set, range, all | `useDownloadSelection` apps/desktop/src/renderer/src/hooks/use-download-selection.ts:10 | Generic in fact, named for downloads. Drops ids that vanish (:15-24). |
| Context menu | `ContextMenu` family packages/ui/src/components/ui/context-menu.tsx:206-220, `openContextMenuFromClick` apps/desktop/src/renderer/src/lib/open-context-menu.ts:7 | The second gives the dots button the same menu. |
| Show in folder, open | `shell.showItemInFolder`, `shell.openPath` in apps/desktop/src/main/ipc/services/file-system-service.ts:749, :754 | |
| Duration text | `singleVideoFormatDurationLabel` apps/desktop/src/renderer/src/components/download/SingleVideoDownloadPresentation.model.ts:61 | Rounds down, returns "00:00" if unknown. A badge should be absent then. |
| Size text | `formatBytes` apps/desktop/src/renderer/src/components/settings/asr-model-shared.ts:100 | |

The marquee hook ignores drags that start on `a`, `button` or `[role="checkbox"]` (list-marquee.ts:2-3). A tile that is a
link, a button or has the checkbox role would block it. The existing `subscription-virtual-grid.tsx` is a row grid with
equal heights and does not fit masonry. `trashItem` does not occur in apps or packages, so moving to trash is new work.

## 7. Licence

- Omoide: `LICENSE.md:1-14` names PolyForm Noncommercial 1.0.0 and "the prohibition on commercial use". `README.md:325-328`
  says free for personal, non-commercial use. The full text is only linked. I did not read it (UNVERIFIED).
- VidBee: `LICENSE` is MIT, copyright 2025 VidBee, and lets anyone use, sublicense and sell.
- Consequence: Omoide source, styles or tests cannot be put into VidBee, because VidBee would promise rights Omoide
  withholds. Behaviour, constants and lessons as described here can be built again independently.
- By git author, `galleryLayout.ts`, `Gallery.tsx`, `SelectableTileFrame.tsx`, `MediaCardMenu.tsx`, `tileContextMenu.ts`,
  `useMarqueeSelection.ts`, `GridKeyboardNavigation.tsx` and `duration.ts` were written only by the owner. `MediaCard.tsx`,
  `VideoPlayer.tsx`, `StreamingVideo.tsx`, `MediaGrid.tsx`, `CursorMediaGrid.tsx`, `SelectionActionBar.tsx` and
  `SelectionContext.tsx` contain work by the upstream author. The owner could relicense at most the first group.
  Whether those files are free of upstream material is UNVERIFIED. This is not legal advice.

## 8. Decisions for the owner

1. Build from scratch, or relicense the existing Omoide files? Recommended: from scratch.
2. Left/Right in the player: seek (other keys for previous/next), or previous/next as in Omoide? Recommended: seek.
3. Show 9:16 whole, or crop as Omoide does? Recommended: whole.
4. Delete: move to trash, or permanent? Recommended: trash.
5. Plain marquee: replace the selection as VidBee and Dolphin lists do, or add to it as Omoide does? Recommended: replace.

## 9. Not verified and method

- UNVERIFIED: how the gallery looks and feels in use. I read code, tests by name, history and changelog, and did not run it.
- UNVERIFIED: why 200 ms, 4 px, 260 px, 0.65 and 6 px were chosen. No reason is recorded.
- UNVERIFIED: that a plain marquee in Dolphin replaces the selection. This is general knowledge, not tested here.
- UNVERIFIED: whether previous/next is empty for lists drawn by `CursorMediaGrid`, which passes no navigation order.
- The numbers for Down and column heights come from a throwaway script. It called Omoide's own `galleryLayout` and
  `assignColumns`, with my rewrite of the row rule, random shapes with a fixed seed and a 1600 px container. The script
  was one temporary file in the session scratchpad and is deleted. Real folders will give other numbers.
- Upstream Omoide v1.0 dropped this React frontend for a Rust one (README.md:121-122). This report covers the React one.
