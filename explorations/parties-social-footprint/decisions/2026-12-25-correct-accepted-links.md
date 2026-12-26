---
type: Decision
title: "Correct one accepted account at a time from review history"
date: 2026-12-25
state: answered
options: ["Preview Unlink for one account at a time from review history","Also offer Undo batch, with a fresh preview and a stop if any account has changed"]
recommended: "Preview Unlink for one account at a time from review history"
chose: benjamin
asked: dialog
answer: "Preview Unlink for one account at a time from review history"
---

## Question

If you accept three profiles together and later spot a mistake, how should
you correct it in the first slice?

## Answer

Benjamin chose “Preview Unlink for one account at a time from review history.”
Open a fresh preview for that account and the original Party. Leave the
other accepted accounts linked. If ownership has changed, show the current
state and prevent the old acceptance from unlinking the new owner's account.

## Rationale

I recommend opening the existing Unlink preview for the mistaken account
from review history. The owner can check the media impact and keep the
other two accounts linked. The [link operation](../../../apps/desktop/src/main/lib/parties/PartyDirectory.ts#L479)
returns before recording a correction. A [store test](../../../apps/desktop/test/parties/PartyStore.spec.mjs#L681)
shows that the current Undo can still reverse an earlier transfer.

A separate Undo batch would help when the owner selected the wrong Party.
It would need a fresh preview of the links that acceptance created and
checks for subsequent account changes before reversing the batch.

## Reverse

If whole batches are often assigned to the wrong Party, revisit a separate
batch action with its own preview. Keep the existing correction Undo intact.
