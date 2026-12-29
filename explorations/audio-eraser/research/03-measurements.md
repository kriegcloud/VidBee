---
type: Research
title: Speed, delay and quality measured here
description: What the models did on this workstation, in a small Electron test and on made-up mixes.
---

# Speed, delay and quality measured here

Measured on 2026-12-28 on the workstation (Threadripper 9970X, busy with other work). **One speaker and one 10.6 s clip**, mixed with recorded street noise, wind, rain, clapping, laughter, birds and one song. The numbers compare models with each other. They do not promise a quality on real videos.

SI-SDR is the voice against everything that is not the voice, in dB. More is better, and 0 means equally loud.

## Cleaning a voice

Input at 0 dB:

| | Street | Wind | Rain | Clapping | Laughter | Birds | Music |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **DPDFNet2 48 kHz** | 12.3 | 16.7 | 12.5 | 13.4 | 11.7 | 17.6 | 16.4 |
| DPDFNet8 48 kHz | 13.7 | 16.9 | 12.7 | 14.0 | 11.4 | 18.1 | 17.2 |
| DeepFilterNet3 | 10.4 | 8.4 | 10.8 | 11.7 | 8.0 | 15.0 | 13.3 |
| GTCRN (16 kHz) | 8.0 | 11.4 | 10.6 | 10.8 | 6.5 | 12.9 | 11.1 |

- ffmpeg’s own `afftdn` gained about nothing. `arnndn` ranged from −9 to +8 dB depending on its model and the loudness.
- A clean voice stays clean (39.6 dB). **Music alone is erased**, by 66 to 70 dB. Laughter is only lowered by 8 to 9 dB, because it is a human sound.
- The loudness going in does not matter: 14.7 dB at full level and 14.4 dB at one hundredth of it.

## Voice, music and one more sound together

Each background sound was 3 dB below the voice. The value for the untouched sound is on the left.

| What should be heard | Untouched | DPDFNet2 alone | MRX alone | DPDFNet2 + MRX | Bandit v2 voice + MRX |
| --- | --- | --- | --- | --- | --- |
| Voice only | 0.0 to 0.2 | 11.0 to 15.7 | 9.6 to 14.5 | as DPDFNet2 | 11.7 to 17.5 |
| Voice, the rest 12 dB lower | 4.4 to 4.6 | 13.9 to 18.5 | 12.4 to 16.9 | 13.6 to 18.3 | 13.9 to 20.1 |
| Voice **and music** (Samsung’s Auto) | 4.7 to 4.8 | cannot | 9.3 to 12.5 | 9.5 to 13.7 | 9.8 to 13.1 |

- One 10.6 MB model already gives two sliders, voice and background.
- For voice and music, MRX alone is nearly as good as any combination. In wind it was the best.
- TIGER-DnR on the street scene: voice 13.7, music 4.9, effects 4.4 dB, at 5.9 times the length of the clip on 12 threads. MRX there: 12.5, 5.6 and 4.4 dB.

## Work

| | Processing time for 1 s of sound |
| --- | --- |
| DPDFNet2, whole file, 1 thread | 0.08 s |
| DPDFNet2, live, 1 thread | 0.17 s, up to 0.35 s while the machine was busy |
| DPDFNet8, live, 1 thread | 0.29 s |
| MRX, all its threads | 0.34 to 0.37 s with loading |
| Bandit v2 voice, 8 threads | 0.40 s |

## Live in Electron 43.8.10

The path was `<video>` → `createMediaElementSource` → AudioWorklet → MessagePort → `utilityProcess` with sherpa-onnx → back. The window had the app’s settings: own protocol, context isolation, the content policy and `webSecurity: false`, with a `file://` video.

| Case, stereo, 40 ms buffer | Gaps | Added delay |
| --- | --- | --- |
| Playing | 0 | 93 ms |
| Two jumps and a pause | 0 | 93 ms, sound returns after 56 ms |
| 1.5× | 0 | 93 ms |
| 2× | 0 | 104 ms |
| Repeating for 35 s | 0 | 93 to 104 ms |
| Player volume at 10% | 0 | 93 ms |

With one channel, a buffer of 30 ms gave 83 ms and no gap, and 20 ms gave one gap.

- **40 ms of the delay is the model.** Mixing in the original without the same 40 ms ruins the sound: 0 dB, against 45.8 dB when lined up. The slider must delay the original.
- **Half of a plain mix is only 6 dB.** The slider has to count in dB to feel even.
- **Cleaning the middle once is enough.** For a voice in the middle one run gave 15.2 and 14.8 dB (left, right), two runs gave 14.1 and 12.9. A voice that comes from one side moves to the middle.
- 93 ms late is inside [ITU-R BT.1359](https://www.itu.int/dms_pubrec/itu-r/rec/bt/R-REC-BT.1359-1-199811-I!!PDF-E.pdf), where people notice it at about 125 ms. It is outside the 60 ms of [EBU R37](https://tech.ebu.ch/docs/r/r037.pdf). Bluetooth headphones add their own delay.

## Not tested

Several speakers, a weak laptop, macOS, Windows, Bluetooth, playing for an hour, and any human listener. Real downloaded videos came later, in [own clips](06-own-clips.md).

The test sounds may not be published: the noise clips are from ESC-50 (CC BY-NC) and the DeepFilterNet repository, and the song is “Funkorama” by Kevin MacLeod (CC BY).
