---
type: Decision
title: Ask whether to keep or revisit appearances after correcting the last supporting face
date: 2026-12-25
state: answered
chose: benjamin
asked: dialog
answer: "Ask whether to keep the appearance or return it to review, with a bulk choice"
options:
  - "Ask whether to keep the appearance or return it to review, with a bulk choice"
  - "Automatically return affected files to review"
  - "Keep the appearance confirmed until I edit the file verdict separately"
recommended: "Ask whether to keep the appearance or return it to review, with a bulk choice"
---

## Question

What happens when the reviewer corrects the last face supporting an appearance confirmed through recognition?

## Answer

Ask whether to keep the appearance or return it to review, with a bulk choice.

Returning a file to review clears the recognition-based confirmation without marking the person absent.

## Rationale

[PartyMedia](../../../apps/desktop/src/main/lib/parties/PartyMedia.ts) stores a verdict per person and file. [PartyStore](../../../apps/desktop/test/parties/PartyStore.spec.mjs) shows that clearing one verdict can remove a file from one library while preserving another person’s appearance. Omoide can move individual faces in `rust/crates/omoide-server/src/routes/faces.rs`.

The person may appear elsewhere in the video. Asking at correction time avoids both silently losing a valid verdict and leaving a mistaken confirmation in curation. Automatic review reduces clicks but can remove valid confirmations. Keeping the verdict protects prior decisions but can leave a known error in place. This question excludes unconfirmed suggestions, independent manual verdicts and files with other confirmed matches for the same person.

## Reverse

Supersede this decision to change how future corrections affect verdicts. Preserve choices already made.
