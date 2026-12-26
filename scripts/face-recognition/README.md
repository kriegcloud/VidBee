# Local desktop face worker

Run `bun run setup:faces` from the repository root before development or an unpacked Linux build. The Linux release script runs this step automatically. It requires Bun and uv. Setup stages a private copy of uv-managed CPython, OpenCV and NumPy with versions pinned in the root package manifest. Staged assets are ignored by Git. Linux is the validation target. Other platforms need an equivalent Python environment and separate packaging validation.

Setup verifies the published Git LFS SHA-256 for each model at [OpenCV Zoo revision 48b10fa](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models). Set `VIDBEE_FACE_MODELS` to an existing directory containing both files to stage a local copy. The worker uses local files only. `VIDBEE_FACE_PYTHON` overrides its interpreter for isolated testing.

| Model | File | Upstream terms |
| --- | --- | --- |
| YuNet | face_detection_yunet_2023mar.onnx | [MIT](licenses/face_detection_yunet.txt) |
| SFace | face_recognition_sface_2021dec.onnx | [Apache 2.0](licenses/face_recognition_sface.txt) |

The worker sends one JSON record per detection over a private pipe. Never log stdout or save records with test reports. Coordinates are relative to the displayed frame. Scores measure detection confidence. The host compares normalized embeddings separately. No face match establishes an appearance without review.

## Verification

Run `uv run --no-project --with opencv-python-headless --with onnx python -B -m unittest discover -s scripts/face-recognition/tests` for synthetic detector and video fixtures. Run `bunx --bun vitest run apps/desktop/test/parties/PartyFaces.spec.mjs apps/desktop/test/parties/PartyFacesScreen.spec.mjs` for disposable database and renderer tests.

For a real local smoke test, set `VIDBEE_FACE_TEST_PHOTO` to an absolute path to a permitted single-face image and repeat the Vitest command after setup. The test checks the worker protocol and persistence. A single sample cannot establish accuracy. Evaluate matches with independent labeled files before choosing thresholds.

The face index has dedicated tables in the Parties database. Disabling preserves them. Managed library backups omit the index and restore with recognition off to prevent a restore from bringing back deleted face data. File-level judgments remain part of the library.

## Packaged Linux verification

Run the [isolated Parties harness](../desktop-foundation/README.md#parties-desktop-checks) with the regular build, scratch, manifest and SHA-256 arguments. Add `--faces` for a 12-second video or `--faces-long` for a one-hour video. Both use the original drawing from `tests/drawn.png` and locally encoded VP9 video. The longer fixture includes an extra visit around the midpoint.

The harness starts the owned package three times on one disposable profile. It checks video seeks, naming, approval, confirmation, correction, disabling, cancelled and confirmed deletion, and persistence of the file judgments. After verifying deletion, it builds a fresh index, chooses a reference from a new person's page, confirms a suggested video and runs a deep scan. A passing run leaves a `passed.json` receipt in the private evidence directory. The fixture measures navigation and state transitions. Use a separate permitted evaluation set to measure identity accuracy.

The desktop-only RPCs `Parties.Faces` and `Parties.FaceMedia` are intentionally outside the agent tool registry. The parity test inventories them separately and still checks every agent-facing method.

### Repeating the measurements

For fixed-shot sampling, point the bundled interpreter at the packaged worker and model directory from the repository root.

```sh
B=apps/desktop/dist/linux-unpacked/resources/face-recognition
"$B/runtime/bin/python" -IB scripts/face-recognition/tests/fixed_shot.py "$B"
```

The clip contains three visits, one of them only a second long. The test checks the scene-change distance, compares each detected face to the reference and reports missed visits and matches on empty samples separately.

For an optional private photo evaluation, set `VIDBEE_FACE_EVALUATION` to a local JSON file and run the Parties face test above. Use `people` as an array of arrays of absolute image paths. Each inner array starts with one reference, followed by independent single-face probes for the same person. Provide at least three matching probes for the first person to exercise bulk review and curation. Use `pairs` for two-face lookalike photos and `expectedCorrect` for the expected number of correct probe suggestions. Keep this input, photos and all derived records outside the checkout.

Use `--faces-load` with the packaged Parties harness for a two-page inventory, muted playback, process priority and renderer measurements on Linux. For the additional transcription phase, set `VIDBEE_FACE_ASR_FIXTURE` to a disposable directory containing the six installed minimal Whisper, VAD, segmentation and speaker files in their catalog layout plus a generated `speech.wav`. The harness copies only those files, repeats the speech for five minutes, verifies the isolated app uses local transcription and cancels the fixture job after sampling. Never supply a live profile.
