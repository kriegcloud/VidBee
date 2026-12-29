---
type: Exploration
title: Cleaner sound for videos
description: Can VidBeep make voices in noisy videos easier to hear, as Samsung’s Audio eraser does?
status: graduated
stage: graduated
next: Clear voice and Close-up are done. A saved copy and the sliders wait for a word from Benjamin.
---

# Cleaner sound for videos

The [request](CAPTURE.md) asks how far a feature like Samsung’s Audio eraser can go in VidBeep, what exists for it, and for a plan. The [brief](BRIEF.md) is the plan, and the [goal](../../goals/clear-voice/SPEC.md) built its first step.

## Answer

- **Cleaning the voice while a video plays: yes.** The needed runtime is already in VidBeep, and a 10.6 MB model with a free licence was the best light one measured. It ran without a gap in a test window with the app’s settings.
- **Saving a cleaned copy: yes,** with code that exists for exporting and dubbing.
- **Sliders for voice, music and other sounds: yes, with fair quality.** One free 31 MB model is fast enough. It needs a second runtime.
- **Samsung’s six sliders: not now.** No open model does wind, crowd and nature well on an ordinary computer.
- **An ASMR mode: yes, and it is almost the opposite.** Clear voice removes breaths and sips. Bringing them out takes sound filters, a small step after Clear voice.

[Benjamin’s own clips](research/06-own-clips.md) are harder than the made-up mixes: in 5 of 24 with speech the light model removes nearly everything. A [safeguard](research/07-judged-without-listening.md#the-safeguard) catches this by going back to a weaker setting. Nobody has listened to it yet.

## Research

- [What Audio Eraser does, and who else does it](research/01-audio-eraser-and-equivalents.md).
- [Which open models can do it](research/02-models.md).
- [Speed, delay and quality measured here](research/03-measurements.md).
- [How it fits into VidBeep](research/04-fit-in-vidbeep.md), with the faults found in dubbing.
- [Bringing out small sounds](research/05-close-up-sounds.md), for an ASMR mode.
- [What the models do to Benjamin’s own clips](research/06-own-clips.md).
- [Judging the cleaned sound without a listener](research/07-judged-without-listening.md), with the safeguard.
- [Trial on three outdoor videos](research/08-outdoor-trial.md).

## Settled

- [Clear voice while playing is the first part](decisions/2026-12-28-clear-voice-comes-first.md).
- [The faults in dubbing are repaired now, in a pull request of their own](decisions/2026-12-28-repair-dubbing-now.md).
- [Clear voice is worth building, at 30 dB and with a safeguard](decisions/2026-12-29-clear-voice-is-worth-building.md). An agent chose this for Benjamin, who then confirmed it.
- [Clear voice is built now, and the ASMR mode after it](decisions/2026-12-29-build-clear-voice-now.md).
- [The version with both is installed on the workstation](decisions/2026-12-29-install-clear-voice.md).
- Without a comparison by ear: [Clear voice stays at 30 dB](decisions/2026-12-29-keep-clear-voice-at-30-db.md), and [Close-up stays as strong as it is](decisions/2026-12-29-keep-close-up-strength.md).

## Open questions

None blocks the goal. The saved copy and the mixer are deferred, because Benjamin should hear Clear voice first. Each needs a word from Benjamin.

## Trail

- 2026-12-28 — Request captured. Sources read, claims checked against them, and models measured. Brief proposed.
- 2026-12-28 — Benjamin chose the listening test, Clear voice as the first part and a separate repair of dubbing.
- 2026-12-28 — Dubbing [repaired](https://github.com/kriegcloud/VidBee/pull/123). Benjamin asked about an ASMR mode. The listening test is ready, with 12 clips for voices and 2 for small sounds.
- 2026-12-29 — Benjamin found the listening test too hard, tried a simpler form and then left the judgement to the agent. It says that Clear voice is worth building, with a safeguard.
- 2026-12-29 — Benjamin chose to build it now. The trial on outdoor videos found nothing against it, and the goal is open.
