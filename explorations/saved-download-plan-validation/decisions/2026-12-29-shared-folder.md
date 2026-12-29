---
type: Decision
title: Choose one folder in the preview for shared media
date: 2026-12-29
state: answered
decides: goals/saved-download-plan-validation
options: ["Choose one folder in the preview", "Use a shared folder automatically", "Keep a copy in each folder"]
recommended: "Choose one folder in the preview"
chose: benjamin
asked: dialog
answer: "Choose one folder in the preview"
---

## Question

If Alice and Bob both include the same media but use different download folders, where should VidBeep save it?

## Answer

Benjamin chose “Choose one folder in the preview” in the structured dialog. Group conflicts by folder pair so one choice can cover many posts. Count one download in the batch and show both parties the shared result and chosen location. Leave existing files in place.

## Rationale

The preview keeps the destination explicit and avoids duplicate transfers. Automatically using the general folder would bypass both party preferences. Keeping copies in both folders would need extra storage, verification and recovery.

## Reverse

A later decision could define a shared default or opt-in copies for future downloads. Existing files still require an explicit move.
