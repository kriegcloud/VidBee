# VidBee agent instructions

1. Use Bun, never npm or pnpm. Run `bun run check` after code changes.
2. Read `docs/effect-port/PORT-GUIDE.md` before porting or changing ported code.
3. Desktop, CLI and browser extension are the only apps. Share UI and schemas
   through `packages/` where appropriate.
4. Model schemas before Context.Service contracts and implementations. Use the
   installed Effect v4 public declarations to validate every API.
5. Never add suppressions, lower diagnostics, populate tsgo overrides or use
   `any` casts to bypass a rule. Effect generators use Effect.fn/fnUntraced;
   collections use Effect HashMap/HashSet. Promise adapters belong in drivers,
   runtime execution in entrypoints and legacy facades.
6. Every third-party version belongs in the root catalog; manifests use
   `catalog:`. Keep `bun run deps:check` passing. Update versions with
   [deps-update](.agents/skills/deps-update/SKILL.md). `bun run deps:holds` says
   why some stay behind.
7. Ported packages use reference Biome rules and patched tsrs. Unported code
   retains legacy formatting and findings. Format only edited, ported files;
   preserve JavaScript build scripts. Lefthook checks without rewriting files.
8. Tests use `@effect/vitest` and `bunx --bun vitest run`, never `bun test`.
   Run `bun run test`, `bun run deps:check` and `bun run port:check` before handoff.
   Several agents test on one machine, so each heavy test stage takes one of
   three host-wide slots and should stay under 4 GiB. A line that starts with
   `[test-slot] waiting` is normal: let it wait. Start a new heavy `node --test`,
   Turbo or build stage with `node scripts/test-slot.mjs <command>`, and pass
   `--test-concurrency` to `node --test`. Vitest takes a slot by itself.
   `bun run gate` runs the source steps of `ci.yml` on the committed head and prints
   a receipt; `bun run gate --post <pr>` posts it. It does not cover packaged builds.
9. Keep behavior and legacy signatures/initialization unchanged during a port.
   Do not launch, stop or signal the owner's running application or touch its
   live profile. Report local proof separately from packaged/golden proof.
10. Support i18n: initially change English `en.json`; when locale checks fail,
    complete actual translations in every affected locale. Use English comments
    and console output. Keep code simple and accessible (KISS/YAGNI).
11. Use Conventional Commits (`type(scope): subject`) for commits and PR titles.
12. Before you hand off, and before you settle a thread, run `bun run work:audit`. It
    only reads. For everything of yours that it lists, record the pull request, the
    integration commit, an intentional hold or the next action, as
    [surviving work](docs/branches-and-worktrees.md#surviving-work) says.
    After your pull request has merged, remove your own worktree and its branch.
    First run `git fetch <remote>` and `git status --ignored` in the worktree. It
    must have no changed or untracked file. Git deletes ignored files without
    asking, so move those that are still needed.
    Then run `bun run worktrees remove --mine <path>` from another checkout. It
    refuses when something would be lost. Never use `--force`, and delete the
    branch as its own step with `git branch -d <branch>`. Leave T3-managed
    worktrees (`~/.t3/worktrees`) to T3, and never touch the worktree of another
    task. Main takes pull requests only. See
    [branches and worktrees](docs/branches-and-worktrees.md).

13. Keep every coding agent on the same settings: skills go only in
    `.agents/skills/`, instructions only in this file, and an MCP server goes in
    every harness file. See
    [agent settings](docs/mcp-harness-setup.md#agent-settings-in-this-repository).

## Desktop UI feedback

For browser review of desktop UI changes, use **Preview VidBeep UI** in T3 or
`bun run preview:ui` from this checkout. Reuse the worktree's named Portless
address. Keep the route, **Sample** scenario and panel size with the feedback
so another agent can reproduce it. See [UI preview](docs/ui-preview.md).
The preview runs the desktop renderer on fictional data. Keep the live profile
and desktop bridge out of it. Verify native behavior separately.

## Planning and decisions

Keep standalone plans in `docs/plans/`. Use [explorations](explorations/README.md)
for questions and [goals](goals/README.md) for work with acceptance criteria.
Graduate only with a complete brief including appetite, a mapped first slice,
no blocking questions, reasons for deferrals and Benjamin’s logged confirmation.
A named request or logged decision can open a goal directly with a cited source.
Use [grill-with-docs](.agents/skills/grill-with-docs/SKILL.md) to settle choices.
Run `bun run packets` to see where each packet stands and `bun run packets:check`
for the layout of the two packet roots. Both live in `scripts/` and need only Bun.
A decision that is settled on main stays as it is and plan steps keep their numbers.
`bun run check` checks code. To run a goal with `/goal`, use the condition in
[goals](goals/README.md#run-a-goal-with-goal).
