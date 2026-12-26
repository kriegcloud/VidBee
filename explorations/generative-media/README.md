---
type: Exploration
title: Generative media in VidBeep
description: Explore precise editing, generation and motion across local and hosted tools.
status: graduated
stage: graduated
next: Hold the planning goal until Benjamin separately requests implementation.
---

# Generative media in VidBeep

Start with the [brief](BRIEF.md). Benjamin confirmed the first slice and deferrals. The [goal specification](../../goals/protected-local-edit/SPEC.md) and [plan](../../goals/protected-local-edit/PLAN.md) are seeded only. No execution has started.

## Read the synthesis

- [Architecture and recovery](research/12-architecture.md) maps a source revision to a protected result.
- [Workspace and controls](research/13-interface.md) compares chat, a modal and the shared viewer.
- [Model and provider shortlist](research/14-routing.md) ranks candidates by operation.
- [Failure cases and proof](research/15-proof.md) defines what could falsify the design.

## Evidence index

- [What the two recordings demonstrate](research/01-recordings.md)
- [Local ComfyUI on DankStation](research/02-local-comfy.md)
- [Editable selections for stills and video](research/03-selection.md)
- [Local video generation and editing from an existing frame](research/04-video.md)
- [Local image generation, editing, control and restoration](research/05-images.md)
- [General image editing and reversible revisions](research/06-editors.md)
- [Cloud image and video generation](research/07-cloud.md)
- [Editing a region, comparing takes and returning to earlier work](research/08-interactions.md)
- [VidBeep media editing and generation inventory](research/09-vidbeep.md)
- [Connected creative catalogs and account boundaries](research/10-connected.md)
- [Upscaling an edited frame or clip](research/11-upscaling.md)

Local collection in `~/YeeBois/references/ai-gen/catalogs/2026-12-26/` includes repositories.json (56 checkouts from 52 distinct origins, pinned by revision), sources.json (public links by report), workflows.json (154 tracked packets with local node lists), pixelcut.json, venice.json and zencreator.json. The collection is a dated sample. Catalog counts are not entitlements. Sparse clones may omit assets. No weights are required to read the packet.

## Trail

- 2026-12-26 — Benjamin requested a broad inventory followed by independent synthesis and a decision interview. Research only.
- 2026-12-26 — Benjamin chose editing an existing image or frame as the primary loop.
- 2026-12-26 — Benjamin added SupPixel and upscaling and chose [protected regional edits with optional wider blending](decisions/2026-12-26-edit-boundary.md).
- 2026-12-26 — Benjamin chose [local by default and confirmation for each hosted job](decisions/2026-12-26-hosted-routing.md).
- 2026-12-26 — Benjamin chose [branches under the source and explicit export](decisions/2026-12-26-versions.md).
- 2026-12-26 — Benjamin chose [One protected local generative edit end to end](decisions/2026-12-26-first-proof.md).
- 2026-12-26 — Benjamin chose [VidBeep manages edits, the AI hub submits renders](decisions/2026-12-26-submission.md).
- 2026-12-26 — Benjamin chose [The brief matches. Seed the planning goal only](decisions/2026-12-26-brief.md).
- 2026-12-26 — Graduated to [protected-local-edit](../../goals/protected-local-edit/SPEC.md) for planning only. All implementation steps remain unstarted.
