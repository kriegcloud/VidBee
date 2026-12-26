---
type: History
title: Parties screens and tile pictures
description: What the parties-ui lane changed for memory, processor time and waiting, with the proof for each fix.
---

## Fixes

| Finding | Change | Proof |
| --- | --- | --- |
| parties-ui-01, idle-memory-cli-ext-03 | A status answer that says the same as the last one draws nothing again. | `PartyQueries.spec.mjs` |
| ipc-07, parties-ui-03 | During a scan an open gallery reloads at most every two seconds, once after the end, and at once after the user's own action. | `PartyQueries.spec.mjs` |
| parties-ui-04, parties-io-03 | Gallery pictures and covers show a saved copy of 480 or 800 px, chosen by tile width times pixel ratio. The original shows until the copy is decoded. | `local-poster-tiles.spec.mjs`, `PartyPicture.spec.mjs` |
| critic-10 | The poster cache stays below 1.5 GB. The picture that was not used for longest leaves first. | `local-poster-tiles.spec.mjs` |
| parties-ui-05 | Covers load lazily and as copies. | `PartyPicture.spec.mjs` |
| parties-ui-09 | Going back shows the directory, the party and its files at once and reloads them behind. Queries wait for the first status, so they run once. | `PartyQueries.spec.mjs`, `PartyReturnScreen.spec.mjs` |
| parties-ui-11 | The crop preview starts 0.2 s after the last change. | `PartyCurationScreen.spec.mjs` |
| parties-ui-15 | Party shortcuts stay visible while new download rows are looked up. | `PartyQueries.spec.mjs` |

One 12 megapixel test photo needs 46 MiB decoded. Its 480 px copy needs 1.2 MiB, takes about 0.1 s to
make and 58 kB on disk.

## Choices

- Copies keep rotation, colour profile and transparency. Animations, WebP files with a profile or
  rotation, AVIF, HEIC, CMYK pictures and everything that ffmpeg refuses keep the original.
- One copy is made at a time, on one thread and at a low priority, and only for a picture in view.
- The window asks through `Parties.TilePicture`. The frozen poster contract is unchanged. This method is
  for the window only and is not offered to agents.
- The size limit deletes exact cache names only. A picture that this session showed never leaves, so
  one very long session can pass the limit. The next session then cleans up.
- A cut-off JPEG keeps the original too. ffmpeg would fill its missing part with green.
- Unfinished copies that a quit or crash left behind go after a day.
- Going back reads the kept pages again one after another, up to ten. If a scan refuses one of them,
  only the first page is read, so the list can be used at once.
- Kept rows are dimmed when reading them again failed.
- Kept rows take no action until they were read again. The verdict on parties-ui-09 advised against
  keeping rows, but the task asked for it.

## Left out

- parties-ui-09: the account list is not kept, because its controls would act on an old account.
- parties-ui-15: visible links are still looked up again on every change. Nothing tells the list that a
  link or a name changed, so asking for new links only could show an old name.
- `LocalPoster.layer.ts` has no copies and no limit. Production uses `local-poster.ts`.
