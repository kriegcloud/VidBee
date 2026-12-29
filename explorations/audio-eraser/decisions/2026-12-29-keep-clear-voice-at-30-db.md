---
type: Decision
title: Clear voice stays as it is, at 30 dB
date: 2026-12-29
state: answered
decides: goals/clear-voice
chose: benjamin
asked: dialog
options:
  - "Keep it as it is"
  - "Make it gentler"
  - "The original is better"
  - "Not tried yet"
recommended: "Keep it as it is"
answer: "Keep it as it is"
confirms:
  - "explorations/audio-eraser/decisions/2026-12-29-clear-voice-is-worth-building"
---

## Question

What should happen with Clear voice, after a comparison with the original in the installed player? “Make it gentler” was for a voice that sounds thin, hollow or robotic.

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). So 30 dB with the safeguard is no longer only an agent’s judgement. The dialog did not ask which videos Benjamin played.

## Rationale

In the measurements the noise drops by 13 dB in the pauses and the voice stays as loud as it was. A person who wants less has the **Strength** slider.

## Reverse

Change `defaultClearVoiceStrength` in the [schemas](../../../apps/desktop/src/shared/ClearVoice.model.ts). It counts only where the player has not saved its settings yet, because the strength is saved with the volume.
