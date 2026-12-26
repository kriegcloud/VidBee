---
type: Research
title: Choosing a route for each media edit
description: Local and hosted candidates, eligibility checks and recovery for protected edits, enlargement and motion.
---

# Choosing a route for each media edit

**Test one local removal first.** On the [room fixture](01-recordings.md), select one of two pillows, correct the mask by hand and try `krea2-inpaint-edit-v2` on a padded crop. Compare against AnyPaint on the same selection. A second test changes the duvet using a fabric reference. It must prove that the workflow actually uses the reference. Neither test has run. The [first milestone](../decisions/2026-12-26-first-proof.md) is a separate decision.

The [existing still or frame](../decisions/2026-12-26-first-loop.md) stays visible. [Protect the exterior](../decisions/2026-12-26-edit-boundary.md), [confirm every hosted job](../decisions/2026-12-26-hosted-routing.md) and [branch under the source](../decisions/2026-12-26-versions.md). Only export a chosen copy. The order below proposes experiments, with no automatic provider substitution.

## Stills

| Operation | First local choice and reason | Alternative and deciding test |
| --- | --- | --- |
| Capture, crop, flip, rotate, adjust, resize | Decode locally at full size. Use numeric controls and Konva overlays with replayable CPU operations. Keep Filerobot quick edits available. | Verify orientation and corner markers after reopen. For variable-rate video check decoded presentation time against a numbered frame and download offset. Chat capture can snap to a cue and resize to JPEG. If the range is missing, offer another local frame. |
| Select one, find similar, cut out | Offer brush, polygon or mask import without inference. Test SAM 2.1 Tiny for clicks, SAM 3.1 for named duplicates after access review. Use ViTMatte with a trimap for hair. | Compare clicks to correction and edge quality on black and white. Pixelcut background removal suits a whole foreground only. If objects merge, keep manual strokes and let the user split them. |
| Remove or replace inside a mask | Krea inpaint v2 has crop and composite nodes. AnyPaint offers a second conditioning path. Check polarity with an asymmetric mask and inspect seams, shadows and the untouched twin. | Test ZenCreator `image_editor` only for a model accepting `mask_asset` with the chosen settings. Venice `grok-imagine-edit` is listed private at $0.03 for 1K plus inputs. Verify actual mask support before offering it. |
| Transfer fabric, identity or layout | Try `minimax-h3-image-multi-reference-lora-stack` with example adapters off, scene first and donor second. Compare Krea Identity Edit v2 for identity, depth or pose adapters for geometry. | Compare Gemini `gemini-nano-banana-3` or OpenAI `gpt-image-2.6-flare` for multiple inputs. Swap donors and check that only the requested attribute follows. Without joint mask and reference support, offer a labelled crop edit with local clipping if registration passes. Otherwise offer a separate whole-image variant. |
| Expand canvas | `krea2-outpaint-edit-v2` exposes padding. Verify the old rectangle at its new offset. | Pixelcut expand if exact padding or ratio is supported. Fall back to plain canvas padding. |
| Generate a new variant | Krea 2 Turbo INT8 for a small trial. MiniMax H3 Image for 2048², where a prior cold run peaked at 28.62 GiB. | Pixelcut `nano-banana-3` lists 15 credits/image and up to 14 inputs through 4K. Direct Gemini advertises 8K and token billing. Quote each transport separately. |

[Selection](03-selection.md), [image inventory](05-images.md), [editor tests](06-editors.md) and [desktop boundaries](09-vidbeep.md) explain the split. The successful Krea reference run used a derivative. MiniMax generation timings do not cover two references. Historical Qwen 2.1 edits lack a current base match and its research terms limit reuse.

## Enlargement and motion

| Operation | First experiment | Alternative and rejection test |
| --- | --- | --- |
| Enlarge faithfully | Compare Lanczos with tiled 4× Remacri at identical final dimensions. Keep Lanczos if lettering, identity or alpha changes. | Pixelcut API 2×/4× costs 2/4 credits, Venice private `upscaler` $0.02/$0.08 at creativity zero. A 1080p source fits both at 2×. At 4× it exceeds Pixelcut’s 6000-pixel width and Venice’s 16,777,216-pixel cap. Offer 2× explicitly. |
| Invent or restore detail | Compare `seedvr2-restore-upscale` against the faithful version at 100%. The 7B Sharp FP16 still run added weave. Label reconstruction separately. | **SupPixel** is a priority comparison pending contract verification below. ZenCreator `upscaler` exposes detail and noise controls. Verify mode mapping and quote before comparing. |
| Animate a still | Test Wan2.2 TI2V-5B with offload. Check first frame, final identity and camera drift. | Grok Imagine Video 1.5 Lite versus standard at 720p for 10 seconds costs $0.30 versus $1.40 before inputs on the direct API. Compare Gemini Omni 1.2 Flash for sound. Keep the still if motion fails. |
| Carry an edit through a shot | Track the approved patch with SAM 2 or explicit `SAM3_VideoTrack`. Compare Wan2.1 VACE-1.3B at 480p with aligned masks. Stock SAM3 batch detection cannot prove tracking. | Stop at cuts or lost identity and request a new anchor. ZenCreator `video_ai_edit` lists timed erase regions. Require per-frame coverage for a protected moving edit. Otherwise keep the edit as a still. |
| Join endpoints or extend footage | VACE first/last images for endpoints, moving head or tail for continuation. Check endpoint error, velocity and duplicated frames at the join. | Compare ZenCreator `video_extend` with tail context or direct Grok Imagine Video extension. Offer a separate clip if continuity fails. |
| Restore a clip or smooth motion | Trial SeedVR2 3B if available, 5 then 9 frames within a shot. Check overlap flicker, timestamps and audio sync. Test RIFE interpolation separately. | Venice Topaz is anonymized. Quote the exact clip and scale, verify the saved MP4 before completing the job. Keep original cadence if interpolation ghosts. |

[Motion](04-video.md) and [upscaling](11-upscaling.md) describe the fixtures. The 7B still result establishes no video capacity. The Wan 60 fps packet includes RIFE and lacks a confirmed live Wan base. It cannot establish native cadence or TI2V-5B availability.

**SupPixel eligibility.** The [prior pilot](11-upscaling.md#stronger-local-suppixel-evidence-found-after-the-public-review) narrows the test to synchronous HYPIR Balance and Ultra at 1× and 2×. Both public contract reads returned application code 401. Obtain signed-in documentation for authentication, accepted engine IDs, dimensions, retention, rates and rounding, failure charges, result expiry and recovery. Verify a success and error example. Dashboard HYPIR labels and web SUPIR limits cannot price an API run. Show **API details unverified** with local comparison and manual import available. Record inference and delivered sizes separately.

## When to enable Run

1. **Match the request.** Freeze parent fingerprint, frame time, transform, ordered references, prompt, mask and output requirements. Validate count, format, alpha, dimensions, duration, fps and audio against the exact route. Preview context separately from editable pixels. Feather inward unless the user previews and accepts expansion. Reject unregistered returns. Require zero changed decoded RGBA samples outside support before lossy encoding, using the deterministically resized parent for enlargement.
2. **Check local execution.** Detect the [managed worker](02-local-comfy.md) without starting it. Match approved API graph links, node inputs, live loader choices, weight and adapter revisions, rights and tested ROCm settings. Exclude network helpers and downloads. Require a successful fixture at the requested size class with headroom on the single non-display R9700. Use the managed FIFO and family defaults. Show **Queue busy**, **Missing model** or **Unsupported size** with wait, manual edit or a smaller preview as applicable.
3. **Check hosted execution.** Verify desktop entitlement, region, processor, retention, deletion and current quote or bounded estimate including inputs, outputs and duration. Show the actual outgoing crop including padding, masks, references, prompt, destination and charge before any upload. Require fresh consent per job. Unknowns disable submission. [Consumer plans](07-cloud.md) and [connected catalogs](10-connected.md) grant no desktop allowance. Offer manual export and **Awaiting import** for user-operated services.
4. **Recover the same take.** Persist operation identity before dispatch, then ticket or provider ID. Reconcile uncertain submissions before retry. Keep cancellation pending until confirmed. Verify downloaded type, dimensions and digest. Attach late results to their starting parent, offer **View on original** and [compare at matched zoom](08-interactions.md). Undo and redo reuse saved assets. Rank passing candidates by reviewed quality, wait time and cost per accepted take in the actual billing unit.

Evidence snapshot, 2026-12-26 — `~/YeeBois/references/ai-gen/catalogs/2026-12-26/` contains workflow node lists, repository revisions, Pixelcut, Venice and ZenCreator JSON and three documentation indexes. These establish discovery only. No live eligibility, spend or quality ranking was verified here.
