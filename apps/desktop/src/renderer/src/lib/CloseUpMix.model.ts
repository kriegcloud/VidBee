/** Samples of one millisecond at 48 kHz. The gain is worked out once for each. */
const PIECE = 48;
/** The limiter knows this many pieces in advance, so the sound comes 7 ms later. */
const AHEAD = 7;
const SIZE = PIECE * AHEAD;
/** A sound below this level, in decibels, is raised by a part of the distance, but never by more than `MOST`. */
const NEAR = -26;
const PART = 0.7;
const MOST = 15;
/** The room itself is not raised. The lift begins 3 dB above it and is complete at 12 dB. */
const BEGIN = 3;
const COMPLETE = 12;
/** The room is the quietest fifth of a second of the last ten seconds with sound. Below -90 dB is a pause or a cut. */
const BLOCK = 200;
const BLOCKS = 50;
const NOTHING = 1e-9;
/**
 * What stays within 3 dB, double the power, for ten blocks is the room, even if a cut or a fade-in came before it. Real
 * breaths, sips and pouring change more than that, and a long loud note is not raised anyway. The room rises by no more
 * than 3 dB a block, so the lift fades out.
 */
const STEADY = 10;
const DOUBLE = 2;
/** The loudest sample that comes out, 1 dB below the most that a file can hold. */
const CEILING = 10 ** (-1 / 20);
const UNKNOWN = Number.POSITIVE_INFINITY;

/** The part of a change that happens in one millisecond, when most of it takes about this many. */
const pace = (milliseconds: number): number => 1 - Math.exp(-1 / milliseconds);
const LOUDER = pace(10);
const QUIETER = pace(50);
const FALL = pace(5);
const RISE = pace(60);

const decibels = (power: number): number => 10 * Math.log10(power);
const between = (low: number, value: number, high: number): number => Math.min(high, Math.max(low, value));

/**
 * Brings out the small sounds of one window, such as breaths and sips.
 *
 * **Details**
 *
 * `process` takes the next samples of both sides and fills the two outputs. What is quiet gets louder, what is loud stays
 * as it is, and so does the steady sound of the room. Both sides always get the same gain, so nothing moves between the
 * ears. No sample comes out above the limit, because a loud sound can follow a raised one.
 *
 * The sound arrives as loud as the player is set. `turn` tells that volume, above 0 and up to 1, so a voice still counts as
 * loud when somebody turns the player down.
 *
 * @category models
 * @since 0.0.0
 */
export interface CloseUpMix {
  /** Somebody went to another place in the video, where the room can be another one. */
  readonly jump: () => void;
  readonly process: (
    left: Float32Array | undefined,
    right: Float32Array | undefined,
    outLeft: Float32Array,
    outRight: Float32Array
  ) => void;
  readonly turn: (volume: number) => void;
}

/**
 * Make the mixer for one window. It runs in the sound thread and imports nothing.
 *
 * **Example** (Mix silence)
 *
 * ```ts
 * import { makeCloseUpMix } from "./CloseUpMix.model.js"
 * const silence = new Float32Array(128)
 * makeCloseUpMix().process(silence, silence, silence, silence)
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeCloseUpMix = (): CloseUpMix => {
  const lefts = new Float32Array(SIZE);
  const rights = new Float32Array(SIZE);
  /** The highest gain that each piece allows which is still to come. */
  const allowed = new Float64Array(AHEAD).fill(1);
  const blocks = new Float64Array(BLOCKS).fill(UNKNOWN);
  let room = UNKNOWN;
  /** The milliseconds with sound in the block that is not full yet, and their power. */
  let heard = 0;
  let inBlock = 0;
  let volume = 1;
  let written = 0;
  let power = 0;
  let peak = 0;
  let level = 0;
  /** It follows the sound faster. After a word `level` passes every small sound on its way down to the room. */
  let latest = 0;
  let lift = 1;
  let from = 1;
  let to = 1;

  const measureRoom = (now: number): void => {
    if (now < NOTHING) return;
    inBlock += now / BLOCK;
    heard += 1;
    if (heard < BLOCK) return;
    blocks.copyWithin(0, 1);
    blocks[BLOCKS - 1] = inBlock;
    const newest = blocks.subarray(BLOCKS - STEADY);
    const loudest = Math.max(...newest);
    if (decibels(loudest) < NEAR && loudest < Math.min(...newest) * DOUBLE) blocks.fill(UNKNOWN, 0, BLOCKS - STEADY);
    room = Math.min(...blocks, room * DOUBLE);
    heard = 0;
    inBlock = 0;
  };
  /** Work out the gain for the piece that comes out next. */
  const finish = (): void => {
    const piece = written / PIECE - 1;
    const now = power / PIECE / volume ** 2;
    measureRoom(now);
    level += (now > level ? LOUDER : QUIETER) * (now - level);
    latest += LOUDER * (now - latest);
    const part = between(0, (decibels(Math.min(level, latest) / room) - BEGIN) / (COMPLETE - BEGIN), 1);
    const goal = 10 ** ((part * between(0, (NEAR - decibels(level)) * PART, MOST)) / 20);
    lift = goal < lift ? lift + FALL * (goal - lift) : goal;
    allowed[piece % AHEAD] = Math.min(lift, CEILING / peak);
    power = 0;
    peak = 0;
    const most = Math.min(...allowed);
    from = to;
    to = most < from ? most : from + RISE * (most - from);
  };

  return {
    jump: () => {
      blocks.fill(UNKNOWN);
      room = UNKNOWN;
      heard = 0;
      inBlock = 0;
    },
    process: (left, right, outLeft, outRight) => {
      for (let index = 0; index < outLeft.length; index++) {
        const l = left?.[index] ?? 0;
        const r = right?.[index] ?? l;
        const at = written % SIZE;
        const gain = from + ((to - from) * (written % PIECE)) / PIECE;
        outLeft[index] = (lefts[at] ?? 0) * gain;
        outRight[index] = (rights[at] ?? 0) * gain;
        lefts[at] = l;
        rights[at] = r;
        power += (l * l + r * r) / 2;
        peak = Math.max(peak, Math.abs(l), Math.abs(r));
        written += 1;
        if (written % PIECE === 0) finish();
      }
    },
    turn: (next) => {
      // The samples of the piece that is not full yet came at the volume from before.
      power *= (next / volume) ** 2;
      volume = next;
    },
  };
};
