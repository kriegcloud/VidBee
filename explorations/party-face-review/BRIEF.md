---
type: Brief
title: Review recurring faces in Parties
description: Shape a desktop milestone for reviewing face batches and checking a person’s face history.
---

# Review recurring faces in Parties

## Problem

A recurring guest may appear in many frames but only a few files. A reviewer needs to exclude a lookalike, see exactly which files are affected and verify the result on the person. See the [live inventory](research/01-omoide-inventory.md).

## Appetite

One desktop milestone through packaged Linux validation on an isolated library. [Benjamin chose review queues and person history](decisions/2026-12-26-scope.md). Reuse the existing local index and scanner. Scope ends at review and correction. Implementation awaits a separate start.

## Sketch

1. Open Parties → Faces. Switch among all unassigned detections, recurring groups and suggestions. Distinguish pending, empty and failed loads. Show loaded and selected counts for faces and distinct files. Select loaded never targets unseen rows. Clear selection on filter changes and flag stale results.
2. Open a group, inspect the source image or jump to a matched video moment, exclude one or several faces and reset exclusions. Preview remaining detections and affected files. Disable assignment at zero. Assign the remainder to an existing or new person. Excluded faces remain available. Cancel writes nothing.
3. Open that person’s current face history. Switch between confirmed appearances and suggestions, see approved examples separately and return to the queue. Show one video with its moments. Keep file confirmation, example approval and correction explicit, including the existing last-support question. History means current evidence, not an audit log.
4. [Ignore selected detections](decisions/2026-12-26-ignore.md) in review until restored from Ignored, including after restart. New sightings remain eligible. Reject means wrong person. Neither temporary exclusion nor Ignore changes a confirmed appearance or an approved example.

## Rabbit holes

Treat page boundaries, late results and rescans as correctness issues. Never apply an old selection to new rows. Preserve the 500-ID command bound with an explicit batch limit. Group counts distinguish detections from files. Do not interpret detection confidence as identity probability. Keep the existing conservative threshold. Show the reviewer evidence and source context before considering advanced filters.

## No-gos

No automatic confirmation, reference promotion or threshold-wide acceptance. No blanket delete, model change, Omoide dependency or raw captures in Git. Defer duplicate parties until account and verdict conflicts are designed. Defer graph, demographic filters, timeline, events, tag editing, profile shortcuts and score tuning because they do not resolve the core review task.

## Map

Goal slug is `party-face-review`. First vertical slice starts with a mixed group of 12 detections in two files, excludes one, verifies 11, resets to 12, then assigns 11 and opens the person without confirming a file.

| Part | Existing code and new work |
| --- | --- |
| Counts, revision and query scope | [Shared schema](../../apps/desktop/src/shared/PartyFaces.model.ts) and [host](../../apps/desktop/src/main/lib/parties/PartyFaces.ts). NET-NEW queue filters and distinct counts before paging. |
| Trim, reset, preview and assign | [Review](../../apps/desktop/src/renderer/src/pages/parties/PartyFaces.tsx), [model](../../apps/desktop/src/renderer/src/pages/parties/PartyFaces.model.ts) and [dialogs](../../apps/desktop/src/renderer/src/pages/parties/PartyFaceDialogs.tsx). NET-NEW draft exclusions and zero guard. |
| Ignore and restore | [Party schema](../../apps/desktop/src/main/lib/parties/PartySchema.ts) and host above. NET-NEW per-detection review state, restore and face-index deletion coverage. |
| Source and return to person | [Parties](../../apps/desktop/src/renderer/src/pages/Parties.tsx) and [viewer](../../apps/desktop/src/renderer/src/pages/parties/PartyViewer.tsx). NET-NEW queue return state and history switches. |
| Proof | [Host tests](../../apps/desktop/test/parties/PartyFaces.spec.mjs) and [screen tests](../../apps/desktop/test/parties/PartyFacesScreen.spec.mjs). NET-NEW mixed group, pagination, cancellation and packaged replay. |
