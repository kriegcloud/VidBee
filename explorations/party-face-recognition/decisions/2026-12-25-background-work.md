---
type: Decision
title: Run at low priority with playback and transcription taking precedence
date: 2026-12-25
state: answered
chose: benjamin
asked: dialog
answer: "Run at low priority, slow down during playback or transcription, and offer Pause and Resume"
options:
  - "Run at low priority, slow down during playback or transcription, and offer Pause and Resume"
  - "Queue imports immediately but process only while the workstation is idle, unless I start a scan manually"
  - "Keep scanning at a steady rate until I pause it, even during playback or transcription"
recommended: "Run at low priority, slow down during playback or transcription, and offer Pause and Resume"
---

## Question

How should recognition share resources with other work?

## Answer

Run at low priority, slow down during playback or transcription, and offer Pause and Resume.

## Rationale

[PartyHealthScan](../../../apps/desktop/src/main/lib/parties/PartyHealthScan.ts) and its [tests](../../../apps/desktop/test/parties/PartyHealthScan.spec.mjs) demonstrate progress and pause controls. They do not establish a safe workload for video decoding or inference.

Low priority lets new suggestions arrive during normal use while protecting interactive work. Idle-only processing limits contention but delays results on a busy workstation. A steady rate makes throughput more predictable but can compete with playback and transcription. Measure actual impact before picking concurrency or device limits.

## Reverse

Change scheduling in a superseding decision. Preserve queued work and explicit pauses.
