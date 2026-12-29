# VidBee orchestrator

Rule: the holder changes this file when something happens. A successor reads it whole.

## Holder

- Holder: <thread link, or none>
- Model and account: <provider instance, model, effort>
- Since: <YYYY-MM-DDTHH:MMZ>
- Before: <thread link, or none>

## Register

One row for each unit you started or promised something to. Every row says what to do when nobody can
reach the unit.

| Unit (thread link) | Machine | Owns (goal, files, branch) | State | Waits for | If it is gone |
| --- | --- | --- | --- | --- | --- |

## Merges I owe

| Pull request | Head | Why it is mine | What is missing | Order |
| --- | --- | --- | --- | --- |

## Cleanup register

One row for each worktree, branch or stash that outlived its unit, from `bun run work:audit` on each machine.
Outcome is the pull request's integration commit, an intentional hold with its reason, or the next action
and who does it. Write "none" when no ignored file needs to be kept, not an empty cell. Remove a row only
after both the path and the branch were checked, following T3's release, and are gone or kept on purpose.

| Pull request | Owner (thread link) | Machine and path | Branch | Head | Remote (branch and head, or not pushed) | Ignored files kept at | Outcome | After release: path | After release: branch |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |

## Open questions for Benjamin

| Asked | Question | Who waits | Where the answer goes |
| --- | --- | --- | --- |

## Standing orders

Benjamin's words, with the date and where he said them. Link a recorded decision instead of copying it.
Remove an order when it ends.

| Date | Order | Source | Ends when |
| --- | --- | --- | --- |

## Next actions

1. <the most important one>
