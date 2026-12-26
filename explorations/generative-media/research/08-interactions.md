---
type: Research
title: Editing a region, comparing takes and returning to earlier work
description: Primary documentation and source examples for creative canvases, Comfy clients, precise masks, branching, video timing and accessible controls.
---

# Editing a region, comparing takes and returning to earlier work

Benjamin [chose an existing image or frame](../decisions/2026-12-26-first-loop.md) as the starting point. A useful test is to change a jacket with a reference image while preserving a hand crossing the cuff. Can the editor tell which pixels may change, inspect the seam at full resolution, try another fabric and recover the first take after closing the project?

**The most consequential control is the boundary of the edit.** A brush stroke, the area a model processes and the pixels mixed back into the original can describe three different shapes. Put the final boundary where the editor can inspect it before running and verify it afterwards. The following are precedents and proposals for evaluation. The [edit boundary decision](../decisions/2026-12-26-edit-boundary.md) settles the default.

## What the canvas should explain

| Precedent | Interaction worth borrowing | Cost or failure to design for |
| --- | --- | --- |
| [ComfyUI Mask Editor](https://docs.comfy.org/interface/maskeditor) | Distinct mask and RGB tools, erase, connected fill, invert, clear, undo, save and cancel. Transforms act across layers. | A stroke can paint the source by mistake. Keep the active target named next to the brush and let the editor view the mask alone. |
| [OpenCut 0.3 release notes](https://github.com/OpenCut-app/OpenCut/blob/e668010778568641babef2cc40be4703ae6916d6/changelog/0.3.0.md#L62-L82) | Shape handles in the preview and position, size, rotation and feather in properties. Curve handles control easing over time. | A rectangle can be adjusted exactly but misses fingers and hair. Preserve editable shape parameters until the user chooses to rasterize. |
| [Krita AI Diffusion mask processing](https://github.com/Acly/krita-ai-diffusion/blob/0dd2427e60eba8c48f8b77b714d3a994be15f0af/ai_diffusion/model/model.py#L1596-L1625) | Derives a denoising mask by growing and blurring the selection, then a composite mask by eroding and blurring again. Parameters depend on selection size and settings. | A feather value alone tells the editor little about spill. Show the effective blend in source pixels and a preview over the hand. |
| [Krita AI Diffusion preview and apply](https://github.com/Acly/krita-ai-diffusion/blob/0dd2427e60eba8c48f8b77b714d3a994be15f0af/ai_diffusion/model/model.py#L766-L831) | Selection updates a locked preview layer at the result offset. Apply can create a layer, replace an active layer or target regions. Animation bypasses this preview. | A movable active layer creates ambiguity while waiting. Show the intended destination, especially if it changed or disappeared. |
| [darktable snapshots](https://docs.darktable.org/usermanual/4.8/en/module-reference/utility-modules/darkroom/snapshots/) | Overlay or side-by-side comparison, swap sides and rotate the division. A snapshot from another image carries an origin indicator. | A split can hide the seam under the divider. Offer a stable A/B toggle with linked pan and zoom and label both versions. |

For the jacket example, let the editor paint **Change**, subtract the hand with **Protect**, then inspect grayscale coverage against light and dark backgrounds. Show the larger context crop separately. Context can help match lighting even when those pixels are excluded from the output. Display what leaves the device separately too. A local composite cannot establish which pixels a hosted service received.

### Two boundary policies to evaluate

- **Stay inside the selection.** Clip final coverage to the approved region and feather inward. Copy original pixels everywhere else. This gives the hand a clear guarantee but can leave a visible outline or erase the center of a very thin edit.
- **Allow a visible transition band.** Preview the extra area in source pixels and require the editor to include it in the allowed extent. Keep protected pixels excluded even inside the band. More room helps match shadows, at the cost of a larger area to inspect.

In either experiment, freeze the mask, source revision, transform and allowed extent at submission. Map a returned crop back to the source grid before compositing. A **Show changes** view can highlight actual differences outside the allowed extent and report a count. Compare decoded channels including alpha in the same working representation before encoding. A visually dark difference image can hide small changes. Lossy export, color conversion and video re-encoding need separate claims. Test a one-pixel protected line, soft alpha, an inverted mask touching the frame edge and a scaled preview with an offset crop.

## A task view over a workflow

[ComfyUI App Mode](https://docs.comfy.org/interface/app-mode) lets an author expose selected inputs and outputs, preview the form and choose the default view. [Comfy Desktop Apps](https://docs.comfy.org/installation/desktop/usage/apps) documents the route from a ready-made task to its underlying workflow and local or cloud execution. These are useful precedents for putting source, reference, mask and intent beside the image. A graph gives experts control over intermediate operations but makes occasional editors trace wires to answer simple questions.

A potential compromise is an expandable run summary. Identify the reference by thumbnail and role, show the selected output, model, workflow revision, destination and any known cost before submission. Keep unsupported controls visibly unavailable with a reason. Preserve the original recipe when switching tools. A provider that only returns a complete frame may still permit local compositing, but its processing scope needs its own explanation.

Three implementation details affect the experience while a run is in flight.

1. [ComfyUI’s queue store](https://github.com/Comfy-Org/ComfyUI_frontend/blob/3ed9373295c145019b71a798599c9ee963627a84/src/platform/queue/stores/queueStore.ts#L109-L180) fetches queue and history with independent outcomes and associates jobs with workflows. [Cancellation](https://github.com/Comfy-Org/ComfyUI_frontend/blob/3ed9373295c145019b71a798599c9ee963627a84/src/platform/queue/stores/queueStore.ts#L234-L245) checks the reply. Keep previous results visible through a refresh failure. Distinguish cancel requested, confirmed cancellation and completion during cancellation.
2. [InvokeAI’s delivery recovery](https://github.com/invoke-ai/InvokeAI/blob/d709ad6ba65c84221cdb57edfa60a75e7a6cf896/invokeai/frontend/web/src/app/queueStagedResults.ts#L1-L17) associates persisted candidates with backend, project and queue IDs. A late result belongs with its originating edit even when another document has focus. Reconnecting should recover that result once without resubmitting.
3. [InvokeAI’s staged-image restore](https://github.com/invoke-ai/InvokeAI/blob/d709ad6ba65c84221cdb57edfa60a75e7a6cf896/invokeai/frontend/web/src/workbench/canvasProjectMutations.ts#L901-L928) checks document revision and reconciles candidate fingerprints. If the cuff mask changed while waiting, offer **View on original** and **Start version from result**. Applying to the revised image needs an explicit comparison.

## Four meanings of history

| Editor’s question | Evidence | Possible behavior |
| --- | --- | --- |
| Can I undo that stroke? | [Krita cumulative undo](https://docs.krita.org/en/reference_manual/dockers/undo_history.html) can group older strokes while retaining recent ones. [tldraw history](https://tldraw.dev/sdk-features/history) supports stopping points, cancelling and collapsing changes. | One drag becomes one undo step. Escape restores the pre-drag state. Keep zoom, candidate selection and job progress out of stroke history. |
| Where did the other takes go? | [Krita AI Diffusion jobs](https://github.com/Acly/krita-ai-diffusion/blob/0dd2427e60eba8c48f8b77b714d3a994be15f0af/ai_diffusion/model/jobs.py#L245-L290) can toggle the previous selection and prune unflagged jobs under a memory budget. | Group siblings by run and keep their positions stable as results arrive. Distinguish temporary previews from saved media. Explain retention before clearing history. |
| Can I revisit this look tomorrow? | [Krita snapshots](https://docs.krita.org/en/reference_manual/dockers/snapshot_docker.html) disappear on close and switching discards undo. [darktable duplicates](https://docs.darktable.org/usermanual/4.8/en/module-reference/utility-modules/darkroom/duplicate-manager/) share a source and maintain independent edit histories, starting from original or current edits. | Name durable versions and show their parent. Previewing a sibling leaves the working edit intact. Preserve the rendered take as well as its recipe because reruns can differ. |
| What happens if a result arrives while I undo? | [Figma’s engineering article on multiplayer undo](https://www.figma.com/blog/how-figmas-multiplayer-technology-works/) explains the danger of redo overwriting intervening changes. The analogy here is asynchronous delivery. | Undo Apply removes the placed result. Redo places the same artifact without another run. Neither action should lose a newly delivered sibling. |

A strip of siblings with a parent breadcrumb fits a small comparison. A tree makes diverging experiments easier to trace but consumes canvas space and requires navigation across distant branches. Test the strip first with **Original → Denim → Repaired cuff** and a sibling **Velvet**. Let the editor pin Denim for comparison while editing Velvet. Show whether a new take starts from the original pixels, the current composite or a selected result. A reference used for style should remain distinguishable from the parent being edited.

## When the source is a video frame

[OpenAI’s Sora launch article](https://openai.com/index/sora-is-here/) describes frame-specific storyboard inputs, extension, remix and blending. This historical example shows how to express intent over time. [Shotcut’s trim handlers](https://github.com/mltframework/shotcut/blob/9a3ec3e040ae3521cbae129ccf8eda1d033bc24e/src/qml/views/timeline/Track.qml#L218-L293) distinguish roll, ripple and snapping, and its [playhead commands](https://github.com/mltframework/shotcut/blob/9a3ec3e040ae3521cbae129ccf8eda1d033bc24e/src/docks/timelinedock.cpp#L2302-L2350) provide another route to trim. A storyboard guides synthesis. A timeline determines which media actually plays and when.

For the first loop, retain the source clip, source presentation timestamp and timeline position with the extracted frame. Keep **Save still** distinct from **Replace frame**. The same clip can appear twice, and retiming can map multiple timeline positions to one source frame. Compare at a fixed playhead with previous and next frame stepping. A clean still can flicker during playback.

For a later range experiment, mark in and out, show the included frame count and loop the seam with short handles on each side. Anchor a mask on a keyframe, inspect propagated coverage frame by frame and allow corrections where the hand crosses the cuff. Stop at a cut or lost track for review. Offer alternate takes over the same interval. If durations differ, preview the impact on downstream cuts and audio before any ripple. This adds tracking, timing and synchronization work beyond a single-frame edit.

## Access without a precise drag

- [WCAG 2.2 dragging movements](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html) calls for a single-pointer alternative where dragging is nonessential. Provide click-to-place polygon vertices, two clicks for opposite corners, click-to-set the divider, and move earlier/later buttons for takes. Keyboard shortcuts alone leave a pointer-only user stranded.
- [WAI slider guidance](https://www.w3.org/WAI/ARIA/apg/patterns/slider/) describes arrow keys, Home, End and touch assistive technology limitations. Pair a scrubber with time entry and frame buttons. Give feather a numeric field in pixels. Announce time in a readable unit and expose visible focus at high zoom.
- [tldraw accessibility](https://tldraw.dev/sdk-features/accessibility) covers shape navigation, media descriptions and reduced motion. Provide a synchronized list of regions, references and takes with names, bounds, target and visibility. Use outlines or patterns alongside color for protected areas. Offer static previews and manual A/B switching.
- [WCAG status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) explains how to convey changes without moving focus. Announce completion, failure and cancellation once with the project and take name. Avoid narrating each progress tick. Return focus to the invoking control after a dialog closes.

## Questions for a prototype walkthrough

1. Can someone point to the last pixel allowed to change before pressing Run and confirm the protected hand afterwards?
2. Can they edit the mask during a slow run, reconnect and find the older result without disturbing the new edit?
3. Can they compare three siblings at the same zoom, apply one, undo, redo and reopen the saved take without generating again?
4. Can they repeat the selection, comparison and frame navigation with keyboard only, then with a pointer without dragging? Check announcements separately with a screen reader.

## Evidence and limits

Reviewed 2026-12-26 by reading documentation and source. Code links pin the inspected revisions. Under `~/YeeBois/references/ai-gen/design/`, ComfyUI_frontend, krita-ai-diffusion, OpenCut and shotcut were shallow clones with LFS downloads skipped. The existing `~/YeeBois/references/media-gen-ai/InvokeAI` checkout was reused. OpenCut’s [desktop timeline at this revision](https://github.com/OpenCut-app/OpenCut/blob/e668010778568641babef2cc40be4703ae6916d6/apps/desktop/src/panels/timeline.rs#L1-L21) is a placeholder, so the feature evidence above comes from its dated release notes. No application was installed or run. The walkthroughs are proposed tests, and no usability, accessibility or pixel-preservation result is claimed.
