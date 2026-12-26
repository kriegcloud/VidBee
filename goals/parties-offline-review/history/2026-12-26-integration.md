---
type: History
title: Parties integration and verification
description: Track the evidence that connects the review store to the packaged application.
---

# Parties integration and verification

## Integration

- The dependencies and interview landed in
  [PR 91](https://github.com/kriegcloud/VidBee/pull/91). The original brief
  started from schema 17. [Websites](../../../docs/plans/party-library/15-party-websites.md)
  subsequently took version 20 and [face review](https://github.com/kriegcloud/VidBee/pull/109)
  took version 21. Account review follows both at version 22.
  The [reopen test](../../../apps/desktop/test/parties/PartyFaces.spec.mjs)
  checks an ignored face, an approved example, its support and an appearance
  answer across the upgrade. Packaged fixtures that need the current schema
  use the same migration sequence as the application.
  [The upgrade fixture](../../../apps/desktop/test/parties/PartyDiscovery.spec.mjs)
  keeps a populated website and a known caption through the migration.
  [Earlier library fixtures](../../../apps/desktop/test/parties/PartyCounts.spec.mjs)
  start with split accounts in version 14, a reused former handle in version
  15 and a saved Restore in version 17. Undo must return the handle and only
  the transferred post to the earlier account.
- [Review](../../../apps/desktop/src/main/lib/parties/PartyDiscovery.ts)
  and [directory changes](../../../apps/desktop/src/main/lib/parties/PartyDirectory.ts)
  share one write transaction. The receipt survives process exit. Withdrawing
  a source changes active support without silently moving a claim.
- A first disposable package exposed a friend request limit that never
  released completed responses. The [HTTP regression](../../../apps/desktop/test/parties/PartyFriendHttp.spec.mjs)
  exercises repeated reads and a client that disconnects while its
  credential is being checked. Neither case consumes a slot permanently.
- An initial screenshot showed that a canvas alone could hide a rendering
  failure. Sigma sizes defaulted to graph coordinates. We now use screen
  pixels, inspect the composited account marker, click it and check the
  corresponding list entry in the [packaged test](../../../scripts/desktop-foundation/packaged-parties-discovery.mjs).
- The first owner MCP comparison showed that complete review history could
  inherit an unrelated library scan warning. Review and Connections now
  use the selected Party's coverage. Logs and local file previews report
  their own completeness. The owner inventory adds 12 reads and nine actions.
  Existing tools keep their order.
- A regression test reproduced a later provider ID appearing on a paste made
  before that ID was known. The run and evidence views now preserve each
  observation's original ID. The queue still shows the current candidate.
- An explanation and its required account now show the site. The packaged
  owner preview picks one of two accounts with the same handle and verifies
  that the other site's records and the recipient's private label stay out
  of the preview.
- The [group photo check](../../../apps/desktop/test/parties/PartyConnections.spec.mjs)
  compares the shared record before and after adding a second Party to the
  same image. Removing the selected Party must hide the preview on the next
  read and leave the image in the other Party's gallery. The picture itself
  still shows everyone in the frame.

## Local checks before publication

The first run used `21a02315`. After [PR 106](https://github.com/kriegcloud/VidBee/pull/106)
updated the offline browser check on main, the run on `b83e9108` passed
all 1,106 tests across 64 Parties files before the additional upgrade and
group photo cases. The source suite ran 45 Python library tests and skipped
eight that need optional packages. In a separate offline run, the workstation's
Python with Pillow ran all 28 metadata tests and the existing collection
environment ran all 17 Instagram reader tests. Both groups passed without
skips. The Linux build separately passed all 15 tests for the two optional
readers using the staged Python environment.

The CLI build changed its tracked bundle. The build from clean `21a02315`
produced identical bytes to the feature branch, and PR 106 changed only
the browser DNS check. The generated CLI change stays outside this work.

The first desktop check caught an example using a native array operation and
20 schemas without annotations. Adding descriptions changed how the MCP
inventory represents shared definitions. Expanding the references and
checking the original validation rules established that the 21 new tool inputs
and the existing Apply input kept the same constraints. The inventory now
names the candidate, its evidence and its version separately.

The renderer comparison builds a copy from Git. Six cases failed while new
modules were untracked and missing from that copy. Including the files in
the diff restored all six. All 4,335 transport tests passed. The Linux
package also passed the standard offline comparisons with 647 main, four
restart and 81 Downloads cases. That run omitted the optional speech models.

## First independent review

The ten review roles examined `7062de8d`. The integrity review identified
seven required changes. Tests reproduced each one before the fixes. The
[discovery tests](../../../apps/desktop/test/parties/PartyDiscovery.spec.mjs)
and [source tests](../../../apps/desktop/test/parties/PartyAcquisition.spec.mjs)
cover the following outcomes.

| Case | Expected result |
| --- | --- |
| A joined alias and another eligible account | Preview, accept, replay and correct the canonical claim. Duplicate addresses in a paste retain their positions. |
| Retire an acceptance or undo a Restore | Keep the old decision, claim and files. A new paste gets a separate former-handle review. |
| Slow participant fingerprinting | Other clients can still use the library. Validate the preview again inside the write after the digests are ready. |
| A Discord ID already present in a paste | An identical official ID cannot reopen a rejected or withdrawn account. A conflicting typed ID stays visible as invalid input. |
| An exported declaration copied to a saved page | Count the declaring profile once, including when only its website field was selected. Preserve both sources for withdrawal. |
| Two contact fields with different service IDs | Keep both fields available. Conflicting IDs stop bulk acceptance. |
| A Facebook profile identified by a query parameter | Keep the numeric profile and discard unrelated parameters, including credentials. |

Two more tests reproduced a rejected or withdrawn account returning through
its other joined handle after a restart. A third case showed the same account
counting as its own neighbor and losing the ID known under the earlier name.
The directory now passes the exact claimed IDs to review in preview order.
While both handles resolve uniquely to the same live account they share
the decision. A separate current account can still be reviewed on its own.
The score excludes self-follows across joined names and drops to zero if
their provider IDs disagree.

The other reviews raised no required findings. Follow-up changes use one
stable-file reader for participant files, saved responses and friend previews.
The [file tests](../../../apps/desktop/test/parties/PartyFiles.spec.mjs)
cover replacement during a read. The TypeScript boundaries share the
Discord ID format, response cap and friend credential format. The Python
sidecar enforces its own input limit before parsing. The Linux package
uses the existing interpreter's Python version to locate the locked
modules. The desktop dates and the Discord callback use the app language.
No required finding was waived.

### Larger input check

The source suite after the joined-name fixes passed 1,144 tests in 64
Parties files. A separate disposable run passed 2,500 synthetic vCards to
the participant worker. Each card had a name and a different X profile,
giving 5,000 fields. Selecting 501 fields at once failed. Five imports
of 500 URLs each left all the unselected names out of stored evidence.
Replaying each import returned its original run. Reusing another client's
preview failed.

The queue returned every candidate once across 25 pages of 100, each
under 256 KiB. A 100-account acceptance survived reopening and receipt
replay. Unlinking one left 99 claims. The first source supported 14
accepted records and 486 undecided rows in this run. Withdrawing it
left the claims alone and reduced the queue from 2,400 to 1,914.
The comparison checked every remaining ID because tied scores can put
different records on the first page in a fresh library.

### Backlog for strict promotion

| Source | Evidence | Change and acceptance criteria | Priority |
| --- | --- | --- | --- |
| Architecture review A2-1 | [Participant parser](../../../apps/desktop/src/main/lib/legacy/PartyParticipant.driver.ts) contains synchronous parsing in a legacy driver. | Split the pure parser from worker I/O when promoting it. Keep the ZIP limits, field order and parser tests unchanged. | P3 |
| Architecture review A2-2 | [Discord loopback callback](../../../apps/desktop/src/main/lib/legacy/PartyDiscord.driver.ts) uses Node HTTP in the legacy partition. | Use Effect HTTP on promotion. Keep the loopback restriction, state check, PKCE exchange, timeout and cancellation tests. | P3 |

The optional site rules remain pinned to the compatible releases. The
[bundle override](../../../docs/plans/parties-social-footprint.md) keeps
the patched `certifi` version despite Maigret's published upper bound.
Revisit it when the compatible rules accept the patched bundle. Synthetic
responses establish parser behavior only.

## Foundation comparison

The first packaged run on the feature failed the reset comparison. Running
the same comparison on a clean build of `832c6e35` produced byte-identical
observations. Both files had SHA-256
`5068d2922b93455e84cbaf8e53df886b7a894613083d3d76d21355484d2fc355`.
The settings change in `4cc5ebc8` requires a reset broadcast before the
invocation settles. The [comparison](../../../scripts/desktop-foundation/packaged.mjs)
now requires the correct defaults in a single event for all 13 valid
profiles and still requires the 27 additions of the Parties rail label.
The two invalid profiles cannot reset. No frozen observations changed.
Both the curation and folder pilot fixture checks passed with schema 22.

## Gallery and sharing at scale

The [store benchmark](../../../scripts/desktop-foundation/party-library-benchmark.mjs)
with `--pager` used 100,000 items, 250,000 observations and 48 tiles per
page. SQLite started the direct attribution lookup at the Party's claims.
That let it read the entire account again for each tile. A read-only
comparison on the synthetic database returned identical first and last
pages with the lookup starting at each item's files.

The [gallery query](../../../apps/desktop/src/main/lib/parties/PartyLibrary.ts)
now uses `CROSS JOIN` to keep that order. The [query plan test](../../../apps/desktop/test/parties/PartyCounts.spec.mjs)
failed before the change and now checks the actual page statement for
file, observation and account lookups. The existing [attribution test](../../../apps/desktop/test/parties/PartyStore.spec.mjs)
checks manual links, appearance answers and Unlink.

The table shows the 95th percentile in milliseconds across 30 source
requests per case on this workstation. These times exclude screen painting.

| Read | Main at `832c6e35` | Before the query change | After the query change |
| --- | ---: | ---: | ---: |
| First page | 2,612.04 | 2,780.89 | 12.05 |
| One account | 2,592.62 | 3,109.67 | 14.27 |
| First page while reading a file | 2,751.34 | 2,948.72 | 13.41 |

The packaged fixture on `832c6e35` stopped at schema 17 and expected 21.
A private copy of the fixture applied that revision's missing migrations
18 through 21 to the synthetic data. With the unchanged main package it
recorded 60 of 240 visits before the 190-second worker deadline. The
partial sample had a 3,002.9 ms paint time at the 95th percentile. The
candidate uses the shared migration sequence and the original time limits.

A separate disposable check used the same fixture size for Connections.
The list counted 100,003 records. Two media pages held 96 distinct IDs.
The first attempt used placeholder paths, which the exclusion check
correctly refused. The second used three real synthetic PNGs with distinct
embedded comments. FFmpeg re-encoded all three without those comments.
A friend read the previews, an account and a name. Twenty reads took
65.08 ms at the 95th percentile. Excluding one image left four records
on the next read, changed the visible revision and reduced the owner
list by one. Stopping the selection invalidated the credential.

One repeat of the [workspace test](../../../apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs)
clicked Stop as soon as the copy notice appeared. A refresh can still
disable Stop at that point. The test now holds the refresh open, checks
that the button is disabled and waits for it to become available before
checking the separate confirmation.

## Second independent review

The ten review roles examined `f364a938` on `eb3348a8`. Five integrity
findings had failing examples. The other two reviews found no required
changes. No finding was waived.

| Case | Correction and regression coverage |
| --- | --- |
| Both handles were discovered before Join | Resolve one candidate per Party across the live, unambiguous names. Keep each original observation and decision. An accepted claim wins, then the latest decision, then the current handle. The queue, Connections, evidence, Unlink and stale previews use the same result. Undo Join restores separate evidence, including observations added while joined. |
| Twitter and X appear in one card or in different inputs | Compare IDs in the same provider namespace and retain the input label. An incompatible service declaration cannot supply an ID for the URL. Tests cover both orders, rejection, withdrawal, a changed ID and rollback of the new source. |
| Multiple owners in Instagram data | Reject multiple profiles or conflicting owner names before staging. The archive tests reverse the order of two exports with shared contacts and different media. |
| A saved profile disappears before retry | Consult the request receipt before resolving saved IDs. Forget, restore and restart preserve the original response and revision. A new mixed batch marks missing, joined or retired references as changed and keeps the remaining positions available. |
| Missing Instagram sections looked empty | Preserve section presence and incomplete reads independently of counts. Display profile, connection and media coverage, and request rows only for categories with selectable fields. |

All 1,163 tests in 64 Parties files passed. The
[review tests](../../../apps/desktop/test/parties/PartyDiscovery.spec.mjs),
[Forget and restore test](../../../apps/desktop/test/parties/PartySocial.spec.mjs)
and [workspace tests](../../../apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs)
exercise these changes. The busy-source message now identifies where to
cancel a job in the app or through owner MCP. The shared preview checks its
50-record bound and the connection token stays redacted up to the digest
and clipboard calls. The strict checks share the directory lookup and JSON
encoder. A pasted URL still needs separate redaction from validation of the
original address for a saved page.

The first grouped query scanned all evidence for each explanation. Paging
2,500 synthetic candidates took 6,580 ms. A second query improved individual
lookups but took 21,957 ms for all pages. Seeking the Party or group first,
then seeking its observations by recorded candidate, took 2,015 ms across
the 25 pages. The query-plan test checks both lookups. These are single
workstation runs on disposable data.

### Undo Join after the first observation

Two more cases failed on `759689f7`. When a second handle first appeared
during a join, Undo Join left it attached to the earlier rejection and a
stale Reopen could change that decision. When four pasted addresses named
the two joined handles, all repeats still pointed to position 1 after Undo.
Each address now retains its own evidence even when first seen during a
join. After Undo, the first two rows can be reviewed separately. The third
and fourth point to positions 2 and 1 respectively.

All 42 [discovery tests](../../../apps/desktop/test/parties/PartyDiscovery.spec.mjs)
passed after the change. A separate run imported 2,500 of 5,000 synthetic
fields and read all 25 pages in 1,838 ms. Restart and receipt replay kept
all 100 accepted accounts. Correcting one left 99 linked.

The full suite passed 1,165 tests in 64 Parties files. A separate local
check exercised two cycles of Join and Undo across ten review histories.
The first attempt reused a request ID when seeding the Parties and SQLite
rejected it. With distinct request IDs, each of the four restarts checked
1,000 positions, the queue, the Connections list and replay of each batch.
The order of the two addresses and the earlier decision varied by Party.

## Third independent review

The integrity review of `eb44207a` on `eb3348a8` identified five cases.
Each failed in a disposable library before the corresponding correction.
The [account tests](../../../apps/desktop/test/parties/PartyDiscovery.spec.mjs)
and [library visibility test](../../../apps/desktop/test/parties/PartyCounts.spec.mjs)
exercise the following results.

| Case | Result after correction |
| --- | --- |
| Undo Split leaves the same owner | The source claim stays intact while its version advances. After restart the original acceptance, photo, explanation and one-account Unlink preview remain available. Real transfers and Unlink still withdraw the old acceptance. |
| A handle becomes ambiguous or unique again | The original saved account keeps its decision. A bare URL stays ambiguous while two accounts match. Each saved account uses its own provider ID for scoring. A newly observed ID can still reopen a decision. |
| Forget with unverified media | Connections applies the gallery visibility rule before counting or paging. Clearing the last ignore leaves quarantined files hidden until verification. The friend preview omits those files. |
| Undo Join after only one account supplied a provider ID | The observed handle supplies its own ID. A joined name still participates in conflict checks. Separating the accounts preserves the original rejection and score unless the second account actually supplied its own new ID. |
| Two imports contain the same observation at different positions | The surviving batch supplies the position, date and member together. Decisions preserve the supporting batch at the time of review. Withdrawing it removes a selected explanation on the next friend read without removing the reviewed account. |

All 1,177 tests in 64 Parties files passed after these changes.
A separate run read 2,500 selected profiles in 25 pages in 1,844 ms.
Restart and receipt replay preserved 100 acceptances. One correction left
99 links. Two Join and Undo cycles checked ten histories and 1,000 pasted
positions after each of four restarts.

### Follow-up on saved accounts and overlapping imports

The independent recheck of `3f3cb121` found two additional paths. Five
focused tests reproduced the failures in disposable libraries.

- A later Defer on an ambiguous address could displace an earlier rejection
  or withdrawal on a saved account after Undo Split. A saved candidate now
  takes precedence over its ambiguous address for the same account and
  Party. The existing order for accepted claims and decisions on distinct
  joined handles still applies. The tests reopen and change the decision
  while the handle is unique, split it again and check both histories and
  queue membership after restart.
- Accepting an observation in a second active import could record the first
  import as its source. The [selection schema](../../../apps/desktop/src/shared/PartyDiscovery.model.ts)
  now carries the reviewed run ID. The worker rechecks the occurrence and
  records that ID along with the evidence. Both withdrawal orders preserve
  the decision and remove a friend's explanation only when the reviewed
  source is withdrawn. Unlink remains available after the last withdrawal.
  Tests cover missing, unrelated and withdrawn runs, a mismatched retry and
  withdrawal between preview and apply.

All 300 focused tests across six files passed, including the renderer and
owner MCP. The large input check read 2,500 selected profiles in 25 pages
in 1,836 ms. Previewing 100 took 70 ms and applying them took 112 ms.
After restart, a single correction left 99 linked. Four more restarts
checked the join and separation of ten independent review histories.

## Rechecking the integrated main branch

The settings captures on main and the feature had the same difference from
the older recordings. The packaged comparison now checks the proxy draft
before and after blur, three About text boundaries and the cloud model
qualification. It still checks the full captured strings. The bindings
journey uses **Download Now** for one-click admission and **Fetch** for
metadata. The subscription shortcut also includes its accessible state.

The network-isolated gallery journey on both builds recorded a DNS lookup
when visiting a transcript. A temporary trace on the synthetic build
identified the composer's Cloud user lookup. The fixture now returns a
signed-out user only on that visit and still requires an empty DNS log
after readiness. All six journeys and the binding trace passed on the
build of `f364a938` with those fixture changes.

Supplying offline speech models exposed identical differences in 12 of 18
initial transcription comparisons on both builds. The MCP task contract
already included `statusReason` from `69ca54ad` and `ytDlpCommandNote` from
`175b8639`. Recording the transcription subset against the clean main build
and comparing each document changed only those two fields. The reason is
`user` for cancellation, `not-found` for a missing source and null in the
other ten cases. The note says that no yt-dlp command was recorded.
The unchanged comparator then passed 18 initial and three restart cases
on the feature build. No speech data, normalizer or runtime task code changed.

## Final review and verification

The independent review of `c97c886b` cleared both remaining integrity
findings. In a disposable packaged library, all nine decisions referred
to evidence from the recorded run for the right Party and candidate. The
unselected contact email was absent. The architecture and sharing reviews
reported no required findings. No issue required a waiver.

Two focused checks reproduced issues behind the architecture suggestions.
The clipboard port received a plain string, and the saved-response driver
could ask for a VSCO file even though the Python reader cannot use it.
The [friend service](../../../apps/desktop/src/main/lib/parties/PartyConnections.ts)
now keeps credentials redacted through the service and port. Validation
and the filter for embedded credentials use the same pattern. Graph keys
allow room for a record prefix in addition to the library ID.
The [endpoint test](../../../apps/desktop/test/parties/PartyFriendHttp.spec.mjs)
uses the actual clipboard adapter with a private destination. The
[acquisition tests](../../../apps/desktop/test/parties/PartyAcquisition.spec.mjs)
check both readers' site lists and the four allowed offline inputs.
Maigret's site choices come from the job schema. Unsupported saved sites
return before a file is opened. All 315 tests across the eight affected
files passed.

The packaged settings observer once read the default switch before the
returning profile's saved setting appeared. The complete settings before
and after reload agreed, and the disposable configuration held the new
value. The [observer](../../../scripts/desktop-foundation/packaged.mjs)
now checks the saved value before reloading, waits for the specific switch
within the same deadline and compares the full settings again. The
returning profile produced byte-identical observations with the packages
from `eb3348a8` and `c97c886b`. The recorded expectations did not change.

Five legacy browser tests require Chromium 157. The host's Chromium 159
skips them. With Chromium 157 the host and bundled FFmpeg both rejected
the recorder's input option `thread_queue_size` on main and the feature.
The two recording cases and three page cases passed with signature-checked
Chromium 157 and FFmpeg 9.0.2 in an isolated filesystem and network
namespace. This checks the historical recordings. The installed FFmpeg
and the browser capture code are unchanged.

## Integration with the runtime changes

After [PR 111](https://github.com/kriegcloud/VidBee/pull/111), the source
gate and 753 golden comparisons passed on `ea861c7b`. Two packaged runs
exposed timing problems.

- A version 17 library upgraded to 22, but one Defer click left no receipt.
  A [renderer test](../../../apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs)
  reproduced the disabled button when a status reply caught up with the
  batch on screen. The account dialog now reports each committed revision
  immediately. The test checks that a matching status after the paste and
  after Defer leaves the batch alone. A newer revision still blocks action
  until the replacement rows arrive.
- The [gallery measurement](../../../scripts/desktop-foundation/packaged-parties-measure.mjs)
  tried to decode images before the new thumbnail lookup had supplied a
  source. It now waits for each visible tile, including empty slots, and
  checks the decoded source again if a smaller copy replaces the original.
  Against the same package, all 240 visits passed with 100,000 items and
  250,000 observations. The 95th percentile for paint was 55.8 ms against
  the unchanged 250 ms limit.

## File selection and processing time

[PR 113 review](https://github.com/kriegcloud/VidBee/pull/113#discussion_r5061093781)
identified that the 20-second processing timeout included time in the
native file picker. Two [acquisition tests](../../../apps/desktop/test/parties/PartyAcquisition.spec.mjs)
reproduced a failed checkpoint before selection on `761fe366`. With the
picker outside the deadline, both saved page and socid-extractor jobs
remained open through a simulated minute and processed the selected file
once. A stalled read still aborted at 20 seconds for both desktop and
owner MCP. Unsupported sites never opened a picker. Dismissing the picker
or cancelling a job with a selection pending started no read.

## Proof boundary

Use the package's own parser files with the developer environment absent.
The synthetic fixtures need no social accounts or external requests. A
workstation installation takes effect on the next launch. Test evidence
belongs in private scratch directories. Record results and artifact hashes
here without copying profiles, credentials or raw MCP traffic.
