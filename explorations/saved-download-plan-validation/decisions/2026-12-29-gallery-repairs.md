---
type: Decision
title: Require opt-in for whole-gallery retries
date: 2026-12-29
state: answered
decides: goals/saved-download-plan-validation
options: ["Require opt-in for whole-gallery retries", "Include them with a warning", "Keep whole-gallery retries in Check files"]
recommended: "Require opt-in for whole-gallery retries"
chose: benjamin
asked: dialog
answer: "Require opt-in for whole-gallery retries"
---

## Question

A gallery has 9 of 10 files, but the provider can only retry the whole gallery. How should VidBeep handle that repair in a download plan?

## Answer

Benjamin chose “Require opt-in for whole-gallery retries” in the structured dialog. Leave them unchecked. Show “1 missing · up to 10 files may download again” when known. Allow individual gallery selection or approval of the group. Let other downloads start independently.

## Rationale

A separate opt-in lets someone start the other downloads without approving extra transfers. A warning alone needs fewer clicks but can commit the person to downloading files they already have. Routing these repairs through Check files keeps planning simpler but adds a second workflow. Unknown file counts and sizes must stay unknown.

## Reverse

A later decision could include these retries with a warning or route them through Check files. Apply any change only to new previews. Never expand a previously approved selection.
