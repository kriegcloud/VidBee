# Files of a party update

This is the contract between the coordinator of a party update and the downloads behind it (steps 8 and 9; D3, D22 and
D23 in the [plan](16-party-page-plan.md)). The code is in
[PartyUpdateFiles.ts](../../../apps/desktop/src/main/lib/parties/PartyUpdateFiles.ts) and
[PartyUpdateStaging.driver.ts](../../../apps/desktop/src/main/lib/legacy/PartyUpdateStaging.driver.ts).

## How the coordinator calls it

The [party host](../../../apps/desktop/src/main/lib/parties/PartyHost.entry.ts) owns this path. The renderer and agents can request manual previews with a `ManualDownloadScope`. That scope cannot start an update or redeem the coordinator’s preview. The coordinator uses its own client and a durable `party_update` record.

1. After mapping, refresh the local index. Run `checkUpdateFiles` in pages for each eligible account. Only evidence of a previously saved file and a confirmed loss on readable storage can trigger recovery. Keep uncertain cases separate.
2. Preview all supported listings and media for exactly one party and its eligible account IDs. An empty update scope is rejected. A continuation after TikTok sign-in narrows this set to the interrupted account. Skip admission if the preview has no eligible posts.
3. Save the preview token as the job’s batch before starting it. The job must be in its saving phase and own that token. Recheck library generation and account ownership before accepting work and before publishing files.
4. Follow the existing Downloads batch through completion, pause or cancellation. Refresh the index after completion and reconcile `partyUpdateFiles` with the job’s recorded batches. Count a verified file once and keep the posts behind each result available to open.

**Resume** and **Retry** in Downloads apply to the approved batch, even while the update is paused or waiting for
sign-in on another account. They cannot add posts to that batch. Cancellation, a replaced library or a changed
account link still prevents a queued post from starting.

An admission or a completed transfer alone cannot establish a saved file. The reader uses stored batches and library evidence so that it can reconcile results after a restart.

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
owner hides or deletes it before the library has read it, its post stays `verifying`. The coordinator checks up to six more times at half-second intervals and requests a fresh index pass during that wait. If verification remains incomplete, it reports a download problem and leaves the unverified file out of the saved count.

`present`, `excluded`, `forgotten`, `dismissed` and `withdrawn` need no action. `unproven`, `waiting`, `changed`,
`offline`, `conflict` and `notFound` are open. Two receipts can name one lost file. Then one post brings it back and the
other one ends as `skipped`, `failed` with `present`, or `verified` without a second entry in `files`.

## What happens to the files

- Only tasks with `options.partyUpdate` for their own task ID are staged. Everything else, also a manual recovery that
  copied these options, runs as before.
- The downloader writes to `<folder>/.vidbee/party-update/<task>`, on the drive of the destination.
- The gallery, social and browser downloaders leave staged files in that private folder. The gallery hook records the
  original digest, page and member ID before the update decides what may enter the library.
- A browser download first looks for the verified receipt of its exact media ID. The private folder then gets a copy of
  the saved file, without a request to the site. The copy passes the same checks as a transferred file, so the update
  keeps the original in place. An older receipt that names only the page does not count here.
- A browser file that an update adds or reuses gets the same receipt as in an ordinary download. The IDs of gallery
  files stay in their own table.
- A browser download is one file already. For Instagram the lost files are asked for alone. If that fails, or at any
  other site, the whole post is transferred into the stage and the rest of it is thrown away.
- A lost file is recognized by its member ID, by its bytes, or as the last file of a post whose other files are all
  known. Names and positions prove nothing. Files identified as belonging to another post do not help resolve a
  missing member, even when the posts share a photo. When the bytes and the member ID point to different companions,
  the bytes take precedence and the file counts only once.
- An unfamiliar file could be a changed version of one the owner deliberately forgot. Before accepting it, the
  update must account for the forgotten files from this download. Two copies of one photo cannot account for two
  different photos. A file forgotten in another download cannot fill the gap either. When the owner forgets a photo,
  keep the number of distinct copies across downloads of the post, without keeping their paths or member IDs.
  If a later download encounters the same ignored bytes, carry forward the count for that account, listing and
  post. Seeing the photo again does not mean the owner forgot another copy. Keep the counts separate if the
  attribution is uncertain or an older receipt lacks the post-wide count. For a post with
  forgotten files, require the lost file's own member ID or matching bytes. The site may have replaced it.
- For a new file, apply the [rule for identical originals](../../../explorations/parties-media/decisions/2026-12-29-identical-downloads.md).
  Look inside the configured party folder and skip nested party folders. Recheck the original and tagged bytes against
  exclusions. Keep a verified match at its old path, associate the new source and record the final digest as a copy.
  A companion already present in the same post stays untouched. A copy adds zero to the new and restored counts.
- A hard link gives the file its name, which fails if the name exists. A drive without hard links gets an exclusive
  copy. A missing file has first claim on its former name in the current folder. If a new file wants that name
  too, the result reports a conflict for the new file. If someone else puts the same file back at a recorded path
  during the transfer, the update uses it there and records a copy. Only a file this task put back counts as restored.
- A one-use marker identifies the new copy until the journal records its file identity. After that, recovery
  checks both the identity and the bytes against the staged original. An empty replacement stays in place.
- Cancelling an update removes only files the current attempt made and still owns. It keeps a completed file
  another update has reused. After an interruption, the next attempt can report completed files from its
  journal without downloading them again. Cancelling that attempt leaves those earlier files on disk.

## Limits

- A lost file whose bytes changed at the site and that has no member ID stays `unproven` in a post with several unknown
  files.
- After a restart Linux can number a drive differently. A task that waited over the restart then fails with `storage`,
  and a retry of the batch continues it. The check of a lost file on such a drive answers `offline`.
- If a companion fails during a transfer of the whole post, the downloader reports an error and nothing is added.
- An unlisted picture beside a video, such as a thumbnail, is not kept.
- The copy of a saved browser file needs free space for a moment. If there is none, or if the check takes longer than 30
  seconds, the download asks the site.
- A source already embedded in a reused original can survive cancellation. The original is backed up before tagging.
- A simultaneous manual transfer can publish a separate copy between matching and publication. If a downloader
  supplies only the finished file, comparison uses those bytes. Without the Python helper, reuse cannot add source
  metadata to the original.
