import { parkPlaybackPlayer } from '@renderer/lib/transcript-playback'
import { cn } from '@renderer/lib/utils'
import type { PlaybackSlotId } from '@renderer/store/transcript-playback'
import { setPlaybackSlotAtom } from '@renderer/store/transcript-playback'
import { useSetAtom } from 'jotai'
import type { ReactNode } from 'react'
import { useLayoutEffect, useRef } from 'react'

interface TranscriptPlaybackSlotProps {
  className?: string
  slot: PlaybackSlotId
}

/**
 * Register a live mount point for the shared transcript player node.
 *
 * **Example** (Page slot)
 * ```ts
 * import { TranscriptPlaybackSlot } from "@renderer/components/transcript/TranscriptPlaybackSlot.js";
 * // <TranscriptPlaybackSlot slot="page" />
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export function TranscriptPlaybackSlot({
  className,
  slot
}: TranscriptPlaybackSlotProps): ReactNode {
  const ref = useRef<HTMLDivElement>(null)
  const setSlot = useSetAtom(setPlaybackSlotAtom)
  useLayoutEffect(() => {
    const el = ref.current
    setSlot({ el, slot })
    return () => {
      parkPlaybackPlayer()
      setSlot({ el: null, expected: el, slot })
    }
  }, [setSlot, slot])

  return (
    <div className={cn('h-full min-h-0 w-full', className)} data-playback-slot={slot} ref={ref} />
  )
}
