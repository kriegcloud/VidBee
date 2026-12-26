---
type: Research
title: Local video generation and editing from an existing frame
description: Compare motion, temporal edits, restoration and sound workflows against a single 32 GB Radeon and upstream licenses.
---

# Local video generation and editing from an existing frame

Research snapshot, 2026-12-26. [Benjamin chose an existing image or frame](../decisions/2026-12-26-first-loop.md). The most consequential distinction for motion is **whether the source already moves**. Animate an approved still with Wan2.2 TI2V-5B. To carry an edit back into a shot, compare Wan2.1 VACE-1.3B with a tracked composite of the approved patch. The composite gives a useful baseline for how much of the original survives. These are candidates for later experiments. No model, workflow or hardware test ran.

## What to preserve

| Intent | Inputs and candidate | What to inspect |
| --- | --- | --- |
| Make a still move | Approved frame, prompt and duration into image-to-video (I2V). Use text-to-video (T2V) with the same prompt as a control. | Compare frame zero with the approved image. Inspect text, edges, subject identity and unintended camera movement through the last frame. |
| Apply the same edit throughout a shot | Original clip, time-aligned mask sequence and optional approved reference into video-to-video (V2V). VACE accepts separate source, mask and reference inputs. | Track through occlusion and reappearance. Compare unmasked pixels before encoding. Composite the original back outside the mask if exact preservation matters. Check seams and shadows. |
| Keep movement while changing appearance | Condition on source depth, pose or edges. A driving clip can also transfer a performance to a new subject. | Depth preserves spatial layout, pose constrains joints, edges retain outlines. Each discards some information. Compare motion timing and background stability independently. |
| Connect two stills | First and last frame conditioning, or several keyframes with frame indices. | The model invents the path. Measure both endpoint errors and look for a sudden change near either end. Pin exact endpoints in the edit only after checking adjacent frames. |
| Extend or bridge moving footage | Retain a tail for continuation, a head for backward extension, or both sides of a gap. | Compare velocity, exposure and object position at the join. Trim duplicated context once. A single last frame loses direction and speed. |
| Repair an existing recording | Separate masked removal, restoration, spatial upscale and frame interpolation. | Inspect texture flicker, invented lettering, ghosted contours, cuts and original duration. Save the source alongside any reconstruction. |

The [VACE user guide](https://github.com/ali-vilab/VACE/blob/48eb44f1c4be87cc65a98bff985a26976841e9f3/UserGuide.md) specifies white for regeneration and black for retention. Its `firstframe`, `lastframe` and `firstlastframe` controls take images. `firstclip`, `lastclip` and `firstlastclip` take moving context. Its suggestion to chain roughly five-second segments leaves cumulative drift unresolved. Prompt extension rewrites text and may contact a service. Keep that separate from extending footage.

## Model evidence and terms

Links point to model cards. Parenthesized hashes are Hugging Face revision prefixes observed in the public API. License labels describe those artifacts. Check the exact encoder, annotator, adapter, repack and node licenses separately before distribution.

| Family and revision | Evidence for local use | Limits and terms |
| --- | --- | --- |
| [Wan2.2 TI2V-5B](https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B) (`921dbaf3f`) | One dense model for T2V and I2V. [Upstream examples](https://github.com/Wan-Video/Wan2.2) use 1280 × 704, 24 fps, CPU T5, dtype conversion and model offload. Default [configuration](https://github.com/Wan-Video/Wan2.2/blob/1ea34ff48f87168174e12956e200b1d908b1c5ff/wan/configs/wan_ti2v_5B.py) sets 121 frames. | Apache-2.0. Strong first still-to-motion candidate. The [Wan paper](https://arxiv.org/abs/2503.20314) covers the earlier foundation. Use the 2.2 source for the new architecture and runtime. |
| [Wan2.1 VACE-1.3B](https://huggingface.co/Wan-AI/Wan2.1-VACE-1.3B) (`574e6a744`) and [14B](https://huggingface.co/Wan-AI/Wan2.1-VACE-14B) (`539c162b1`) | [VACE paper](https://arxiv.org/abs/2503.07598) and [release table](https://github.com/ali-vilab/VACE) cover reference, control, inpainting and outpainting. Example sizes are 81 frames at 832 × 480 and 1280 × 720 respectively. | Apache-2.0. Start with the smaller release for mask tests. The older preview and VACE-LTX-Video 0.9 have different identifiers and the latter uses RAIL-M. |
| [Wan2.1 FLF2V-14B-720P](https://huggingface.co/Wan-AI/Wan2.1-FLF2V-14B-720P) (`c8db168d9`) and [Wan2.2 I2V-A14B](https://huggingface.co/Wan-AI/Wan2.2-I2V-A14B) (`206a9ee1b`) | Dedicated first/last checkpoint in 2.1. ComfyUI also demonstrates two endpoints with 2.2 high and low noise experts. | Apache-2.0. Distinguish the graph from the checkpoint. The 2.2 mixture has about 27B total parameters, 14B active per step. |
| [HunyuanVideo-1.5](https://huggingface.co/tencent/HunyuanVideo-1.5) (`9b49404b3`) | [8.3B T2V/I2V and separate super-resolution](https://arxiv.org/abs/2511.18870). [Author guide](https://github.com/Tencent-Hunyuan/HunyuanVideo-1.5) reports a 14 GB minimum with offload. | [Tencent community terms](https://huggingface.co/tencent/HunyuanVideo-1.5/blob/main/LICENSE) exclude the EU, UK and South Korea from the grant. Review territory, acceptable use and redistribution before considering a default. |
| [LongCat-Video](https://huggingface.co/meituan-longcat/LongCat-Video) (`03b55529b`) and [Helios-Distilled](https://huggingface.co/BestWishYsh/Helios-Distilled) (`b991c0379`) | LongCat trains a 13.6B model for continuation. [Helios](https://arxiv.org/abs/2603.04379) explores long autoregressive shots. Its [group offload example](https://github.com/PKU-YuanGroup/Helios) reports about 6 GB. | MIT and Apache-2.0 respectively. Compare against chained VACE segments for drift. The Helios H100 speed claim and offload memory example describe different conditions. |
| [LTX-2.5](https://huggingface.co/Lightricks/LTX-2.5) (`69ecadd49`) and [Restore adapter](https://huggingface.co/Lightricks/LTX-2.5-22b-IC-LoRA-Restore) (`edcc59233`) | [LTX-2 paper](https://arxiv.org/abs/2601.03233) describes joint audio and video. [Current code](https://github.com/Lightricks/LTX-2) separates the 22B transformer, Gemma 4 12B encoder with projection, video and audio VAEs and optional upscaler. | Gated cards. Public metadata and code only. Apache-2.0 pipeline code, [2.x model agreement §§2.1–2.2](https://github.com/Lightricks/LTX-2/blob/c3a7efb18256cba2d76cc32f5b47811d7c9ad642/LICENSE-2_x) with use restrictions and paid terms at annual revenue ≥ $10M except defined noncommercial use. Check each adapter separately. |

## Restoration, performance and sound

- **Restore texture** with [SeedVR2-3B](https://huggingface.co/ByteDance-Seed/SeedVR2-3B) (`37255ff8c`, Apache-2.0). Its [one-step restoration paper](https://arxiv.org/abs/2506.05301) describes adversarial post-training. One step still requires encoding and decoding. The [reference implementation](https://github.com/ByteDance-Seed/SeedVR) lists Apex wheels for particular environments. Test short overlapping windows for flicker and boundary changes. Treat newly legible detail as synthesized.
- **Remove a masked object** with [ProPainter](https://github.com/sczhou/ProPainter) as a research comparator. Its [propagation and transformer method](https://arxiv.org/abs/2309.03897) can reuse background seen in other frames. NTU S-Lab 1.0 restricts code and models to noncommercial use. Exclude from a commercial bundle.
- **Change cadence** with [RIFE](https://github.com/hzwer/ECCV2022-RIFE) ([paper](https://arxiv.org/abs/2011.06294), MIT code, checkpoint terms unverified). Insert intermediate frames within a shot. Doubling frames and fps keeps approximately the same duration. Holding fps produces slow motion and requires an explicit audio timing choice. Split at cuts first.
- **Transfer movement** with [Wan2.2 Animate-2-14B](https://huggingface.co/Wan-AI/Wan2.2-Animate-2-14B) (`6e8f1973b`, Apache-2.0). It consumes a driving video directly. Verify graph support separately from the earlier Animate release. [Wan2.2 S2V-14B](https://huggingface.co/Wan-AI/Wan2.2-S2V-14B) (`dab4e9c55`, Apache-2.0) drives a still with supplied speech. Check mouth timing and motion during pauses.
- **Keep or generate audio** as a separate choice. Preserve source timestamps and tracks for visual edits. LTX offers audio-driven video, joint generation and [pipeline-level retakes and keyframes](https://github.com/Lightricks/LTX-2/tree/c3a7efb18256cba2d76cc32f5b47811d7c9ad642/packages/ltx-pipelines). [Foley V2A](https://huggingface.co/Lightricks/LTX-2.3-22b-LoRA-Foley-V2A) (`e51a6dec8`, custom terms) targets 2.3. No 2.5 compatibility established. Keep synthesized effects separate and measure sync at an identifiable event near each end.

## ComfyUI evidence

Inspected the linked public JSON as data. These are editable UI graphs. Pin the actual template revision, model hashes, ComfyUI build and custom nodes before exporting an API workflow. Confirm every node runs locally and disable remote prompt helpers and automatic downloads for an offline test.

- [Wan2.2 tutorial](https://docs.comfy.org/tutorials/video/wan/wan2_2) links [5B TI2V](https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_5B_ti2v.json) with `Wan22ImageToVideoLatent` and [14B endpoint control](https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan2_2_14B_flf2v.json) with `WanFirstLastFrameToVideo`. Both create and save video.
- [VACE tutorial](https://docs.comfy.org/tutorials/video/wan/vace) links [14B V2V](https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan_vace_14B_v2v.json) and [inpainting](https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/video_wan_vace_inpainting.json). Both include `GetVideoComponents`, `WanVaceToVideo` and `TrimVideoLatent`. Verify mask alignment, reference trimming and output fps. A 1.3B adaptation still needs validation at its supported size.
- [LTX 2.5 examples](https://github.com/Lightricks/ComfyUI-LTXVideo/tree/ced6bad92b82f90028e1e1fd5a37527302550fc5/example_workflows/2.5) include motion tracking, union control, in/outpainting, audio input and tiled upscale. Single-stage graphs skip the second-stage 2× upscale and refinement. Frame counts follow `8n + 1`. Expose the resulting duration after rounding. The [node repository](https://github.com/Lightricks/ComfyUI-LTXVideo) specifies CUDA and 32 GB or more and carries its own LTX-2 Community License.

## One 32 GB Radeon

AMD lists [R9700 as gfx1201](https://rocm.docs.amd.com/projects/install-on-linux/en/latest/reference/system-requirements.html). Check the [Linux support matrix](https://rocm.docs.amd.com/projects/radeon-ryzen/en/latest/docs/compatibility/compatibilityrad/native_linux/native_linux_compatibility.html) for the exact OS, PyTorch and ROCm combination. Hardware support alone leaves attention kernels, custom nodes, precision and video decode unproven. Treat each card independently. Reserve display headroom.

**First to test** — VACE-1.3B at 480p and TI2V-5B with CPU text encoding and sequential offload. Wan reports a 24 GB RTX 4090 example. ComfyUI estimates 8 GB with native offload. Different runtimes explain why neither figure establishes a Radeon minimum. Wan's [model](https://github.com/Wan-Video/Wan2.2/blob/1ea34ff48f87168174e12956e200b1d908b1c5ff/wan/modules/model.py) directly calls [flash_attention](https://github.com/Wan-Video/Wan2.2/blob/1ea34ff48f87168174e12956e200b1d908b1c5ff/wan/modules/attention.py). The separate generic attention function has a PyTorch fallback. Verify the actual graph's path before assuming fallback coverage.

**Higher risk** — BF16 storage alone at two bytes per parameter is roughly 10 GB for 5B, 28 GB for 14B, 44 GB for 22B and 54 GB for 27B in decimal units. Add encoders, VAEs, activations, conditioning and scratch space. Stage experts or offload layers for the larger models. Tiled decoding addresses decode peaks only. Quantized variants need separate kernel and quality checks. No measured latency, host RAM, sustained thermals or safe concurrent workload is established.

**Useful later comparison** — Use one owned still and a short shot of the same scene with a moving occluder and a visible label. Keep a tracked composite, an untouched reference and two seeded variants. Record source timebase, masks, crop, frame indices, actual duration, model and workflow revisions, precision, attention backend, peak VRAM and RAM, cold and warm time, cancellation recovery and any network dependency. Review real-time playback and individual frames around occlusion, seams and cuts. Reject a faster candidate if the approved label changes outside the mask or the sound slips. No quality ranking follows from published demos.

## Local source inventory

Depth-one sparse clones under `~/YeeBois/references/ai-gen/video/` with LFS smudging disabled. Revisions identify inspected source, independent of the model revisions above.

| Checkout | Git revision | Checkout | Git revision |
| --- | --- | --- | --- |
| Wan2.2 | `1ea34ff` | VACE | `48eb44f` |
| LTX-2 | `c3a7efb` | ComfyUI-LTXVideo | `ced6bad` |
| HunyuanVideo-1.5 | `60783e7` | Helios | `f1a8aad` |
| SeedVR | `e4de8c2` | ProPainter | `3267825` |
| ECCV2022-RIFE | `5d8adbd` | | |

The attempted IceClear/StableVSR repository URL returned repository not found. SeedVR2 provides the restoration reference here. No gated terms accepted, weights requested, dependencies installed or upstream code executed.
