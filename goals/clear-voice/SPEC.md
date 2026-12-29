---
type: Goal
title: Hear the voice in a noisy video while it plays
description: A Clear voice control in the video player that is off by default, with a safeguard, and a Close-up mode after it.
status: done
from: explorations/audio-eraser
---

# Hear the voice in a noisy video while it plays

Benjamin [chose to build it now](../../explorations/audio-eraser/decisions/2026-12-29-build-clear-voice-now.md). The [brief](../../explorations/audio-eraser/BRIEF.md) has the problem and the sketch.

## Objective

A person who plays a video with wind, traffic or a crowd over the voice switches on **Clear voice** in the player and understands the speaker better. While it is off, nothing about playback changes. A second choice, **Close-up**, does the opposite and brings out breaths, sips and other small sounds.

## Non-goals

No saved copy, no sliders for voice, music and other sounds, and no new runtime. The brief keeps them as later steps, and each needs a word from Benjamin. No cleaning before transcription, no filter for other programs and no generative repair. The transcript player and the CLI stay as they are.

## Constraints

- The model is DPDFNet2 for 48 kHz through the installed `sherpa-onnx-node`. It is fetched at the first use, with a fixed size and checksum. No new dependency.
- Schemas first, then the service contract, then the code. Cleaning runs in a process of its own, because a transcription blocks its worker for seconds.
- Everything the window sends to that process and gets from it stays on the computer.
- The [safeguard](../../explorations/audio-eraser/research/07-judged-without-listening.md#the-safeguard) goes to the 12 dB version, never to the original.
- When the process dies, falls behind or cannot start, the original sound plays on and a note says so.
- No sound of a private video goes into the repository or to a service.

## Acceptance

- [x] **Off means untouched.** With Clear voice never used, the player makes no audio context, starts no process and fetches nothing. Switched off after use, the video is connected straight to the speakers. Proved by a test of the player.
- [x] **The control.** In the player, **Clear voice** has a switch, a **Strength** slider that starts at 30 dB, and **Hold to compare**, which plays the original as long as it is held. It works with the keyboard, in a narrow window, in full screen and in a language read from the right. The choice of strength is remembered. A line says that music gets quieter too. All locales are translated. Seen in **Preview VidBeep UI**.
- [x] **First use.** The model is fetched with visible progress. Without a network or with a wrong checksum, the original plays on, a note says why and the next try works. After a cancel it plays on without a note, and the next try works too.
- [x] **It holds.** In Electron with the settings of the app, ten minutes with jumps, 2× and repeat give no gap, less than 100 ms of delay and an output that is not silent. A run of the proof script shows this and prints the numbers.
- [x] **The safeguard.** On fixed sounds an erased voice is never more than 15 dB down for longer than 2.5 s, and noise in a long pause is at least 10 dB down. Proved with the real model and with a fake one in tests.
- [x] **Failure.** Killing the process in the middle of a video brings the original back within a second, and playback does not stop. Proved by the proof script.
- [x] **Close-up.** On fixed sounds breaths and sips get louder, nothing moves between the ears and nothing is above the limit. Proved by a test.
- [x] `bun run check`, `bun run test`, `bun run deps:check`, `bun run port:check` and `bun run packets:check` pass on the merged head. The receipts are on [#130](https://github.com/kriegcloud/VidBee/pull/130) and [#132](https://github.com/kriegcloud/VidBee/pull/132), and main holds the same files as the head of #132.
- [x] **Packaged.** The packaged app cleans a video on this workstation, proved beside the installed version and in a profile of its own. The [numbers](history/2026-12-29-close-up.md) are from the proof script.

## Decisions

[Clear voice first](../../explorations/audio-eraser/decisions/2026-12-28-clear-voice-comes-first.md), [30 dB with a safeguard](../../explorations/audio-eraser/decisions/2026-12-29-clear-voice-is-worth-building.md) and [build it now](../../explorations/audio-eraser/decisions/2026-12-29-build-clear-voice-now.md). After the installation Benjamin chose that [Clear voice stays at 30 dB](../../explorations/audio-eraser/decisions/2026-12-29-keep-clear-voice-at-30-db.md) and [Close-up as strong as it is](../../explorations/audio-eraser/decisions/2026-12-29-keep-close-up-strength.md). How the sound flows is in [the fit into VidBeep](../../explorations/audio-eraser/research/04-fit-in-vidbeep.md).
