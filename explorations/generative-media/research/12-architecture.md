---
type: Research
title: Desktop architecture for a protected regional edit
description: Proposed Effect boundaries, source coordinates, durable branches and recovery for one local edit from a still or frame.
---

# Change one pillow and keep the room intact

**Proposal, 2026-12-26.** Follow the [recorded room example](01-recordings.md)
through one desktop service. Open [an existing image or frame](../decisions/2026-12-26-first-loop.md),
mark one pillow, describe a change, compare the result with its parent and
export a chosen copy. The four linked rulings constrain the design. The
schemas, driver contract and slice order below remain proposals.

## What to reuse

At `21a02315`, [ImageDetail](../../../apps/desktop/src/renderer/src/pages/ImageDetail.tsx)
offers Filerobot quick edits and a sibling save. Chat captures scaled JPEGs
and owns artifacts that can disappear with the thread. The [desktop inventory](09-vidbeep.md)
found no generation bridge. Extending either save path alone loses the inputs
needed to revise a selection. Keep both intact. Follow [triage decisions 13–27](../../../docs/plans/image-detail-triage/00-status.md)
for one image surface, ZoomPanImage viewing, direct Konva editing, bundled
FFmpeg and a shared queue. Those decisions describe planned behavior.

## Proposed ownership and contracts

Define versioned Effect Schema records and tagged failures in desktop shared
code first. Decode at IPC, storage and driver boundaries. Reject unknown
operations, stale revisions and out-of-bounds geometry before scheduling.

| Record | Owner and invariant |
| --- | --- |
| Source | Main resolves the exact gallery member or Party content version and occurrence. Recheck path, mtime and size on read, then bind the snapshot to a byte digest. Preserve existing file keys for verdicts and enrichment. A frame also records clip revision, stream, requested timeline position, download offset, actual decoded PTS and time base. Refuse missing local ranges. |
| Asset | Main owns immutable files under app data. SQLite maps opaque IDs to digest, kind, dimensions, orientation, color space and alpha. Pin the lossless base, masks, references, patches and kept composites independently of chat. A shared digest can reuse bytes while retaining distinct source records. |
| Revision | One root per source snapshot. Each immutable child identifies its parent, ordered operations, output asset and optional run/output index. References are ordered asset links with roles. They confer no Party observation, face evidence or training permission. |
| Run | Persist a frozen parent, recipe, prompt, masks, transforms, input digests, seed, graph/model revisions, destination and client operation key. Store task ID, external receipts, status and usage separately from the immutable request. |

Keep gesture undo in the draft. One drag makes one step. Keep candidates
grouped by run under the starting parent, even after focus changes. **Keep**
creates a [branch](../decisions/2026-12-26-versions.md). Undo and redo move
between saved states without inference. Reopen from owned assets, flag a
replaced original and never silently rebase. Only explicit export writes an
exclusive copy outside the workspace. Reclaim disposable previews separately
from assets referenced by drafts, jobs or revisions.

## Which pixels may change

Start with static sRGB RGBA8. Normalize EXIF once. Use the oriented parent
grid, integer half-open crop bounds and an explicit transform per operation.
Invert display scale, pan, zoom and letterboxing for input. Record the padded
crop, model resize and inverse placement. Reject mismatched output geometry.
Require review before carrying a selection across a geometry change.

Keep stable object IDs, predicted masks and editable include/exclude strokes
separate. Freeze final coverage with white meaning change. [Protect outside](../decisions/2026-12-26-edit-boundary.md)
by feathering inward. Preview any requested wider band in parent pixels and
subtract protected areas last. Context sent to a model can exceed that band.
Map the patch back locally, copy every zero-coverage RGBA sample verbatim and
verify zero exterior differences on the lossless result before export.
Offer synchronized zoom and a difference overlay. See [selection](03-selection.md),
[replay](06-editors.md) and [interaction tests](08-interactions.md).

## One service and one durable path

Follow [Parties RPC](../../../apps/desktop/src/shared/Parties.rpc.ts) through
[Desktop RPC](../../../apps/desktop/src/shared/Desktop.rpc.ts) and the
[preload bridge](../../../apps/desktop/src/preload/DesktopRpcBridge.driver.ts).
Expose open, prepare, submit, status, cancel, keep and export with scoped IDs,
bounded instructions and preview handles. Main resolves files and export
destinations. Keep paths, arbitrary graphs, credentials and provider URLs
out of renderer requests. A main `MediaEdit` Context.Service orchestrates
pure geometry and state transitions with Layers for storage, pixel I/O and
execution. Keep Promise adapters in drivers and runtime execution at entrypoints.

1. **Prepare.** Detect ComfyUI without managing its lifecycle. Check an
   approved API graph digest, live node inputs, loader choices, weights,
   terms and absence of remote calls or automatic downloads. Probe one
   [Krea 2 inpaint packet](05-images.md) first. Enable reference conditioning
   only if the exact graph supports it. Offline editing remains usable.
2. **Schedule.** Persist intent before enqueue. Link by operation key so
   startup can repair a missing queue row. Register both activation paths in
   [task-queue-host](../../../apps/desktop/src/main/lib/task-queue-host.ts).
   Share triage's durable `comfy` group capped at one through completion,
   interactive before backfill. Count this group against the existing global
   queue budget for the [protected local edit](../../../goals/protected-local-edit/SPEC.md#constraints).
   The separate triage exemption question remains open.
3. **Dispatch.** Direct `/prompt` is simpler but bypasses [workstation ownership](02-local-comfy.md).
   Have a main driver register the run, check subject and ownership rules,
   stage approved inputs and submit once through the managed FIFO. The hub
   owns native dispatch on one compute card. Persist FIFO ticket and native
   prompt ID separately. A desktop contract for lookup by operation key
   still needs proof.
4. **Reconcile.** Resume accepted work by ticket. After ambiguous submission,
   look up the operation or show acceptance unknown and block automatic retry.
   Record cancel requested until confirmed. Never interrupt unrelated work.
   Quarantine late results after cancellation. Validate output checks, type,
   size, digest and decode before compositing. Stage and atomically rename
   files, then register each candidate once by run and output index in SQLite.
   Reconcile staged files and missing rows on restart. A provider completion
   alone leaves import pending.
5. **Hosted extension.** [Default local](../decisions/2026-12-26-hosted-routing.md).
   Never fail over silently. Before any upload show processor, model, exact
   crop including context, mask, references, prompt, retention and quoted
   cost with units. Bind one confirmation to one frozen submission. Requote
   changes and reconfirm every new job. Observation by receipt spends no new
   grant. Keep unverified routes disabled. [Consumer plans](07-cloud.md) and
   [connected catalogs](10-connected.md) establish no desktop entitlement.

## Proposed vertical slices

| Slice | Existing seam and NET-NEW proof |
| --- | --- |
| 1. One downloaded still | ImageDetail and [viewer](../../../apps/desktop/src/renderer/src/components/media/ZoomPanImage.tsx). **NET-NEW** manual mask with numeric and keyboard alternatives, one local edit, compare, keep, reopen and export PNG. First inject a deterministic patch that changes the entire crop. Require exact exterior equality, two independent siblings and one verified FIFO run before claiming local generation. |
| 2. Reference and recovery | [Queue persistence](../../../packages/task-queue/src/TaskPersistence.layer.ts). **NET-NEW** attach one fabric reference, edit again while waiting, disconnect after acceptance and crash during import. Recover once under the original parent without another submission. |
| 3. Player entry | [Transcript](../../../apps/desktop/src/renderer/src/pages/Transcript.tsx) and [media helpers](../../../apps/desktop/src/main/lib/agent-media.ts). **NET-NEW** full-resolution local frame into the same editor. Verify variable cadence, offset and cue boundary with numbered frames. Leave the clip untouched. |

Defer automatic segmentation until manual corrections work. Compare
[upscaling](11-upscaling.md) against a deterministic resized baseline on a
new grid. SupPixel pricing and recovery remain unverified. Defer
[motion](04-video.md) until tracking, timing and audio have separate tests.
None of these experiments requires a second editor or a general graph builder.
