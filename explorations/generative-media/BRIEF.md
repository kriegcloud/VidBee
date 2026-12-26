---
type: Brief
title: Change one part of a picture and keep the rest intact
description: A first local editing loop and the route from a trusted still to references, enlargement and motion.
---

# Change one part of a picture and keep the rest intact

## Problem

While reviewing downloaded media, Benjamin sees a picture worth changing. In the [Grok recording](research/01-recordings.md) the room stays recognizable through a pillow change, desk removal and a new duvet. Looking similar cannot establish which pixels actually changed. In the Omoide recording, exact controls exist but the photo and its controls compete for space. VidBeep already ships the same editor. A useful improvement makes the selected area, actual changes and parent version easy to inspect together.

## Appetite

One desktop workflow, one owned still, one local graph, one GPU job at a time, zero hosted dependencies. Stop after a protected edit survives a restart, a second alternative and a lossless export. A mock proves geometry and recovery. A real local run is required to prove generation. If the graph does not qualify, report the missing dependency and preserve the draft. No downloads or hosted substitution to make the demonstration pass.

## Sketch

1. Open **Edit** inside Image Detail. Freeze the displayed rendition and identify it as original, cleaned copy or existing version. Keep the haul position. Creative edits apply to one picture and never promote a new haul default.
2. Brush the duvet or use an adjustable rectangle with numeric coordinates. Add and subtract, undo a stroke, zoom to the seam. **Allowed area** shows the final mask. Wider blending expands it visibly before submission. A model may see a larger context crop.
3. Describe the replacement. VidBeep freezes the request and persists a stable operation key. The [managed hub](decisions/2026-12-26-submission.md) alone dispatches the pinned graph. Keep the picture visible and allow navigation while it runs. Reconcile a lost response by key. Do not resubmit an ambiguous attempt.
4. Composite locally against the oriented parent. Copy samples where mask coverage is zero. **Show changes** compares the result on exactly the same pixel grid. Block any exterior difference, including alpha. Compare at fixed zoom. Keep a failed attempt separate from the last good version.
5. Try a second fabric starting from the parent. Return after restart, choose the earlier take and export PNG. Retain verified parent and child assets independently of disposable previews. A missing source must never relink to different bytes at the same path. Export creates a copy. The download, Party observations and chat remain unchanged.

See the [interaction design](research/13-interface.md), [architecture](research/12-architecture.md), [route comparison](research/14-routing.md) and [failure cases](research/15-proof.md). The six rulings in the [Trail](README.md#trail) govern when a research alternative disagrees.

## Map

Proposed goal slug `protected-local-edit`. First slice follows one manually selected region from the viewer to a verified new version.

| Step | Existing anchor | NET-NEW work and proof |
| --- | --- | --- |
| Identify | [ImageDetail](../../apps/desktop/src/renderer/src/pages/ImageDetail.tsx), [source resolution](../../apps/desktop/src/main/lib/source-file.ts) | Freeze member, digest, orientation and decoded grid. Reject stale input. |
| Select | [ZoomPanImage](../../apps/desktop/src/renderer/src/components/media/ZoomPanImage.tsx), [triage rulings](../../docs/plans/image-detail-triage/00-status.md) | Direct Konva overlay, addressable mask and keyboard controls. Test rotated odd-sized images and an asymmetric mask. |
| Run | [Task persistence](../../packages/task-queue/src/TaskPersistence.layer.ts), external hub adapter in [local inventory](research/02-local-comfy.md) | Schema-first main-process driver. Validate graph, node inputs and installed files. Test Krea inpaint v2 with enlargement off. Prove keyed lookup, no repeat dispatch and no interruption of unrelated jobs. |
| Compare | [Existing editor](../../apps/desktop/src/renderer/src/components/media/ImageEditorDialog.tsx) | Own the lossless compositor separately. Inject a deliberately overbroad patch. Require a real change inside and zero differences outside after PNG round-trip. |
| Keep | [File and publication map](research/09-vidbeep.md) | Immutable version links and owned bytes, restart recovery, explicit export. Deliver two results out of order and reopen the older one offline. |

## Rabbit holes

- **Graph qualification.** A local workflow file does not prove its dependencies load. First test a padded multiple-of-16 crop within 1024². Scope larger tiles and color-managed HDR separately. Keep the existing global queue budget until its owner decides otherwise.
- **Object selection and references.** Once placement works, test one of two similar pillows with click segmentation, refine hair with matting, export transparent cutouts and compare two fabric references. Do not call a box an object mask. Reuse geometry for crop, flip, rotate, brightness, contrast, HSV, warmth, blur, resize and palette sampling.
- **Enlargement.** Fork from a kept version. Compare deterministic resize, conservative restoration and detail synthesis at equal dimensions. Test lettering and fabric for invented detail. Qualify SeedVR2 and SupPixel against the [historical pilot](research/11-upscaling.md#stronger-local-suppixel-evidence-found-after-the-public-review). Recheck all hosted prices and retention before use.
- **Frames and motion.** A chat screenshot can be scaled or cue-aligned. First prove full-resolution frame identity on variable-rate video. Then compare still-to-clip, keyframes, extension, tracked selection through occlusion and temporal upscale. Record frame rate, timing and audio policy separately.
- **Hosted options.** Add only after the local loop works. Show exact payload, destination, price unit and retention before each job. A consumer subscription may require manual export and reimport. Use a fake service to prove refusal sends no bytes.

## No-gos

No competing editor route, arbitrary graph execution, background model installation, pooled GPU assumption, automatic cloud fallback, automatic library publication or overwriting originals. No pixel equality claim for a lossy export or new grid. No new training, identity inference, bulk actions or full timeline in the first slice. This packet authorizes no implementation, inference, charge or release.
