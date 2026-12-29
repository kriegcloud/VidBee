---
type: Research
title: What a finished batch proves
description: Trace the desktop queue result and the independent file checks on fork main d3c3f6ee6.
---

[Download orchestration](../../../goals/parties-download-orchestration/SPEC.md) already plans new posts, confirmed missing files and incomplete galleries from saved mappings. Its [prior verification](../../../goals/parties-download-orchestration/history/2026-12-19-verification.md) exercised 50,000 posts and paused restart. Preserve explicit confirmation, bounded queue admission, destination choices and manual resume.

[PartyDownloadCandidates](../../../apps/desktop/src/main/lib/parties/PartyDownloadCandidates.ts) joins mapped posts with coverage and receipts. A source post can expand into several tasks. Conversely, one task can contain an entire gallery. Counting tasks cannot establish the number of fully saved posts.

[The desktop adapter](../../../apps/desktop/src/main/lib/legacy/PartyDownloads.driver.ts) reads task status from the queue. [Batch activity](../../../apps/desktop/src/renderer/src/pages/parties/PartyDownloads.tsx) labels completed entries “Downloaded”. [Library Health](../../../goals/parties-library-health/SPEC.md) separately checks recorded files, including partial galleries and uncertain drives. [Reconciliation tests](../../../apps/desktop/test/parties/DownloadReconciliation.spec.mjs) cover a removed carousel member and a disconnected drive.

A useful acceptance example is a three-file post whose transfer succeeded. Remove one member and check again. The transfer history stays true, the library now has two of three files and any repair needs explicit approval. Disconnecting the volume instead must leave the file state uncertain. This is a proposed test, not a new product ruling.

## Preview and controls

[PartyDownloadBatches](../../../apps/desktop/src/main/lib/parties/PartyDownloadBatches.ts) expands eligible candidates into queue entries, then removes duplicate reservations. Excluded or unavailable candidates are counted before expansion. These numbers can have different units. A preview must establish what each count measures before showing a total or a percentage. [The batch suite](../../../apps/desktop/test/parties/PartyDownloadBatches.spec.mjs) already tests preview expiry, intersecting filters, conflicting reservations, storage loss and fair turns.

A party can show a batch shared with other parties. The current [screen tests](../../../apps/desktop/test/parties/PartyDownloadsScreen.spec.mjs) deliberately expect a warning on controls that affect the whole batch. The profile-check ruling only removed shared profile controls. Changing download controls requires its own decision.

[File health verification](../../../goals/parties-library-health/history/2026-12-19-verification.md) distinguishes file presence, changed file metadata and content verification. A presence check alone cannot promise that a file is playable or identical to the source.

The batch test “charges each browser member to the window and deduplicates across listings” presents the same 100 media IDs twice. It expects 100 eligible queue entries and 100 duplicates, then four active and 96 pending. The current Start batch button uses that eligible count. It would be misleading to describe those 100 duplicates as 100 distinct posts.

## Shared destinations

The candidate key can identify the same media across different accounts. The batch insert keeps one party and destination on a reservation. An overlap appends listing, profile and site to the additional references, without a party ID. The party filter looks for a matching primary party on an item. A party represented only through overlaps can therefore lose the link to its shared batch. Preserve the participating parties separately from the transfer identity. The preview must show the [folder choice](../decisions/2026-12-29-shared-folder.md) before confirming the batch.

## Gallery recovery

[Check files](../../../apps/desktop/src/renderer/src/pages/parties/PartyHealth.tsx) shows the gallery warning for a recovery preview. [Download posts](../../../apps/desktop/src/renderer/src/pages/parties/PartyDownloads.tsx) lists sizes, free space and queue behavior but omits that warning. A confirmed missing member and the original transfer can have different scopes. The [download driver tests](../../../apps/desktop/test/parties/PartyDownloads.spec.mjs) include an older gallery where the missing member is not the first file on the receipt.

## Changes after preview

Before queueing a request, the batch worker checks the current candidate. [PartyDownloads.driver.ts](../../../apps/desktop/src/main/lib/legacy/PartyDownloads.driver.ts) rechecks the original task, file evidence, duplicate requests, destination and available space. A changed candidate, duplicate or invalidated request can produce the same skipped outcome. [The shared download batch schema](../../../apps/desktop/src/shared/Parties.model.ts) counts skipped items but only exposes item details for active and failed entries. A useful reason must be captured when the decision is made. A skip alone cannot establish that a file is present.
