---
type: Index
title: Goals
description: How VidBee plans work, links its decisions and records completion.
---

# Goals

Use `goals/<slug>/` for work with a definition of done. Follow the
[graduation rule](../explorations/README.md#graduation) first. The brief needs
all five parts, a mapped first slice, no blockers, reasons for deferrals and
Benjamin’s recorded confirmation. A named request from Benjamin or a logged
decision can open a goal directly. Cite the opening brief, request or decision.

Start each file with YAML frontmatter between `---` lines. Include `type`,
`title` and `description`. Use the same lowercase hyphenated slugs as explorations.

- `SPEC.md` (Goal) adds `status` (active, done or dropped) and
  `from: explorations/<slug>`. If continuing another goal add
  `carriedFrom: goals/<slug>`. Cover Objective, Non-goals, Constraints,
  Acceptance and Decisions. Use acceptance checkboxes naming the command or
  screen that proves each claim. Link to the exploration’s research and
  decisions and any later rulings. Keep one copy of each decision.
- `PLAN.md` (Plan) lists steps, the current blocker and choices made along
  the way. Use a table with `#` or `Step` first and a `Status` column.
  Number steps uniquely so `goals/<slug>#7` identifies step 7. A step number
  that has reached main stays: mark the step dropped instead of removing it,
  and add new steps with new numbers. In every table,
  each Status cell holds one word, `todo`, `doing`, `done` or `dropped`,
  optionally followed by one Markdown link. Use dropped for work abandoned
  or moved. Add a closing note about changes and lessons when done.
- Add `history/YYYY-MM-DD-<lane>.md` (History) for measurements, handoffs or
  blockers beyond a status word. Link it from the cell if useful. Each lane
  adds its own file. Plans and histories inherit their goal from the directory.

Run `bun run packets:check` for local structure. Mark a goal done only after
every acceptance check passes, each step is done or dropped and all its PRs
have merged into main. The checker refuses `status: done` while a box or a step
is open. Verify evidence and merges separately. Standalone `docs/plans/` files
remain outside the packet check.

## Commands

```sh
bun run packets                    # where every exploration and goal stands
bun run packets show goals/<slug>  # its progress, its files and the decisions that name it
bun run packets done <slug>        # whether the goal is complete on GitHub's main
```

`done` reads SPEC and PLAN from main on GitHub, never from your branch. It
prints `goals/<slug>: complete` when the status is done, every acceptance box is
checked, every step is done or dropped and no open pull request belongs to the
goal. Otherwise it lists what is left and exits with 1. A pull request belongs
to a goal when a part of its branch name is the slug, or when its title or body
names `goals/<slug>`.

## Run a goal with /goal

Claude Code and Codex keep working on a `/goal` until its condition holds. Give
them this one. It ends on what is on main, not on an agent's own judgement.

```text
/goal follow the instructions in goals/<slug>/ until `bun run packets done <slug>` has printed "goals/<slug>: complete" in this conversation. A pull request that is open, a check that is running and a step that waits on Benjamin are not complete.
```

The agent that runs the goal follows these rules:

- Name `goals/<slug>` in the body of every pull request of the goal.
- Merge the goal's own pull requests once they pass the repository's gate. Never
  push to main.
- When a step needs Benjamin, ask him with the ask tool and go on with the steps
  that do not depend on the answer.
- Close the goal in a pull request of its own: set `status: done`, check the
  boxes with their evidence and add the closing note to PLAN.
- Do not call the goal complete before the command has printed the line.
