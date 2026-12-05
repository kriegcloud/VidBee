import { prefersReducedMotion } from '../lib/TranscriptFollow.model'

/** Preserve the browser clock and reduced-motion preference of caption streaming. */
export const transcriptStreamingPorts = {
  prefersReducedMotion,
  schedule: (tick: () => void, delay: number) => {
    const timer = window.setInterval(tick, delay)
    return () => window.clearInterval(timer)
  }
}
