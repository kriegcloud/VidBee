# Desktop transcription baseline

Run from the repository root with the pinned Node in PATH.

```sh
node apps/desktop/scripts/port/transcription/record-current.mjs
node apps/desktop/scripts/port/transcription/record-current.mjs --mutations
node apps/desktop/scripts/port/transcription/packaged.mjs apps/desktop/dist/linux-unpacked "$TRANSCRIPTION_MODELS"
```

`TRANSCRIPTION_MODELS` is the directory containing the complete verified
`transcription/` set. The packaged command uses the stock immutable golden
runner, a throwaway profile and loopback-only networking. Its build receipt
records the executable, ASAR, extractor, model manifest and CPU runtime inventory.
The public golden documents are maintained through the golden harness. A separate
packaged profile compares legacy IPC and edits, MCP export, HTTP, CLI and
extension validation against `packaged.expected.json`. Electron has delivered the
same edit event and reply in both orders on the pinned build. The source oracle
compares main-process send order independently. The packaged worker inspects
exported streams, decodes frames and checks the transcript and export dialog
through a renderer reload.

The contained source runner uses the installed decorator and actual capability
source with controlled external boundaries. Each mutation uses a fresh module
instance and an in-memory source edit. The command requires a baseline match, an
applied edit, and a differing behavioral trace. It fails if a plant survives or
if a case has no mutation. The cloud checkpoint case uses the system ffmpeg and
a synthesized 100 ms fixture in the contained worker's scratch directory.

The original `expected.json` and the supplemental recording preserve ordered
keys, own undefined and non-JSON numbers. The original receipt pins the revision,
lockfile, installed registrar and source bytes. The supplemental receipt binds to
that recording and the same revision and interpreter. Creating either recording
requires absent output files. Creating the supplement additionally checks every
original source digest and reruns the original observations before writing.
The cloud span tree retains parent names, exits and event placement, with
consecutive equivalent process-event spans collapsed because native pipe reads
can split or coalesce.
Candidate observers must derive their own traces. Compare their JSON with
`node apps/desktop/scripts/port/transcription/compare-candidate.mjs observations.json`.
