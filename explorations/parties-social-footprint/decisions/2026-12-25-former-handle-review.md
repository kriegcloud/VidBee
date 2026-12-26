---
type: Decision
title: "Review a former handle separately while the remaining batch proceeds"
date: 2026-12-25
state: answered
options: ["Review that row separately and let the rest of the batch proceed","Keep it eligible for bulk linking with a warning that Restore may be blocked"]
recommended: "Review that row separately and let the rest of the batch proceed"
chose: benjamin
asked: dialog
answer: "Review that row separately and let the rest of the batch proceed"
---

## Question

If a pasted URL matches a former handle saved for this Party and no current
account exists at that address, should it join the bulk preview?

## Answer

Benjamin chose “Review that row separately and let the rest of the batch proceed.”
Keep the row visible, explain the former association and show the impact of
Restore versus a separate current account. Use a fresh preview for the
chosen action. If another owner claims the address in the meantime,
invalidate that preview and show the new state.

## Rationale

The implementation at `3890a546` predates the v15 migration. On `main`,
[explicit links can create a separate live account](https://github.com/kriegcloud/VidBee/blob/0c774158657bcc831802cd9e87cf7d1cace4ea52/apps/desktop/src/main/lib/parties/PartyEvidence.ts#L254-L267).
That can [block Restore](https://github.com/kriegcloud/VidBee/blob/0c774158657bcc831802cd9e87cf7d1cace4ea52/apps/desktop/src/main/lib/parties/PartyDirectory.ts#L296-L308)
even if an ordinary link preview would consider the URL unclaimed.

I recommend a separate preview so the owner can distinguish a return to
an old name from a new account using the same name. A warning inside the
batch saves a step but makes it easier to create the wrong account. Both
choices preserve the distinction between a former name and a current account.

## Reverse

Revisit bulk eligibility if the account model can distinguish a returning
account from a reused name before linking. Retain historical attribution
and the current ownership checks.
