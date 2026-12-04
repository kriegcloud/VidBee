import { cn } from '@renderer/lib/utils'
import type { ReactNode } from 'react'

interface TranscriptAudioEqualizerProps {
  className?: string
  playing: boolean
}

/**
 * Compact bars that pulse while the current item is playing.
 *
 * **Example** (Playing state)
 * ```ts
 * import { TranscriptAudioEqualizer } from "@renderer/components/transcript/TranscriptAudioEqualizer.js";
 * // <TranscriptAudioEqualizer playing />
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export function TranscriptAudioEqualizer({
  className,
  playing
}: TranscriptAudioEqualizerProps): ReactNode {
  return (
    <span
      aria-hidden="true"
      className={cn('transcript-audio-eq', playing && 'transcript-audio-eq--playing', className)}
    >
      <span />
      <span />
      <span />
      <span />
    </span>
  )
}
