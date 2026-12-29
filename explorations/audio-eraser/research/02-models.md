---
type: Research
title: Which open models can do it
description: Models for cleaning a voice and for splitting voice, music and effects, with their licences, sizes and limits.
---

# Which open models can do it

Checked on 2026-12-28 against licence files, model cards and papers. “Measured” means [measured here](03-measurements.md).

## Keep the voice, drop the rest

| Model | Licence (code, weights) | Size, rate | Verdict |
| --- | --- | --- | --- |
| [**DPDFNet2 48 kHz**](https://huggingface.co/Ceva-IP/DPDFNet) | Apache-2.0, Apache-2.0 | 10.6 MB, 48 kHz | **Use.** Best of the light ones measured, runs in the addon VidBeep already ships |
| DPDFNet8 48 kHz | the same | 14.9 MB, 48 kHz | Slightly better in noise, 2 to 3 times the work. For saving a copy at most |
| [DeepFilterNet3](https://github.com/Rikorose/DeepFilterNet) | MIT or Apache-2.0, both | 8 MB, 48 kHz | Good second choice. Scored 2 to 8 dB lower here, but [ahead](https://github.com/workadventure/noise-suppression/blob/main/docs/experiments/fullband-denoisers/results.md) on 50 pairs of a common test set |
| [GigaEdge Enhance](https://huggingface.co/ai-sage/GigaEdge-Enhance) | MIT, MIT | 9 to 11 MB, 48 kHz | Lower delay, and [its own authors](https://arxiv.org/abs/2611.13243) rank DPDFNet2 above it |
| [RNNoise](https://github.com/xiph/rnnoise) | BSD-3-Clause, weights not named | small, 48 kHz | Clearly weaker. Also the `arnndn` filter of our ffmpeg |
| [GTCRN](https://github.com/Xiaobin-Rong/gtcrn), [UL-UNAS](https://github.com/Xiaobin-Rong/ul-unas) | MIT | tiny, 16 kHz | Loses everything above 8 kHz |
| [Inworld Voice Isolator](https://huggingface.co/inworld/voice-isolator) | Apache-2.0, Apache-2.0 | 233 MB, 48 kHz | Also removes other voices. PyTorch only |
| [FastEnhancer](https://github.com/aask1357/fastenhancer) | MIT, **weights not licensed for this** | small, 48 kHz | Do not ship |

These models remove most music with the noise. No open live model was found that keeps voice **and** music.

## Split voice, music and effects

| Model | Licence (code, weights) | Size | Verdict |
| --- | --- | --- | --- |
| [**MRX**](https://github.com/merlresearch/cocktail-fork-separation), as [ONNX](https://huggingface.co/audiojs/mrx) | MIT, MIT | 31 MB | **Use first.** About three times faster than playback, fair quality |
| [Bandit v2](https://github.com/kwatcharasupat/bandit-v2) | Apache-2.0, **CC BY-SA 4.0** | 81 MB [voice](https://huggingface.co/rostrumstudios/bandit-v2), 93 MB [music](https://huggingface.co/Deno2026/bandit-v2-music-onnx) | Best measured. Heavier, no ready effects part, and the licence asks for attribution and the same terms for changed weights |
| [TIGER-DnR](https://huggingface.co/JusperLee/TIGER-DnR) | MIT, Apache-2.0 | 17 MB | Good, but measured 6 times slower than playback on 12 threads. Reports for a graphics card range from 3 times slower to 1.4 times faster |
| [DBS-TIGER-DnR](https://huggingface.co/JusperLee/DBS-TIGER-DnR) | Apache-2.0 | 4 MB | New in October 2026. No ONNX, no published speed. Watch it |
| BandIt Plus | [weights CC BY-NC 4.0](https://zenodo.org/records/10160698) | 149 MB | Non-commercial. The MIT label in another repository does not change that |
| [Spleeter](https://k2-fsa.github.io/sherpa/onnx/source-separation/models.html), HTDemucs, SCNet, RoFormers | mixed | 20 MB to 0.9 GB | Made for songs: voice against the band. Spleeter is what dubbing uses today, see [the fit](04-fit-in-vidbeep.md) |

- MRX and TIGER were trained on clips of which some have non-commercial licences, about 11% of [one source](https://zenodo.org/records/4060432). The licence of the weights does not settle that question. Bandit v2 has cleaner sources and the share-alike licence.
- MRX [takes singing and recitation for music](https://github.com/hachemi-abdeldjalil/sakina), so the voice slider will not hold a song’s singer.
- Expect some voice in the other two sliders. They make a part louder or quieter. They do not give clean single tracks.

## Separate wind, crowd and nature

No open model gives Samsung’s six sliders in one pass.

- **Crowd.** [UVR Crowd HQ](https://github.com/k2-fsa/sherpa-onnx/releases/tag/source-separation-models) (59 MB) is packaged for sherpa-onnx. Its author gave no written licence for the weights.
- **Any sound by its name.** [AudioSep](https://huggingface.co/spaces/Audio-AGI/AudioSep) (MIT) and its [2026 retraining](https://arxiv.org/html/2601.22599) (Apache-2.0) take a word such as “wind”. One run per sound, about twice as slow as playback on a 32-core server, and weak with many sounds at once.
- **SAM Audio** from Meta is the closest to the phone’s editor. The [licence](https://raw.githubusercontent.com/facebookresearch/sam-audio/main/LICENSE) has no ban on commercial use, but its own terms travel with every copy. It needs a strong graphics card: [2.4 GB and 6.8 GB of video memory](https://huggingface.co/audio-cpp/SAM-Audio-GGUF) for the small one. That is something for a workstation, not for every user.
- **Wind alone.** Nothing usable was found.
- **Which sliders to show.** [CED-tiny](https://github.com/k2-fsa/sherpa-onnx/releases/tag/audio-tagging-models) (Apache-2.0, 28 MB) names the sounds in a clip through the addon VidBeep already has.

## Rebuilding a voice instead of filtering

[SGMSE](https://github.com/sp-uhh/sgmse), [resemble-enhance](https://github.com/resemble-ai/resemble-enhance) and [MossFormer2](https://huggingface.co/alibabasglab/MossFormer2_SE_48K) can make a bad recording sound like a studio. Leave them out. The generative ones can [invent words](https://arxiv.org/abs/2507.11306) in loud noise while automatic scores still praise them.

## How much to believe the scores

- On real film mixes Bandit v2 falls from 14.4 to **−2.0 dB** for dialogue, and from 8.5 to **−8.3 dB** for effects ([paper](https://arxiv.org/html/2612.22588)). Listeners gave the freely available version 57, 43 and 23 of 100 points for voice, music and effects.
- In a test with [real home recordings](https://arxiv.org/abs/2402.01413) all four systems removed noise and all four damaged the voice. Only one was better overall.
- Automatic quality scores agreed poorly with listeners in the same test. Ears decide.
- Cleaning **before transcription** mostly raises the error rate of Whisper ([one study](https://arxiv.org/abs/2607.11157), [another](https://arxiv.org/abs/2512.17562)). Transcription keeps the original sound.
