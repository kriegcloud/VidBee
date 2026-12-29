---
type: Research
title: Trial on three outdoor videos
description: What Clear voice does to real recordings with wind, street traffic and racing cars, measured without a listener.
---

# Trial on three outdoor videos

The [decision to build](../decisions/2026-12-29-build-clear-voice-now.md) began with a trial that could stop the work. An agent made it on 29 December with public recordings from Wikimedia Commons. **An agent cannot hear.** It judged by the numbers below, and Benjamin compares the sound in the finished player.

**Result: the original wins in none of the three, so the work goes on.**

| Recording | Noise in the pauses | Voice while speaking | Safeguard on while speaking | Words heard again | DNSMOS, original → cleaned |
| --- | --- | --- | --- | --- | --- |
| [Wind on an open field](https://commons.wikimedia.org/wiki/File:NOISY_WINDY_POV_of_Solar_Eclipse_near_Torrington,_Wyoming.webm), 25 s | −13.7 dB | −2.6 dB | 15% | 92% | 1.34 → 1.93 |
| [Street in Lagos](https://commons.wikimedia.org/wiki/File:A_participant_on_the_street_of_Lagos_talks_about_Wikipedia_3.webm), 60 s | −11.3 dB | −1.6 dB | 1% | 93% | 2.13 → 2.71 |
| [Interview beside a race track](https://commons.wikimedia.org/wiki/File:Larry_Perkins_interview_at_the_2025_Adelaide_Grand_Final.webm), 30 s | −28.3 dB | −0.7 dB | 0% | 94% | 1.66 → 2.97 |

- Cleaned means 30 dB with the [safeguard](07-judged-without-listening.md#the-safeguard).
- The level while speaking falls by the noise under the voice too, so a small loss is expected.
- “Words heard again” is the share of the words that Whisper small.en heard in the original and heard again, in the same order. Most of the rest are small words such as “the” and “very”. At 12 dB it is 95 to 99%.
- [DNSMOS](07-judged-without-listening.md#an-automatic-score) is a weak hint, as before.

## What else was measured

| Recording | What happens |
| --- | --- |
| Two more race track interviews, one more street scene | As in the table |
| A press interview in a loud street | The noise falls by 11.4 dB. The safeguard is on for 14% of the speech |
| [Interview in a crowd](https://commons.wikimedia.org/wiki/File:Sanitation_Working_Group_-_Occupy_Wall_Street_Video.webm) | Voices of the crowd count as voices. The model takes the speaker for noise most of the time, and the safeguard is on for two thirds of it. Little is gained |
| [Speech in a hall, filmed from far away](https://commons.wikimedia.org/wiki/File:Basketball_CEO_speech_-_iPhone_(Cellular).theora.ogv) | The model removes the speaker. The safeguard is on nearly all the time, so everything is 12 dB quieter and nothing is clearer. **The original is better here** |

So Clear voice helps when somebody speaks close to the phone. It does not help with a speaker far away in a hall. That is one more reason to leave it off until somebody asks for it.

## Not tested

Nobody has listened to these. Only one of the nine recordings, the speech in a hall, says that a phone made it. The others are outdoor videos of the same kind.
