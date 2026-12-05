import * as HashSet from 'effect/HashSet'

// Logical extraction may finish before yt-dlp closes when the process callback throws.
// Hold the process independently so both normal quit and updater quit can reap it.
let children = HashSet.empty<() => void>()
let active = 0
let closing = false
let drained: ReturnType<typeof Promise.withResolvers<void>> | undefined
let disposeRuntime: (() => Promise<void>) | undefined
let shutdown: Promise<void> | undefined

const checkDrained = () => {
  if (active === 0 && HashSet.size(children) === 0) {
    drained?.resolve()
  }
}

export const beginCaptionExtraction = (dispose: () => Promise<void>) => {
  if (closing) {
    throw new Error('Desktop caption extraction is shutting down')
  }
  disposeRuntime = dispose
  active++
}

export const finishCaptionExtraction = () => {
  active--
  checkDrained()
}

export const retainCaptionChild = (kill: () => void) => {
  children = HashSet.add(children, kill)
  if (closing) {
    kill()
  }
  return () => {
    children = HashSet.remove(children, kill)
    checkDrained()
  }
}

export const stopRemoteCaptionLifetime = (): Promise<void> | undefined => {
  closing = true
  if (shutdown !== undefined || disposeRuntime === undefined) {
    return shutdown
  }
  drained = Promise.withResolvers<void>()
  shutdown = drained.promise.then(disposeRuntime)
  for (const kill of children) {
    kill()
  }
  checkDrained()
  return shutdown
}
