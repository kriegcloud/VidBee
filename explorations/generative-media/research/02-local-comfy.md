---
type: Research
title: Local ComfyUI on DankStation
description: Installed runtime, visible models, workflow packets, GPU limits and the local job boundary for VidBee.
---

# Local ComfyUI on DankStation

On 2026-12-26 the existing loopback server answered read-only discovery calls.
**One compute card and a shared queue** are the practical constraints. A useful
first integration test would match one approved packet to live node and model
choices, then follow a previously retained ticket through artifact collection.
This would test discovery and recovery without starting a render. The proposal
below leaves product and implementation choices open.

## What is installed

Local references below are relative to `~/ai/` unless marked otherwise.
The private hub was at `5ef7a08b`. Evidence came from checkout metadata,
package directories, launcher source, Linux device files, user service state
and selected HTTP GET responses. No profile, prompts, jobs or outputs were read.

- `ComfyUI/` is the managed core checkout, version **0.50.0**, commit
  `25c0ed2844592eb4cf4a49513dd3822c0d4991e5`. Local modifications include
  `app/assets/lifecycle.py` and `comfy/ldm/minimax/model.py`. Copies under
  `tmp/` include update candidates and a bundle. They are insufficient
  evidence of additional serving installations.
- `ComfyUI/.venv` points to the Dec 24 ROCm environment. Two older dated
  environments remain alongside it. Its `pyvenv.cfg` and distribution metadata
  show Python 3.13.14, torch `2.17.0.dev20261223+rocm10.2`, Triton ROCm
  `3.9.0+git0914dab3`, Manager 4.7 and workflow templates 0.11.145.
  The installed frontend package is 1.62.3. `bin/comfy-start` requests
  frontend 1.63.0 by default. The served frontend version was not checked.
- Both `comfyui.service` and `comfy-fifo.service` were active in the user
  manager. TCP 8188 listened on IPv4 loopback. `GET /system_stats` agreed
  with the core and torch versions and exposed one device. PyTorch calls
  this device type `cuda` even with this ROCm wheel.

## Model and workflow evidence

Counts compare `ComfyUI/models/<folder>` with `GET /models/{folder}`.
The disk scan counted regular files and links ending in safetensors, gguf,
pth, pt, ckpt or bin, then followed links and grouped by device and inode
within each folder. All sampled paths resolved. This measures names and
filesystem objects, not distinct weights or successful loads.

| Folder | Disk names | Distinct files | API choices |
| --- | ---: | ---: | ---: |
| checkpoints | 1 | 1 | 1 |
| diffusion_models | 42 | 15 | 15 |
| text_encoders | 21 | 18 | 17 |
| vae | 14 | 10 | 10 |
| loras | 937 | 426 | 426 |
| upscale_models | 5 | 5 | 5 |

The extra search path mapping in `ComfyUI/extra_model_paths.yaml` was empty.
The text encoder discrepancy is unresolved. Use the live loader's accepted
values for selection. Krea 2 and MiniMax H3 names appear in the diffusion
inventory, including local Krea 2 BF16 and Turbo FP8/INT8 variants. No
Qwen, Wan 2, Flux, LTX or Hunyuan name matched that API folder. Aliases,
other loaders and other stores limit conclusions about absence.

`workflows/README.md` separates tracked agent packets from the private
sidebar library. The Git index contained **154** direct
`workflows/comfy/<packet>/manifest.json` paths, including 73 with a Krea2
prefix, 34 MiniMax and 14 Qwen. There were 146 tracked direct
`workflow.api.json` paths. Examples with UI and API files on disk include
`qwen-image-2.1-r9700` (edit and text-to-image variants), `wan22-i2v-60fps`
and `seedvr2-restore-upscale`. A packet records intent. Its dependencies
can outlive a particular model installation.

`ComfyUI/custom_nodes/` includes GGUF, VideoHelperSuite, SeedVR2 and
hub-specific Krea extensions. Individual `GET /object_info/{node_class}`
requests returned definitions for `UnetLoaderGGUF`, `VHS_VideoCombine`,
`KSampler` and `SaveImage`. No complete graph was validated. Compare each
API graph's node classes, input types, links and loader choices with the
current server before offering it. Keep the editor graph for authoring.

## Hardware and operating limits

`lspci`, DRM connector state and KFD topology showed two Navi 48 Radeon
AI PRO R9700 cards, gfx1201, each reporting 34,208,743,424 bytes of VRAM
(about 31.86 GiB). PCI `c3:00.0` drove four connected displays. PCI
`23:00.0` had none. The launcher's HIP index 1 default matched the latter
in KFD order. Device numbering differs from DRM order. Preserve the live
display check in `bin/comfy-start`. The hub documents blank screens and
GPU resets on display or dual-card workloads. Budget for one card with
headroom and recheck topology after hardware changes.

`docs/howto/workstation/runtime-constraints.md` limits sustained work pending
fan and junction-temperature verification. `bin/comfy-start` selects PyTorch
cross attention and documents family-specific VAE behavior. Its Wan 2.2 TI2V
5B FP32 decode workaround can exhaust memory on Qwen edits. Preserve worker
defaults and family separation. No thermal, latency or capacity test ran.

## Local API boundary to evaluate

1. Keep loopback access in a desktop service. Discover capabilities via
   `/system_stats`, `/models` and scoped model and node queries. Expose
   approved packet parameters to the renderer. Reject arbitrary graph,
   remote provider and filesystem inputs. A local server can host paid API
   nodes, so verify the graph itself is local.
2. For ordinary managed work, follow `AGENTS.md` and
   `bin/comfy-queue-workflow`. Check ownership, register a run, stage
   approved inputs, satisfy the hub's subject checks and submit through
   the FIFO with a stable operation key, family and submit-only mode.
   Persist the returned ticket ID separately from the native prompt ID.
   The worker controls dispatch, collection and idle family restarts.
   A desktop-to-hub contract for this remains to be designed.
3. At the native layer, the upstream example opens `/ws?clientId=…` and
   posts an API graph plus `client_id` to `/prompt`. Validation failures
   can return HTTP 400 with `error` and `node_errors`. Success includes
   `prompt_id`, queue number and node diagnostics. Acknowledge enqueue
   separately from completion. Filter events by prompt ID and reconcile
   with `/history/{prompt_id}` after disconnect. Direct submission would
   bypass the shared worker's ownership rules.
4. Recover managed jobs with `bin/comfy-fifo show ID` and inspect
   `output_check` and warnings. Reconcile uncertain submissions before
   retrying. Never clear the shared queue, interrupt unrelated work or
   restart the service. Native `/view` accepts output descriptors from
   history. Prefer retained ticket artifacts with verified type, size and
   digest. The launcher resolves output roots through `lib/comfy_paths.py`,
   so a hardcoded output folder can miss results. Keep inspection and
   human approval separate.

## Upstream comparison and remaining gaps

Shallow references under `~/YeeBois/references/ai-gen/comfy/` were cloned
with LFS smudging disabled.

- [Core routes](https://github.com/Comfy-Org/ComfyUI/blob/42fcf290e59d10fc02f0ffeda9a2be8232402b88/server.py)
  and [WebSocket example](https://github.com/Comfy-Org/ComfyUI/blob/42fcf290e59d10fc02f0ffeda9a2be8232402b88/script_examples/websockets_api_example.py)
  come from `ComfyUI/` at `42fcf290e59d`, also version 0.50.0. Compare
  with the [local base revision](https://github.com/Comfy-Org/ComfyUI/blob/25c0ed2844592eb4cf4a49513dd3822c0d4991e5/server.py)
  when checking behavior.
- [Official templates](https://github.com/Comfy-Org/workflow_templates/tree/0b7d926a3ea5e40a26e930dae06813d79c572b45)
  in `workflow_templates/` at `0b7d926a3ea5` declare 0.11.145, matching the
  installed package version. Compare [Krea 2 Turbo INT8](https://github.com/Comfy-Org/workflow_templates/blob/0b7d926a3ea5e40a26e930dae06813d79c572b45/templates/image_krea2_turbo_t2i_int8.json)
  with the separate [API template](https://github.com/Comfy-Org/workflow_templates/blob/0b7d926a3ea5e40a26e930dae06813d79c572b45/templates/api_krea2_t2i.json).
  The repository also packages cloud blueprints. Built-in local blueprints
  live in [core](https://github.com/Comfy-Org/ComfyUI/tree/42fcf290e59d10fc02f0ffeda9a2be8232402b88/blueprints).

No model hashes, licenses, custom-node revisions, output retention guarantees
or end-to-end recovery were verified. No service was started or changed.
Queue submission, artifact review and packaged VidBee integration remain
untested. The inventory is a point-in-time observation, not a capability list
to ship with the app.

## Cross-check against the managed adapter

`~/ai/lib/media_command_providers.py:174–243` already assembles a native ticket using the run ID as operation key, plus the API graph digest. Treat this as a candidate contract for the desktop driver. Model the difference between local scheduling in VidBeep and dispatch in the shared hub. Resolve [triage decision 13](../../../docs/plans/image-detail-triage/00-status.md) before applying this approach to existing batch work.

The local catalog lists 154 tracked manifests and 151 adjacent API files on disk. The earlier 146 count covers tracked API files, a different population. Discovery must check the actual file and dependencies at use time. `~/ai/workflows/comfy/krea2-inpaint-edit-v2/README.md` asks for dimensions divisible by 16, at most 1024 × 1024. Pad a region and trim back to its exact footprint. Leave the graph's optional whole-image Steppe enlargement off. A separate upscale branch changes the grid and must carry its own quality label.
