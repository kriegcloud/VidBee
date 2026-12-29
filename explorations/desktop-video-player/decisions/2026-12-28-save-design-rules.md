---
type: Decision
title: The design rules of the video window are kept in the repository
date: 2026-12-28
state: answered
chose: benjamin
asked: dialog
options:
  - "Yes, save them"
  - "No"
recommended: "Yes, save them"
answer: "Yes, save them"
---

## Question

Are the rules of the design review written to `.interface-design/system.md`?

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). They are in [system.md](../../../.interface-design/system.md).

## Rationale

Later sessions follow the same look instead of deciding again, and the skill interface-design reads this file by itself. The repository is public, and the file holds nothing private. Without it the rules would be only in the code and in the notes of this feature.

## Reverse

Delete the file.
