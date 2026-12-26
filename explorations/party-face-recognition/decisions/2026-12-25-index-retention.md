---
type: Decision
title: Keep the index while disabled and confirm deletion separately
date: 2026-12-25
state: answered
chose: benjamin
asked: dialog
answer: "Keep the index while off and offer a separate confirmed Delete face data action"
options:
  - "Keep the index while off and offer a separate confirmed Delete face data action"
  - "Ask me to choose between keeping and deleting the index each time I turn recognition off"
  - "Always delete the index after warning me when I turn recognition off"
recommended: "Keep the index while off and offer a separate confirmed Delete face data action"
---

## Question

What should happen to saved face data when recognition is turned off?

## Answer

Keep the index while off and offer a separate confirmed Delete face data action.

Stop detection and matching while disabled and disclose retained data. Confirm deletion separately. Preserve original media, parties and human-confirmed file appearances.

## Rationale

Disabling recognition stops detection and matching. Keeping the index preserves approved reference faces and avoids a rescan. The off state should disclose that face data remains on disk. Asking every time makes retention explicit but adds a repeated decision. Always deleting minimizes retention but requires rebuilding the index and approving references again.

Deleting the index would remove face crops, embeddings, face assignments, approved face examples and suggestions. Original media, parties and human-confirmed file verdicts would remain. This is distinct from forgetting an individual item. [PartyRecovery](../../../apps/desktop/src/main/lib/parties/PartyRecovery.ts) records ignored content and [recovery tests](../../../apps/desktop/test/parties/PartyRecovery.spec.mjs) cover interrupted cleanup. The index must honor item removal even while scanning is off.

## Reverse

Supersede this policy before changing future disable behavior. A deleted index requires a fresh scan and reference approval.
