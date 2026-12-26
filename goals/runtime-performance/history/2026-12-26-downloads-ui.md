---
type: History
title: Download list and idle polls
description: What the downloads-ui lane changed for the runtime performance goal, how each change is proved, and what was left out.
---

# Download list and idle polls

Lane downloads-ui, 2026-12-26. Part of the [plan](../PLAN.md). Measurements are from source, not from a packaged build.

| Finding | Change | Proof |
| --- | --- | --- |
| downloads-ui-06 | A progress event keeps the projected patches of all other downloads. | New case in `download-renderer-state.spec.ts` |
| downloads-ui-01 | Selected records are found through one index, and not at all when nothing is selected. | `downloads-list-cost.spec.mjs` |
| downloads-ui-03, -02 | The ledger removes many rows in one pass. Removing an unknown download no longer reports a record change. | 900 random runs of 60 steps gave the same rows, live entries and results as the old ledger, except that one flag. 5,000 rows: fill 57 to 2 ms, replace 127 to 3 ms, clear 55 to 2 ms |
| downloads-ui-05 | Each host is resolved to its platform once (up to 500 hosts). | `downloads-list-cost.spec.mjs` |
| downloads-ui-04 | The shared profile of a group is decided once per record array. | `downloads-list-cost.spec.mjs` |
| downloads-ui-13 | The selection hook takes the id lists without copies. | Type check, no behavior change |
| downloads-ui-16 | The cookie dialog reads the downloads when a retry needs them and no longer renders on each progress event. | Read at the same moment as before, by review |
| downloads-ui-07 | Rows share one date formatter, renewed each minute to follow the time zone. A row follows only its own transcript, tasks and playback state. | `downloads-list-cost.spec.mjs` for the date |
| downloads-ui-08, download-engine-13 | The main process checks a cached picture by its first 256 bytes. | `downloads-list-cost.spec.mjs`, both `files-media` suites |
| downloads-ui-10 | Pictures in the playlist chooser load when they scroll into view. | Attribute only |
| downloads-ui-11, renderer-startup-09, idle-memory-cli-ext-07, ipc-08 | The job list is read every 1.5 s with jobs and every 5 s without, pauses while the window is hidden and is read once on return. The extension poll pauses the same way, and its last contact no longer renders the list. | `downloads-idle-polls.spec.mjs` |
| idle-memory-cli-ext-08 | The idle poll of the map queue pauses while hidden. A run under way is still followed, with its start failure notices. | `downloads-idle-polls.spec.mjs` |
| other-ui-missed-01 | The list header has no backdrop blur. | Its background is opaque in the light and dark theme (`#ffffff`, `#09090b`), so nothing behind it was visible |

## Left out

- A second lookup per row for the same picture (renderer half of downloads-ui-08). The row and its image use different
  routes and timeouts, the main process already joins equal requests, and each lookup now reads 256 bytes.
- `React.memo` on the row and a shared number formatter (downloads-ui-07). The review of the finding did not support them.
- The polls in `PartyFaces.tsx` and on the subscriptions page belong to other lanes.

## Notes for the merge

- `PartyShortcuts.model.ts` is outside this lane and gained `groupPartyProfile`.
- `downloads-contract-census.spec.ts` pins line numbers of calls. Its new shift covers `DownloadItem.tsx` and
  `use-mapping-jobs.ts`, so another change to these files needs its own shift.
- Check in the packaged app: the list header in both themes, and the job list after the window was hidden.
