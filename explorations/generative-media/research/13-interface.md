---
type: Research
title: A regional editor inside the VidBeep viewer
description: Compare three ways to edit a still or frame and test how people control the boundary, compare versions and recover interrupted work.
---

# Can I change this pillow and leave the other one alone?

**Recommend a full-bleed Edit mode in the existing viewer.** Keep the photograph under the pointer from selection through comparison. Put **Allowed area** and **Show changes** in the same place beside zoom. The first shows where the edit can land. The second shows where it actually landed. Someone checking a seam at 100% should be able to switch between them without finding the seam again.

This is a design proposal dated 2026-12-26. Benjamin settled the [starting image or frame](../decisions/2026-12-26-first-loop.md), [protected boundary](../decisions/2026-12-26-edit-boundary.md), [local default and hosted confirmation](../decisions/2026-12-26-hosted-routing.md) and [branches with explicit export](../decisions/2026-12-26-versions.md). The layouts, labels, interaction details and test targets below remain hypotheses.

## Which editor fits the interruption?

Benjamin is reviewing a haul. One picture merits a closer look. He wants to borrow the weave from another photo, compare two fabrics and return to the same place in the haul while a job runs. The [recordings](01-recordings.md) show why both direct pointing and exact numeric input matter. The pink pillow, ivory duvet, gray wall, warm flooring and dark shadow already compete for attention. Keep the chrome quiet enough to judge those colors.

| Design | How it handles the pillow | Where it costs attention |
| --- | --- | --- |
| Prompt pinned to a point, answers in chat | Click a pillow, type a change and attach a swatch quickly. Works well for a first suggestion. | The prompt covers nearby pixels. A point leaves the boundary ambiguous. Finding the matching mask and sibling later means searching messages. |
| Extend the Quick edit dialog with a sequence of steps | Crop, select, describe and save a copy in a familiar order. Good for a single correction. | Checking a seam sends the editor back through steps. Closing a dialog during a job obscures where to recover it. Today the save path retains only rendered bytes. |
| **Viewer Edit mode with a tool strip and versions under the source** | Select on the photo, adjust the boundary in place, switch between siblings and leave a job behind. | Costs space and requires explicit ownership of gestures, history and late results. Collapse controls before sacrificing the picture. |

Borrow the short instruction from the first option and the bounded numeric controls from the second. Keep model graphs in run details. The [interaction precedents](08-interactions.md) explain why a layer stack, graph or chat history would each answer only part of the editor’s question.

## One viewer, two modes

[ImageDetail](../../../apps/desktop/src/renderer/src/pages/ImageDetail.tsx#L475) currently has a title, previous and next controls, a zoom bar, an action and information rail and a [Filerobot dialog](../../../apps/desktop/src/renderer/src/components/media/ImageEditorDialog.tsx). [ZoomPanImage](../../../apps/desktop/src/renderer/src/components/media/ZoomPanImage.tsx) already owns fit, wheel zoom, drag and double-click. Keep the existing copy workflow reachable as **Quick edit** while testing reversible tools. Never seed a new recipe with operations already baked into a copy.

Follow [triage decisions 8, 13–19 and 24–27](../../../docs/plans/image-detail-triage/00-status.md). In Browse, the planned filmstrip and grid navigate the haul, the rail describes the image and **Edit** or **E** enters the mode. In Edit, hide the reading rail and haul navigation. Use direct Konva overlays sharing the viewer transform and ordinary labelled controls outside the canvas. Restore the prior member, grid or strip position, zoom, rail and focus on return. Leave verdicts, the clean rendition and batch export alone. Reusable tools need a haul equivalent under the triage plan. A future batch review should show each matched area and exclusions before queueing. One selection or hosted confirmation grants no authority over the haul.

| Available editor space | Composition to test |
| --- | --- |
| Wide, for example 1440 × 900 | Keep the 48 px title row with Back to viewer, source, active parent, Undo, Redo and Versions. Below it, a horizontal tool strip selects Select, Adjust or Crop. Give the canvas the remaining width beside a 320 px edit panel containing the active tool’s fields, instruction, reference and run summary. Anchor zoom and overlay switches under the image. In Compare, replace the fields with take details and put sibling thumbnails below the picture. |
| Compact, for example 800 × 600, or when the panel would leave less than 640 px for the image | Move the same fields into a collapsible tray below the image. Its closed row names the target, boundary and route. Expand one group at a time. Keep Change, Protect and brush size available while painting. Versions replaces the tray contents. Use a labelled A/B switch in place of two small previews. |
| Short window or 200% UI zoom | Stack labels and fields, wrap the summary and give the tray its own contained scroll. If the photo would disappear, offer full-height settings with **Back to image**. Restore the exact point and tool. Return to the image for boundary review before running. Never hide the route or amount behind overflow. |

Reuse the viewer’s muted canvas, semantic theme colors, Button, tooltip and dialog primitives. Keep flat panels, one-pixel separators, 32 px toolbar targets, 14 px labels, 12 px tabular readings and 4 px spacing increments. Give coarse pointers 44 px targets. Use a single 16 px current-color icon set with 1.5 px strokes beside regular text. Outline photo thumbnails with a one-pixel inset black at 10% in light mode or white at 10% in dark mode. Keep selection marks distinct from focus. Reserve emphasis for one next action. Localize labels, units, plurals and prices. Mirror navigation in RTL while keeping image axes and physical left/right labels stable.

## Walk through the edit

1. **Find the right pillow.** Enter Edit on the room photo. Start with “Click an object or draw around it.” If detection is available, expand **Pillows (2)**. Hover or focus **Left pillow** to outline only that instance. Choose it to latch the outline. Rename it without losing its identity. If one click finds both, cycle alternatives or place positive and negative points. A miss leaves the previous selection intact. Offer a box, polygon, brush and mask import even offline.
2. **Protect the seam.** Paint **Change** over the missed corner and **Protect** along the neighboring pillow. Show the target name, brush diameter in source pixels and actual footprint. Keep manual strokes separate from predictions so a new prediction preserves corrections. Offer Undo, Invert selection, Clear selection and Save selection independently of running. Keep explicit protection in force through inversion and expansion until removed. Inspect the mask alone, over light or dark, or on the photograph.
3. **Describe one change.** Type “Make the left pillow dusty pink. Keep the piping.” Pick or paste a reference for **Fabric**, with a thumbnail, crop, role and Remove action. Preserve the source and selection. Offer local color sampling with a numeric value. Bind one instruction to one target for this trial. To remove the desk next, start another edit and explicitly protect the chair. Removing an instruction clears its text only. Defer overlapping instructions until ordering can be explained.
4. **Run and keep working.** Read “Left pillow · Inside selection · Local” beside **Run locally**. Freeze the parent, transform, selection, protection, blend, context, prompt, reference revision and run settings. Keep the parent visible. Reserve a named place for the pending result under it. Change the reference and queue a second take from that same parent. Completion adds a result in submission order without switching the image, stealing focus or replacing the newer draft.
5. **Compare and branch.** Pin the parent as A and choose Pink as B. Toggle at the same scale and center, then swap B to Linen. At wide sizes offer a linked split with a movable divider and Swap sides. Hide the divider to judge the seam. Check **Show changes**. **Keep version** names and retains Pink with its pixels and recipe under Original. **Edit from Pink** starts a child for the duvet. Choosing Original again makes another sibling. Show the path “Original › Pink › Beige duvet” and a list with parent names for deeper histories.
6. **Leave and return.** Save the draft or explicitly discard it on exit. Keep queued jobs discoverable from the source. Reopen the kept duvet without rerunning or depending on a chat. **Export copy** names the chosen version, dimensions, format and destination before writing a new file. Show the resulting path and Reveal action. Keeping a version never publishes it to the haul, Party evidence or training data.

Keep preview, draft, kept version and exported file visibly distinct. Label temporary results with their actual retention policy before cleanup. One gesture or continuous key adjustment makes one undo step. Undoing placement removes the patch from the draft, redo restores the same artifact. New draft edits clear redo only. Zoom, comparison, arrivals and saved siblings stay outside undo. See [reversible editing](06-editors.md) and [desktop ownership gaps](09-vidbeep.md).

## What the edge means

Use [separate masks](03-selection.md) and let the editor inspect each meaning at the same point.

| View | What the editor can trust |
| --- | --- |
| Selection | A solid double-contrast contour marks the chosen object. Hatching marks explicit protection. Grayscale shows fractional coverage. A cutout’s soft alpha is a separate output. |
| Allowed area | Default expansion is 0 px. Feather inward. **Wider blend** previews an outer band with a numeric width, for example 6 px into a lamp shadow. Subtract protected pixels last. Show a thin region lost to feathering and offer Reduce feather. Block an empty result. Save the approved extent on this edit and default the next new edit to inside. |
| Model context | A separate rectangle shows what the model can see to match lighting. A whole-frame input must say so. The outbound preview includes every transmitted pixel even where the output is protected. |
| Show changes | Map the returned patch back onto the immediate parent. Composite locally, copying decoded samples wherever approved coverage is zero. Compare all RGBA channels in the same working representation before encoding. Report the measured count outside the boundary. If nonzero, locate the first leak and block keeping or exporting that composite. Unchecked is different from zero. |

For a jacket, protect a finger crossing the cuff and widen the blend into the shadow. A one-pixel protected line must survive. Refuse a patch whose placement cannot be established. Explain that JPEG recompression or color conversion can change other samples. Test a lossless sRGB master separately. The exterior check says nothing about whether the fabric looks plausible.

### Crop, adjust and return to a frame

- **Geometry.** Normalize orientation once. Invert viewport offset, pan, zoom and display scaling into the current step’s pixel grid. Ignore letterbox clicks. On a 2000 × 1000 image fitted to 500 × 250, drawing from (125, 50) to (375, 175) selects X 500, Y 200, width 1000, height 500. A quarter turn yields 500 × 1000. Reopen and widen the crop to reveal hidden pixels. Reproject saved masks through known transforms and require review after geometry changes. Reject stale alignment.
- **Conventional controls.** Pair handles with X, Y, width, height, aspect lock, presets and Reset. Keep flip, quarter turns, brightness, contrast, hue, saturation, value, blur and warmth accessible, retaining Quick edit for operations without proven replay. Pair each slider with a bounded field and reset. Separate Fit and 100% from Resize, which states output pixels. Mark whole-image operations explicitly.
- **Frame entry.** A proposed **Edit frame** on the paused player opens the same editor with clip, member, source presentation time and player position. Step previous or next decoded frame before committing the source. Account for download offsets and variable frame rate. Require the full local frame, with no silent fetch or substituted chat JPEG. **Export still** leaves playback and the clip intact. Return to the same playhead.
- **Later finishes.** Compare [2× resize and learned upscale](11-upscaling.md) at identical output dimensions and 100% on weave and lettering. Label invented detail and keep each as a child. SupPixel’s API terms and cost need verification. Separate [Animate this still from editing a shot](04-video.md). The latter needs a range, tracked anchors, cut and occlusion review, seam playback and audio timing. Neither follows automatically from saving a frame.

## Route, wait and recover

Show only verified operations. Expand Details for model, workflow revision, dimensions, seed when supported and inputs. A [local image candidate](05-images.md) needs proof that the exact graph accepts the requested reference and mask. Explain unsupported combinations and preserve the draft when changing tools.

For [each hosted job](../decisions/2026-12-26-hosted-routing.md), replace Run locally with **Review upload**. Before sending anything, show processor, account, model, destination, actual crop or full image, mask, references, instructions, metadata, retention, output count and current estimate with currency and billing unit. Offer **Cancel** and **Send once**. Invalidate approval on any change or expired quote. Require fresh review for every new submission, including retries. Keep unverified routes unavailable. [Connected catalogs](10-connected.md) and [consumer subscriptions](07-cloud.md) establish different capabilities. A manual handoff stays **Awaiting import** until a file is chosen and its origin recorded.

| Condition | Response in the affected control or result row |
| --- | --- |
| Local service absent or busy | “ComfyUI unavailable. Recheck.” Show the documented start command as help only. Keep CPU tools working. For busy work show Queued, then Running, with measured progress only. Respect one VidBeep graph at a time and [shared queue ownership](02-local-comfy.md). Never start the service, clear other work or switch to hosted automatically. |
| Source replaced, drive offline or reference missing | Name the missing revision. Offer Reconnect or Choose reference. Recheck identity before reuse. Keep existing results readable and block an accidental rebase. |
| Connection lost after submission | “Submission unconfirmed. You may have been charged.” for hosted work. Offer Check status. Reconcile the original receipt before enabling another run. Distinguish completed remotely, importing and ready. Recover once after restart. |
| Cancellation races completion | Show Cancel requested until confirmed. If a result arrives first, label it Completed during cancellation under its original parent. Never imply a refund. |
| Import or export fails | Preserve the last good view and recipe. Offer Retry download for an existing result or Choose another folder for a failed write. Do not regenerate or overwrite. |

## Operate without dragging

- Scope the viewer’s window shortcuts to Browse. In Edit, Tab visits named toolbar, canvas, region list, fields, action and versions in reading order. Use arrow keys within a roving toolbar and Enter or Space to activate. Suspend canvas shortcuts in fields, menus, dialogs and IME composition. Never let an arrow nudge navigate the haul.
- With the canvas focused, arrows move a crosshair or selected handle one source pixel, Shift plus arrows ten. Announce coordinates and coverage on request. Enter places a point or corner. Provide Finish polygon, brush stamps, X/Y entry, pan buttons and Zoom to selection. Pointer users can click two corners, add vertices, set a divider with a click and choose takes directly. Pan owns drag only in the hand tool or while Space is held on the canvas. Disable double-click zoom during drawing.
- Pair the canvas with a synchronized list of named objects, bounds, protection, visibility, references and versions. Focus previews a region, activation selects it. Provide persistent A/B buttons, shortcut help and visible Undo and Redo beside platform shortcuts. Enter in an instruction inserts a line break. Sending always requires its own action.
- Escape cancels the current gesture, closes the innermost popup or requests exit, one level per press. Trap focus only in modal dialogs and return it to the invoker. Keep focus visible through tray changes. Announce named completion, cancellation and failure once through a polite status region. Associate errors with fields. Support forced colors, reduced motion, 4.5:1 text contrast and 3:1 controls and focus indicators. Keep hover optional.

## What would prove the design

Run these tasks without coaching on approved fixtures. Record the first wrong action, corrections, time to a reviewed selection, pointer-to-paint p95, lost focus, requests for help and the participant’s prediction before each consequential action. Repeat wide and compact, light and dark, with long translations, RTL, keyboard plus Orca, pointer without dragging and 200% UI zoom.

| Task | Pass evidence |
| --- | --- |
| Change one pillow, then protect the finger and widen the cuff shadow | The participant identifies the target, last editable pixel and wider context before Run. Capture the reviewed boundary and measured zero exterior differences, including alpha, after placement, undo/redo and lossless round-trip. Inject a leak and verify the block. |
| Crop the marked image and select a numbered frame near a cue boundary | Exact coordinates and corner markers survive resize and reopen. The decoded timestamp and visible frame number agree. Missing local media causes no fetch. |
| Submit two fabrics, leave, reconnect and branch from the earlier one | Reverse the arrival order. Both appear exactly once under the right parent. The newer draft survives. Reopen the chosen child and export one copy with no new inference, source change or unintended publication. |
| Decline a hosted job, change the crop, then simulate a lost acknowledgement | With a fake provider, verify zero outbound media before consent, a new review for changed inputs and one submission across recovery. The participant can name what leaves the device and the charge unit. |
| Disconnect local execution and complete a CPU edit | Every control needed for selection, comparison, recovery and export works without dragging or focus loss. Confirm announcements once and verify the return position in Browse. |

**Not verified.** This report is planning only. No prototype, usability session, accessibility audit, render or packaged check ran. The first useful trial pairs reversible crop with one protected local patch and two sibling takes. Exact graph and queue integration, temporary storage lifetime, batch review scope and hosted eligibility still need resolution before those behaviors can be promised.
