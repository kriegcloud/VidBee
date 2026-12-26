---
type: Decision
title: "Keep withdrawn acceptances in history until reopening or new identity evidence"
date: 2026-12-25
state: answered
options: ["Keep it in history until I reopen it or the identity evidence changes","Return it to pending review immediately so I can decide again","Let me choose between those outcomes in the Unlink preview"]
recommended: "Keep it in history until I reopen it or the identity evidence changes"
chose: benjamin
asked: dialog
answer: "Keep it in history until I reopen it or the identity evidence changes"
---

## Question

After you unlink a previously accepted account, when should it appear in
review again?

## Answer

Benjamin chose “Keep it in history until I reopen it or the identity evidence changes.”
After a confirmed Unlink, mark the acceptance withdrawn. Keep its original
evidence and decision visible in history. Use the [D4 change rule](../../../docs/plans/parties-social-footprint.md#d4--reopening-a-rejection)
to explain a material identity change. Reopening only returns the account
to review. It never restores ownership automatically.

## Rationale

The research report (§7.5) distinguishes a withdrawn acceptance from a
rejection. The [existing Unlink action](https://github.com/kriegcloud/VidBee/blob/9f644939b1aaf2661165cb7e51caa71130348622/apps/desktop/src/main/lib/parties/PartyDirectory.ts#L758-L771)
removes the ownership claim. [Library decision D12](../../../docs/plans/party-library/00-status.md#d12--preserve-judgments-across-unlink-and-reassignment)
keeps independent appearance judgments. Neither sets a review queue policy.

I recommend keeping the withdrawn acceptance in history until manual
reopening or materially new identity evidence. Returning it immediately
helps reconsider an uncertain match but can repeat a suggestion the owner
just removed. Choosing every time adds a decision to the Unlink preview.

## Reverse

If people miss withdrawn accounts, first make the history filter easier to
find. A later decision can change queue visibility without rewriting any
past withdrawal as a rejection.
