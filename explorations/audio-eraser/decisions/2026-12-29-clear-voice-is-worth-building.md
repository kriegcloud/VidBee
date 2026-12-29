---
type: Decision
title: Clear voice is worth building, at 30 dB and with a safeguard
date: 2026-12-29
state: answered
chose: orchestrator
asked: delegated
options:
  - "Build it at 30 dB with a safeguard"
  - "Build it at 12 dB only"
  - "Leave it"
  - "Keep asking for the listening test"
recommended: "Build it at 30 dB with a safeguard"
answer: "Build it at 30 dB with a safeguard"
supersedes:
  - "explorations/audio-eraser/decisions/2026-12-28-listening-test-first"
---

## Question

Is the cleaned sound good enough to build Clear voice, and at which strength? The listening test should have answered this. Benjamin stopped it with “Honestly can we just use your judgement?”

## Answer

It is worth building. Clear voice is off until somebody turns it on. It then starts at 30 dB, and the slider goes down from there. When the model leaves nearly nothing for two seconds, the sound goes back to the 12 dB version.

An agent chose this for Benjamin, who has not confirmed it. It does not open a goal. The start still waits for [the use of the video window](../../desktop-video-player/decisions/2026-12-28-use-before-more.md) and for Benjamin’s word that the [brief](../BRIEF.md) matches.

## Rationale

Benjamin likes this feature on their phone, it changes nothing while it is off, and it is easy to take out again. In the one clip that is plainly a voice in noise they chose 30 dB every time, also over 12 dB.

The rest of the [evidence](../research/07-judged-without-listening.md) is thin. In another clip they preferred the original, and in two they heard no difference. In two more they took the original over 30 dB, which was nearly silent there, and in one of them also over the 12 dB version that the safeguard uses. The old rule, a cleaned version wins in most noisy clips, was not met. An automatic score puts the cleaned sound above the original, but it is only a hint and does not clearly separate 30 dB from 12 dB. So the strength rests on the one clear clip.

It will not matter often in the downloads: [in 11 of 92 clips](../research/06-own-clips.md#what-is-in-them) it could, and in 5 of those the model takes nearly everything away. That is why the safeguard belongs in the first version. No phone video has been tried, so that comes first and can still stop the work.

12 dB alone is simpler and never erases a voice, but Benjamin heard 30 dB as better in the clear clip. Leaving it would drop the request on weak evidence too. More questions would have cost Benjamin more time than a wrong default.

## Reverse

Choose another option in a new decision. The strength is one number.
