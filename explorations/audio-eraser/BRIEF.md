---
type: Brief
title: Hear the voice in a noisy video
description: A Clear voice switch in the player first, then a saved copy, then sliders for voice, music and the rest.
---

# Hear the voice in a noisy video

Benjamin chose [Clear voice as the first part](decisions/2026-12-28-clear-voice-comes-first.md) and [to build it now](decisions/2026-12-29-build-clear-voice-now.md), with Close-up after it. The [goal](../../goals/clear-voice/SPEC.md) covers these two. The saved copy and the mixer are still a proposal.

## Problem

Phone videos have wind, traffic and crowds over the voice. Benjamin likes how Audio eraser fixes that on [their phone](CAPTURE.md), and VidBeep plays the same videos without such help.

## Appetite

Three slices that are each useful alone, and one small extra, Close-up. Stop after any of them. The first adds one model of 10.6 MB, fetched at the first use, and no new dependency.

## Sketch

1. **Clear voice, while a video plays.** A button in the bar of the player opens a switch and a **Strength** slider. It is off by default and starts at 30 dB, the strongest setting. When the model takes nearly everything away, the sound goes back to the 12 dB version by itself. Holding the button plays the original for comparison. A line says that music gets quieter too.
2. **Save cleaned copy.** The “…” menu saves a new file with the same picture and the cleaned sound. The source is never changed. Agents get the same as an MCP tool.
3. **Sound mixer.** Behind Clear voice: sliders for **Voice**, **Music** and **Other sounds**, and **Auto**, which keeps voice and music. It works while the video plays, after a second or two, and for the saved copy.
4. **Close-up,** the [ASMR mode](research/05-close-up-sounds.md) Benjamin asked about. It brings out breaths, sips and other small sounds with sound filters. It sits beside Clear voice as a second choice, because one removes what the other raises. It is a small step right after Clear voice, before the saved copy.

## Map

| Step | Existing anchor | NET-NEW work and proof |
| --- | --- | --- |
| 0. Listen | [Measurements](research/03-measurements.md) | Done in part. Benjamin stopped the test and [left the judgement to an agent](research/07-judged-without-listening.md) |
| 1. Clear voice | [Sherpa service](../../packages/transcription/src/Sherpa.service.ts), [player](../../apps/desktop/src/renderer/src/pages/videos/VideoPlayerView.tsx) | A [trial on three outdoor videos](research/08-outdoor-trial.md) came first and found nothing against it. Then schemas, a `denoiser` operation, the catalog entry, one worker, one worklet, [the safeguard](research/07-judged-without-listening.md#the-safeguard), the control. Proof: no gap in ten minutes with jumps, 2× and repeat, a delay below 100 ms, playback untouched while it is off, an erased voice never more than 15 dB down for longer than 2.5 s, and noise in a long pause at least 10 dB down |
| Close-up, after step 1 | [Player](../../apps/desktop/src/renderer/src/pages/videos/VideoPlayerView.tsx) | Filters and one small worklet that raises quiet sounds with one gain for both sides, and a limiter at the end. Proof: breaths and sips louder, no sound moves between the ears, and nothing above the limit |
| 2. Save a copy | [Export](../../apps/desktop/src/main/lib/legacy/export-video-subtitles.ts), [dubbing](../../apps/desktop/src/main/lib/video-dubbing.ts) | Streamed cleaning of a whole file, the same length to 1 ms, cancel leaves nothing behind. Dubbing can use the same code in place of its [weaker separator](research/04-fit-in-vidbeep.md#faults-found-in-dubbing) |
| 3. Mixer | [Copy cache](../../apps/desktop/src/main/lib/playable-media.ts) | MRX with a fetched runtime, split ahead of the playhead, kept parts. Proof: sliders act at once, and the parts at full level equal the original |

Goal slug `clear-voice`, first slice step 1. Each step starts with its schemas, then the service contract, then the code.

## Rabbit holes

- **Lip sync.** 93 ms late passes one standard and fails a stricter one. If it is visible, or with Bluetooth, read the file ahead as in step 3 instead of tuning buffers.
- **Music videos.** Clear voice erases a song, and the mixer takes a singer for music. The safeguard brings a song back after about two seconds, but 12 dB quieter.
- **A voice the model does not know.** In [some real clips](research/06-own-clips.md) DPDFNet2 removes the speaker. The [safeguard](research/07-judged-without-listening.md#the-safeguard) goes back to the 12 dB version. It cannot tell an erased voice from a pause, so it must never go back to the original. Very loud noise sets it off while somebody speaks. A speaker far away in a hall sets it off [all the time](research/08-outdoor-trial.md#what-else-was-measured), and then the sound is only quieter. Its numbers come from 12 clips.
- **Weak computers.** Measure the speed once at the first use. Offer only the saved copy where live cleaning cannot keep up.
- **The second runtime** of step 3 has no build for Intel Macs and must stay in a process of its own.
- **Better separation.** Bandit v2 is better and brings a share-alike licence, more work and no part for effects. Look at it only if MRX is not good enough in step 3.

## No-gos

- No sliders for wind, crowd or nature. No open model does them well on an ordinary computer. SAM Audio on a strong graphics card can be a later question.
- No rebuilding of voices with generative models. They can invent words.
- No cleaning before transcription. It mostly makes recognition worse.
- No filter for the sound of other programs. [EasyEffects](https://github.com/wwmm/easyeffects) does that on Linux with the same model.
- The name is not “Audio eraser”.
