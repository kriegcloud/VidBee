# Differential kit

Use `@vidbee/differential-kit` in port tests to run the Git base and working
tree through the same scenario. The package is private and test-only.

1. Provide `gitModulesLayer({ root, scratch, paths })` and
   `differentialKitLayer` to an `it.layer` suite. Give the loader the worktree
   root and a scratch directory on disk. Include the entry, its transitive local
   sources, and the manifests and sources of any imported workspace packages
   in `paths`. These are repo-relative Git pathspecs interpreted literally.
   `loadPair({ revision, entry, headEntry? })` resolves the revision to a commit,
   batches its source blobs once per layer and resolved commit, and evaluates
   a fresh CommonJS bundle for each side on each call. The head reads the working
   tree, including uncommitted edits. A historical graph that reaches undeclared
   live workspace source fails. Supply repository-relative bundler aliases or
   esbuild fixture plugins via `options` when a test needs them. Installed
   third-party dependencies come from the current worktree. Native built-ins and
   explicitly externalized dependencies use the host's module instances.
   Use static local imports so the graph is bundled. Runtime local requires
   and ESM entrypoints with top-level await require a separate harness.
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
   It keeps own-key order, present undefined, holes, special numbers, bytes
   and collections. Error stacks are left out because bundled locations
   differ. Returned values and synchronous throws land in turn 0. Promise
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
   focused test command and arguments, without a shell. Declare regular
   files or directories to copy. Commands run in a fresh disposable copy
   from these sources. Use scratch under the worktree when the suite needs
   to resolve dependencies through an ancestor's `node_modules`.
   Each plant specifies a file, a unique source fragment, its replacement,
   and identifying text from the expected behavioral assertion failure.
   The runner logs `unplanted_exit`, `planted_exit`, `killed_by` and
   `restored_exit` in `plants.log`. A clean exit means the plant survived.
   Exit 1 with the expected assertion and passing controls qualifies as a
   kill. Other unsuccessful invocations are inconclusive. Copy cleanup
   runs when each test process ends.

## Worked example from R3

The [executable playlist example](test/git-parity.test.ts) ports the
`parsePlaybackPlaylist` portion of
[`renderer-transcript-playback.spec.ts`](../../apps/desktop/test/renderer-transcript-playback.spec.ts).
It runs the actual Git-base parser at `f28d553c` and the working-tree parser
on the four original persisted inputs. One row exercises mixed data,
deduplication and the 100-item cap. Both parsers return the same ordered list
on all four inputs.

```ts
const kit = yield* DifferentialKit
const git = yield* GitModules
const { base, head } = yield* git.loadPair({ revision: "f28d553c", entry })
const raw = '["a",null,"b"]'
const vector = {
  id: "persisted-null-row",
  input: raw,
  tag: "production-reachable",
  reason: "The desktop parses this persisted JSON directly."
} as const
const before = yield* kit.observe({ invoke: () => parser(base)(raw) })
const after = yield* kit.observe({ invoke: () => parser(head)(raw) })
expect(kit.compare([{ vector, base: before, head: after }]).productionReachable).toBe(0)
```

Here `entry` and `parser` are the test's entry path and checked export adapter.
Dropping the valid ID after `null` changes the recorded value for the
production-reachable row. The original storage fixture remains in the R3 suite.

Run `bun run --cwd packages/differential-kit test` for the worked example,
the I4a ordered output control, Promise and error plants, and the plant runner
controls.
