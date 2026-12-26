---
type: Research
title: Upscaling an edited frame or clip
description: SupPixel API evidence, hosted alternatives, local restoration on AMD and a proposed fidelity benchmark.
---

# Upscaling an edited frame or clip

Public research, 2026-12-26. Benjamin reports SupPixel API access. No account,
key, media, paid request, model download or inference was used to verify it.

**Start the comparison with a local resize and a conservative learned upscale
of the same crop.** Offer detail generation as a separately labelled variant.
A more convincing eyelash, letter or fabric pattern can be wrong. Keep the
original and compare at equal output dimensions. Hosted processing remains
subject to [per-job confirmation](../decisions/2026-12-26-hosted-routing.md).

## SupPixel (suppixel)

The [HYPIR authors](https://github.com/XPixelGroup/HYPIR#readme) point to
[SupPixel AI](https://supir.suppixel.ai/home), which links the
[API portal](https://api.suppixel.ai/). Its [Documentation](https://api.suppixel.ai/#/docs)
and [API Reference](https://api.suppixel.ai/#/api-reference) load content
separately. Both document reads returned application code 401 while signed
out. The portal shell loading successfully does not establish access to
the contract.

| Question | Public evidence | Still unverified for API callers |
| --- | --- | --- |
| Engines | The [portal dashboard bundle](https://api.suppixel.ai/static/js/index.17968046259074.js) filters usage by `HYPIR-lightning`, `HYPIR-balance` and `HYPIR-ultra`. The web editor also offers SUPIR. | Accepted request IDs, enabled variants, relative latency and quality, SUPIR or video availability, masks, scale, dimensions, formats, alpha and batch limits. |
| Authentication | Dashboard shows active API keys and per-key calls. | Header or signing scheme, scopes, expiry, rotation and environment. Portal login authentication cannot establish inference authentication. |
| Cost | Portal tracks credits, calls and top-ups. | API currency conversion, per-engine rates, input versus output megapixels, rounding, minima, retries, failures, cancellations and quote support. No defensible API price per image yet. |
| Data | [Privacy policy §3.1](https://supir.suppixel.ai/privacy-policy) says uploaded images are processed for the service and deleted periodically. The dashboard displays usage history. | API policy coverage, exact input, output and log lifetimes, URL expiry, training use, region, subprocessors, backups and immediate deletion. |
| Jobs | Call counts and times are visible in the dashboard design. | Inference URL and method, bytes versus URL, synchronous response versus ticket, status vocabulary, polling or callback, result retrieval, cancellation, idempotency, quotas and rate limits. |

[Web plans](https://supir.suppixel.ai/plan) list Starter, Basic and Pro at
$5, $39 and $99 per month for 100, 3,000 and 8,000 credits respectively.
The [web application](https://supir.suppixel.ai/assets/index-88d1c9c8.js)
describes SUPIR inference up to 22 MP on all three, HYPIR up to 36, 64
and 100 MP respectively, then interpolation to the requested size. Record
actual inference size separately from export size when available. Keep these
consumer figures out of API estimates.

The next evidence needed is a dated, redacted copy of the two signed-in
reference pages and API rate card, including a complete example response
and error. Verify retention terms before sending even a crop. A future
adapter should retain a local operation ID, provider request ID if available,
quoted and actual cost, effective dimensions and result digest. On timeout
after submission, reconcile before retrying to avoid duplicate charges.
Never persist signed result URLs or credentials in the edit history.

## Hosted comparisons

Published examples in USD or provider credits. Account entitlements and
live quotes were outside this review.

| Service | What can be compared | Delivery and data implications |
| --- | --- | --- |
| [Pixelcut API](https://www.pixelcut.ai/docs/api-reference/upscale) | [2 credits at 2×, 4 at 4×](https://www.pixelcut.ai/docs/developer-guide/getting-started/pricing). 25 MB input, 6000 × 6000 maximum, JPEG or PNG for alpha. A simple still baseline. | `X-API-Key`, POST `/v1/upscale`, file, URL or base64. Collect the result immediately. [Policy](https://www.pixelcut.ai/docs/developer-guide/resources/data-privacy) caps input and output retention at 24 hours, allows usage metadata retention and requires consent for training. |
| [Venice stills](https://docs.venice.ai/guides/media/image-upscaling) | [2× $0.02, 4× $0.08](https://docs.venice.ai/pricing.md), intermediate scales billed as 4×. Compare creativity 0 with default 0.01, maximum 0.02. | Bearer API key, synchronous POST `/image/upscale`, binary result. Effective scale can shrink at 16,777,216 pixels. The pricing page labels this model private. |
| [Venice video](https://docs.venice.ai/guides/media/video-upscaling) | Topaz 1× enhancement or 2×/4×. Discover active IDs and quote the same source and factor before queueing. | POST `/video/quote`, `/video/queue`, poll `/video/retrieve`, save and verify MP4 before `/video/complete` deletes stored output. Topaz models are labelled anonymized. Confirm downstream retention separately. |
| [ZenCreator](https://zencreator.io/ai-upscaling/) | JPG, PNG, WebP up to 8K input, up to 4×. Basic and Face-Safe merit fidelity tests, Textured and Full Restored merit invention tests. | Public UI queues single or batch work. Face preservation is a marketing claim. API tool IDs, auth, credits, result lifetime and deletion for these modes remain unverified. |
| [fal Topaz Generative](https://fal.ai/models/topaz/upscale/video/generative/api) | At 30 fps for 10 seconds, Starlight 2.7 costs $1.20 up to 1080p or $2.60 at 4K. Fast 2 costs $0.60 or $1.30 respectively. 2.7 requires at least ten frames. | Server API key, video URL, queue request ID, status then result. Verify both hosting and processor retention. The [older endpoint](https://fal.ai/models/fal-ai/topaz/upscale/video/api) announces removal on 2027-01-16. |

For a 1920 × 1080 frame, 2× gives 3840 × 2160. A nominal 4× gives
7680 × 4320, beyond both Pixelcut's width and Venice's pixel budget.
Reject or disclose a changed target before comparing price or sharpness.
A URL supplied to a service still discloses the asset. A local path cannot
serve as a hosted input. Disable remote captioning in local workflows too.

## Local candidates and workflow

| Intent | Candidate and tradeoff |
| --- | --- |
| Preserve geometry | Lanczos as a reproducible reference. [SwinIR](https://github.com/JingyunLiang/SwinIR) classical 2×/4× for bicubic degradation. Test the actual checkpoint because real-world GAN variants optimize different objectives. |
| Repair compression | [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) tiled restoration without face enhancement. Check halos, skin smoothing and rewritten text. Arbitrary final scale can include conventional resampling. |
| Reinterpret a still | [HYPIR](https://github.com/XPixelGroup/HYPIR) for fast generative restoration, [SUPIR](https://github.com/Fanghua-Yu/SUPIR) or [StableSR](https://github.com/IceClear/StableSR) for diffusion restoration. Record seed, prompts, guidance and restoration settings. HYPIR and SUPIR explicitly restrict commercial use. Review each checkpoint and base model separately. Hosted parity is unknown. |
| Preserve motion | [BasicVSR++](https://github.com/open-mmlab/mmagic/tree/main/configs/basicvsr_pp) propagates information across frames. Check deformable operator support on ROCm. Independently enlarged frames make a useful flicker control. |
| Regenerate moving detail | [SeedVR2](https://github.com/ByteDance-Seed/SeedVR) for joint video restoration. Check temporal drift and scene boundaries even when individual frames look better. |

Follow the [existing-frame decision](../decisions/2026-12-26-first-loop.md)
and [protected selection](../decisions/2026-12-26-edit-boundary.md).
For same-size edits, process a padded crop, register and resample it back,
then composite only inside the approved support. Test decoded pixels outside
for exact equality. For enlargement, create a new derivative. Resize the
original deterministically to the target grid and map the mask with the same
transform. Composite generated pixels only inside that support and compare
the exterior to the resized baseline before lossy encoding. Keep context
padding separate from permission to widen the blend or upload surrounding
pixels. Preserve orientation, color profile and alpha explicitly.

- **Still graph** — Load Image → [UpscaleModelLoader and ImageUpscaleWithModel](https://github.com/Comfy-Org/ComfyUI/blob/42fcf290e59d10fc02f0ffeda9a2be8232402b88/comfy_extras/nodes_upscale_model.py)
  → exact-size resize if needed → local composite → lossless preview.
  The referenced implementation starts at 512-pixel tiles with 32 overlap
  and halves tiles on memory pressure. Inspect seams. Use a separate
  [SUPIR graph](https://github.com/kijai/ComfyUI-SUPIR) for generative trials.
- **Clip graph** — Split at cuts, decode with timestamps, load SeedVR2 DiT
  and VAE, restore contiguous batches, trim overlaps, reassemble and remux
  original audio. The [custom node](https://github.com/numz/ComfyUI-SeedVR2_VideoUpscaler)
  specifies 4n+1 frames. Try 5 then 9 with overlap within each shot. Check
  for dropped or duplicated frames, cadence changes and audio drift.
- **AMD budget** — [Local inventory](02-local-comfy.md) reports one usable
  32 GB R9700, five visible upscale models and a SeedVR2 packet. Verify node
  and weight compatibility per graph. Use one queued job, batch one for
  stills, a small crop first, then a short 3B SeedVR2 trial with tiled VAE
  and offload as needed. Prefer PyTorch attention before optional kernels.
  Log peak reserved VRAM, host RAM and offload time. Skip larger trials on
  memory pressure. ROCm fixes upstream do not prove this machine can run
  7B, full 4K or CUDA-specific extensions. No pooled VRAM assumed.

## Evidence and proposed benchmark

[MMagic's published BasicVSR++ table](https://github.com/open-mmlab/mmagic/blob/0a560bba9b79ebe78574e1d4cbbdd0e798e63568/configs/basicvsr_pp/README.md)
reports 32.3855 dB RGB PSNR and 0.9069 RGB SSIM on REDS4 bicubic 4×
for its REDS-trained checkpoint. That result describes a specific degradation.
It cannot rank hosted restoration on compressed footage or predict AMD speed.

1. Use matched 2× and 4× crops from Set14 and Urban100 plus a REDS4 motion
   sequence. Separately test approved examples of text, faces, hair, flat
   artwork, alpha edges, low light, camera pans, occlusions and cuts.
   Preserve the clean references and degradation recipe where available.
2. Compare identical output sizes against Lanczos. Record PSNR, SSIM and
   LPIPS with common color space and border treatment. Inspect OCR changes,
   invented marks, identity, seams and texture in blinded 100% crops.
   Require zero exterior differences for protected lossless composites.
3. Review clips at speed and frame by frame. Measure motion-compensated
   residuals away from occlusions and cuts, flicker across batch joins,
   frame count, timestamps and A/V sync. Report perceived improvement and
   factual changes separately. Reject a fidelity candidate that changes
   text or identifying features even when its perceptual score improves.
4. Record version, input hash, effective scale, cold and warm wall time,
   queue and transfer time, peak memory, failures, retries and cost per
   accepted frame or clip. No local or hosted measurements were run here.

## Source snapshots

Shallow sparse source and documentation clones under
`~/YeeBois/references/ai-gen/upscaling/`, with LFS smudging disabled.
Existing references were left in place. Revisions identify research inputs,
without implying installation or license clearance.

| Checkout | Revision | Reading focus |
| --- | --- | --- |
| Real-ESRGAN | `a4abfb2` | Tiling and output scale |
| SwinIR | `6545850` | Classical versus real-world evaluation |
| [KAIR](https://github.com/cszn/KAIR) | `fc1732f` | Restoration degradation and metrics |
| HYPIR | `b61d107` | Restoration and optional external captioning |
| SUPIR | `bda91af` | Fidelity controls and license |
| StableSR | `398ee93` | Diffusion baseline |
| ComfyUI-SUPIR | `99d49e9` | Node graph |
| ComfyUI-SeedVR2_VideoUpscaler | `f736211` | Temporal windows and ROCm notes |
| mmagic | `0a560bb` | BasicVSR and BasicVSR++ configs and model code |

## Stronger local SupPixel evidence found after the public review

The signed-out portal limitations above describe public discovery. A prior operator pilot provides better evidence. See `~/ai/lib/lora_suppixel_pilot.py:23–35,104–229`, `~/ai/research_notes/AI gen provider API skills/suppixel.md` and `~/ai/.claude/skills/suppixel-hypir-upscale/references/{api-reference,costs-and-risks}.md`. The September 9 pilot records 24 paid requests totaling 72 credits. November 23 notes describe the same contract. The named credential reference matches an item in the vault inventory despite the initial title search miss. No field or live inference was checked in this exploration.

Use a fixture for the historical synchronous HYPIR Balance or Ultra request. The pilot sends RGB PNG data in input.lq_image, scales 1 or 2, regeneration 0 and an empty prompt. It decodes output bytes and checks dimensions. It estimates credits as max(1, floor(output pixels × 1.2 / 1024² + 0.5)). Six 1024-square sources × two engines × (1 + 5) credits reproduces 72. Treat this as historical calibration. Recheck rates before any spend. Do not advertise Lightning on the strength of a dashboard label. The local notes report a 404.

A lost synchronous response leaves the debit uncertain. Persist the attempt before sending, never auto-resubmit, and reconcile billing manually if no receipt is available. No ticket is guaranteed. The RGB path cannot preserve arbitrary alpha. Require a declared flattening choice or reject transparent input.
