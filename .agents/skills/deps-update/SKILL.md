---
name: deps-update
description: Updates VidBee's dependencies on a dated branch, keeps the recorded holds, verifies the result and owns the pull request through merge. Invoke with /deps-update, or with /deps-update toolchain to follow beep-effect's Effect, TypeScript, Vitest and Biome versions.
disable-model-invocation: true
---

# Update dependencies

Invocation authorizes the dated branch, the update, verification, push, pull
request and merge. `/deps-update toolchain` runs the same steps with
[Move the toolchain](#move-the-toolchain) in place of the update commands, and
uses the branch `@chore/toolchain-$day`. Keep the two in separate pull requests.

Every version lives in the root `catalog`. `syncpack.config.ts` holds the ones
that an update must leave alone, each with its reason.

## Start or resume

Use the thread's T3 worktree. If it has none, make no edits and call
`t3_worktree_handoff` as the last action of the turn. Outside T3, follow
[branches and worktrees](../../../docs/branches-and-worktrees.md).

```sh
day=$(date +%m-%d-%y)
branch="@chore/deps-update-$day"
remote=$(git remote -v | awk '/kriegcloud\/VidBee(\.git)? \(push\)/ { print $1; exit }')
git fetch "$remote"
git status --porcelain
git branch --all --list "*$branch"
gh pr list -R kriegcloud/VidBee --head "$branch" --state all
```

If `remote` is empty, stop: the clone has no remote for the project that
receives pull requests. `origin` can be the upstream project.

If the branch or a pull request with this name exists, resume that update where
it stopped. Look at its worktree, its local and remote tips and its uncommitted
files first, and keep other work. If today's pull request has merged, report it
and finish.

For a new run, `git status --porcelain` must print nothing. If it prints
anything, leave that work untouched, report it and stop. Then start:

```sh
git switch --no-track -c "$branch" "$remote/main"
bun install --frozen-lockfile
```

## Move the versions

```sh
bun run deps:holds
```

This prints each hold with its reason, the version VidBee has and the newest one.
Follow the "To move" steps of a hold when they are small enough for this pull
request. Remove its group from `syncpack.config.ts` only when the reason is gone.
Keep the group when the new version still has that reason, such as a newer release
candidate of Drizzle. Report the other holds in the pull request. For the
toolchain hold, only report that beep-effect has moved.

```sh
bun run deps:update    # changes the catalog
bun run deps:fix       # gives a manifest with a literal version the catalog's version
bun install            # writes bun.lock
bun run deps:check
```

`deps:update` prints that it cannot fetch `maigret` and `socid-extractor`. They
are Python packages, so this is expected.

Then finish what the command does not do:

- **`overrides`** limits the versions of indirect dependencies. Remove an entry
  when `bun why <package>` shows that nothing needs it any more. Entries for
  packages that are also in the catalog say `catalog:` and follow by themselves.
- **Packages that belong together** need matching versions: `better-auth` with
  `@better-auth/electron`, all `sherpa-onnx-*`, `@json-render/*`, `react` with
  `react-dom`, and `@opentelemetry/*`. The last must also fit the
  `peerDependencies` in `node_modules/@effect/opentelemetry/package.json`.
  A new `sherpa-onnx-*` also needs the six checksums of its release in
  `apps/desktop/src/main/lib/local-speech-archives.ts`.
- **Major versions** need their release notes. Read them for every major version
  in the diff, find VidBee's uses with `rg`, and change those. If one needs more
  than this pull request should carry, put the old version back and add a hold.
  Its label states the reason and, after "To move:", the steps.

Read `git diff package.json bun.lock` and look for a package that is now
installed in two versions. `bun pm untrusted` lists packages whose install script
Bun blocked. Add one to `trustedDependencies` only when it needs the script.
Exercise what uses the changed packages. Keep the assertions of a test when you update the
version it expects.

Commit this state before you fix anything it breaks.

## Verify

Run the baseline and the lanes in
[Quality Commands](../quality-review-fix-loop/SKILL.md#quality-commands).
Dependencies reach the desktop app, the CLI and the extension, so the three
builds and the goldens belong to every update.

Find the cause of each failure and fix it in the code that uses the package.
If a test times out while the machine is busy, run it again alone and unchanged
before you change it. Never lower a check or change a golden to get past an
update.

## Publish and own the merge

If the tree is equal to main, report the versions and holds and finish without a
pull request.

Otherwise open one pull request to `main` as described in
[Publication in this repository](../quality-review-fix-loop/SKILL.md#publication-in-this-repository),
with the title `chore(deps): update dependencies`. Its body lists each version
before and after, the major versions with what they changed for VidBee, the holds
that stay with their reasons, and the patches.

Stay with it until it has merged. Fix failures, review threads and conflicts on
the same branch, and renew the receipts for what a push can affect. Merge the
exact head you tested, with a merge commit: in T3 use `pull_request_merge` with
`expectedHeadSha`. Confirm that GitHub reports it as merged, then clean up as
[branches and worktrees](../../../docs/branches-and-worktrees.md) says.

## Move the toolchain

VidBee pins what beep-effect pins, and follows it in a pull request of its own
(D26 in [PLAN.md](../../../docs/effect-port/PLAN.md)). `bun run deps:holds`
shows beep-effect's versions. Take those, not the newest ones.

Change these together:

| File | What it states |
| --- | --- |
| `package.json` | the catalog: `effect` and every `@effect/*`, `typescript`, `tsrs`, `vitest`, `@biomejs/biome` |
| `tsconfig.base.json` | the diagnostic rules of beep-effect's `tsconfig.base.json` |
| `tooling/standards/src/Toolchain.service.ts` | the versions the standards tool accepts |
| `tooling/standards/test/Policy.test.ts` | the `effect` version in an expected message |
| `standards/tsgo-policy.json` | `typescript`, `tsrs`, `effectTsgo`, `referenceRevision` (the beep-effect commit), and the `compilerOptions` and `sourceDigest` (SHA-256) of `tsconfig.base.json` |
| `biome.jsonc` | the version in `$schema` |
| `docs/effect-port/PORT-GUIDE.md` | versions and the number of rules in the text |
| `standards/effect-first-development.md`, `standards/references/` | versions in the text |
| `standards/sources.json` | the `localDigest` (SHA-256) of each changed file in `standards/` |

beep-effect's catalog has no `@effect/opentelemetry`. Give it the version of
`effect`. Leave `docs/effect-port/design/`, `reports/` and settled decisions as
they are, because they record what was true then. Search for the old numbers to
find a new place, but read each match: other packages use the same numbers.

`bun install` patches the compiler again. Then validate every Effect API that
changed against the installed declarations, and verify and publish as above, with
the title `chore(deps): follow the beep-effect toolchain`.
