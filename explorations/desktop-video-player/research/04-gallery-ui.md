---
type: Research
title: Renderer side of the masonry gallery
description: What the VidBee renderer already offers for a folder gallery with hover-play, what the installed virtualizer can do, and what has to be built new.
---

# Renderer side of the masonry gallery

Paths are relative to the repo root. `R/` = `apps/desktop/src/renderer/src/`, `U/` = `packages/ui/src/`.
Read-only study. No app launch, build or test run. Items marked UNVERIFIED were not proven here.

## 1. Main findings

1. The installed virtualizer does masonry. `@tanstack/react-virtual` 3.14.26 on `virtual-core` 3.19.11 has `lanes`, `gap` and shortest-lane placement. No new dependency is needed.
2. A probe with 5,000 mixed-ratio items in 6 lanes never mounted more than 66 cards.
3. Card heights can be computed from width, height and rotation, so `measureElement` is not needed. This also makes scroll restoration simple and avoids layout jumps.
4. `file://` video is allowed by both CSP copies and by the window settings. But `toLocalFileSrc` breaks on file names with `#` or `?`. That is a confirmed bug to fix before the gallery uses it.
5. Nothing in the app does hover-play today. The card, the single-player controller and the lane-aware keyboard are new.
6. `KernelGate` keeps the router unmounted until yt-dlp is ready. A cold "Open With" launch cannot play until then. This matters most for feature A.

## 2. App shell, routing, navigation

| Topic | Fact | Evidence |
| --- | --- | --- |
| Router | Hash history, `defaultPreload: 'intent'`, `scrollRestoration: true` | `R/router.tsx:184-197` |
| Pages | Lazy through `lazyRouteComponent`, search parsed by `validateSearch` | `R/router.tsx:20-26, 95-160` |
| New route | `createRoute` plus an entry in `rootRoute.addChildren` | `R/router.tsx:168` |
| Page union | `type Page` is written twice and must change in both files | `R/app-layout.tsx:76`, `R/components/ui/sidebar.tsx:10` |
| Path maps | `pageToPath` and `pathToPage` | `R/app-layout.tsx:176, 202` |
| Scroller | The shell scrolls (`overflow-y-auto`) except for `chat` and `settings`, which get `overflow-hidden` and own their scroller | `R/app-layout.tsx:528-529` |
| Title bar | `setTitleBar` through `DesktopChromeContext` | `R/app-layout.tsx:264, 488` |
| Global player | `TranscriptPlaybackBar` and `TranscriptPlaybackHost` are mounted for every page | `R/app-layout.tsx:543, 546` |
| Kernel gate | `if (!status.ready)` renders `KernelPreparationScreen` in place of the router | `R/App.tsx:30-42` |
| Nav labels | Item array using `t('menu.home')`, `t('menu.rss')`, `t('partyAccounts.nav')`, `t('menu.tools')` and others | `R/components/ui/sidebar.tsx:39-86` |

A gallery should own its scroller, like Subscriptions, which uses `<ScrollArea viewportRef={setViewport}>` (`R/pages/Subscriptions.tsx:479`) and passes the viewport to the virtual grid. Home does the same (`UnifiedDownloadHistory.tsx:770`).

The global transcript player can be playing when the gallery or its player starts sound. The full player must pause it. Hover previews are muted and need not.

## 3. State conventions

- `react-query`: 0 files in the renderer (`rg react-query`).
- `@effect/atom-react`: only `R/runtime/DesktopAtomProvider.tsx`.
- jotai: 65 renderer files, the older pages (Home, Subscriptions, Settings, Chat).
- The newest page, Parties, uses local hooks over an Effect RPC client: `usePartyQuery`, `usePartyPages`, `usePartyStatus` in `R/pages/parties/PartyQueries.ts`, calling `client['Parties.X']({...})` from `R/runtime/PartyClient.entry`.

Follow Parties: Effect RPC plus small query hooks for folder data, local state for selection and hover, jotai only for state that crosses pages. Any set or map in new code is an Effect `HashSet` or `HashMap` (Parties uses `MutableHashSet` for `failedPosters`, `PartyUI.tsx:478`).

## 4. Virtualizer: masonry support

Source read: `node_modules/@tanstack/virtual-core/src/index.ts`.

- Options `lanes`, `gap`, `laneAssignmentMode`, `initialOffset`, `initialMeasurementsCache`, `scrollMargin`, `rangeExtractor` at 380-404. `VirtualItem.lane` at 56-63.
- `getMeasurements` puts each item into the shortest lane (1804-1825).
- `defaultRangeExtractor` multiplies overscan by the lane count (98-116).
- Lane assignments are cached **by index** (499, 1788-1797).
- `estimateSize` is **not** in the memo dependencies (1597-1607). New heights are ignored until `measure()` (2741) clears sizes and lanes. A changed `lanes` count clears them by itself (1682-1691).
- `resizeItem` (2031) shifts the whole scroller when an item above the fold changes size, whichever lane it is in. With masonry that moves the other columns too.
- `takeSnapshot()` (2655) returns only items measured in the DOM.

Probe: an inline `bun run -` script on `virtual-core`, 5,000 synthetic items, 6 lanes, gap 16, overscan 2, viewport 1000 px, heights 113, 200 and 355.

| Check | Result |
| --- | --- |
| Items per lane | 833, 831, 831, 836, 834, 835 |
| Most cards mounted during a full scroll | 66 |
| 460 scroll steps | 3.8 ms in total |
| Visible items missing at offset 100000 | 0 (27 visible, 60 mounted) |
| Change `estimateSize` only | Total height unchanged |
| Then call `measure()` | Total height updated |
| Re-sort only | Lanes stale and uneven until `measure()` |
| `takeSnapshot()` with no DOM measuring | 0 items |

This was plain JavaScript without React or painting, so it proves the DOM bound and the layout, not frame rate.

**Placement was reconsidered.** After deleting one tile, lanes moved 114 of 137 others to another column. A small layout function that remembers each tile’s column avoids that, and also allows a tile count above 66: larger windows mount about 100.

**Layout rule, if lanes are used.** `useVirtualizer({ count, lanes, gap, overscan: 2, estimateSize, getItemKey, useFlushSync: false })`, card height = column width × display height / display width + fixed caption height. Swap width and height for 90 and 270 degree rotation. Clamp height to 16:9 portrait (1.78 × width): 301 of 361 library files are taller than 3:2, so a 1.5 limit would crop most cards (`07-playback-measurements.md`). No `measureElement`. Call `measure()` when the column width, sort, filter or any size data changes.

**Unknown sizes.** Use one fixed fallback ratio. ffprobe of 361 files took 4.8 s (already measured), so cache the results by path, size and mtime. Apply late sizes in batches, not card by card, because each batch re-balances lanes and moves cards.

**Existing uses.** None uses `lanes`. The closest is `SubscriptionVirtualGrid` (`U/components/ui/subscription-virtual-grid.tsx`): it virtualizes rows, measures width and `scrollMargin` with a ResizeObserver, and calls `measure()` on width change. Copy that observer pattern. `DownloadHistoryVirtualList.tsx` shows `getItemKey`, `translateY` placement and roving focus.

**Scroll restoration.** Router restoration needs the content height to exist when it runs, so async lists are not safe with it (UNVERIFIED for this shell). Parties restores by hand: a module variable `transcriptReturn` holds the scroll value and the page sets `scrollTop` once data is back (`R/pages/Parties.tsx:640-720`). For the gallery, keep the listing and sizes in memory, save `scrollTop` plus the opened item id, and pass `initialOffset`. If the player opens as an overlay inside the page, the list never unmounts and nothing has to be restored. That is the simplest choice.

## 5. Video source, CSP and window settings

- `media-src 'self' blob: file: vidbee: agent-artifact:` in `apps/desktop/src/renderer/index.html:7-9` and again in `BASE_DIRECTIVES` in `apps/desktop/src/main/lib/renderer-csp.ts`. Both must allow a source. Both allow `file:` for media and images.
- `webPreferences`: `sandbox: false, contextIsolation: true, nodeIntegration: false, webSecurity: false` (`apps/desktop/src/main/index.ts:582-588`). The production page is `vidbee://renderer/index.html` (193). With `webSecurity` on, `file://` from that origin would normally be blocked, so the gallery depends on this setting (general Chromium behaviour, UNVERIFIED here).
- Parties already plays `toLocalFileSrc(media.path)` (`R/pages/parties/PartyViewer.tsx:402`), so `file://` video has a precedent in this app.
- No `autoplayPolicy` is set in the main process (`rg -i autoplay apps/desktop/src/main` finds nothing). Electron's default allows sound without a gesture, and a later test confirmed it, so a video opened from Dolphin can start with sound.
- **Bug, confirmed.** `toLocalFileSrc` (`R/lib/LocalFiles.model.ts:243`) ends in `new URL('file://' + path).href`. Command: `new URL('file:///a/b #1?x.mp4').pathname` gives `/a/b%20`. Everything after `#` or `?` is lost, so the wrong path is requested. `pathToFileURL` gives the right `b%20%231%3Fx`. Social video names with hashtags hit this. Encode `%`, `#` and `?` first.
- Windows only: `disable-accelerated-video-decode` is set (`apps/desktop/src/main/index.ts:122-125`). HEVC would then very likely show nothing there (inferred from the `--disable-gpu` measurement, UNVERIFIED on Windows).

## 6. Hover-play design

One controller per gallery holds at most one active card id. Cards do not own timers.

1. `pointerenter` with a mouse starts a 200 ms timer. `pointerleave` cancels it.
2. The active card mounts one `<video muted loop playsInline preload="auto">` above its poster at opacity 0.
3. The poster stays until `requestVideoFrameCallback` (or `loadeddata`) fires. Then the video fades in.
4. No frame within about 1.5 s, or an `error` event, keeps the poster and marks the file as not previewable for this session. HEVC without a GPU raises no error event, so the timeout is required.
5. Release on leave, unmount, window blur and `visibilitychange`: `pause()`, `removeAttribute('src')`, `load()`. Dropping the element without this leaves the decoder to garbage collection (general Chromium behaviour, UNVERIFIED here).
6. `play()` rejects with `AbortError` when released early. Handle that case as normal and report others.

**StrictMode.** The app runs in `<StrictMode>` (`R/main.tsx:123`). Effects run twice in development. If cleanup removes `src`, a `src` prop is not set again. So set `src` inside the effect.

**Scroll while hovering.** Scrolling moves cards under a still pointer. Cancel the timer and release the video when scrolling starts. Start the 200 ms delay again only after `virtualizer.isScrolling` is false and a card is under the pointer. A card that leaves the mounted range must run the same release. Chromium sends pointer events after a scroll without mouse movement (UNVERIFIED here), so a lookup with `elementFromPoint` at scroll end is safer than waiting for one.

**Reduced motion.** No automatic preview. Precedents: `useReducedMotion` in `U/` and CSS blocks in `R/pages/parties/parties.css:1049, 2159`.

**Keyboard.** `:focus-visible` starts the same delay, blur releases. Pointer wins if both are present. WCAG 2.2.2 asks for a way to stop motion longer than 5 seconds: Escape or leaving the card does that.

**Touch.** Ignore `pointerType === 'touch'` for hover. A tap opens the player. `U/hooks/use-touch-primary.ts` detects coarse pointers. The card menu button must stay visible there, because there is no hover to reveal it.

**Full player.** Release the preview before the player mounts, so two decoders do not hold the same file.

## 7. Posters

`useLocalPoster` (`R/hooks/use-local-poster.ts`) returns a source, `null` or `undefined` and sends requests through `queuePoster` (`R/lib/media-requests.ts`): 8 at once, newest first, and a card that scrolled away sends nothing. Main refuses more than 64 open requests per window (same file, header comment). Reuse it unchanged. Main makes posters 320 px wide (`apps/desktop/src/main/lib/LocalPoster.layer.ts:26`), so check that size against wide cards on dense screens. A virtual grid mounts only near-visible cards, so the IntersectionObserver of `VideoPoster` (`PartyUI.tsx:480-516`) is not needed.

## 8. Parties tile grid compared with the need

`PartyGallery` (`R/pages/parties/PartyUI.tsx:596-730`) is a CSS grid of fixed 16:10 tiles (`parties.css:587-606`), paged with "Load more" and capped at 500 selected. It is not virtualized and has no hover-play and no context menu. Its tile is a `<button class="party-tile">` beside a checkbox. Reuse the look of `.party-tile-play` and the 2 px selection outline, not the component.

## 9. Selection and context menu

| Pattern | Where | Fit |
| --- | --- | --- |
| Marquee, range, toggle, select all | Home: `R/hooks/use-download-selection.ts`, `U/lib/use-list-marquee.ts`, `U/components/ui/list-marquee-box.tsx` | Use this |
| Checkbox per tile and a sticky bar | Parties | Keep the checkbox idea for touch |

- `useListMarqueeSelection` takes `geometryRows` (`use-list-marquee.ts:43, 107`) for rows that are not mounted. The hit test compares all four edges (`listRectsOverlap`, `U/lib/list-marquee.ts`), so several columns work. The row builder does not: `downloadListGeometryRows` (`R/lib/DownloadList.model.ts:865-893`) gives every row the full list width. Write a lane version that takes left and right from `lane` and top from `measurementsCache`.
- It ignores touch (277) and any start on `a, button, input, [role="checkbox"], [data-marquee-ignore]`. A card made as a `<button>` can never start a drag. Use a focusable non-button root as the download rows do.
- `DownloadSelectionToolbar` (`U/components/ui/download-selection-toolbar.tsx`) requires a delete action and has fixed optional ones (playlist, party). It needs either generic action slots or a sibling with the same classes.
- Menus: Radix `ContextMenu` around the row in `DownloadItem.tsx:892-1388`, with a separate menu when several items are selected (1325). `openContextMenuFromClick` (`R/lib/open-context-menu.ts`) opens the same menu from a "more" button (`DownloadItem.tsx:1188`). Use both so mouse, touch and keyboard share one menu.
- Keyboard: roving tabindex as in `DownloadHistoryVirtualList.tsx`. Up and Down stay in the lane. Left and Right go to the card in the next lane whose `start` is nearest. Scroll to the item, then focus it after it mounts (`pendingFocusRef` there does this).

## 10. Design language

- Tokens in `U/theme.css`: `--background` `#ffffff` / `#09090b`, `--card` `#fafafa` / `#18181b`, `--primary` `#3d7d3d` in both themes, `--border` `#d4d4d8` / `#27272a`, `--radius: 0.625rem`, `--hover`, `--focus-ring`, `--shadow-1..8`, `--surface-1..8`. Use the tokens, not the hex values.
- Fonts: Inter Variable, JetBrains Mono. Badges with times need `tabular-nums`.
- Theme by class through `next-themes`, `ShapeProvider defaultShape="rounded"` (`R/App.tsx:60-61`).
- Parties overrides these with its own `--party-*` monochrome set inside `.party-page`. That set does not apply elsewhere.
- Text over video: white on `rgb(0 0 0 / 65%)`, as `.party-tile-play` (`parties.css:631`), in both themes. Selection is `bg-primary/10` on rows and a 2 px outline on tiles.
- Also keep `forced-colors` support (`parties.css:2168`).

Components to reuse: `ContextMenu*`, `Badge`, `Button`, `Tooltip*`, `ScrollArea`, `Checkbox` primitives, `ListMarqueeBox`, `R/lib/format-clock.ts` for durations.

## 11. i18n

- 14 locale files in `packages/i18n/src/locales/` (ar de en es fr id it ja ko pt ru tr zh zh-TW). Every new key needs 13 translations.
- `bun run check:i18n` runs `apps/desktop/scripts/check-locales.js`, part of the desktop `check`. It fails on a missing key, an empty value, an English copy (longer than 12 characters) not listed in `untranslated-debt.js`, and stale debt entries. Extra keys only warn.
- Nav labels live in `menu.*`, with `partyAccounts.nav` as the odd one. Put the new one in `menu.*`.
- Change `en.json` first (AGENTS.md rule 10). Counts need plural forms, which differ for ar and ru.

## 12. Tests to copy

| Need | Copy from |
| --- | --- |
| A whole page with fake data | `apps/desktop/test/parties/PartyReturnScreen.spec.mjs`: `// @vitest-environment happy-dom`, `vi.mock` for `ipc.js`, the RPC client and the router, `createRoot`, real `en.json` through `I18nextProvider`, `it.live` from `@effect/vitest` |
| Leaving and returning | Same file: unmounts, mounts again, checks the tile |
| Selection hook under StrictMode | `apps/desktop/test/download-needle-companions.spec.ts:224` |
| Marquee maths, pure | `apps/desktop/test/list-marquee-scroll.spec.ts` |
| Virtualized list with a faked size | `apps/desktop/test/renderer-download-tsx-parity.harness.ts:590, 622` sets `offsetHeight` and `ResizeObserver` |
| Posters | `apps/desktop/test/row-thumbnail-loading.spec.mjs` |

happy-dom has no layout and no decoder. Give the scroller fixed sizes, and test the layout model, the hover state machine and the lane keyboard as pure functions. Decoder release, first-frame timing and smooth scrolling need a real Electron window with a synthetic library.

## 13. Net new

1. Route and page, `Page` changes in two files, optional nav entry.
2. `MasonryVirtualGrid` in `packages/ui` plus a pure layout model.
3. Hover-preview controller and gallery card with duration and resolution badges.
4. Lane-aware keyboard movement and marquee geometry.
5. Folder listing and probe over RPC in main, with a cache.
6. Generic selection toolbar actions.
7. One i18n group in 14 files.
8. Fix for `toLocalFileSrc`.

## 14. Risks

- `KernelGate` blocks playback on a cold launch.
- Stale lanes or heights if `measure()` is missed after a sort or filter.
- Silent blank previews for HEVC without GPU decoding.
- Late size data moving cards the user is looking at.
- `webSecurity: false` is a dependency. Tightening it later breaks `file://` video.
- Card roots made as `<button>` would silently disable the marquee.

## 15. Decisions for the owner

1. **Player over the gallery or its own route.** Recommended: an overlay inside the gallery route, with the open file in the search parameters. Scroll position is kept and Back closes it.
2. **Look.** Recommended: the normal VidBee tokens with green primary, as Home and Subscriptions. Alternative: the monochrome Parties set.
3. **Navigation.** Recommended: a permanent sidebar entry that reopens recent folders. Alternative: reachable only from "Open folder" and launch arguments.
4. **Reduced motion.** Recommended: poster only, with a small play button on the card. Alternative: poster only and no button.
