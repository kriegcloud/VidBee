---
type: Research
title: What the two recordings demonstrate
description: Timecoded interactions and reproduction cases for a room photograph and conventional editing.
---

# Follow the same photograph through several changes

Local sources under `~/Videos/Screencasts/`. Read on December 26 by sampling at six and three seconds respectively with finer inspection of controls. Times are approximate. No recordings or crops belong in source control.

## Grok · Screencast_20261225_233009.webm · 160.899 seconds

| Time | Visible behavior | What to test in VidBeep |
| --- | --- | --- |
| 0:00–0:18 | A portrait room photo, a direct selection and an inline instruction. Grouped white pillows expand to similar thumbnails. A pink pillow appears after progress. | Hover or keyboard focus on one duplicate must light up exactly its counterpart. Keep a stable region ID when a label changes. |
| 0:18–0:48 | Brush size, Add to selection, Invert and a prompt. A large circular painted area covers the desk. After generation much of the desk is gone and a chair remains. | Keep brush corrections separate from predicted masks. Show a changed-area overlay, preserve the prior image while waiting and make a failed edit retryable. |
| 0:48–1:12 | Named objects include floor, chair and pillows. Selection exposes a composer. A separate image search surfaces a light bedding reference. | Paste or pick a reference without losing the selected region. Label its role and show what will leave the device. |
| 1:12–1:48 | A reference thumbnail is attached, progress replaces the image, then a beige comforter appears. The segment list reflects the new scene. | Bind reference, prompt and mask to the exact starting version. Keep the result next to its parent. Recheck old masks after geometry changes. |
| 1:48–2:18 | A larger composer shows multiple images. Palette extraction, themed swatches and a crop view appear. | Distinguish source and reference. Sample color locally. Preview crop against the same coordinate system. |
| 2:18–2:41 | A numbered removal instruction is attached to the gray wall. Apply and Reset are visible. Generation returns to the photograph. | Inspect the effective area before Apply. Confirm visual success by comparing pixels. A completed request alone proves little. |

The rail also shows Download All for segments, individual download and removal, Remove Background, Regenerate, Make Video, Aspect Ratio and Share. Visibility does not establish file format, alpha handling, prompt ordering, video quality or successful export. Keep cutout export, scene repair and removal of an instruction distinct. Test two overlapping instructions before promising simultaneous edits.

## Omoide · Screencast_20261226_013509.webm · 42.418 seconds

At 0:00–0:12 quarter turns, flips and crop controls sit below a portrait. At 0:12–0:25 the lower strip changes to Brightness, Contrast, HSV, Blur and Warmth with a slider and numeric value. Around 0:27–0:39 width and height are editable in pixels alongside a lock and reset. The viewer returns at the end. Retain these functions and test numeric entry, undo, aspect lock and fit-to-window independently. A change in displayed size can otherwise look like a change in output resolution. The recording cannot establish how the file was encoded.

## A repeatable review scene

Use an approved fixture with two similar pillows, a patterned floor and a lamp shadow. Change only one pillow, paint away a distraction, attach a fabric reference to the duvet and compare at the same zoom. Start a second edit while the first is pending. Verify the late result still belongs to its starting image. Enlarge a kept version and inspect weave and lettering at 1:1. Animate a copy only after the still is accepted. This last sequence extends the walkthrough with Benjamin’s requested upscaling and video goals.
