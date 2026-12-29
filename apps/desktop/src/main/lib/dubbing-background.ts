const SAMPLE_RATE = 44_100
/** Long videos are separated in pieces, so that no full waveform has to fit in memory. */
const PIECE_SAMPLES = 60 * SAMPLE_RATE
/**
 * Extra sound on both sides of a piece. The separator writes full-scale clicks at both ends of its
 * output, returns up to 1,023 samples less than it got and stops on less than 0.1 seconds of sound.
 */
const MARGIN_SAMPLES = SAMPLE_RATE

/** One piece of the background, counted in samples per channel. */
export interface BackgroundPiece {
  /** Where to start reading the source, in seconds. */
  seek: number
  /** Silence in front of the sound. Only the first piece has nothing to read before it. */
  lead: number
  /** What the separator gets: a margin, the piece itself and a margin. */
  window: number
  /** What stays of the separator's output, after the first margin. */
  keep: number
}

/** Cut the timeline into pieces whose kept parts join without a gap or an overlap. */
export function backgroundPieces(duration: number): BackgroundPiece[] {
  const total = Math.ceil(duration * SAMPLE_RATE)
  const pieces: BackgroundPiece[] = []
  for (let start = 0; start < total; start += PIECE_SAMPLES) {
    const keep = Math.min(PIECE_SAMPLES, total - start)
    const before = Math.min(start, MARGIN_SAMPLES)
    pieces.push({
      seek: (start - before) / SAMPLE_RATE,
      lead: MARGIN_SAMPLES - before,
      window: MARGIN_SAMPLES + keep + MARGIN_SAMPLES,
      keep
    })
  }
  return pieces
}

/** FFmpeg arguments that write the separator's input, with silence where the source has no sound. */
export function readBackgroundPieceArgs(
  source: string,
  piece: BackgroundPiece,
  output: string
): string[] {
  return [
    '-nostdin',
    '-v',
    'error',
    '-y',
    '-ss',
    String(piece.seek),
    '-t',
    String(piece.window / SAMPLE_RATE),
    '-i',
    source,
    '-vn',
    '-af',
    [
      `aresample=${SAMPLE_RATE}`,
      `adelay=${piece.lead}S:all=1`,
      `apad=whole_len=${piece.window}`,
      `atrim=end_sample=${piece.window}`
    ].join(','),
    '-ac',
    '2',
    '-c:a',
    'pcm_s16le',
    output
  ]
}

/** FFmpeg arguments that cut both margins off the separator's output. */
export function trimBackgroundPieceArgs(
  separated: string,
  piece: BackgroundPiece,
  output: string
): string[] {
  return [
    '-nostdin',
    '-v',
    'error',
    '-n',
    '-i',
    separated,
    '-af',
    `atrim=start_sample=${MARGIN_SAMPLES}:end_sample=${MARGIN_SAMPLES + piece.keep},asetpts=PTS-STARTPTS`,
    '-c:a',
    'pcm_s16le',
    output
  ]
}
