# Differential kit

Use `@vidbee/differential-kit` in port tests to run the Git base and working
tree through the same scenario. The package is private and test-only.
The historical loader evaluates code from this repository's own Git history,
is intended for trusted test fixtures only, and is not a sandbox.

1. Provide `gitModulesLayer({ root, scratch, paths })` and
   `differentialKitLayer` to an `it.layer` suite. Give the loader the worktree
   root and a scratch directory on disk. Include the entry, its transitive local
   sources, and the manifests and sources of any imported workspace packages
   in `paths` for package resolution. These are repo-relative Git pathspecs
   interpreted literally. The snapshot accepts regular Git blobs, including
   executable files. If a directory contains a tracked symlink or submodule,
   select the individual files or a narrower directory. Relative `scratch`
   paths resolve from the process working directory.
   `loadPair({ revision, entry, headEntry? })` resolves the revision to a commit,
   batches its source blobs once per layer and resolved commit, and evaluates
   a fresh CommonJS bundle for each side on each call. The head reads the working
   tree, including uncommitted edits. A historical graph that reaches undeclared
   live workspace source fails. Supply repository-relative bundler aliases or
   esbuild fixture plugins via `options` when a test needs them. The historical
   build refuses the candidate's installed packages, including optional imports
   that resolve only in the candidate and explicitly externalized third-party
   imports. For a dependency-heavy graph, supply a hermetic fixture on both sides
   or run each revision in its independently installed environment. Built-ins
   use the shared host runtime when they do not expose a resolver. The loader
   checks emitted historical code before evaluation, including lazy function
   bodies. Use bundleable imports for dependencies. Runtime resolver access
   (including computed or optional requires, `require.resolve`, and residual
   dynamic imports) and ESM entrypoints that use top-level await or
   `import.meta` require a separate harness. Historical fixtures that need host globals such as `process` or
   `globalThis`, dynamic code evaluation, or `this` also need
   a separate harness.
2. Use `kit.matrix({ kind, valid, path, boundaryLengths, classify })` for an
   input or a single field in a plain record. Use an empty path for the whole
   argument. Supply limits and their neighbors from the actual caller or
   persistence contract. Classify every generated case with a tag and reason.
   Malformed IPC and persisted values can be production-reachable. A hand-built
   Promise subclass with no real producer is exotic-only. Use fresh scenario
   state per side, and create fresh input values when the method mutates them.
3. Wrap the real invocation with `kit.observe({ invoke, identities, maxTurns })`.
   Route fake producer events and logger methods through the supplied `emit`
   and `log` callbacks. The recorder snapshots arguments and results immediately.
   It keeps own-key order, property flags, present undefined, holes, special
   numbers, repeated object references, branded byte views, dates and collections. For opaque values such as
   a Fetch `Response` or a custom class, return or emit a plain observation of
   the public data the caller uses. For an HTTP response that may include status,
   headers, and body bytes. Observe synchronous status or event timing separately
   if reading the body adds asynchronous work. Error stacks are left out because
   bundled locations differ. Returned values and synchronous throws land in turn 0. Promise
   reactions are counted against a microtask checkpoint, starting at turn 1.
   The recorder assimilates thenables and Promise subclasses and attaches
   the intrinsic reaction to ordinary Promises. A bound exceeded before
   settlement fails the observation. For events emitted after settlement,
   set `afterSettlementTurns` to a controlled observation window. Drive I/O
   with microtask-controlled fakes for this measurement.
4. Compare `{ vector, base, head }` rows with `kit.compare(rows)`. Each
   difference carries the input and its reachability evidence. Assert
   `productionReachable === 0` and review the exotic rows under the parity
   rule. Errors use `Object.is` on the raw thrown or rejected value by default.
   When each side needs its own fake, pass a matching label with that side's
   exact injected reference in `identities`. Fresh replacements and wrappers
   fail that check even when their class and message match. Use the in-memory
   records for identity checks since JSON cannot represent an object reference.
5. Use `kit.plants({ root, scratch, paths, command, log, plants })` with a
   focused Vitest run command and arguments, without a shell. The runner adds
   its reporters and uses its Vitest worker runner to record callback execution.
   Declare regular
   files or directories to copy. Commands run in a fresh disposable copy
   from these sources. Use scratch under the worktree when the suite needs
   to resolve dependencies through an ancestor's `node_modules`.
   Each plant specifies a file, a unique source fragment, its replacement,
   and its witness case. Set `failureFile` to the test file relative to the
   copy root and `failure` to its Vitest full name, including parent suites
   separated by ` > ` when applicable. Both controls and the planted run
   must identify the same Vitest project. Give `log` a destination outside
   the copied files and directories. Each process has a 60-second deadline.
   Set `timeoutMs` to change it. The runner logs `unplanted_exit`,
   `planted_exit`, `killed_by`, and `restored_exit` in `plants.log`.
   Both controls must report the specified case executing and passing exactly
   once. Exit 0 with the case executing and passing gives a survival. Exit 1
   gives a kill when the case is the sole failure and its callback produced
   all recorded errors in one attempt, each a Vitest assertion. Setup or
   teardown failures, custom runners that provide no body evidence, missing,
   skipped or ambiguous cases, deadlines, signals, and suite, collection, or unhandled
   failures are inconclusive. Copy cleanup runs when each test process ends.

## Worked example from R3

The [executable playlist example](test/git-parity.test.ts) ports the
`parsePlaybackPlaylist` portion of
[`renderer-transcript-playback.spec.ts`](../../apps/desktop/test/renderer-transcript-playback.spec.ts).
It commits the parser captured from `f28d553c` into a temporary repository,
then compares that revision with the working-tree parser on the four original
persisted inputs. The fixture requires no other branches or Git objects. One row exercises mixed data,
deduplication and the 100-item cap. Both parsers return the same ordered list
on all four inputs.

```ts
const kit = yield* DifferentialKit
const git = yield* GitModules
const { base, head } = yield* git.loadPair({ revision: fixtureBase, entry })
const raw = '["a",null,"b"]'
const vector = InputVector.make({
  id: "persisted-null-row",
  input: raw,
  tag: "production-reachable",
  reason: "The desktop parses this persisted JSON directly."
})
const before = yield* kit.observe({ invoke: () => parser(base)(raw) })
const after = yield* kit.observe({ invoke: () => parser(head)(raw) })
expect(kit.compare([{ vector, base: before, head: after }]).productionReachable).toBe(0)
```

Here `fixtureBase` is the commit created by the test, `entry` is its source path,
and `parser` is the checked export adapter.
The comparison also tests a substituted output with the valid ID after
`null` removed. It reports one production-reachable value difference. The original storage fixture remains in the R3 suite.

Run `bun run --cwd packages/differential-kit test` for the worked example,
the I4a ordered output control, Promise and error plants, and the plant runner
controls.
