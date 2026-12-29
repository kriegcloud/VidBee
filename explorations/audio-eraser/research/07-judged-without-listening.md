---
type: Research
title: Judging the cleaned sound without a listener
description: The few answers of the listening test, an automatic score as a hint, and a safeguard for voices the model erases.
---

# Judging the cleaned sound without a listener

Benjamin stopped the [listening test](06-own-clips.md#the-listening-test) and [asked for a judgement](../CAPTURE.md). No agent can listen, so this page says what the judgement rests on and how weak that is.

## What the test gave

The first form played five versions of a clip at once. That was too many, and in 5 of the 12 clips with voices the original and MRX were less than 2 dB apart. The second form asked “1 or 2?” like an optometrist.

| Clip | Five at once | Two at a time |
| --- | --- | --- |
| Voice in a noisy place | 30 dB | 30 dB over the original, over 12 dB and over MRX |
| Voice with music and noise | **The original** | |
| Singing | About the same | |
| Voice with music | MRX | |
| Voices with chanting and thumps | 30 dB | The original over 30 dB, set aside |
| Voice with loud music | About the same | |
| Voice with strings | | The original over 30 dB, set aside, and over 12 dB |

- **Only the first clip has a clear result,** and it is the one that is plainly a voice in noise.
- **“Playing, but no sound” came from the model.** In five clips the sound at 30 dB was so quiet for so long that the page stopped asking about cleaning there. Two answers against 30 dB are set aside for that reason.
- **12 dB lost one too.** In the clip with strings it could be heard well and Benjamin still took the original. The safeguard goes back to this version.

## An automatic score

[DNSMOS](https://github.com/microsoft/DNS-Challenge/tree/master/DNSMOS) was trained on people’s ratings of cleaned speech and gives 1 to 5 for the sound as a whole. It ran on this computer, on versions made again in mono. “Nearly silent” means more than 15 dB under an original that can be heard.

| Clip | Original | 12 dB | 30 dB | 30 dB with safeguard | Time nearly silent at 30 dB, without → with |
| --- | --- | --- | --- | --- | --- |
| Narrator with music | 2.25 | 2.91 | 3.17 | 3.17 | 0 → 0% |
| Voice with some singing | 2.40 | 2.61 | 2.72 | 2.72 | 5 → 5% |
| Singing | 1.69 | 2.47 | 2.30 | 2.30 | 11 → 11% |
| Voice in a noisy place | 1.84 | 2.16 | 2.24 | 2.27 | 38 → 20% |
| Voice under loud music and sounds | 1.10 | 1.14 | 2.31 | 1.92 | 66 → 19% |
| Voices with chanting and thumps | 1.22 | 1.71 | 2.54 | 1.95 | 67 → 29% |
| Voice with music and noise | 1.47 | 2.34 | 2.66 | 2.30 | 74 → 22% |
| Voice with music and hum | 1.88 | 1.49 | 2.58 | 2.28 | 76 → 27% |
| Voice with loud music | 1.68 | 1.32 | 1.69 | 1.34 | 82 → 24% |
| Shouting and bangs | 1.15 | 1.29 | 1.41 | 1.41 | 88 → 24% |
| Voice with music | 1.83 | 1.78 | 1.73 | 1.85 | 96 → 7% |
| Voice with strings | 1.10 | 1.11 | 1.15 | 1.10 | 100 → 7% |

- The same version moved by up to 0.3 between two runs, so only larger differences count here.
- 30 dB with the safeguard beats the original in 8 of 12 clips, loses in 1 and is about the same in 3.
- **The score hardly separates it from 12 dB.** With the safeguard 30 dB is ahead in 2 of 12, without it in 5.
- For the voice alone, a part of the score, 12 dB is higher than 30 dB in 5 of 12. So 30 dB gains mostly by taking away more background.

**It is a hint and not a proof:**

- In a [study with real home recordings](https://arxiv.org/abs/2402.01413) the overall score agreed poorly with listeners. Systems trained to raise it sounded worst.
- It counts music as noise and also praises an erased voice.
- It rates DeepFilterNet3 about as high as DPDFNet2, and in the clip Benjamin judged clearly even slightly higher. They chose DPDFNet2.
- It is wrong about the clip with music and noise, where Benjamin took the original.

## The safeguard

Compare what the model gives with the original over the last 2 s. Below −15 dB, fade within 0.3 s to the 12 dB version. Above −12 dB, fade back. At the start and after a jump, act after half a second. The comparison uses the bare output of the model, so it does not depend on the slider. At 12 dB or less nothing needs to happen.

- The longest nearly silent stretch falls from 12.0 to 1.9 s.
- An erased voice comes back 12 dB quieter than it was, and not at full level.

The first idea was to go back to the original. A review showed why that is wrong: the rule cannot tell an erased voice from a quiet pause, so all the noise returned in every pause. A made phone scene has a voice, a pause of 6 s and the voice again, in wind, engine and train noise. [SI-SDR](03-measurements.md) is higher when the voice is clearer. The noise is as loud as the voice to the ear, and its deep tones make the first number lower than 0:

| While somebody speaks, SI-SDR in dB | Untouched | 12 dB | 30 dB | Back to the original | Back to 12 dB |
| --- | --- | --- | --- | --- | --- |
| Noise as loud as the voice | −4.2 to −0.9 | 6.3 to 8.9 | 11.5 to 13.5 | 3.5 to 5.6 | **10.2 to 12.3** |
| Noise 10 dB louder | −14.1 to −10.7 | −3.8 to −1.1 | 5.3 to 5.7 | −14.0 to −7.2 | **−3.3 to 1.8** |

In the pause the noise is 12 dB down with this safeguard, 30 dB without one, and not lowered at all when the original comes back. In very loud noise the safeguard also acts while somebody speaks and gives away much of the cleaning.

The numbers of the rule were set by looking at these same clips. They are a start.

## Not tested

Nobody has listened to the safeguard. No real phone video with wind or traffic was tried, and that is what Benjamin asked about. The scene has one speaker. The two close-up clips were not judged, because DNSMOS only knows speech.
