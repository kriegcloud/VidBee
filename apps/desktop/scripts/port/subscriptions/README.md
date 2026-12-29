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
| publication | Actual entrypoint bridge and active-recipient send body, changes during a read, failed reads, no recipient, failed send; real core feed/profile notification order |
| remove-lifecycle | Linked lookup failure, terminal/active statuses, encounter order, 200-item cursor pages, held cancellation, concurrent starts and stop |
| renderer | Real Jotai atoms/store: reverse completion, error/event/poll recovery, serialized/key-order equality, update-before-ack, no eager create/remove |
| renderer-startup | Actual AppLayout/page subscription effects, independent reads, 5000 ms poll overlap, hidden window, event acceptance and cleanup |
| renderer-cache | Actual SubscriptionItems body, visible-window requests, shared pending/completed cache, null/failure retention, cleanup and live data |
| dialogs | Actual desktop wrapper at the two caller contexts; picker success/cancel/error, docs and actual profile hook matching/subset |
| surface | Whole HTTP module/private handler with real readable request streams; scalars/null/coercions, parser and operation error envelopes |
| profile | Actual profile fetch/enqueue helper branches with injected existing hosts, error severity, partial items, highlight versions, abort omission, metadata/group/cap |
| task-input | Actual task builder, settings snapshot, ordered tags, subtitle/preference/path/creation matrices |
| drizzle | Real supplied Drizzle + SQLite immediate-result versus reread and raw columns |
| mcp | Actual agent management and nine actual tool definitions/strict validation, probe/defaults/path approval/envelopes |
| consumer | Actual CLI RSS dispatch and zero client calls; extension source census for direct subscription routes |
| edge-process | Six existing pinned-Node real-provider fixtures: method ledger, referenced timers, discarded rejection, request/body cancellation and finalizer precedence |

The original controlled-hook and extracted-effect observers stay frozen. The
continuation adds real React DOM, Jotai Provider and StrictMode execution of the
actual AppLayout, page, history component, desktop wrapper, profile hook and
shared form. UI primitives and unrelated capability owners are controlled hosts;
subscription algorithms and hooks execute unchanged. `dialog-parents` executes
the actual Subscriptions and DownloadDialog parent functions. `grid` executes the
actual shared grid and installed TanStack virtualizer with controlled resize and
geometry primitives. The packaged run additionally uses the actual compiled
widgets and native Linux chooser.

Phase 9.1 makes `AppLayout` mount its outlet after selecting and publishing a
visible document binding. The React observer supplies the download binding and
remote-image provider as fixture dependencies. The checkout's layout still runs
the asynchronous selection and mounts the real subscription page. The frozen
trace covers subscription startup and behavior once the layout mounts. Binding
latency, Watch routing and selected subscription RPC behavior require separate
composition evidence at cutover.

With the phase 9.2 renderer cutover, the candidate probes execute the current
page, both dialog parents, the visible capability provider, and the strict
subscription session and projection. Command fixtures deliver tagged Completion
exits. The production binding spec separately drives the authenticated transport,
real registration tokens and completion cuts.

The original frozen artifacts still describe the compatibility path. Commit
`e312115c` runs that comparison and both original audit rounds. The selected
comparison derives an exact expected trace from those digest-checked artifacts
with these changes:

- The layout's List and the page's List both wait for the document's Changes
  registration. An ordinary mount and a true remount each start two Lists and
  install the 5000 ms poll. Development StrictMode repeats both effects, yielding
  four Lists per mount with the subscription page present, as in the frozen
  development trace. The React probe counts the two layout setups separately
  and checks the four fresh Lists on a true same-document remount. The selected
  trace requires zero legacy
  subscription listeners, records registration and snapshot cuts, and requires
  the separate document teardown to release the stream and projection.
- The typed form commands construct payloads in schema order. The comparison
  requires the exact selected order and carries forward every frozen field
  value, own undefined, log, toast and dialog state. In particular, the page
  case must send the retained quality/container values and close after success.
- The List, invocation and subscription cleanup plants target the selected
  implementations. The original audit N02 removed the wrong legacy listener.
  The selected N02 omits the Changes scope close and must lose the observed
  stream release. Restored positive controls run after each plant.
- The edit-URL plant now forwards an extra schema-recognized title derived from
  the resolved profile owner. An unknown profile-owner field would be discarded
  by the typed Update constructor. The settings, list equality, normalization
  and patch plants follow the current source bodies.
- The MCP tools changed after the recording. `create_subscription` and
  `update_subscription` take `categories` and `checkIntervalMs`.
  `list_subscription_items` returns `nextOffset`, which takes one more Promise
  turn, and reads all subscriptions when no `subscriptionId` is given, so the
  error of that call is gone from `native-errors` too. The comparison names the
  texts, schemas, rows, turns and the error that differ and keeps every other MCP
  observation frozen.
- The entry point reads one list at a time. Changes during a read share the next
  one, so the newest list arrives last. The recorded trace had two reads in flight
  and could send the older list last.
- The page skips its poll while the window is hidden and loads when the window
  shows again. The startup trace names the `visibilitychange` listener, its removal
  and a hidden poll without a load.
- A scheduled check marks its Instagram items as `automatic`, so a download that
  keeps failing gets no new attempts from it. The `profile` comparison adds that
  field; a check that a person starts passes the recorded fields.

| Additional observer | Evidence |
| --- | --- |
| scheduler | Actual native/legacy graph: forced passes, per-ID re-entry/sharing, scheduler running/pending/stop, leadership, due rules and dedupe |
| persistence | Complete supplied-Drizzle scenario, errors, list/profile limits, logger/preparation/re-entry, transaction and rollback corpus |
| kernel-lifecycle | Held feed/profile checks through stop/removal, controller cleanup, link batches through stop and concurrent manual admissions |
| errors | Native missing/category/host/duplicate texts, original driver identities and fetch/mark/log/final-write exits |
| contract-input / kernel-input | Every projector optional scalar/presence field and native patch interpretation, including undefined interval and retained preferences |
| download-publication | Actual download event wiring and keyed coalescer: latest progress, appended logs, rates, clear and terminal flush order |
| mcp-boundary | Actual MCP server envelopes, resources, all nine tool callback results, sanitization, truncation and fallback errors |
| edge-expanded | Real Node children: referenced handles, discarded rejection identity, entropy/date calls and feed request/body/pre-abort/timeout settlement |
| contract-codec | Populated IR1 projection, real SQL immediate versus reread, broad type-side identity and encoded-side negative, all authored undefined fields, dense arrays, retained numbers, all eight declared RPCs through selected JSON codecs |
| renderer-react | Actual AppLayout/page independent startup, failure/event/poll recovery, reverse completion, caller-specific acknowledgement/failure, pending teardown, StrictMode and remount |
| renderer-react-cache | Actual history component success/null/error retention, window cleanup, remount, live precedence, queue/open/copy outcomes and toasts |
| shared-form / form-races | Actual shared form defaults, retained preferences, 500ms detection/save sharing, duplicate save guard, rejected detection retry, close/reopen and stale detection |
| dialog-parents | Both actual parents, picker outcomes/docs, duplicate recognition, successful dismissal, edit/reopen, URL field subset and detached post-save refresh |
| grid | Responsive geometry, visible ranges, row content, resize cleanup and remount with actual virtualizer |
| availability | Executable mounted-RPC/export/path inventory; proposed owner entrypoint and disposal are absent |
| surface-body | Actual HTTP readable streams: empty, chunked, malformed, null/scalar, byte limit and stream failure boundaries |

`coverage.json` maps every named section-12 observation and implementation gate,
including IR1/IR2, to recordings, mutation IDs or an explicit current-build
absence and its prerequisite. Supplied persistence expectations are split by
scenario and limit field to retain readable fixtures below the existing file-size
limit. The worker reconstructs the identical retained graph; no observations are
normalized by that split. Availability, mount and export inventories are immutable
baseline evidence and are reported for the candidate, but are informational rather
than parity requirements: adding the proposed services and RPC mounts must be
permitted. Every consumer value, error, side effect, codec path and ordering
observation remains in the comparison.

Mutations are in-memory source transforms. Every transform must match, alter
observed behavior and be followed by a pristine positive control. Application
source and built archives are never edited. The receipt identifies each killed
mutation; an absent mutation proof is not implied by another passing case.

The packaged runner stages observer/fixture inputs on disk under `.cache/goldens`,
then enters the same empty-root boundary. A private `/tmp/checkout` bind alias
avoids the existing vendored filename-trimming defect on long dotted paths.
Only the disposable launcher selects X11 over its owned Xvfb, enabling actual
native chooser cancellation and clipboard observation. The archive and application
source remain read-only. The synthetic profile hostname maps to refused private
loopback, and the existing DNS audit is unchanged.

It compares all 18 existing subscription goldens, including physical-profile
restart, the original exact seven-invoke/notification fixture, and the expanded
fixture: completed new feed/all responses, retained edits/reopen, enabled toggles,
both real dialog mounts, native directory cancellation in each, real X11 clipboard,
compiled link/documentation calls through a PID-verified owned-main shell primitive,
actual attached history statuses,
offline profile failure and held refresh during removal and renderer reload.
Successful refresh claims require both a new completed fixture response and
persisted policy results. The same-ID manual-feed scenario waits out the actual
30-second dedupe window. No up-to-date row alone is counted as a new fetch.

The worker rejects missing or host namespace metadata before opening its server
or CDP. The runner deletes its staged checkout inside containment after every run,
retaining raw evidence without contaminating root test discovery. Parent build
manifest checks cover every selected build entry before and after execution.

The current census contains eight subscription declarations, but the actual
DesktopRpcs mount contains zero subscription procedures. New subscription token,
cut, registration/replacement/terminal behavior, the proposed one-owner binding
and disposal, candidate strict closure, phase-10 replacement and new transport
coexistence are therefore unavailable on this build. The inventory lists exactly
what must exist before each can be exercised. Existing foundation generic tests
are not relabelled as subscription integration proof.

This is Linux local source/package proof. The private X11 chooser and clipboard
are tested; the owner's physical desktop, other operating systems, successful
authenticated profile extraction, external browser UI and physical notifications
require separate authorized environments. See `coverage.json` and the lane handoff
for precise evidence and prerequisites.

The owned-main inspector replaces only `shell.openExternal` during the expanded
fixture and restores it before app teardown. This records actual compiled
renderer/IPC/main dispatch arguments and multiplicity without claiming a physical
browser launch. Two real-browser attempts are retained as unavailable-environment
evidence. Every mutation receipt names changed case indexes/labels and the first
changed paths; these are diagnostics over the complete ordered comparison, not
a reduced acceptance predicate.


FIX1 audit supplement adds six immutable observer groups: `access-prefix`,
`native-errors`, `selection-order`, `diagnostics`, `package-integrity`, and `access-completion`.
All original recorded values remain unchanged. The native error supplement
inspects errors before serialization (nine digest-checked parts reconstruct its
exact retained observation): constructor and each prototype, own keys
and descriptors, message, cause, and original-object identity. Stack text is
location-dependent and is omitted; its key/descriptor remain recorded. Native
feed-provider errors are also inspected inside their real Node child process.
Accessor probes record immediate prefixes and exact Promise settlement turns
around the actual profile helpers, plus ordered property reads and throwing or
reentrant accessors. Native operation diagnostics use the installed Effect
logger/tracer with real legacy/core implementations, including event and selected
RSS-parser span starts/ends, success/failure and multiplicity. Alternate named
native SQL/timer layers are not selected by the current compatibility owner;
their diagnostics require selected-composition proof at cutover.

Packaged fixture recording is frozen: `--record-expanded` and all unknown flags
now fail closed. Ordinary runs accept only an optional explicit `--build PATH`,
clear inherited recording variables, and always compare both packaged fixtures.
Both fixture hashes and the original recording-manifest hash are verified before
execution and again at consumption. Their files and provenance receive individual
read-only mounts, asserted by the contained consumers before opening fixture
servers or CDP. A candidate build may differ from the recording build; its own
complete manifest is still checked before and after execution. Missing package
inputs or failed/terminated containment are failures, never skipped comparisons.
The supplemental integrity probe deliberately submits wrong observations under
inherited values, corrupt/missing fixtures/manifests, malformed arguments, and
missing/writable mount descriptions. Existing direct namespace-admission negatives
remain separate from successful packaged execution.

The added `access-completion` group uses a fresh fixture per enqueue/fetch call,
records both plain and reentrant getter paths, and copies immediate and completed
traces before any subsequent operation. It supplements the earlier shared-trace
recording while preserving every value of that recording.


FIX2 closes the second independent audit with four additional frozen groups:
`audit2-mcp` (all real tools, method-specific valid inputs, failures and cancellation
precedence), `audit2-task` (accessors, raw falsy type/default selection and thumbnail
ownership), `audit2-renderer` (real Jotai create-call settlement clocks), and
`audit2-edges` (reentrant coalescer publication, cancellation bridge lifecycle,
manual/scheduled spans and native HTTP error prototypes/causes). The second MCP
loader now delivers source transforms; its historical inputs/results are unchanged.

Run the complete permanent two-round audit replay in mandatory containment:

```sh
bun run test:subscriptions:audit-mutations
```

It replays 44 controls: first-round application `audit-r1-A01`–`A22`, integrity
`audit-r1-P01`–`P06`, and second-round `audit-r2-N01`–`N16`. The first-round aliases
retain their original mutation IDs in `originalId`; the exact mapping lives in
`audit-mutations.mjs`. The full mutation suite retains all earlier IDs and adds
all second-round defects (169 total). Each replay records round/id, source
application, changed cases/paths, the exact frozen-comparison AssertionError and
a pristine rerun. Setup failures never count. Existing recorded values are never
regenerated; candidate source/build bytes may change during comparison.

The historical MCP matrix retains its schema-rejected `720p` update attempts.
Three appended `valid-update` cases record a schema-valid update through success,
host failure and pre-abort. A final observed coverage row contains all nine tools
with an actual successful host invocation. The original 81 rows remain identical.
