---
type: Decision
title: Automatically verify just the affected files
date: 2026-12-29
state: answered
decides: goals/saved-download-plan-validation
options: ["Automatically verify just the affected files", "Verify only when I ask", "Keep verification in Check files"]
recommended: "Automatically verify just the affected files"
chose: benjamin
asked: dialog
answer: "Automatically verify just the affected files"
---

## Question

When a download batch finishes, what should VidBeep do to confirm the files are actually there?

## Answer

Benjamin chose “Automatically verify just the affected files” in the structured dialog. Show transfer results immediately, then automatically check only the affected files locally. Report “2 of 3 files present” when the expected set is known. Report “Drive unavailable” when the volume cannot be checked. Never download repairs automatically.

## Rationale

A completed gallery transfer may have only two of three recorded files on disk. Checking affected files automatically would surface that difference without scanning the whole library. Explicit verification avoids background reads. Linking to Check files keeps the batch view small but requires another visit. None of these options authorizes automatic recovery.

## Reverse

A later decision can move verification behind an explicit action or into Check files while preserving transfer history and the requirement for repair approval.
