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
  you are on, so it can refuse a finished branch. Use `-D` only for a branch of your
  own that the list contains.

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
