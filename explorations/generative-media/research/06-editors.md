---
type: Research
title: General image editing and reversible revisions
description: What VidBee and Omoide already do, which editor and pixel engines fit Electron, and how to verify accessible, reversible edits.
---

# General image editing and reversible revisions

Researched 2026-12-26 against VidBee `21a02315add1` and local Omoide
`c6d3c0c92f1b`. This is a source review. No editor was launched, installed,
benchmarked or tested with assistive technology.

**Test a reversible crop as a geometry check for the [existing image or frame
loop](../decisions/2026-12-26-first-loop.md).** Use the
already pinned Konva stack for handles, ordinary React controls for exact values,
and a versioned list of operations for replay. Keep current Filerobot quick edits
working while testing that path. The important test is whether reopening the
original after export lets someone widen the crop and recover the hidden pixels.

For a [protected regional edit](../decisions/2026-12-26-edit-boundary.md),
freeze the decoded image or extracted frame as the base revision. Keep the
selection, reference asset, generated patch, placement transform and effective
blend mask together. Show any wider support before applying it. Composite
locally, copying base samples exactly where mask coverage is zero. Compare
decoded RGBA outside that support before and after undo, redo and lossless
export. Use a lossless master such as PNG for the 8-bit sRGB test. The current
JPEG copy path can change pixels across the frame through recompression alone.
Treat JPEG as a separate delivery copy. Compare against the immediate base
revision so earlier intentional global adjustments remain intact.

## What exists

- [ImageDetail](../../../apps/desktop/src/renderer/src/pages/ImageDetail.tsx#L592)
  opens [ImageEditorDialog](../../../apps/desktop/src/renderer/src/components/media/ImageEditorDialog.tsx#L15).
  It lazy-loads Filerobot with Adjust, Finetune, Filters and Resize, opens Crop,
  uses 90° rotation buttons, fixes both pixel ratios at one and disables backend
  translations. Stable props prevent a crop update loop. The dialog has a name,
  Escape handling and loading status. These say little about the inner tools.
- [Save](../../../apps/desktop/src/renderer/src/components/media/ImageEditorDialog.tsx#L190)
  consumes only the base64 result, converts it to bytes and calls
  `fs.saveImageCopy`. [Format policy](../../../apps/desktop/src/renderer/src/lib/ImageEditor.model.ts)
  keeps JPEG at quality 0.92 and emits PNG otherwise.
  [Files.SaveImageCopy](../../../apps/desktop/src/main/lib/Files.layer.ts#L382)
  checks the source file and creates an exclusive sibling from `-edited` through
  `-edited-999`. [Parity tests](../../../apps/desktop/test/files-activation-i3b.spec.mjs#L1206)
  cover the write boundary. The original survives. The dialog discards the
  information needed to resume edits.
- [Triage decisions 16–19](../../../docs/plans/image-detail-triage/00-status.md#L36)
  specify a shared viewer, direct Konva for batch-capable tools, and sibling or
  export writes for pixel changes. [Edit mode](../../../docs/plans/image-detail-triage/03-enrichment.md#L132)
  includes mask and matte. The [later IPC amendment](../../../docs/effect-port/PLAN.md#L570)
  admits the copy writer. The current dialog uses Filerobot despite the earlier
  plan. Neither source establishes a mandate to replace the dialog or add a
  second viewer. A persisted recipe would be new work outside that byte writer.
- [Catalog](../../../package.json), [lock](../../../bun.lock) and
  [desktop manifest](../../../apps/desktop/package.json) give Electron 43.8.10,
  React/DOM 19.3.1, Effect 4.1.4, Filerobot 4.9.1, styled-components 5.3.11,
  react-konva 19.3.2 and Konva 9.3.22. Filerobot also pins a private dependency
  on Konva 9.3.6. Its declared peers accept this React stack. Keep node instances
  within one Konva copy and exchange plain values across the boundary.

## Omoide lessons

Paths below are relative to `~/YeeBois/workstation-apps/Omoide`. Its
`LICENSE.md` is PolyForm Noncommercial 1.0.0. Treat the application as a
behavioral reference for MIT-licensed VidBee. Independently implement the
behavior and check each upstream dependency's own license.

| Source | Behavior worth testing here |
| --- | --- |
| `frontend/package.json`, `frontend/src/components/ImageEditorDialog.tsx:192–201,557–615` | Same Filerobot 4.9.1 and Konva 9.3.22, with React ^18.2.0, react-konva 18.2.10 and MUI. Virtual mode emits operations plus design state. Only unapplied edits seed the editor. Feeding live changes back into the load prop recurses. Replaying historical state on baked pixels applies the edit twice. |
| `frontend/src/utils/editorOps.ts:113–159,187–end` | Refits past and future crops when the display changes. Converts display coordinates to bounded pixels, flips, crops before rotation, then rotates, resizes and adjusts brightness, contrast and saturation. Rejects rotations over 0.5° from a quarter turn and dimensions off by more than two pixels. This subset does not represent every VidBee filter. |
| `frontend/src/utils/editorFitObserver.ts`, `frontend/tests/editorHistory.test.cjs` | Tests repeated fits, stale reads, intervening edits, reducer replay and cleanup. Store source coordinates to avoid rescaling history after each fit. |
| `frontend/src/components/EditorCropControls.tsx:110–111`, `frontend/src/utils/editorA11y.ts` | Ratio and labelled numeric width, height, X and Y commit on Enter or blur. A DOM observer retrofits roles, names and keyboard actions onto vendor elements. Selectors tied to vendor CSS are fragile. |
| `app/services/image_edits.py:21–49,144–187` | Pillow applies EXIF orientation before operations, then writes a copy or replaces a file and updates records. Keep VidBee’s exclusive copy behavior. Matching dimensions alone cannot prove equivalent colors or crop placement. |

## Candidate inventory

Versions are registry `latest` observations on the research date except the
explicit 4.9.1 pin. Package links give release metadata. Source snapshots can
lead or lag releases. Peer ranges give a screening result, not runtime proof.

| Editor or component | License and fit |
| --- | --- |
| [Filerobot 4.9.1](https://registry.npmjs.org/react-filerobot-image-editor/4.9.1) · [latest 5.0.0-beta.159](https://registry.npmjs.org/react-filerobot-image-editor/5.0.0-beta.159) | MIT. Lowest effort for current single-image edits. [v4 API](https://github.com/scaleflex/filerobot-image-editor/tree/v4.9.1#loadabledesignstate) returns design state on save and accepts it on load. [Reducer](https://github.com/scaleflex/filerobot-image-editor/blob/v4.9.1/packages/react-filerobot-image-editor/src/hooks/useAppReducer.js) keeps past/future in session. [TabItem](https://github.com/scaleflex/filerobot-image-editor/blob/v4.9.1/packages/react-filerobot-image-editor/src/components/Tabs/TabItem.jsx) wires click and selection to a styled div. Check keyboard access before expanding use. The latest tag is a prerelease requiring React and react-konva ≥19. |
| [React Image Crop 12.0.1](https://registry.npmjs.org/react-image-crop/12.0.1) · [Cropper.js 2.3.1](https://registry.npmjs.org/cropperjs/2.3.1) | ISC and MIT respectively. [ReactCrop](https://github.com/DominicTobias/react-image-crop/blob/57fd3429e148/src/ReactCrop.tsx) accepts React ≥16.13.1, handles arrows and labels eight handles. Strong crop-only fallback. [Cropper](https://fengyuanchen.github.io/cropperjs/) offers custom elements for selection and transforms. Both need application history, export and adjustments. |
| [TOAST UI Image Editor 3.15.3](https://registry.npmjs.org/tui-image-editor/3.15.3) | MIT. [Imperative editor](https://github.com/nhn/tui.image-editor) with draw, text, shapes, filters and undo/redo. Depends on Fabric ^4.2.0, so adopting it also brings an older scene engine and React lifecycle integration. |
| [Pintura 8.101.1](https://registry.npmjs.org/@pqina/pintura/8.101.1) · [React wrapper 9.0.4](https://registry.npmjs.org/@pqina/react-pintura/9.0.4) | Proprietary. Wrapper expects core ^8.x. [imageState](https://pqina.nl/pintura/docs/v8/api/image-editor/properties/) can restore transforms and effects. Best commercial comparison for a focused photo editor. [Terms](https://pqina.nl/pintura/license/) cover desktop under conditions including developer counts. Verify redistribution in a public repository, offline assets and keyboard paths before considering adoption. |
| [IMG.LY CE.SDK 1.89.1](https://registry.npmjs.org/@cesdk/cesdk-js/1.89.1) | Commercial, React 18/19. [Electron documentation](https://img.ly/docs/cesdk/electron/what-is-cesdk-2e7acd/) describes scenes and archives with assets. Compare if editable multi-object designs become central. [Pricing](https://img.ly/pricing) distinguishes platform coverage and watermarked evaluation exports. Verify desktop entitlement, offline license behavior, packaged assets and archive portability. |

| Rendering or history component | License and fit |
| --- | --- |
| [Konva 10.14.0](https://registry.npmjs.org/konva/10.14.0) · [react-konva 19.3.2](https://registry.npmjs.org/react-konva/19.3.2) | MIT. Current React binding accepts both Konva 9 and 10 and React/DOM ^19.3.0. Stay on the existing 9 for the experiment. Use a stage for interactive shapes, crop and mask overlays. [Upstream undo example](https://konvajs.org/docs/react/Undo-Redo.html) keeps application state outside the stage. [Function filters](https://github.com/konvajs/konva/blob/2e31c02b71ee/src/Node.ts#L857) can read and write pixel buffers. Budget for CPU work. |
| [Fabric 7.4.0](https://registry.npmjs.org/fabric/7.4.0) | MIT. Stronger candidate for selectable text, SVG and free drawing. [Filter backend](https://github.com/fabricjs/fabric.js/blob/67290ce58e5f/packages/core/src/filters/FilterBackend.ts) checks texture support and falls back to Canvas 2D. Adds another scene model, object lifecycle and accessible controls to maintain. |
| [pica 10.0.3](https://registry.npmjs.org/pica/10.0.3) | MIT. [Tiled resize](https://github.com/nodeca/pica/tree/2302982596c8) with JS, WASM and workers. Useful if resize quality fails. Canvas precision and gamma limitations remain. Orientation, metadata and encoding need separate handling. |
| [sharp 0.35.6](https://registry.npmjs.org/sharp/0.35.6) | Apache-2.0, Node ≥20.9.0. Native libvips pipeline for full-size CPU export and batch work. [Linux x64 libvips 1.3.5 package](https://registry.npmjs.org/@img/sharp-libvips-linux-x64/1.3.5) declares LGPL-3.0-or-later. Audit bundled libraries per target. [Electron packaging](https://sharp.pixelplumbing.com/install/#electron) needs native assets outside ASAR. [Current builder](../../../apps/desktop/electron-builder.yml#L165) has no explicit sharp unpack rule. Test packaged targets and operation order before adding it. |
| [PixiJS 8.24.0](https://registry.npmjs.org/pixi.js/8.24.0) | MIT. [Renderer guide](https://pixijs.com/8.x/guides/components/renderers) recommends WebGL and describes WebGPU and experimental Canvas support. Candidate for measured multi-pass preview bottlenecks. Requires custom filters, hit testing policy, accessible DOM and independent CPU fallback. |
| [Immer 11.2.26](https://registry.npmjs.org/immer/11.2.26) | MIT. [Forward and inverse patches](https://immerjs.github.io/immer/patches/) can help with deep layer documents. Small immutable operation lists suffice initially. Avoid persisting library-specific patches as a file format. |

## Proposed experiment and failure cases

1. **Reopen.** Define an Effect Schema for revision version, source identity
   and fingerprint, oriented dimensions, ordered operations, referenced assets
   and output policy. Start with one static sRGB image. Normalize EXIF once.
   Use integer half-open crop bounds in the input pixels of that step. Invert
   pan, zoom and device scaling for pointer input. A 2000×1000 image shown at
   500×250 with crop (125,50,250,125) should select (500,200,1000,500) and
   rotate 90° to 500×1000. Compare asymmetric corner markers after reload,
   resize, undo and redo. Refuse stale sources and unknown operations explicitly.
2. **Undo.** Keep draft changes separate from committed revisions. One drag,
   continuous key adjustment or slider gesture makes one entry. Escape cancels
   the draft. A new edit clears redo. Bound history by bytes and count. Keep
   view changes out of history. Persist the current recipe separately from
   exported pixels. Reopening a flattened sibling starts neutral. Pin generated
   outputs and masks by asset ID and revision so undo or redo never invokes a
   model. Store stroke paths or changed mask tiles instead of full images.
3. **Render.** Share operation semantics across a reduced preview and full
   export. Add flip, quarter turns, resize, brightness, contrast and saturation
   with explicit ranges, color space, alpha and rounding rules. Keep unsupported
   filters in quick edit until replay matches. Test transparent edges, mirrored
   EXIF, odd dimensions, wide gamut, metadata removal and accidental animation
   flattening. Start with [Canvas 2D in a worker](https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvas)
   where available. Use local worker assets under the [renderer CSP](../../../apps/desktop/src/renderer/index.html#L7).
   Check blob workers and image URLs separately. Avoid widening policy for a library.
4. **Measure.** One 8000×6000 RGBA8 buffer costs about 183 MiB. Three cost
   about 549 MiB before encoding, base64 or IPC. Record peak memory, first
   preview, pointer-to-paint p95, export time and cancellation on small, 4K
   and 48 MP fixtures. Discard stale worker replies. Probe actual GPU limits,
   force context loss and compare fallback output with a CPU reference. Test
   oversized textures with tiles and filter margins. Add GPU previews only
   where profiling justifies the extra implementation.
5. **Operate without dragging.** Provide localized native buttons, aspect
   presets, labelled X/Y/width/height inputs, bounded sliders with numeric
   alternatives, visible focus, keyboard nudges and reset. Give masks an
   import path, selectable regions and undo. Announce committed dimensions,
   errors and save status. Scope shortcuts away from text inputs, trap dialog
   focus, restore it on close and test at 200% zoom with keyboard and Orca.
   Verify [non-drag alternatives](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html)
   and [dialog behavior](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/).
   Vendor accessibility claims alone cannot establish these outcomes.

## Local reference receipt

Shallow single-branch Git snapshots under `~/YeeBois/references/ai-gen/editors/`,
with LFS smudging disabled. Existing paths were skipped. These are reading
copies only. The Filerobot release tag is included separately because the
registry's latest tag differs from the project pin.

| Checkout | Commit | Checkout | Commit |
| --- | --- | --- | --- |
| filerobot-4.9.1 | `7f76247c4523` | filerobot-image-editor | `a7cce3173cb3` |
| konva | `2e31c02b71ee` | react-konva | `be9feb46cacf` |
| react-image-crop | `57fd3429e148` | fabric.js | `67290ce58e5f` |
| pica | `2302982596c8` | sharp | `c9234b9b5c8a` |
