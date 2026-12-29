---
type: Exploration
title: Cleaner sound for videos
description: Can VidBeep make voices in noisy videos easier to hear, as Samsung’s Audio eraser does?
status: active
stage: shape
next: Benjamin does the listening test, which is ready.
---

# Cleaner sound for videos

The [request](CAPTURE.md) asks how far a feature like Samsung’s Audio eraser can go in VidBeep, what exists for it, and for a plan. The [brief](BRIEF.md) is the plan.

## Answer

- **Cleaning the voice while a video plays: yes.** The needed runtime is already in VidBeep, and a 10.6 MB model with a free licence was the best light one measured. It ran without a gap in a test window with the app’s settings.
- **Saving a cleaned copy: yes,** with code that exists for exporting and dubbing.
- **Sliders for voice, music and other sounds: yes, with fair quality.** One free 31 MB model is fast enough. It needs a second runtime.
- **Samsung’s six sliders: not now.** No open model does wind, crowd and nature well on an ordinary computer.
- **An ASMR mode: yes, and it is almost the opposite.** Clear voice removes breaths and sips. Bringing them out needs filters, or the same split turned around.

The quality numbers come from made-up mixes with one speaker. [Benjamin’s own clips](research/06-own-clips.md) are harder: in 5 of 24 with speech the light model removes nearly everything. So the plan begins with listening.

## Research

- [What Audio Eraser does, and who else does it](research/01-audio-eraser-and-equivalents.md).
- [Which open models can do it](research/02-models.md).
- [Speed, delay and quality measured here](research/03-measurements.md).
- [How it fits into VidBeep](research/04-fit-in-vidbeep.md), with the faults found in dubbing.
- [Bringing out small sounds](research/05-close-up-sounds.md), for an ASMR mode.
- [What the models do to Benjamin’s own clips](research/06-own-clips.md).

## Settled

- [Benjamin listens to their own clips before anything is built](decisions/2026-12-28-listening-test-first.md).
- [Clear voice while playing is the first part](decisions/2026-12-28-clear-voice-comes-first.md).
- [The faults in dubbing are repaired now, in a pull request of their own](decisions/2026-12-28-repair-dubbing-now.md).

## Open questions

- Does Benjamin prefer the cleaned sound for most noisy clips, and at which strength?
- Is an ASMR mode wanted, and does it come with Clear voice or after it?
- When does the first part start? It still waits for the listening test and for [the use of the video window](../desktop-video-player/decisions/2026-12-28-use-before-more.md).

## Trail

- 2026-12-28 — Request captured. Sources read, claims checked against them, and models measured. Brief proposed.
- 2026-12-28 — Benjamin chose the listening test, Clear voice as the first part and a separate repair of dubbing.
- 2026-12-28 — Dubbing [repaired](https://github.com/kriegcloud/VidBee/pull/123). Benjamin asked about an ASMR mode. The listening test is ready, with 12 clips for voices and 2 for small sounds.
