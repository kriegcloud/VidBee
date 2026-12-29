# Files of a party update

This is the contract between the coordinator of a party update and the downloads behind it (steps 8 and 9; D3, D22 and
D23 in the [plan](16-party-page-plan.md)). The code is in
[PartyUpdateFiles.ts](../../../apps/desktop/src/main/lib/parties/PartyUpdateFiles.ts) and
[PartyUpdateStaging.driver.ts](../../../apps/desktop/src/main/lib/legacy/PartyUpdateStaging.driver.ts).

## How the coordinator calls it

All calls go to the party host in the main process (`withPartyHost`). The `PreviewDownloads` request of windows and
agents takes a `ManualDownloadScope`, which has no `partyUpdateId`, so an update started that way would run as manual
downloads. `updateId` is any nonempty ID that the coordinator keeps with its own run.

1. `scanHealth({ partyId, action: 'start' })`, then wait until its phase is `complete`. A file counts as lost only after
   this check.
2. `previewDownloads({ partyIds: [partyId], accountIds, listings, policy: 'all', media: 'all', partyUpdateId: updateId }, client)`.
   An empty list means all, so never pass an empty `partyIds`. With `eligible: 0` there is nothing to start.
3. `startDownloads({ token }, client)`. Ordinary batches do the rest, with the same limits, pauses and controls.
4. Read `partyUpdateFiles(updateId)` until `settled` is true. `downloadBatches` says why a batch is paused, and
   `controlDownloads` resumes, retries or cancels it.

An admission or a finished transfer is never a result. `partyUpdateFiles` reads the stored batches and the library, so
it gives the same answer after a restart.

| Field | Meaning |
| --- | --- |
| `files[].outcome` | `new`, `restored` (a lost file is back) or `copy` (the post's own copy of content the library shows elsewhere) |
| `files[].itemId` | The library item, as in the gallery |
| `files[].member` | The ID of the file at its site, if it has one |
| `files[]`, `items[]` | Also `taskId`, `batchId`, `partyId`, `accountId`, `mappedId`, `site`, `listing`, `post`, `url` |
| `items[].state` | Final: `verified`, `failed`, `skipped`. Open: `pending`, `active`, `verifying` |
| `items[].reason` | Why a post failed: a queue reason such as `session`, or a reason of the check below |
| `items[].unresolved` | Files of the post that were left out. A verified post can have some |

A file is in `files` only while its exact bytes are an available, visible file of that download in the party. If the
owner hides or deletes it before the library has read it, its post stays `verifying`. The coordinator needs its own
time limit for that.

`present`, `excluded`, `forgotten`, `dismissed` and `withdrawn` need no action. `unproven`, `waiting`, `changed`,
`offline`, `conflict` and `notFound` are open. Two receipts can name one lost file. Then one post brings it back and the
other one ends as `skipped`, `failed` with `present`, or `verified` without a second entry in `files`.

## What happens to the files

- Only tasks with `options.partyUpdate` for their own task ID are staged. Everything else, also a manual recovery that
  copied these options, runs as before.
- The downloader writes to `<folder>/.vidbee/party-update/<task>`, on the drive of the destination.
- A browser download is one file already. For Instagram the lost files are asked for alone. If that fails, or at any
  other site, the whole post is transferred into the stage and the rest of it is thrown away.
- A lost file is recognized by its member ID, by its bytes, or as the last file of a post whose other files are all
  known. Names and positions prove nothing.
- A hard link gives the file its name, which fails if the name exists. A drive without hard links gets an exclusive
  copy. The former name comes first if it lies in the present folder.
- A cancelled run takes back what it added. A killed app finishes from the journal in the stage without a new transfer.

## Limits

- A lost file whose bytes changed at the site and that has no member ID stays `unproven` in a post with several unknown
  files.
- After a restart Linux can number a drive differently. A task that waited over the restart then fails with `storage`,
  and a retry of the batch continues it. The check of a lost file on such a drive answers `offline`.
- If a companion fails during a transfer of the whole post, the downloader reports an error and nothing is added.
- An unlisted picture beside a video, such as a thumbnail, is not kept.
