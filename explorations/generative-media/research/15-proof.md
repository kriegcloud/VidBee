---
type: Research
title: What would prove a protected edit works
description: Conflicts with image triage, proposed failure fixtures and evidence needed before offering each creative operation.
---

# Can I change one pillow and trust everything else?

**Proposed first proof.** Start with one owned gallery still. Paint and correct a manual mask, change one pillow, compare two takes, reopen the older branch and export only that copy. A still isolates the edit from frame extraction. The [recordings](01-recordings.md) show interactions. They establish neither the accuracy of a returned edit nor whether anyone can recover it tomorrow.

The [source loop](../decisions/2026-12-26-first-loop.md), [protected boundary](../decisions/2026-12-26-edit-boundary.md), [routing](../decisions/2026-12-26-hosted-routing.md) and [branching](../decisions/2026-12-26-versions.md) are settled. The [first milestone](../decisions/2026-12-26-first-proof.md) now requires one protected local generative edit. Reference conditioning is an extra test only for routes that advertise it. No fixture, inference, usability test or packaged build ran for this report.

## Where reuse could break a promise

- **Which image wins?** [Triage decisions 2, 5, 15–19 and 23–27](../../../docs/plans/image-detail-triage/00-status.md) govern a shared viewer, haul tools and automatic clean siblings. [Triage’s product scope](../../../docs/plans/image-detail-triage/01-product.md) excludes painting. A correction brush can edit a mask without becoming a paint program. Applying clean promotion or a haul command to a creative take could silently change hundreds of exports. Show the exact starting rendition and keep creative results out of the haul default. The [shipping dialog](09-vidbeep.md) saves flattened siblings. That path cannot by itself preserve branches.
- **Which pixels count?** The [recipe draft](../../../docs/plans/image-detail-triage/02-architecture.md) repairs before orientation and crop. An editor can select after both. Replaying that mask earlier can hit a different object. Compare against the frozen parent on the same oriented grid. A JPEG re-encode or later resize invalidates an exact exterior comparison.
- **Who submits?** Decision 13 describes direct ComfyUI submission. The [managed hub](02-local-comfy.md) reserves dispatch for its FIFO. Decision 24 also supersedes the [in-memory bridge draft](../../../docs/plans/image-detail-triage/03-enrichment.md). A desktop concurrency cap cannot prevent duplicate submissions across a restart. Resolve ownership before connecting a live submit button.

## Proposed fixtures and rejection criteria

Use synthetic markers and owned media. Run deterministic cases with a fake executor first. Preserve the input revisions, expected mask, actual difference map, job events and exported digest so another reviewer can reproduce failures.

| Fixture and fault | Required observation |
| --- | --- |
| **Two white pillows.** Reorder identical labels after selection, subtract a lamp cord, request pink fabric and compare at fixed zoom. Repeat by keyboard and by clicks without dragging. | Focus still identifies the same pillow. A reviewer can identify the intended fabric, unchanged second pillow and intact cord at 1:1. Reject an unchanged result even if its exterior difference count is zero. Record seams separately. [Interaction cases](08-interactions.md) |
| **Mirrored, odd-sized RGBA chart.** Crop off-center, zoom, rotate, invert a selection touching an edge and protect a one-pixel line. Return a patch that changes every sample. Repeat with an explicitly widened shadow band. | Map corner markers independently of the editor. Require a known interior change and zero changed RGBA samples outside the expected support, including holes and protected pixels, before encoding and after reopening a lossless sRGB master. Expansion changes only the previewed allowance. Reject an unmappable result. [Mask semantics](03-selection.md) and [replay](06-editors.md) |
| **Two gallery members, one task.** Submit A, change the crop and reference for B, then deliver B before A. Replace the original at the same path with equal size and timestamp. | Each take keeps its own source, mask, reference and rendered bytes. Reopen against verified content or show the missing revision. Undo and redo make zero requests. Export A once. Source bytes, haul verdicts, clean default and Party observations remain untouched by the editor. [Ownership](09-vidbeep.md) |
| **Busy or absent hub.** Queue outside work, backfill and an interactive edit. Drop the reply after acceptance, restart, race cancel with completion and replay the receipt. | CPU editing survives downtime. No service start, external interruption, automatic hosted fallback or second dispatch. Reconcile request, ticket and prompt identities. Unknown acceptance stays unresolved. Import a verified completion at most once, without applying it to the active draft. |
| **Private context.** Put a readable marker beyond the mask but inside the context crop. Simulate a local graph with a hosted node, a changed quote and a swapped reference. | Block the mislabeled route. Before any hosted upload show the actual crop, references, instructions, processor and charge basis. Decline or changed inputs send zero media or prompt bytes. Each new job needs fresh confirmation. A protected output can still disclose the marker. [Cloud](07-cloud.md) and [connections](10-connected.md) |

## Go or hold

**Still edit.** Hold if any applicable fixture fails. A passing fake proves editor behavior only. Before offering local generation, repeat the pillow test in packaged VidBeep with one pinned, rights-checked graph on the verified non-display card. For reference support, compare two distinct fabric references with the same instruction and seed. Have a reviewer match each result to its reference without labels. Record all takes, cold and warm times, peak memory and cancellation recovery. [Historical renders](05-images.md) do not prove a protected edit or reference fidelity. If it fails, keep manual selection and comparison independently testable.

**Separate claims.** Hold frame entry until a numbered variable-rate clip with a download offset and nearby subtitle cue yields the displayed full-resolution frame and actual presentation timestamp. Missing local ranges must cause no fetch. [Motion](04-video.md) needs its own crossing, occlusion, cut and audio-sync tests. For [upscaling](11-upscaling.md), compare equal-size outputs against a conventional resize of a downsampled known original. Flag invented letters and weave. Reported SupPixel access leaves its API terms, price and recovery unverified. These checks gate their own capabilities.

**Disposition after review.** The [confirmed brief](../BRIEF.md) limits the action to the displayed still, leaves the haul unchanged, pins kept assets independently of previews and keeps the global queue budget. The [hub owns dispatch](../decisions/2026-12-26-submission.md). Measure latency and review seams at 1:1 before claiming readiness. Paid trials, motion and restoration have separate proof requirements.
