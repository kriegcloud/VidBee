---
type: Decision
title: Close-up stays as strong as it is, at most 15 dB
date: 2026-12-29
state: answered
decides: goals/clear-voice
chose: benjamin
asked: dialog
options:
  - "Keep this strength"
  - "Stronger"
  - "Gentler"
  - "Not tried yet"
recommended: "Keep this strength"
answer: "Keep this strength"
---

## Question

How strong should Close-up be? The dialog asked for a comparison with the original in the installed player first.

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). The new version had not been opened yet, so this follows the measurements and not a comparison by ear.

## Rationale

On [real recordings](../../../goals/clear-voice/history/2026-12-29-close-up.md#real-recordings) breathing gets about 8 dB louder and pouring about 11 dB. Stronger brings more hiss with it. It also settles that Close-up needs no slider.

## Reverse

`MOST` and `PART` in the [mixer](../../../apps/desktop/src/renderer/src/lib/CloseUpMix.model.ts) set the strength.
