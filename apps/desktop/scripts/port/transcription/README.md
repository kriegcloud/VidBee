# Desktop transcription baseline

Run from the repository root with the pinned Node in PATH.

```sh
node apps/desktop/scripts/port/transcription/record-current.mjs
node apps/desktop/scripts/port/transcription/record-current.mjs --mutations
node apps/desktop/scripts/port/transcription/packaged.mjs "$TRANSCRIPTION_BASELINE_BUILD" "$TRANSCRIPTION_MODELS"
node apps/desktop/scripts/port/transcription/native.mjs "$TRANSCRIPTION_BASELINE_BUILD" "$PACKAGED_RECEIPT_DIR"
```

`TRANSCRIPTION_MODELS` is the directory containing the complete verified
`transcription/` set. The packaged command uses the stock immutable golden
runner, a throwaway profile and loopback-only networking. Its build receipt
records the executable, ASAR, extractor, model manifest and CPU runtime inventory.
Set `TRANSCRIPTION_BASELINE_BUILD` to the Linux unpacked build directory whose
executable, ASAR and extractor match `packaged.expected.json`. Set
`PACKAGED_RECEIPT_DIR` to the `.cache/asr-goldens/laneB-*` directory printed
by the packaged command. Use the same pinned Linux build for both commands.
The native replay also requires GTK, Xvfb, xdpyinfo, Chromium, xdotool and
ImageMagick's `import`. It starts a private X11 display inside the offline
launcher and saves screenshots and a DNS audit under `.cache/asr-goldens/nativeB-*`.
It compares the model and chooser observations against `native.expected.json`,
and the focused window's visible caption list, video, bilingual cue and export
preview against `native.visual.expected.json`. The visual receipt compares
rendered dimensions, colors, typography, text and video metadata. Each replay
also hides and restores each target to check the visibility test.
The public golden documents are maintained through the golden harness. A separate
packaged profile compares legacy IPC and edits, MCP export, HTTP, CLI and
extension validation against `packaged.expected.json`. Electron has delivered the
same edit event and reply in both orders on the pinned build. The source oracle
compares main-process send order independently. The packaged worker inspects
exported streams, decodes frames and checks the transcript and export dialog
through a renderer reload. The review receipt additionally freezes Opus input
and AAC output for hard export, the CLI bundle hash, and successful and missing
task CLI envelopes. The CLI makes real requests through a loopback observer
that captures method, route, body, authorization presence and reply status in
order. The packaged command rejects dropped and substituted CLI results.

## Candidate build and replay

Run in a fresh checkout of the candidate commit with the pinned Node and Bun.
Set `CANDIDATE_COMMIT` to the full commit from the build request and
`BUILD_MANIFEST` to a new path outside the checkout. The command checks the
source revision and cleanliness, then builds the desktop package and CLI.

```sh
node apps/desktop/scripts/port/transcription/build-candidate.mjs "$CANDIDATE_COMMIT" "$BUILD_MANIFEST"
node apps/desktop/scripts/port/transcription/packaged.mjs apps/desktop/dist/linux-unpacked "$TRANSCRIPTION_MODELS" --candidate "$CANDIDATE_COMMIT" "$BUILD_MANIFEST"
node apps/desktop/scripts/port/transcription/native.mjs apps/desktop/dist/linux-unpacked "$PACKAGED_RECEIPT_DIR" --candidate "$CANDIDATE_COMMIT" "$BUILD_MANIFEST"
```

Use the receipt directory printed by the candidate packaged run. Both replays
verify the desktop executable, ASAR, yt-dlp, Node runtime, FFmpeg tools, Sherpa
runtime files, CLI bundle, and the strict renderer dependency report against the build manifest. Candidate mode also requires its harness checkout to match the manifest commit. The native runner
checks the exact manifest and copied seed from the packaged receipt before
launching. The retained consumer and headed assertions use the frozen baseline
observations. The build and replay receipts record candidate provenance.

The contained source runner uses the installed decorator and actual capability
source with controlled external boundaries. Each mutation uses a fresh module
instance and an in-memory source edit. The command requires a baseline match, an
applied edit, and a differing behavioral trace. It fails if a plant survives or
if a case has no mutation. The cloud checkpoint case uses the system ffmpeg and
a synthesized 100 ms fixture in the contained worker's scratch directory.
The malformed source-cue case invokes the same installed handler with null,
explicit undefined and omitted payloads. It captures the service's synchronous
exception before the registrar handles it, then compares the logged and rejected
references, logging order and microtask turn.

The original `expected.json` and the additive recordings preserve ordered
keys, own undefined and non-JSON numbers. The original receipt pins the revision,
lockfile, installed registrar and source bytes. Additive receipts bind to
the earlier recording digests, source revision and interpreter. Recording
requires absent output files. Each additive run checks every original source
digest and reruns the earlier observations before writing.
The cloud span tree retains parent names, exits and event placement, with
consecutive equivalent process-event spans collapsed because native pipe reads
can split or coalesce.
Candidate observers must derive their own traces. Compare their JSON with
`node apps/desktop/scripts/port/transcription/compare-candidate.mjs observations.json`.

Run the selected host and model source comparisons inside the same containment
with `node apps/desktop/scripts/port/transcription/record-current.mjs --candidate-hm`.
The runner compares the actual retained Electron invoke adapters with controlled
owner dependencies, then separately exercises the acquired host and model
implementations, including native automatic completion and model fill. It reports
matches per family and lists frozen cases outside the run. It also checks that changes to the selected detail projection, compact status order,
publication order, model-fill admission and tier write order change the corresponding frozen observations. The
command reads the immutable recordings and emits no replacement traces.


Run the complete selected source replay with the pinned Node version:

```sh
node apps/desktop/scripts/port/transcription/record-current.mjs --candidate
node apps/desktop/scripts/port/transcription/record-current.mjs --mutations
```

The first command requires every frozen case exactly once and checks mutations against the selected implementations. The second checks the original 98 discriminators. Both use isolated source fixtures.
