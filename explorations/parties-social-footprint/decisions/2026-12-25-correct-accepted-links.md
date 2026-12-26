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
other two accounts linked. [Linking a current profile](https://github.com/kriegcloud/VidBee/blob/9f644939b1aaf2661165cb7e51caa71130348622/apps/desktop/src/main/lib/parties/PartyDirectory.ts#L723-L734)
records no correction, so [Undo can still reverse an earlier transfer](https://github.com/kriegcloud/VidBee/blob/9f644939b1aaf2661165cb7e51caa71130348622/apps/desktop/test/parties/PartyStore.spec.mjs#L685-L704).
[Linking a former handle](https://github.com/kriegcloud/VidBee/blob/9f644939b1aaf2661165cb7e51caa71130348622/apps/desktop/src/main/lib/parties/PartyDirectory.ts#L709-L722)
records a `link` correction for each new claim. That [batch has its own Undo](https://github.com/kriegcloud/VidBee/blob/9f644939b1aaf2661165cb7e51caa71130348622/apps/desktop/test/parties/PartyStore.spec.mjs#L1882-L1884).

A separate Undo batch would help when the owner selected the wrong Party.
It would need a fresh preview of the links that acceptance created and
checks for subsequent account changes before reversing the batch.

## Reverse

If whole batches are often assigned to the wrong Party, revisit a separate
batch action with its own preview. Keep the existing correction Undo intact.
