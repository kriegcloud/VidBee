---
type: Brief
title: Validate saved download plans from preview through file recovery
description: Connect the selected posts, approved transfers and local file evidence for one party or a shared batch.
---

## Problem

A person selecting posts needs to know what will download, where it will go and what actually arrived. The [audit](research/01-transfer-and-file-evidence.md) found that the preview can mix posts and queue entries, a finished task can leave an incomplete gallery, and a single skipped count hides why plans changed. A party can also control a batch that affects others.

## Appetite

One desktop goal in three testable slices. Start with one linked account and a single gallery. Follow with shared batches, then changed plans and repairs. Use the existing download manager, saved mappings and file checks. Preserve the [existing download plan guarantees](../../goals/parties-download-orchestration/SPEC.md), including manual confirmation, bounded queue admission, explicit Resume after restart and no interruption of transfers already in Downloads.

## Sketch

1. **Preview and verify.** Link a fictional account, check for posts, then open Download posts from the saved results without rechecking the provider. [Lead with posts](decisions/2026-12-29-preview-counts.md), show the separate download count and name it on Start. Show known sizes, unknowns, destinations and free space. After transfer, show results immediately and [check only affected files](decisions/2026-12-29-file-verification.md) locally. For one gallery with three expected files and two present, show “2 of 3 files present”. Distinguish unavailable storage from a confirmed loss. Never infer a total from incomplete evidence or start a repair automatically.
2. **Shared batches.** Show [party-specific counts and issues](decisions/2026-12-29-shared-batches.md) in each party’s dialog. Keep controls there for a single-party batch. “View shared batch” opens the exact batch in Parties → Download posts, shows everyone affected and offers whole-batch controls. Count overlapping media once globally and show the shared result to both parties. [Group conflicting destinations by folder pair](decisions/2026-12-29-shared-folder.md) and ask once per pair during preview. Show the chosen location to both parties. Leave existing files where they are.
3. **Repair and review.** [Leave whole-gallery retries unchecked](decisions/2026-12-29-gallery-repairs.md). Show what is missing and how much may repeat when known. Let people approve individual galleries or the group and start other downloads independently. [Recheck changed work](decisions/2026-12-29-plan-changes.md) before queueing. A confirmed restoration reads “Already present”. Hold a broader retry under “Needs review” with a reason and a fresh preview limited to the affected work. Continue unaffected downloads while retaining drive and space safety pauses.

## Rabbit holes

- A gallery can occupy one queue entry or several. Test both directions and overlapping listings. Keep posts, downloads and files distinct throughout. Never add per-party totals to compute unique work.
- Preserve every participating party even if all its items overlap. Treat unrecorded ownership or file evidence in older batches as unknown. Do not guess from names or upgrade a historical transfer success into verified presence.
- Bind approval to the reviewed work and destination. Revalidate stale previews, duplicates, changed sources and recovery scope. A new preview cannot silently include other pending work. Keep the same limits for desktop and agent requests.
- Exercise interruption before and after queue handoff, verification and review. Reopening must preserve approved selections and exceptions without starting extra transfers. Retain the existing large-plan, keyboard, focus and translation coverage.

## No-gos

No new global activity page or Library status panel because Download posts, Checks and Check files already own those workflows. No automatic repairs, file moves or duplicate copies because they exceed the reviewed action. No provider changes to split indivisible galleries. Local presence does not prove playability, content identity or completeness of an entire remote account. Defer those separate checks because the saved evidence cannot establish them.

## Map

Proposed goal slug is `saved-download-plan-validation`. First vertical slice follows one saved three-file gallery from account linking to a completed transfer with one absent file. Use an isolated fixture and repeat with the drive unavailable. Neither case should initiate another download.

| Part | Existing source and proposed work |
| --- | --- |
| Link, check and select | [Accounts](../../apps/desktop/src/renderer/src/pages/parties/PartyAccounts.tsx), [profile checks](../../apps/desktop/src/renderer/src/pages/parties/PartyMapAccounts.tsx) and [mapped posts](../../apps/desktop/src/renderer/src/pages/parties/PartyMapped.tsx) provide the entry points. |
| Preview and confirmation | [Candidates](../../apps/desktop/src/main/lib/parties/PartyDownloadCandidates.ts), [shared models](../../apps/desktop/src/shared/Parties.model.ts), [RPC](../../apps/desktop/src/shared/Parties.rpc.ts) and [agent tools](../../apps/desktop/src/main/mcp/party-health-tools.ts) own the current selection and counts. NET-NEW separate count units and approval details. |
| Transfer and verification | [Batch worker](../../apps/desktop/src/main/lib/parties/PartyDownloadBatches.ts), [driver](../../apps/desktop/src/main/lib/legacy/PartyDownloads.driver.ts) and [file scan](../../apps/desktop/src/main/lib/parties/PartyHealthScan.ts) provide transfer and file evidence. NET-NEW automatic scoped verification and durable results. |
| Display and recovery | [Download posts](../../apps/desktop/src/renderer/src/pages/parties/PartyDownloads.tsx) and [Check files](../../apps/desktop/src/renderer/src/pages/parties/PartyHealth.tsx) display the outcomes. NET-NEW shared ownership, folder choices, gallery consent and item-specific review. |
| Proof | Extend the [batch tests](../../apps/desktop/test/parties/PartyDownloadBatches.spec.mjs), [screen tests](../../apps/desktop/test/parties/PartyDownloadsScreen.spec.mjs), [packaged plan journey](../../scripts/desktop-foundation/packaged-parties-orchestration.mjs) and [packaged file journey](../../scripts/desktop-foundation/packaged-parties-health.mjs). Record source and packaged results separately. |
