---
type: Brief
title: Offline account review for one Party
description: Review saved profiles and pasted URLs, recover decisions after restart and correct one accepted account.
---

# Offline account review for one Party

[Benjamin confirmed this brief on 2026-12-25](decisions/2026-12-25-offline-brief-confirmation.md).
The [subsequent delivery request](CAPTURE.md) activated this first slice and
the remaining [roadmap](../../docs/plans/parties-social-footprint.md).

## Problem

At interview time, one bad address could block a link preview. The
[Websites change](../../docs/plans/party-library/15-party-websites.md)
subsequently enabled partial direct saves. The owner still needs to
leave a review, return to the reasons behind each suggestion, and correct
one mistake without disturbing the other links.

## Appetite

Deliver one complete offline flow for an existing Party in the desktop window
and the owner's MCP tools. Stop after the source tests and
[one isolated packaged restart and correction check](decisions/2026-12-25-offline-review-scope.md).
The next delivery starts with selected participant inputs.

## Sketch

1. Open **Discover accounts** beside **Add links**. Select saved, unclaimed profiles
   and paste profile URLs. Show each row's source, known identity, reasons,
   contradictions and media impact. Keep duplicate, ambiguous, invalid and
   already owned rows visible with an explanation.
2. If a URL matches a former handle for this Party and there is no current
   account at that address, [review it separately](decisions/2026-12-25-former-handle-review.md).
   Compare Restore with linking a separate current account, which can block
   Restore. The rest of the batch can proceed.
3. Select eligible rows and preview their combined effect. Accept the
   selection together. Defer leaves a suggestion pending. Reject hides it
   for this Party until manual reopening or materially new identity evidence.
4. Return after a restart. Show each decision with its evidence. Replaying
   a completed request returns its original result. An expired preview
   requires a new preview.
5. From history, [preview Unlink for one account](decisions/2026-12-25-correct-accepted-links.md).
   Preserve the other accounts and independent appearance judgments. Keep
   the [withdrawn acceptance in history](decisions/2026-12-25-after-unlink.md)
   until reopened or the identity changes. Explain the change before any
   fresh decision.

**Packaged example.** Use synthetic data in a disposable profile. Accept
two accounts, defer one, reject one and leave a bad URL and an ownership
conflict visible. Restart the isolated build with that same library. Check
the saved decisions, unlink one accepted account, then repeat the paste.
The other account stays linked. The deferred row remains pending. The
rejected and withdrawn rows stay out of the active queue.

## Rabbit holes

- Two saved accounts can share a handle. Keep the existing separate preview
  by account ID. A pasted URL cannot pick a history by itself.
- The [v15 account model](https://github.com/kriegcloud/VidBee/blob/0c774158657bcc831802cd9e87cf7d1cace4ea52/apps/desktop/src/main/lib/parties/PartySchema.ts#L810-L824)
  distinguishes former names from current accounts. Retiring an account
  preserves its claim and files. Preserve the separate Undo for former names.
- Preview tokens expire in memory. Bind each preview to its client, draft,
  library revision and candidate and evidence versions. Recheck ownership
  and contradictions at commit. Save the decision, ownership change and
  receipt together, including for a correction from review history.
- Keep file scan results on their existing connection. The temporary
  discovery table serves that scan. The review needs durable records.
- Linking a current profile leaves the previous correction available to Undo. Test
  that review history targets the selected account even after a transfer.
  Block a stale correction if the account has changed hands.

## No-gos

Opening or refreshing a Party starts no network job. No automatic claim,
ownership transfer, bulk reversal of reviewed current accounts, download or
file move. Keep the installed app and live profile untouched. Use only
isolated fixtures.

Imports, official connections and discovery jobs depend on a reliable review
flow. Ranking, the graph and friend sharing depend on reviewed evidence.
Those later stages and the reasons to defer provider trials remain in the
[roadmap](../../docs/plans/parties-social-footprint.md#agreed-order-after-review).

## Map

The first slice of [parties-offline-review](../../goals/parties-offline-review/SPEC.md)
is the journey above. The table records the original scope at handoff.

| Part | Existing code or test | NET-NEW work for the proposed slice |
| --- | --- | --- |
| Inputs and review | [Accounts](../../apps/desktop/src/renderer/src/pages/parties/PartyAccounts.tsx), [profile parser](../../apps/desktop/src/shared/PartySourceUrls.model.ts), [batch rules](../../apps/desktop/src/renderer/src/pages/parties/PartyAccounts.model.ts) | Keep row positions before deduplication, add a resumable list and show evidence and decision history. |
| Durable decisions | [Parties schemas](../../apps/desktop/src/shared/Parties.model.ts), [library migrations](../../apps/desktop/src/main/lib/parties/PartySchema.ts), [store](../../apps/desktop/src/main/lib/parties/PartyStore.ts) | Model review runs, provenance, versioned candidates, decisions and durable receipts. Test upgrades from v14, v15 and v17, including Undo after restoring a name. |
| Preview and commit | [Directory](../../apps/desktop/src/main/lib/parties/PartyDirectory.ts), [session](../../apps/desktop/src/main/lib/parties/PartySession.ts), [worker command](../../apps/desktop/src/main/lib/parties/PartyChangeWorker.model.ts), [host](../../apps/desktop/src/main/lib/parties/PartyHost.entry.ts) | Bind the selected rows to the preview and commit their decisions in the account transaction. Refresh the library and folders. |
| Owner MCP | [RPC](../../apps/desktop/src/shared/Parties.rpc.ts), [operations](../../apps/desktop/src/main/lib/parties/PartyOperations.ts), [parity test](../../apps/desktop/test/mcp-parties.spec.ts) | Expose review operations through the same schemas and previews. Verify parity with the window. |
| Proof | [Store tests](../../apps/desktop/test/parties/PartyStore.spec.mjs), [account tests](../../apps/desktop/test/party-accounts.spec.ts), [packaged harness](../../scripts/desktop-foundation/packaged-parties.mjs) | Exercise mixed inputs, interrupted commits, retries, stale previews, suppression, correction and the packaged example. |
