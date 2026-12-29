import { useCallback, useEffect, useRef, useState } from 'react'
import { startClearVoice } from '../lib/clear-voice-sound'
import { startCloseUp } from '../lib/close-up-sound'
import type {
  PlayerSoundProblem,
  PlayerSoundProgress,
  PlayerSoundSession
} from '../lib/player-sound'

/** What changes the sound. They want opposite things of quiet sounds, so only one of them can be on. */
export type PlayerSoundMode = 'clearVoice' | 'closeUp'

export interface PlayerSound {
  /** Play the original as long as this is true. */
  readonly compare: (held: boolean) => void
  /** Forget the problem, because somebody has read it. */
  readonly dismiss: () => void
  /** What is on, or null while the video plays as it is. */
  readonly mode: PlayerSoundMode | null
  /** Why it is off again. */
  readonly problem: PlayerSoundProblem | null
  /** How far it is while it is on. */
  readonly progress: PlayerSoundProgress | null
  readonly toggle: (mode: PlayerSoundMode) => void
}

/** It stays on for the next video of this window, also after a visit to the gallery. A new window starts without it. */
let stays: PlayerSoundMode | null = null

/** Changes the sound of the video that plays. Until somebody switches something on, it touches nothing. */
export const usePlayerSound = (media: HTMLMediaElement | null, strength: number): PlayerSound => {
  const [mode, setMode] = useState(stays)
  const [problem, setProblem] = useState<PlayerSoundProblem | null>(null)
  const [progress, setProgress] = useState<PlayerSoundProgress | null>(null)
  const [session, setSession] = useState<PlayerSoundSession | null>(null)
  const latest = useRef(strength)

  const turn = useCallback(
    (next: PlayerSoundMode | null, why: PlayerSoundProblem | null = null) => {
      stays = next
      setMode(next)
      setProblem(why)
    },
    []
  )

  useEffect(() => {
    if (!mode) {
      return
    }
    const listener = {
      onEnd: (why: PlayerSoundProblem) => turn(null, why),
      onProgress: setProgress
    }
    const started =
      mode === 'clearVoice' ? startClearVoice(latest.current, listener) : startCloseUp(listener)
    setSession(started)
    return () => {
      started.end()
      setSession(null)
      setProgress(null)
    }
  }, [mode, turn])

  useEffect(() => session?.attach(media), [media, session])
  useEffect(() => {
    latest.current = strength
    session?.strengthen?.(strength)
  }, [session, strength])

  return {
    compare: useCallback((held) => session?.compare(held), [session]),
    dismiss: useCallback(() => setProblem(null), []),
    mode,
    problem,
    progress,
    toggle: useCallback((wanted) => turn(wanted === mode ? null : wanted), [mode, turn])
  }
}
