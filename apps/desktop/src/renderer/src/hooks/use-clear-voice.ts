import { useCallback, useEffect, useRef, useState } from 'react'
import type { ClearVoiceProblem } from '../../../shared/ClearVoice.model'
import {
  type ClearVoiceProgress,
  type ClearVoiceSession,
  startClearVoice
} from '../lib/clear-voice-sound'

export interface ClearVoice {
  /** Play the original as long as this is true. */
  readonly compare: (held: boolean) => void
  /** Forget the problem, because somebody has read it. */
  readonly dismiss: () => void
  readonly on: boolean
  /** Why it is off again. */
  readonly problem: ClearVoiceProblem | null
  /** How far it is while it is on. */
  readonly progress: ClearVoiceProgress | null
  readonly toggle: () => void
}

/** It stays on for the next video of this window, also after a visit to the gallery. A new window starts without it. */
let stays = false

/** Cleans the sound of the video that plays. Until somebody switches it on, it touches nothing. */
export const useClearVoice = (media: HTMLMediaElement | null, strength: number): ClearVoice => {
  const [on, setOn] = useState(stays)
  const [problem, setProblem] = useState<ClearVoiceProblem | null>(null)
  const [progress, setProgress] = useState<ClearVoiceProgress | null>(null)
  const [session, setSession] = useState<ClearVoiceSession | null>(null)
  const latest = useRef(strength)

  const turn = useCallback((next: boolean, why: ClearVoiceProblem | null = null) => {
    stays = next
    setOn(next)
    setProblem(why)
  }, [])

  useEffect(() => {
    if (!on) {
      return
    }
    const started = startClearVoice(latest.current, {
      onEnd: (why) => turn(false, why),
      onProgress: setProgress
    })
    setSession(started)
    return () => {
      started.end()
      setSession(null)
      setProgress(null)
    }
  }, [on, turn])

  useEffect(() => session?.attach(media), [media, session])
  useEffect(() => {
    latest.current = strength
    session?.strengthen(strength)
  }, [session, strength])

  return {
    compare: useCallback((held) => session?.compare(held), [session]),
    dismiss: useCallback(() => setProblem(null), []),
    on,
    problem,
    progress,
    toggle: useCallback(() => turn(!on), [on, turn])
  }
}
