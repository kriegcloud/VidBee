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

## Proof boundary

Use the package's own parser files with the developer environment absent.
The synthetic fixtures need no social accounts or external requests. A
workstation installation takes effect on the next launch. Test evidence
belongs in private scratch directories. Record results and artifact hashes
here without copying profiles, credentials or raw MCP traffic.
