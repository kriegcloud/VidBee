---
type: History
title: The lanes together
description: What the full test list found after all lanes were merged, what was fixed, and what stays open.
---

# The lanes together

Each lane ran the tests of its own area. The whole list on the merged branch found five places where a test of one area did not know a change of another. None was a fault of the app.

| Test | Cause | Fix |
| --- | --- | --- |
| `renderer-i4-binding-parity`, `renderer-i4c-mounted` | The check for two-byte scripts stopped a development build, which is not minified. | The check runs for production builds only. |
| `renderer-download-*` | The test sandbox had no `TextEncoder`, which the message size check now uses. | The sandbox gets it, as every real window has it. |
| `renderer-capture-presentation` | The bundle pinned to an old commit read today's `packages/identity`. | A pinned bundle reads every workspace script from its own commit. |
| Subscription probes `publication`, `renderer-startup`, `renderer-react`, `native-errors` | One list is read at a time, a hidden page does not poll, and the layout reads one yes or no about transcripts. | The probes run the new code. `cutoverExpectation` names each difference, and the frozen recordings stay as they are. |

## First visit to Chat

The maths and HTML parsers now load with the pages that use them, not at every start. That made the first visit to Chat about 15 ms slower, once per session. A press on a sidebar button now starts loading the page's code, as every link in the app already does when the pointer reaches it. The click follows when the button is released. Loading waits for the press, so passing over the sidebar costs no memory. With it, Chat shows its content 35 ms after the click instead of 91 ms. Subscriptions goes without: its first view then drew in one step and ended its fade-in about 65 ms later, in all eight runs. `SidebarPagePreload.spec.mjs` covers both.

## Left as it is

- **Code cache for the app's own pages** (renderer-startup-05). It saves start time but costs 5 to 15 MB of memory. Memory comes first in this goal, so the commit was not taken.
- **Title bar listeners.** Each visit to Settings leaves two window listeners behind, because `title-bar.tsx` removes the callback and not the function that `on` returned. Main never sends these events and the cost is two small closures per visit. The port design keeps this on purpose, and `renderer-lifecycle.mjs` pins the counts.
- **`desktop-downloads-d1-load.spec.mjs`** is in no test script and fails on `main` in the same way: the old downloads facade loads the strict downloads model through `transcript-host.ts`.
- **Subscription mutation `mcp-null-envelope`** looks for text that `main` no longer has.
- **The root override for `glob`** (10.5.0 with `minimatch` 11) finds nothing for wildcards. No effect on the shipped app was found.
- **Pictures on a computer without a graphics card.** There Chromium keeps a decoded original in shared memory after the smaller copy has replaced it: about 340 MB after scrolling a party of large pictures, still 220 MB a minute after leaving. With a graphics card, which is the normal case, this does not happen: the window stays at 165 MB. Chromium marks that memory as discardable and frees it when the computer runs short. `webFrame.clearCache()` would free it at once, but it empties every cache of the window, so the next page would load slower.
- **`apps/cli/dist/index.mjs`** in the repository is older than its sources on `main`. Building the command-line app rewrites it. This branch doesn't touch that app, so the file stays as it is.
