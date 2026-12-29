---
type: Research
title: Bringing out small sounds, such as drinking and breathing
description: An ASMR mode is almost the opposite of Clear voice. Three ways to do it, and what the first two did here.
---

# Bringing out small sounds

Benjamin [asked](../CAPTURE.md) for an ASMR mode, and how to bring out drinking and breathing.

## Clear voice removes them

Measured on a made scene: five seconds of a voice, then a man who drinks from a flask, then slow breathing, in a room with faint hiss and hum. The numbers are levels in dB, so higher is louder.

| | Voice | Drinking | Breathing | Room alone |
| --- | --- | --- | --- | --- |
| Original | −21.6 | −42.7 | −45.6 | −57.7 |
| DPDFNet2 alone, without a limit | −21.7 | −82.1 | −111.1 | −112.5 |
| Sound filters only | −23.0 | −35.1 | −33.0 | −53.9 |
| Voice down, the rest up | −30.9 | −37.1 | −40.1 | −59.2 |

Two real clips gave the same result. One has chewing and crunching, the other writing. DPDFNet2 took 45 dB or more off both where nobody spoke. MRX put nearly all of their sound in its part for effects, 0.1 to 1.0 dB below the original.

Clear voice stops at 30 dB, so it takes off at most that much.

These are levels and not opinions. Nobody has compared the versions by ear, because Benjamin stopped the [listening test](07-judged-without-listening.md) before these two clips.

## Three ways

1. **Sound filters.** Cut rumble under 60 Hz, take off a little steady hiss, raise what is quiet and leave what is loud, then lift the tones above 4 kHz by 3 dB. It raised drinking by 8 dB and breathing by 13, and the room right after a breath by 4. Browsers have most of these filters. The raising of quiet sounds needs a small worklet, because the [standard compressor](https://webaudio.github.io/web-audio-api/#DynamicsCompressorNode) lowers loud ones and then raises everything together. The filters cannot tell a breath from a chair. **Proposed first,** because it needs no model and raises breathing 7 dB more than the second way.
2. **Turn the split around.** Clear voice already splits a video into voice and rest. Lower the voice and raise the rest. It uses the same model and the same 93 ms. MRX does this better on paper, because it also keeps music apart, and it belongs to the mixer.
3. **Name the sound.** [AudioSep and SAM Audio](02-models.md#separate-wind-crowd-and-nature) take words such as “drinking water”. Both are too slow for playback. This fits a saved copy on a strong computer. Not tried.

## Care

- **Less cleaning is better.** [One writer on ASMR sound](https://note.com/ceaselessstunt/n/n120170b292f1?hl=en) keeps some air of the room, because it carries the feeling of being close, and changes tone only broadly and slightly. That is one person’s advice.
- **One gain for left and right.** The movement between the ears is part of the effect. The first try raised each side alone, which can move a sound. The lift has to measure both sides together.
- **Protect the ears.** A raised quiet sound can be followed by a loud one. A limiter has to be last.
- It cannot turn an ordinary video into ASMR. That comes from microphones close to the sound.

The recordings are “Drink from the gourd #1” and “Man Breathing” from BigSoundBank.com (CC0).
