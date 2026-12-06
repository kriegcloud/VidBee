// The legacy download facade takes a bare progress callback. A caller that can announce
// pacing waits registers that ability against its callback here.
const hooks = new WeakMap<object, (ms: number, line: string) => void>()
export const withWaiting = <F extends object>(progress: F, waiting: (ms: number, line: string) => void): F => {
  hooks.set(progress, waiting)
  return progress
}
export const waitingOf = (progress: object): ((ms: number, line: string) => void) | undefined => hooks.get(progress)
