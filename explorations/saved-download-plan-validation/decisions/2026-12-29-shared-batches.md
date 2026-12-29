---
type: Decision
title: Show party progress and link to the full shared batch
date: 2026-12-29
state: answered
decides: goals/saved-download-plan-validation
options: ["Show Alice’s progress and link to the full batch", "Keep whole-batch controls here with confirmation", "Allow controls for Alice’s portion only"]
recommended: "Show Alice’s progress and link to the full batch"
chose: benjamin
asked: dialog
answer: "Show Alice’s progress and link to the full batch"
---

## Question

If a download batch includes Alice and Bob, what should you be able to do from Alice’s Download posts dialog?

## Answer

Benjamin chose “Show Alice’s progress and link to the full batch” in the structured dialog. Show Alice’s counts and issues. “View shared batch” opens the exact batch in Parties → Download posts, where everyone affected is visible before acting. Keep controls in Alice’s dialog for Alice-only batches.

## Rationale

This keeps each party’s view useful while making the scope of Pause, Resume, Retry and Cancel clear. An extra confirmation would keep controls affecting Bob on Alice’s screen. Independent controls would require new queue semantics for shared downloads.

## Reverse

A later decision could add whole-batch confirmation or define independent actions for each party, including shared entries.
