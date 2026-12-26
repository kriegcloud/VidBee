---
type: Goal
title: Prove a protected local edit in VidBeep
description: A manually selected still edit, verified compositing, recoverable alternatives and explicit lossless export.
status: active
from: explorations/generative-media
---

# Prove a protected local edit

**Planning only.** Benjamin [confirmed the brief](../../explorations/generative-media/decisions/2026-12-26-brief.md) and requested documents only. Execution has not started. The active status identifies an unfinished packet.

## Objective

Starting in Image Detail, select one region of an owned still, describe a change, obtain a real result through the workstation hub and prove that every sample outside the allowed region survives. Keep two alternatives under the source. Reopen the earlier one offline and export only that copy.

## Non-goals

No video decoding, automatic segmentation, reference conditioning, upscaling, hosted execution, training, batch changes, bundled models or replacement of the existing quick editor in this slice. See [deferrals](../../explorations/generative-media/BRIEF.md#rabbit-holes).

## Constraints

- Use the existing viewer. Pin the visible rendition, exact member and oriented pixel grid. The mask edits coverage only. Distinguish model context from the visible allowed area. Declare supported input formats and reject unsupported color, size or alpha cases before dispatch.
- Model versioned records with Effect Schema before services. Main owns files and validates requests. The renderer receives opaque IDs. Keep parent, mask, recipe and kept bytes outside preview caches and chat lifetimes.
- VidBeep persists intent and limits outstanding creative work to one in the shared Comfy group. Retain the global budget. Only the managed hub submits a pinned, preflighted graph. No automatic launch, repeat submission on uncertainty, cloud fallback or intervention in another job.
- Use isolated fixtures and an isolated profile. Distinguish mock, real local and packaged evidence. Measure wait and render time separately. A convincing preview alone cannot establish preservation.

## Acceptance

- [ ] In **Image Detail → Edit**, identify the starting rendition. Add, subtract and undo a selection with pointer and keyboard. Toggle **Allowed area**, widen explicitly and return to the same zoom and pan. Check both themes, keyboard focus, 200% zoom and accessible names.
- [ ] Run the [adversarial fixtures](../../explorations/generative-media/research/15-proof.md) through the desktop tests using `bun run test`. On an odd-sized oriented chart verify a nonempty intended change and zero differing RGBA samples outside the effective mask both before and after PNG decode. A deliberately leaking result must block export.
- [ ] In **Edit → Run details**, inspect an actual owned still edit, graph and model revisions, operation key, hub receipt, dimensions, timings and local result. Verify the requested object changed, its neighbor remains untouched and no visible seam appears at 1:1. No hosted traffic. A disabled or missing graph cannot count as a pass.
- [ ] In **Edit → Versions**, disconnect after acceptance, restart during import and replay completion. Verify one dispatch and one import per output, no cross-job cancellation, preserved drafts and correct parents even with reversed delivery. Show an unresolved state when no receipt can be recovered.
- [ ] In **Versions → Export**, reopen the older of two kept branches offline after clearing disposable previews. Save one PNG copy, verify original bytes and haul defaults are unchanged and confirm no automatic library, Party or training publication. Reject same-path replacement of the source.
- [ ] Run `bun run check`, `bun run test`, `bun run deps:check`, `bun run port:check` and `bun run packets:check`. Record commands, results and remaining packaged evidence separately.

## Decisions

The [confirmed brief and map](../../explorations/generative-media/BRIEF.md#map) connect the [starting source](../../explorations/generative-media/decisions/2026-12-26-first-loop.md), [boundary](../../explorations/generative-media/decisions/2026-12-26-edit-boundary.md), [routing](../../explorations/generative-media/decisions/2026-12-26-hosted-routing.md), [versions](../../explorations/generative-media/decisions/2026-12-26-versions.md), [first proof](../../explorations/generative-media/decisions/2026-12-26-first-proof.md) and [submission ownership](../../explorations/generative-media/decisions/2026-12-26-submission.md). The [triage plan](../../docs/plans/image-detail-triage/00-status.md) retains its own scope.
