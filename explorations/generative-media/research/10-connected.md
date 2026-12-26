---
type: Research
title: Connected creative catalogs and account boundaries
description: Read-only service discovery, cost units, supported operations and outstanding authorization checks.
---

# Connected creative catalogs

On 2026-12-26 the three configured MCP connections returned balance and discovery metadata without uploading media or invoking inference. A catalog row proves discoverability. It does not grant a desktop app credentials or guarantee that a particular input, model, account or country is eligible. Keep balances out of version control. The screenshot's two remaining amounts add up to the same Pixelcut total returned at inspection. Treat the displayed percentage as independent UI text.

The reproducible lookup surface is in `~/YeeBois/references/ai-gen/catalogs/2026-12-26/`. The three domain-named files are raw llms.txt indexes. JSON arrays contain model or tool metadata only.

| Connection and snapshot | Useful operations | What to verify at submission |
| --- | --- | --- |
| [Pixelcut](https://www.pixelcut.ai/llms.txt) · pixelcut.json · models list, 78 items, has_more false | edit_image exposes background removal, expansion with ratio or padding and 2×/4× upscale. generate_media covers references, text and video. Use model parameters for supported ratios and durations. | The connected account shows a 9,000 refill. The standalone [API](https://www.pixelcut.ai/api) may have a different wallet. The MCP catalog lists Grok Imagine Image at 4 per image, v2.0 at 14, video at 24 per second and v1.5 at 30 per second. Never reuse a per-image rate for a clip. |
| [ZenCreator](https://zencreator.pro/llms.txt) · zencreator.json · list_tools and get_tool_schema for 21 visual tools out of 23 | image_editor accepts image_assets, mask_asset and edit_precision. Check the selected model before promising a mask. by_ref, videogen, video2video, video_ai_edit, video_extend, video_frame and video_merger cover distinct jobs. upscaler takes target_resolution, detail and noise_scale. video_upscaler takes mode and resolution. | Resolve the live schema, restrictions and estimate_price for exact parameters. Base price alone is insufficient. Absence of a model list may mean a fixed tool. No settings changed. |
| [Venice](https://docs.venice.ai/llms.txt) · venice.json · list_models across four types | 55 image, 40 inpaint, one upscaler and 199 video entries across two video pages. Individual entries distinguish private and anonymized processing. An edit label alone says nothing about mask fidelity. | billing_balance reported bundled credits available. Never convert catalog USD or DIEM to remaining jobs without confirming currency rules. Check [model privacy](https://docs.venice.ai/llms.txt) for the actual model. Keep admin billing authority out of inference drivers. |

Refresh discovery by following next_page_token or next_offset until exhausted, checking unique IDs, and retaining capture date and transport. Revalidate price, provider, retention and reference limits before the user confirms. For example, matching the name Grok across three services does not imply the same revision, controls, entitlement or data processor.

## Credential evidence

The 1Password MCP was unavailable. A sanitized CLI title inventory found potential Gemini, OpenAI, Grok/xAI and Venice matches. Pixelcut, ZenCreator and SupPixel did not yield obvious title matches. Follow-up found the exact SupPixel reference via the [prior pilot](11-upscaling.md#stronger-local-suppixel-evidence-found-after-the-public-review) and matched its item by metadata. A missing title is weak negative evidence because an item can use another name or hold several fields. No secret fields read. No validation against billable endpoints. Use the existing connections as evidence of possible routes and isolate any future desktop credential in the main process. See [consumer and API distinctions](07-cloud.md).

## Practical routing test

For each model record input types and count, alpha and mask semantics, region preservation, output dimensions, duration, async receipt, pricing unit, data processor and deletion policy. Unknown capabilities stay unavailable until verified. Reject a hosted retry that would send a changed crop or a different reference without fresh confirmation. An already submitted job may be observed without resubmitting. Where the only supported route is a consumer UI, let the operator export inputs and attach the returned file with declared provenance.

## Existing hub adapters worth testing before adding another client

Read `~/ai/lib/media_command_providers.py` alongside the public catalogs. ComfyAdapter (line 174) constructs native keyed submit, lookup and collection commands with graph digests. VeniceAdapter (244) uses HTTP. ZenCreatorAdapter (445) constructs a native MCP request for an agent to perform and record. The last adapter cannot execute the call independently. A healthy MCP session here establishes no equivalent transport in packaged VidBeep. Test the hub command with fake replies before deciding whether to extend it. Keep the domain model independent of Python, MCP and provider argument names.

The existing research under `~/YeeBois/references/ai-gen/` includes “Agentic Creative AI Stack”, “Character LoRA Dataset Restoration Pipelines” and “Stop Training on Vibes”. Use these as leads on automation, fidelity loss and dataset review. Training and biometric identity checks are outside this editor proposal. Existing GNM and musubi-tuner checkouts are excluded from this collection's clone count.
