---
type: Research
title: What the models do to Benjamin’s own clips
description: Most of the downloaded clips have music, few have a voice in noise, and the light model removes the speaker in some.
---

# Benjamin’s own clips

92 clips of the download folder were read on 28 December. Nothing was changed or sent anywhere, and no clip is in this repository. One folder was left out. Up to five excerpts of 12 s per clip went through [CED-tiny](https://github.com/k2-fsa/sherpa-onnx/releases/tag/audio-tagging-models), which names sounds, and through the voice cleaners.

## What is in them

| Clips | What CED-tiny heard |
| --- | --- |
| 67 | Mostly music, or no clear speech |
| 24 | Speech with a certainty of 0.5 or more |
| 1 | No usable sound |

In 13 of the 24 with speech, the voice is already clean or clearly above its music. Clear voice changes their level by less than 1.5 dB. That leaves 11 clips, about one in eight, where it could matter.

This says what is in one folder of downloads. Videos from a phone, which started the [request](../CAPTURE.md), are not in it.

## Where the voice goes missing

A model “removes nearly everything” here when an excerpt with speech gets more than 15 dB quieter.

| Model | Of the 24 clips with speech |
| --- | --- |
| DPDFNet2 | 5 |
| DPDFNet8 | 3 |
| DeepFilterNet3 | 5 |
| MRX, voice part | 5 |

- The clips are not the same for every model. In one clip with clear speech DPDFNet2 took off up to 60 dB, DPDFNet8 up to 26, DeepFilterNet3 up to 14 and MRX only up to 2.
- In two clips every model removes nearly everything. CED-tiny may have named a sound effect or a song as speech there.
- MRX without its effects part keeps more than its voice part alone, because it puts some voices in with the music or the effects.
- The first estimate, from made-up mixes, did not show this at all. It was the reason for the listening test, and it is now the reason for the [safeguard](07-judged-without-listening.md#the-safeguard).

## The listening test

14 clips, each in five versions with hidden names and in a different order. The loudness is matched over the same moments. A version that lost the voice may be raised by 6 dB at most, so that the loss can be heard.

| Clips | Versions |
| --- | --- |
| 12 with voices | Original, DPDFNet2 at 12 dB, DPDFNet2 at 30 dB, DeepFilterNet3 at 30 dB, MRX with voice and music kept |
| 2 with small sounds | Original, DPDFNet2 at 30 dB, sound filters, voice down and the rest up with DPDFNet2, the same with MRX |

Benjamin was to mark the best version, and any that spoiled the sound. The rule was to go on only if a cleaned version won in most of the noisy clips. Benjamin [stopped the test](07-judged-without-listening.md) after a few clips, so the rule was never met, and an agent decided instead.
