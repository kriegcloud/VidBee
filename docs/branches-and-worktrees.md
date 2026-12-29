# Branches and worktrees

These rules hold for `kriegcloud/VidBee`, the project that receives pull
requests. On some clones `origin` is the upstream project `nexmoe/VidBee`. Look
at `git remote -v` before you push, and never push to upstream.

## Main

GitHub enforces three rules on `main`, for everybody:

- Changes arrive through a pull request. No approval is needed.
- Nobody can force-push.
- Nobody can delete the branch.

This also covers a merge from upstream and the version commit of a release: put
them on a branch and open a pull request.

GitHub does not wait for checks yet. GitHub Actions does not run for this
repository, so a required check would never report and would block every merge.
Until it runs, the gate is the
[receipt of a local run](../.agents/skills/quality-review-fix-loop/SKILL.md#publication-in-this-repository).
When Actions is on again, add a `required_status_checks` rule for the jobs of
`ci.yml`.

[.github/rulesets/main.json](../.github/rulesets/main.json) records the rules.
GitHub does not read this file. After a change, send it with an administrator's
`gh`:

```sh
id=$(gh api repos/kriegcloud/VidBee/rulesets --jq '.[] | select(.name == "main") | .id')
gh api -X PUT "repos/kriegcloud/VidBee/rulesets/$id" --input .github/rulesets/main.json
gh api repos/kriegcloud/VidBee/rules/branches/main --jq '.[].type'
```

The last command prints the rules that are in force.

## Branches

- Use one branch for one task and one pull request.
- Merge with a merge commit. The commits of the branch are then on main, which is
  how Git and `bun run worktrees` see that a branch is finished.
- GitHub deletes the branch when its pull request merges. A branch whose pull
  request was closed without a merge stays, because its work is nowhere else.
- `git fetch --prune <remote>` removes your local record of deleted branches.
- Your local branch is finished when `git branch --merged <remote>/main` lists it.
  Delete it with `git branch -d <branch>`. `-d` does not look at the project's
  main. It compares with the upstream of the branch, or without one with the branch
  you are on, so it can refuse a finished branch. If it refuses, keep the branch
  and record the reason. Never force deletion.

## Worktrees

T3 creates and removes the worktrees in `~/.t3/worktrees`. Leave them to T3.
The rules below are for every other worktree.

Who creates a worktree removes it, after its pull request has merged:

```sh
git fetch <remote>                         # so that main contains the merge
bun run worktrees                          # each worktree, and why it stays
bun run worktrees remove --mine <path>     # your own, from another checkout
git branch --merged <remote>/main          # must list your branch
git branch -d <branch>
```

The command removes a worktree only when nothing would be lost:

- Its commits are on main.
- It has no changed or untracked file, and no ignored file that a build does not
  make again. Git deletes ignored files without asking. `.cache/` counts as
  worth keeping, because it holds receipts and evidence. Look at the files it
  names, and move or delete them yourself first.
- It is not locked, no rebase or merge is in progress, and no process works in it
  or names it.
- It contains no other worktree.
- Git has not written to it for two hours. A new worktree looks finished because
  it has no commits yet. `--mine` skips only this rule, so use it only for a
  worktree that your own task made.

It never forces a removal and never deletes a branch. When it refuses, solve the
reason that it gives or leave the worktree. Do not remove the folder by hand.

Never remove the worktree of another task because it looks old. Ask its owner,
or list it for Benjamin.

## Surviving work

Work can outlive its task in a worktree, a branch or a stash. The audit lists all
of it for the clone that you are in:

```sh
git fetch --prune <remote>                 # the audit compares with the last fetch
bun run work:audit
```

It shows each worktree, also those of T3 and detached ones, with its staged,
unstaged and untracked files and the ignored files that no build makes again.
For each worktree and each local branch without one, it says whether the fetched
branches of the project have the commits. It also lists the stashes.

The audit only reads. It does not fetch, and no line in it is permission to
delete something. Read it with care:

- "Not on any fetched branch" is about commit names. A squash or a rebase gives
  the same work another name. The audit counts matching patches on main, but
  it cannot recognize a squash of several commits. Look at the pull request.
- "All on main" does not say that a task is finished. A new branch without
  commits looks the same.
- `INCOMPLETE` and exit code 1 mean that something could not be read. Treat that
  part as unknown, not as clean. Exit code 0 says only that everything was read.
- It knows one clone on one machine. Run it on each machine that did the work.

### Before a task is settled

Run the audit at every handoff and every [sweep](../.agents/skills/orchestrate/SKILL.md#sweep).
Before a thread is settled, the owner of each surviving item records one of these:

- its pull request, and after the merge the integration commit on main
- an intentional hold, with the reason and who can end it
- the next action, and who does it

The owner records it in the pull request or in the handoff message. The
orchestrator keeps it in the private cleanup register of its
[handoff file](../.agents/skills/orchestrate/HANDOFF.template.md), because paths and
thread links do not belong in this public repository. An item without a known
owner is listed for Benjamin.

For parallel work, the integration coordinator owns the final cleanup check.
Before T3 releases a worktree, move the ignored files that are still needed to a
place outside it and record where they are. After the release, look at both the
path and the branch, because one can go without the other:

```sh
test -e <path> && echo "path is still there"
git worktree list --porcelain | grep -Fx "worktree <path>"
git for-each-ref refs/heads/<branch>
git ls-remote <remote> refs/heads/<branch>
```

If T3 leaves a local branch behind, only its owner or the coordinator explicitly
designated by that owner may delete it. Fetch the project remote again. Verify
the path is absent on disk and in Git, the branch is checked out nowhere, its
tip matches the recorded head, and that head is an ancestor of the fetched main.
Use `git branch -d` from the main checkout and repeat the path and branch checks.
If any check is uncertain, keep the branch and record the owner, blocker and next
check. Report cleanup separately from merge and test results.
