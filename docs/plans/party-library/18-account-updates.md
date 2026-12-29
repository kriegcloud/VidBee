# Parties · Which accounts an update includes

**Reference for steps 5 and 6** · [Plan](16-party-page-plan.md#c--manage-accounts) · [D6, D9–D12](17-party-page-evidence.md#d09)

A live linked account is part of the updates of its party until someone stops it. The choice belongs to the ownership link, never to a username. It is separate from retirement and changes no files, posts, history, folders, subscriptions or running downloads.

## Fields and requests

| Name | Meaning |
| --- | --- |
| `Profile.updatesStopped?: true` | The updates of this linked account are stopped. Absent otherwise |
| `Parties.SetAccountUpdates { partyId, accountId, stopped }` | Stops or resumes and returns `{ revision }`. Repeating a choice changes nothing. `changed`: this party no longer holds the account. `conflict`: the account is a former handle |
| `Parties.Profiles { accountId }` | Only that account |
| `Parties.Profiles { partyId, renamedFrom }` | Accounts that can be the current username of `renamedFrom`, on every page. Uses the rules of a join preview |

Agents use `set_party_account_updates`.

## Check before work starts

`PartyDirectory.ts` exports `updateLinkQuery` and the `UpdateLink` schema: `partyId`, `accountId`, `site`, `account`, `url` and `link`. The directory service offers:

- `directory.updateLinks(partyId)` reads every included account, without pages. Former handles, joined names and stopped accounts have no row.
- `directory.canUpdate({ partyId, accountId, link })` tells whether a saved step may still start.

Save `link` with each planned step. Check it again before new work and before continuing after a sign-in, in the same transaction that admits the work. It changes when the account is transferred, unlinked, retired, restored, joined or split, and each time its updates are stopped or resumed. Resuming therefore never revives an older plan. The query does not say what a site supports: GitHub and Discord accounts have rows too.

## Migration 25

| Table | Content |
| --- | --- |
| `claim_updates(account_id, stopped, version)` | At most one row per `claim`, deleted with it. No row means included, so existing links stay included |
| `correction_stopped(correction_id)` | A correction that ended a stopped link. Undoing it stops the link again |

## When ownership changes

| Change | Result |
| --- | --- |
| Transfer, or unlink and link again | The new link is included. Undo restores the stop |
| Retire and restore | Not included while retired. An earlier stop survives |
| Join | The current username keeps its own choice. Undo restores the stop of the old one |
| Split | Both accounts start with the choice of the original |
