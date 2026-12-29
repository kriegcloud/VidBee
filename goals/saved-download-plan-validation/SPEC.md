---
type: Goal
title: Validate saved download plans
description: Show what was approved, what transferred and which files are present for each party.
status: done
from: explorations/saved-download-plan-validation
carriedFrom: goals/parties-download-orchestration
---

## Objective

Follow a saved post from a linked account through Download posts to local verification and explicit recovery. Benjamin [confirmed the brief and requested goal creation only](../../explorations/saved-download-plan-validation/decisions/2026-12-29-confirmation.md). Benjamin launched the [plan](PLAN.md) on 2026-12-29.

See the [request](../../explorations/saved-download-plan-validation/CAPTURE.md), [audit](../../explorations/saved-download-plan-validation/research/01-transfer-and-file-evidence.md) and [brief with source map](../../explorations/saved-download-plan-validation/BRIEF.md#map).

## Non-goals

Keep profile checks and library-wide file checks in their existing screens. No new activity page, provider changes, automatic repairs, file moves or extra copies. Local presence cannot establish playability, content identity or complete remote coverage.

## Constraints

Preserve [download orchestration](../parties-download-orchestration/SPEC.md) and [library health](../parties-library-health/SPEC.md) safeguards. Use saved mappings, the existing queue and local checks. Apply the same approval limits to desktop and agent requests. Treat missing historical ownership and file evidence as unknown. Use isolated test profiles and fictional data throughout.

## Acceptance

See the [acceptance record](history/2026-12-29-validation.md) for the merged revision, packaged results by slice, source gate and regression suites.

### 1. Preview and verify

- [x] In Accounts, link a fictional profile, check it and select saved posts. Open Download posts without another provider check. Preview shows destinations, known sizes, unknowns and free space. Nothing queues before approval.
- [x] In Download posts, test “12 posts · 18 downloads” and “Start 18 downloads”, one post with 100 downloads and one download with several files. Count transfers by download and checks by file. Show expected totals only when known.
- [x] In Download posts, complete a three-file gallery transfer with two files on disk. Show the transfer result immediately, then “2 of 3 files present”. Verify only affected paths and leave unrelated records untouched. Repeat with all three present and with unknown expected coverage.
- [x] Repeat with storage disconnected. Show “Drive unavailable” without declaring files missing. Neither this case nor a confirmed gap queues a repair.

### 2. Shared batches and destinations

- [x] In Parties → Download posts, preview Alice and Bob with repeated media across posts. Count each shared download once globally. Group destination conflicts by folder pair and apply one explicit choice to every item in that group. Verify separate pairs independently and leave existing files in place.
- [x] In each party’s Download posts dialog, show only that party’s progress and issues, including shared results and chosen locations even when every item overlaps. Preserve controls for Alice-only batches.
- [x] With two shared batches visible, “View shared batch” opens the exact batch in Parties → Download posts. Show all affected parties before enabling whole-batch actions there. No shared batch controls appear in a single party’s dialog.

### 3. Repairs and changed plans

- [x] In Download posts, a gallery with nine files present shows “1 missing · up to 10 files may download again” when the provider requires a full retry. Leave such retries unchecked. Test individual and group approval, unknown totals and starting unrelated work alone.
- [x] Restore one file after approval, expand a second repair to a whole gallery and leave a third download unchanged. At handoff, show “Already present” for the first, “Needs review” with a reason for the second and queue only the third. A fresh preview includes only held work and requires new approval.
- [x] Exercise stale desktop and agent requests with changed sources, destinations and duplicates. Prevent unapproved substitutions and duplicate transfers. In Download posts, verify drive and low-space pauses still take precedence.

### Regression and delivery

- [x] In Download posts, interrupt before and after queue handoff, during verification and during review. Reopen with selections and exceptions intact. Require explicit Resume for pending transfers. Preserve work already in Downloads and avoid repeat submissions. Open legacy batches without inventing ownership or verified files.
- [x] Run the existing 50,000-item plan fixture and bounded queue tests. Verify keyboard navigation, focus return, translated counts and warnings in the preview, shared batch and review dialogs.
- [x] Run `bun run check`, `bun run test`, `bun run deps:check`, `bun run port:check`, `bun run packets:check` and `bun run gate` on the delivery revision. Record source results separately from isolated packaged desktop journeys for all three slices.
- [x] Verify merged implementation PRs on main and record their revisions and acceptance evidence in goal history.

## Decisions

1. [Lead with posts, show downloads separately](../../explorations/saved-download-plan-validation/decisions/2026-12-29-preview-counts.md)
2. [Automatically verify just the affected files](../../explorations/saved-download-plan-validation/decisions/2026-12-29-file-verification.md)
3. [Show Alice’s progress and link to the full batch](../../explorations/saved-download-plan-validation/decisions/2026-12-29-shared-batches.md)
4. [Choose one folder in the preview](../../explorations/saved-download-plan-validation/decisions/2026-12-29-shared-folder.md)
5. [Require opt-in for whole-gallery retries](../../explorations/saved-download-plan-validation/decisions/2026-12-29-gallery-repairs.md)
6. [Continue unaffected downloads and flag exceptions](../../explorations/saved-download-plan-validation/decisions/2026-12-29-plan-changes.md)
