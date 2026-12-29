---
type: Research
title: How it fits into VidBeep
description: What the code already has, how the sound would flow, and two faults found in the dubbing feature.
---

# How it fits into VidBeep

Read at `5080d4e7d`.

## Already there

| Need | Existing code |
| --- | --- |
| Run the voice model | `sherpa-onnx-node` 2.0.1 is [installed](../../../package.json) and has the classes for DPDFNet. Our [type shim](../../../packages/transcription/src/sherpa-onnx-node.d.ts) and the [Sherpa service](../../../packages/transcription/src/Sherpa.service.ts) do not name them yet |
| Fetch a model on first use, with a checksum | [Model catalog](../../../packages/transcription/src/model-catalog.ts), whose [entries](../../../packages/transcription/src/Model.model.ts) can hold a `sha256` |
| Run it outside the window | Worker entries in the [build](../../../apps/desktop/electron.vite.config.ts), such as [the speech worker](../../../apps/desktop/src/main/lib/local-speech-worker.ts) |
| Save a changed copy | [Subtitle export](../../../apps/desktop/src/main/lib/legacy/export-video-subtitles.ts) has the save dialog, progress, cancel and the refusal to overwrite the source |
| Split voice and background, then mix again | [Dubbing](../../../apps/desktop/src/main/lib/video-dubbing.ts) does it with Spleeter in pieces of 60 s |
| Keep results | The [cache of converted copies](../../../apps/desktop/src/main/lib/playable-media.ts) |
| Remember a choice | `PlayerSettings` in the [player](../../../apps/desktop/src/renderer/src/pages/videos/VideoPlayerView.tsx) |

New are the path of the sound through the window (the app uses no Web Audio today), the control in the player, and for step 3 an ONNX runtime, because sherpa-onnx cannot run MRX.

## Sound while a video plays

```mermaid
flowchart LR
  V["video element"] --> W["AudioWorklet<br/>pieces of 10 ms"]
  W -- MessagePort --> P["own utilityProcess<br/>DPDFNet2"]
  P -- cleaned sound --> W
  W -- "cleaned + delayed original,<br/>by strength" --> S["speakers"]
  V -. "off: straight through, no delay" .-> S
```

- **An own process.** A transcription call blocks its worker for seconds.
- **Off costs nothing.** The path is built at the first use. Until then playback stays as it is today. After that, off connects the video straight to the speakers.
- **A jump resets the model** and drops waiting sound. A repeat of the video also reports a jump and must not reset, or each round has a gap of about 60 ms.
- **When the worker dies or falls behind,** the original sound returns and a note says so.
- **Stereo.** Clean the middle once, then add the delayed left and right by strength.
- **Sound reaches Web Audio only because the window has `webSecurity: false`.** The page and the video have different origins, and with the setting on, the [standard](https://webaudio.github.io/web-audio-api/#MediaElementAudioSourceOptions-security) asks for silence. A test has to check that the output is not silent.
- **Surround sound** often has the voices in the centre channel. Raising that channel is a free first step for films.
- The worklet must be a file of the app, because the [content policy](../../../apps/desktop/src/main/lib/renderer-csp.ts) refuses scripts from a blob.

The same streaming call can write a cleaned copy. It needs little memory for long videos, and cutting off the first 40 ms removes the delay.

## Three sliders while a video plays

[Sakina](01-audio-eraser-and-equivalents.md#open-projects-to-read) shows the way, and a local file makes it easier. The worker reads the sound track from the playhead on, splits it in pieces of about 10 s and keeps the parts. The window plays the parts in step with the picture, so there is no delay. MRX takes about a third of the playing time here. Its [ONNX publisher](https://github.com/audiojs/neural/blob/main/packages/neural-separate/README.md) reports 1.3 GB of memory with 10 s pieces.

The runtime for MRX is `onnxruntime-node`. Three things to settle before step 3:

- Version 1.31.1 adds 71 MB for both Linux types, 87 MB on a Mac and 137 MB for both Windows types. Fetch it with the model instead of shipping it, as dubbing does with its separator.
- It has no build for Intel Macs, which VidBeep supports. [Microsoft ended them with 1.24.1](https://github.com/microsoft/onnxruntime/releases/tag/v1.24.1). Use the slower browser runtime there, or leave the mixer out.
- Never load it in the same process as sherpa-onnx. Each brings its own `onnxruntime.dll`, and Windows may take the wrong one. This is an inference from [how Windows finds libraries](https://learn.microsoft.com/en-us/windows/win32/dlls/dynamic-link-library-search-order).

## Faults found in dubbing

There were four. The [repair](https://github.com/kriegcloud/VidBee/pull/123) of 28 December is on main. The first two led to it, and the other two were found during it.

1. **Dubbing with the original background cannot fetch its separator.** That is the default. The code asks for `sherpa-onnx-v2.0.1-…`, but [the checksums](../../../apps/desktop/src/main/lib/local-speech-archives.ts) were those of 1.13.8. All six systems were affected, and the download stopped with “Unknown local speech archive”. It dated from the update of 18 November.
2. **The separator clicks at both ends of every piece.** The first and last few samples jump to full level, in 1.13.8 and in 2.0.1. Dubbing joined pieces of 60 s, so it clicked every minute.
3. **It returns less than it got,** up to 1,023 samples. The background moved about 23 ms earlier with every minute of video.
4. **It stops on less than 0.1 s of sound.** Lengths just over a whole minute failed at the last piece.

Each piece now has a second of extra sound on both sides, cut away to the exact sample. A clip of 130 s went from 108 samples at full level to none, and from 2,696 missing samples to none. A whole dubbing run in the app was not tried.

Spleeter is also the weakest of the models measured. Without its clicks it left the background at 6.3 to 10.6 dB. The original minus the voice of DPDFNet2 gives 10.9 to 15.4 dB, with a smaller model and without an extra program.
