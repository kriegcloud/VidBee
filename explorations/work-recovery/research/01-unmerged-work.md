---
type: Research
title: What the December worktree sweep found
description: Separate missing changes from alternate histories and define what qualifies for recovery.
---

# What the December worktree sweep found

The 29 December 2026 sweep started at `f29f1e4e4` with 33 checkouts, 149 local branches and four stashes on the primary machine. No pull request was open. Of 49 local branches outside main by ancestry, 13 belonged to a performance project that had already shipped. A branch count alone cannot measure missing work.

## How to verify a candidate

Compare the tip with the fork's fetched main and with any integration branch named in the plan. Check patch equivalence with `git cherry`, then inspect the actual implementation, tests and decisions for unmatched commits. Changes made while resolving conflicts can change patch IDs. A file missing under its old name can also have a replacement. Keep the original until its disposition is established.

## Findings

| Area | Evidence | Disposition |
| --- | --- | --- |
| Runtime performance | PRs #111 and #112. The [integration report](../../../goals/runtime-performance/history/2026-12-26-integration.md) rejects the optional code cache. The [face report](../../../goals/runtime-performance/history/2026-12-26-faces.md) explains the faster SQL implementation. | Keep the integrated version. Replaying the original branches would reverse decisions. |
| Stashes | One tree equals `5d351a7ca`. Another differs from `a527a8448` only in three vendored scripts. The other two concern obsolete workspace settings and an old skill lock entry. | Leave intact. No application change to apply. |
| Linked workers | All three reported clean registered worktrees and no unpublished local branch tip. One worker had a stash already accounted for on main. | Check the published integration branch for adapted changes before considering any individual branch. |
| Party fixes | The four dirty source checkouts at the start belonged to active tasks. PRs #139 through #142 reached `120c95599` during the sweep. | Verify on the combined revision. Merge status alone gives no test result. |
| Older UI work | [Image detail decision 1](../../../docs/plans/image-detail-triage/00-status.md) limits reuse of the older page. The redesign at `3209b73cc` preserves an alternate design. | Retain as references. Preserve the current editing and original-file behavior. |
| Direct browser capture | `15036b3d1` added a request option to an earlier API. Today's contracts lack that option. | A new user-visible capability needs a separate product decision. |
| Effect migration | The [phase table](../../../docs/effect-port/PLAN.md) identifies unfinished UI, chat and MCP work. Earlier standards, downloads and SQLite branches also change package boundaries. | Follow [staged recovery](../decisions/2026-12-29-effect-scope.md). Test current behavior before proposing changes to contracts, storage or standards. |

The sweep examined Git evidence and selected implementations. It did not establish behavioral equivalence for every historical snapshot. The [worktree removal command](../../../scripts/worktrees.mjs) intentionally leaves T3 checkouts alone. A separate inventory is needed to see their changes and the branches with no checkout.
