---
type: Decision
title: Continue unaffected downloads and flag exceptions
date: 2026-12-29
state: answered
decides: goals/saved-download-plan-validation
options: ["Continue unaffected downloads and flag exceptions", "Pause the batch for changed work", "Finish with a summary"]
recommended: "Continue unaffected downloads and flag exceptions"
chose: benjamin
asked: dialog
answer: "Continue unaffected downloads and flag exceptions"
---

## Question

If the plan changes after you approve it, how should VidBeep handle the remaining downloads?

## Answer

Benjamin chose “Continue unaffected downloads and flag exceptions” in the structured dialog. Show “Already present” for a restored file. Hold changed work under “Needs review” with its reason and a new preview for just that work. Continue unaffected downloads. Keep existing safety pauses for drive or space problems.

## Rationale

A restored file needs no repair. A post that now requires a whole-gallery retry needs new permission. Continuing eligible work while holding changed entries for review keeps unrelated downloads moving. Pausing the batch makes changes more prominent but delays unrelated items. A summary alone requires rebuilding the selection. Existing safety pauses and the original limits on permission still apply.

## Reverse

A later decision could pause the entire batch for review or replace item-level review with a summary. A change in presentation must never expand earlier permission.
