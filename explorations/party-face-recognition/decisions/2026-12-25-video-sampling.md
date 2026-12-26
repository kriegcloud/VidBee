---
type: Decision
title: Sample scene changes and long shots with deeper scans on demand
date: 2026-12-25
state: answered
chose: benjamin
asked: dialog
answer: "Sample scene changes and long shots, with a deeper scan on demand for selected videos"
options:
  - "Sample scene changes and long shots, with a deeper scan on demand for selected videos"
  - "Use a quick sample across each video to minimize background work"
  - "Scan every video densely to catch more brief appearances, even if the queue takes longer"
recommended: "Sample scene changes and long shots, with a deeper scan on demand for selected videos"
---

## Question

How thoroughly should VidBee scan videos by default?

## Answer

Sample scene changes and long shots, with a deeper scan on demand for selected videos.

## Rationale

Omoide’s `rust/crates/omoide-tasks/src/processors/faces.rs` can cap scene samples and tests the spacing of selected frames. VidBee has [timestamped frame capture](../../../apps/desktop/src/main/lib/agent-media.ts) and [poster seek tests](../../../apps/desktop/test/local-poster.test.ts). Neither establishes how often to sample for recognition.

A guest can walk into a fixed shot without a cut. Checking periodically within long shots and around cuts covers both cases while reserving expensive rescans for selected files. A quick sample costs less but can miss short visits. Dense scanning across the whole library increases processing time and still cannot guarantee detection. Choose exact intervals after measuring representative clips.

## Reverse

Change the default sampling strategy by superseding this decision. Retain reviewed results across rescans.
