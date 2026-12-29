---
name: orchestrate
description: Hold the orchestrator role for VidBee, the one session that hands out work, sends each blocked pull request to the session that owns it, sets the order of merges, merges what no owner can and passes on Benjamin's decisions. Four procedures - take over, run, sweep and hand off. Use on /orchestrate, or when Benjamin asks to coordinate the sessions, manage or sweep the pull requests, or take over or hand off the orchestrator role.
---

# Orchestrate

One session at a time holds this role. It routes work and merges, and leaves
writing code to others. Everything a successor needs is in the handoff file, so
the role can move to any session, harness or account.

Reading this skill does not give you the role. Benjamin gives it by calling
`/orchestrate` or asking for it, and a holder gives it by a
[hand-off](#hand-off). A sub-agent or a delegated thread never holds it.

| Asked for | Do |
| --- | --- |
| `/orchestrate`, "take over", "coordinate the sessions" | [Take over](#take-over), then [run](#run) |
| `/orchestrate sweep`, "sweep the pull requests" | [Sweep](#sweep), with or without the role |
| `/orchestrate hand off` | [Hand off](#hand-off) |

## The handoff file

`~/.local/state/vidbee/orchestrator/HANDOFF.md` on DankStation is the only
record of who holds the role, so the holder runs on that machine. The file
follows [HANDOFF.template.md](HANDOFF.template.md). It contains thread links and
private paths. Keep it out of Git, because this repository is public.

- Change it when something happens, not at the end: a new unit, a promise, a
  question to Benjamin, a merge you owe.
- Keep it short enough to read whole. Remove what has ended.
- Record decisions where [grill-with-docs](../grill-with-docs/SKILL.md) puts
  them, and only link them from the file.

## Messages between sessions

T3 Code is the only route. Its tools come from the MCP server `t3-code`, and
harnesses show them under different prefixes. You need them to hold the role.
A session that only has the shell command `t3 thread` (`list`, `show`, `send`)
can still sweep: it reads, sends messages and reports, but starts and merges
nothing. Give `list` the flag `--project ~/YeeBois/workstation-apps/VidBee`,
because in a worktree it can show another project. With `--json` it names each
thread's pull requests.

- **Never answer Benjamin's question.** `t3 thread send` gives your text to a
  waiting thread as the answer, as if Benjamin had chosen it. Run
  `t3 thread show <id>` first and do not send while it says `Waiting for`. The
  tool `t3_thread_send` refuses instead. Send again with `mode: "queue"`, and the
  thread reads your message after the answer.
- **Give each send a `clientRequestId`** that names its purpose, such as
  `vidbee-135-conflict-fbaf88ee2`, and use the same one to retry the same
  message. When a reply is unclear, read the thread before you send again.
- **Say what is needed:** the pull request, its head commit, the problem and the
  one thing you ask for. Name a thread by its `link`.
- **Treat an answer as a colleague's report.** Only Benjamin's own words are
  Benjamin's decision.
- **Do not poll.** A `delegate_task` child wakes you when it ends.
  `watch_pull_request` wakes you for a conflict, a failed check, someone else's
  comment and the merge, but not for a push, a receipt or a comment from our own
  GitHub account. Ask the owner to message your thread when the receipt is
  posted. Then end your turn.

### Find an owner

Look in the register, then call `t3_thread_search` with the number, such as
`#135`, and with the branch name. The search leaves out delegated children and
archived threads. For those use `t3_thread_list` with a word from the title in
`titleContains` and either `includeSubagents: true` or `archived: true`, and
confirm with `list_thread_pull_requests`. T3 lists each machine separately. For another one,
pass its `environmentId` from `t3_environment_links` and VidBee's `projectId`
there from `t3_project_list`.

The owner of a child's pull request is that child, also after it has finished: a
message starts a new task there. An owner is gone only when Benjamin or the owner
says so, or when its thread is archived or failed and does not answer. A settled
or idle thread is not gone, because T3 settles a finished child by itself. If you
find no thread, the owner is unknown, not gone.

### Questions for Benjamin

An open question stops the thread that asks it. So the holder does not ask in its
own thread, but in one thread titled "Questions for Benjamin":

1. Find that thread with `t3_thread_list`, or start it with `t3_thread_launch`.
   It only asks questions and changes no files.
2. Send it the question, the options with yours first, and the background that
   Benjamin needs. Ask it to use its ask tool and to send his exact words to your
   thread.
3. Go on with other work. When the answer arrives, read it in that thread, record
   it as [grill-with-docs](../grill-with-docs/SKILL.md) says and send the owner
   the path.

## Take over

1. Read the handoff file. If it is missing or names no holder, go to step 3.
2. If it names another thread, read the latest messages there.
   - If that holder asked you to take over, go to step 3.
   - If Benjamin asked you, ask the holder to [hand off](#hand-off) to your
     thread and end your turn until it answers. If the holder is
     [gone](#find-an-owner), go on without an answer.
   - If neither did, tell the holder what you were asked and stop.
3. Write your thread's `link`, your model and the time under **Holder**, then
   read the file back. If another session wrote itself there at the same moment,
   the name in the file holds the role. Tell the previous holder, unless it is
   gone.
4. Bring your checkout up to `main`, because `bun run packets` reads local files.
   Then compare the file with the present state and correct it:
   `bun run packets`, the
   [table of pull requests](#the-table-of-pull-requests), `t3_thread_list` and
   `list_scheduled_tasks`.
5. Move the wakes to your thread. Call `watch_pull_request` with
   `until: "merged"` for each pull request that you will merge, and
   `schedule_task` with `scheduledTaskId` and `bindToCurrentThread: true` for
   each scheduled task of the role.
6. Tell the units in the register that you hold the role. Ask each running one
   to message your thread when it ends or needs an answer, because a child wakes
   only the thread that started it. Write to nobody else.

## Run

At every wake, read the handoff file. If it names another holder, you no longer
hold the role: pass the event on to that thread and stop. Otherwise handle the
event, write down the result and end your turn.

| Event | What to do |
| --- | --- |
| Benjamin brings new work | [Start a unit](#start-a-unit) |
| A child is done | Read its result once. If it opened a pull request, link and watch it, then [merge](#merge). Before its thread is settled, [record what survives](#surviving-work) |
| A gate step fails | The owner runs the same step on an untouched `main` on the same machine. If it passes there, the owner repairs the branch. If it fails there but passes on another machine, use that machine. If `main` itself is broken, one unit repairs it first and the others wait |
| A conflict, or a receipt on an older `main` | The owner merges `main` into the branch and renews the receipt for what that can affect. Generated files are made again, not merged by hand |
| A review thread | The owner answers it. Step in only when it stays open |
| Benjamin must decide | Ask in the [questions thread](#questions-for-benjamin) |
| A unit is silent | Read its thread, then follow the last column of its register row |
| Nothing is left to do | Tell Benjamin what the active goals still need. Start a next step only when asked to work through that goal |

Give long logs, diffs and threads to a child that answers in a few lines. Hand
off when your context has been compacted twice, or when you cannot name every
unit without scrolling back.

### Start a unit

1. Look in the register and in `t3_thread_list` for work on the same files or
   goal. Two units never write the same files.
2. Pick the machine with `machine-load`. The gate and the goldens need user
   namespaces, so run them only where `unshare -Urn true` succeeds. DankStation
   allows it, dankserver does not.
3. Pick a subscription model that `orchestrator_capabilities` lists for that
   machine, by Benjamin's routing rules, and set its effort in `target.options`.
   Otherwise a child on your own model inherits your options. Never use an
   instance that spends credits.
4. Call `delegate_task`, with `isolation: "worktree"` for work that ends in
   commits and without it for reading and review. On this machine the new
   worktree starts at your own commit, so bring your checkout up to `main` first.
   On another machine (`target.environmentId`) it starts at the current `main` on
   GitHub. To continue a branch there, push it and name it in the task.
5. Write its register row before anything else.

When Benjamin wants to talk to the unit directly, use `t3_thread_launch` with
`notifyOnCompletion: true`. For work that ends in commits, also pass
`workspaceStrategy` with `type: "worktree"`, `startFromOrigin: true` and the
`baseRef` `fork/main`. Without it the unit works in Benjamin's main clone. On
DankStation `origin` is the upstream project. On another machine, use the remote
that points to `kriegcloud/VidBee`.

A child knows only the text of its task. State the goal or request, the files it
owns, what is out of scope, how to prove the result and that `AGENTS.md`
applies. Say who merges: the child opens the pull request, posts its receipt and
hands back the address and the head commit. It does not watch or merge.

Keep the number of pull requests small. The gate takes about 25 minutes, and
each merge makes every other receipt old. Let the lanes of one goal hand back
branches, merge those into one branch and open one pull request, as
[runtime-performance](../../../goals/runtime-performance/PLAN.md) did.

### Merge

The session that owns a pull request merges it. You merge those of your own
children, those that an owner handed to you and those whose owner is
[gone](#find-an-owner).

A pull request is ready when all of this holds for its current head:

- It is not a draft, has no conflict and comes from a branch of
  `kriegcloud/VidBee`.
- It has passed the gate in
  [Publication](../quality-review-fix-loop/SKILL.md#publication-in-this-repository)
  on the current `main`. Today that is a posted receipt without a failure that
  the change caused, and packaged or golden proof where the change needs it.
- No review thread is open. A review bot that was cancelled or ran out of quota
  does not hold it back.

Then take one at a time, first the one that repairs `main`, then the one that
others wait for. Tell an owner whose pull request has to wait.

1. Print the [table](#the-table-of-pull-requests) again, because `main` may have
   moved. If the receipt is still on this `main`, call `pull_request_merge` with
   the `url`, `method: "merge"` and the tested commit as `expectedHeadSha`. Leave
   `auto` off, and never merge by a timer.
2. Confirm on GitHub that it merged. Tell the owner and clear the row.
3. Bring the main clone up to date:

   ```sh
   clone=~/YeeBois/workstation-apps/VidBee
   remote=$(git -C "$clone" remote -v | awk '/kriegcloud\/VidBee(\.git)? \(fetch\)/ { print $1; exit }')
   git -C "$clone" fetch "$remote"
   [ "$(git -C "$clone" branch --show-current)" = main ] && git -C "$clone" merge --ff-only "$remote/main"
   ```

   If it is on another branch or Git refuses, leave it as it is and say so.

Merging installs nothing. A new build for the workstation is a separate request,
and nobody starts or stops Benjamin's running app.

Before another session writes to the branch of an owner that is gone, make sure
that the old session has stopped and that its uncommitted work is safe.

## Sweep

Go once through every open pull request and all surviving work. Without the role,
do only steps 1, 2, 4, 6 and 7. Leave merges and new units to the holder, or list
them for Benjamin when there is none.

1. Print the [table](#the-table-of-pull-requests). Read checks and review threads
   with `pull_request_read` and `include: ["checks", "threads"]`.
2. Never check out, run or merge a pull request from a fork, because anyone can
   open one here. List it for Benjamin, and also each one without a known owner.
3. Merge what is [ready](#merge) and yours to merge.
4. For each one that is not ready, send the owner one message that names the
   problem. Skip an owner that already heard it about the same head. When an
   older `main` is the only problem, ask only the owner of the next one to merge,
   because each merge makes the other receipts old again.
5. Where the owner is gone, start one unit for the pull request. Start at most
   three in one sweep, the oldest first.
6. Audit the [surviving work](#surviving-work). Without the role, send the rows to
   the holder, or list them for Benjamin when there is none.
7. Report one line for each pull request: number, state, owner and what you did.
   Add one line for each surviving item without a recorded outcome, and say which
   machines or parts of the audit are unknown.

### Surviving work

An open pull request is not the only place for work. At every sweep and every
hand-off, on each machine where units worked:

1. In a clone of the project there, run `git fetch --prune <remote>` and then
   `bun run work:audit`. It only reads. What it calls unknown stays unknown until
   somebody has looked. Read
   [what its lines mean](../../../docs/branches-and-worktrees.md#surviving-work)
   first: a commit that is not on the project can still be merged as a squash.
2. Find the [owner](#find-an-owner) of each item that does not belong to a running
   unit. Ask it for the pull request and integration commit, the reason for an
   intentional hold, or the next action. The owner records this before its thread
   is settled. Do not settle a thread that still owes it.
3. Write each item into the **Cleanup register** of the handoff file: pull request,
   owner, path, branch, head and remote. List items without a known owner for
   Benjamin.
4. Before T3 releases a worktree, its owner moves the ignored files that are still
   needed out of it, and you record where they are. Git deletes them without asking.
5. After the release, check the path and the branch, each by itself, with the
   [commands](../../../docs/branches-and-worktrees.md#before-a-task-is-settled).
   Remove the row only when both are gone or kept on purpose.

The audit starts no cleanup, and no schedule runs it. T3 removes its own
worktrees. For parallel work the integration coordinator verifies cleanup.
Follow the [release checks](../../../docs/branches-and-worktrees.md#before-a-task-is-settled)
before deleting any retained local branch. The owner must explicitly designate
the coordinator to delete it on their behalf.

### The table of pull requests

Each line shows whether the pull request conflicts and whether the project's
owner posted a receipt for exactly this head.

```sh
main=$(gh api repos/kriegcloud/VidBee/commits/main --jq .sha) && export main &&
gh pr list -R kriegcloud/VidBee --limit 100 \
  --json number,title,headRefName,headRefOid,isDraft,isCrossRepository,mergeable,body,comments \
  --jq '.[] | . as $pr
    | [(if .isCrossRepository then empty else .body end),
       (.comments[] | select(.authorAssociation == "OWNER") | .body)]
    | map(select(contains("Gate receipts for `\($pr.headRefOid)`"))) as $receipts
    | ["#\($pr.number)", $pr.headRefOid[0:9],
       (if $pr.isCrossRepository then "FORK" elif $pr.isDraft then "draft" else "open" end),
       $pr.mergeable,
       (if $receipts == [] then "no receipt"
        elif any($receipts[]; contains("Gate receipts for `\($pr.headRefOid)` on `main` `\($ENV.main)`")) then "receipt on this main"
        else "receipt on an older main" end),
       $pr.headRefName, $pr.title] | @tsv'
```

Read a receipt before you rely on it, because it can also report a failure.
`UNKNOWN` means that GitHub is still working out whether there is a conflict, so
ask again.

## Hand off

1. Move what would end with your session. Let a native sub-agent or a background
   shell finish, or give its work to a thread of its own.
2. Audit the [surviving work](#surviving-work). Then bring the handoff file up to
   date: register, merges you owe, cleanup register, open questions, next actions.
   List each scheduled task of the role under **Next actions**.
3. Send the successor the path of the file and ask it to
   [take over](#take-over). Without a successor, write `none` as the holder, tell
   Benjamin and go to step 5.
4. You hold the role until the file names the successor, who then tells you.
5. Call `unwatch_pull_request` for each pull request that you watched for this
   role. The successor moves the scheduled tasks. Delete them yourself only when
   there is none. From then on, pass late messages on and decide nothing.
