import * as Cause from 'effect/Cause'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import * as Capture from '../../browser-capture/src/Capture.errors.js'
import { HostFailure as QueueHostFailure } from '@vidbee/task-queue/TaskQueue.errors'

// Legacy callers receive a plain Error; the typed failure it stands for is kept here so
// native owners on the far side of a Promise boundary can still classify it.
const origins = new WeakMap<object, Capture.CaptureError>()
/** The typed capture failure a legacy Error was made from, if any. */
export const captureOrigin = (error: unknown): Capture.CaptureError | undefined =>
  typeof error === 'object' && error !== null ? origins.get(error) : undefined
const unwrap = (error: unknown): unknown => {
  if (error instanceof QueueHostFailure) return unwrap(error.original)
  if (error instanceof Capture.HostFailure) return error.cause
  if (S.is(Capture.CaptureErrorSchema)(error)) {
    const legacy = new Error(error.legacyMessage)
    origins.set(legacy, error)
    return legacy
  }
  return error
}
export const captureError = (cause: Cause.Cause<unknown>): unknown => {
  const failed = Cause.findErrorOption(cause)
  return unwrap(Option.isSome(failed) ? failed.value : Cause.squash(cause))
}
