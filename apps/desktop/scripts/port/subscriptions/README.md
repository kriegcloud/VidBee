# Desktop subscription characterization

This lane changes observers only. The baseline is the complete phase 9.0 build
at `01458e78ec4b5f9b1e20f8b7b8962549d458d9dd`, before phase 9.2 implementation.
`provenance.json` binds application/package sources and the observed fixture;
`build.expected.json` binds the entire independently built Linux package.
These are recording provenance, not restrictions on future candidate bytes.

Run under pinned Node 22.23.4, from the checkout root:

```sh
bun run test:subscriptions
bun run test:subscriptions:mutations
bun run test:subscriptions:packaged
```

The source runner requires Bubblewrap and uses the foundation empty-root
allow-list: read-only checkout/runtimes/system tools, private PID/network/IPC/UTS,
private proc/dev/tmp, and one disposable disk-backed writable directory. There
is no uncontained fallback. No owner HOME, sockets, profile, process or app is
used. The fixture clock, entropy, paths and host responses are explicit.
`retained` encodes ordered object entries, undefined, null, NaN, negative zero and
bigint. No key sorting or general undefined stripping is allowed.

Expected observations are produced by running unchanged source, not copied from
the design. Recording prints to stdout and never overwrites a fixture. Only an
explicit `--record` against the digest-bound original source is admitted. A
candidate runs the same observer inputs against immutable expected documents.
A future refactor may need a source adapter update; it never authorizes changing
expected behavior. `--probe <name>` runs one group for diagnosis.

| Observer | Evidence |
| --- | --- |
| invoke | All seven methods through installed decorator registration, arguments, original errors, logs, complete Promise-turn clock |
| create-update | Field substitutions, truthiness/defaults, duplicate reconstruction, undefined/null/NaN, missing-prefix handling, populated projector key order and links |
| admission | Actual host settings before held hydration, settings failure, mkdir warning/continue, task priority/group and profile branch |
| refresh | All falsy IDs, profile/feed split, held work, detached failure, disabled-create refresh |
| publication | Actual entrypoint bridge and active-recipient send body, inverted reads, failed reads, no recipient, failed send; real core feed/profile notification order |
| remove-lifecycle | Linked lookup failure, terminal/active statuses, encounter order, 200-item cursor pages, held cancellation, concurrent starts and stop |
| renderer | Real Jotai atoms/store: reverse completion, error/event/poll recovery, serialized/key-order equality, update-before-ack, no eager create/remove |
| renderer-startup | Actual AppLayout/page subscription effects, independent reads, 5000 ms poll overlap, event acceptance and cleanup |
| renderer-cache | Actual SubscriptionItems body, visible-window requests, shared pending/completed cache, null/failure retention, cleanup and live data |
| dialogs | Actual desktop wrapper at the two caller contexts; picker success/cancel/error, docs and actual profile hook matching/subset |
| surface | Whole HTTP module/private handler with real readable request streams; scalars/null/coercions, parser and operation error envelopes |
| profile | Actual profile fetch/enqueue helper branches with injected existing hosts, error severity, partial items, highlight versions, abort omission, metadata/group/cap |
| task-input | Actual task builder, settings snapshot, ordered tags, subtitle/preference/path/creation matrices |
| drizzle | Real supplied Drizzle + SQLite immediate-result versus reread and raw columns |
| mcp | Actual agent management and nine actual tool definitions/strict validation, probe/defaults/path approval/envelopes |
| consumer | Actual CLI RSS dispatch and zero client calls; extension source census for direct subscription routes |
| edge-process | Six existing pinned-Node real-provider fixtures: method ledger, referenced timers, discarded rejection, request/body cancellation and finalizer precedence |

Tests use actual complete modules except the explicit entrypoint publication and
startup adapters, which extract actual source statements to avoid booting unrelated
capabilities. The source component host is a controlled hook scheduler, not a
React DOM renderer. Dialog caller labels exercise the shared wrapper twice; they
do not prove the actual two composed DOM mounts. Profile network/process/queue
owners are injected. Core/store cases use existing synthetic package fixtures.

Mutations are in-memory source transforms. Every transform must match, alter
observed behavior and be followed by a pristine positive control. Application
source and built archives are never edited. The receipt identifies each killed
mutation; an absent mutation proof is not implied by another passing case.

The packaged runner stages observer/fixture inputs on disk under `.cache/goldens`,
then enters the same empty-root boundary. A private `/tmp/checkout` bind alias
avoids the existing vendored filename-trimming defect on long dotted paths; it
contains no host `/tmp` copy. It runs all 18 unchanged subscription goldens
(including physical-profile restart), plus `packaged-observe.mjs`: seven actual
legacy invokes, a new completed RSS response after disabled creation, populated
null-directory update, missing update, deduped refresh, queue no-op and removal.
The worker rejects missing or host namespace metadata before creating its fixture server or connecting CDP. The runner deletes its staged observer checkout inside containment after each run, retaining raw run evidence without polluting root test discovery. The parent verifies the complete build before and after, and never follows a
candidate-controlled scratch path on the host. Raw evidence stays in scratch.

This is Linux local proof. Physical dialogs/clipboard/window manager, other
platforms, authenticated profile mapping and live extraction remain unavailable.
New RPC/stream/token/cut/registration recovery and broad-result validation are
candidate implementation gates: they do not exist in this current build.
The lane handoff maps incomplete behavioral branches separately; this README
must not be read as acceptance of every section-12 obligation.
