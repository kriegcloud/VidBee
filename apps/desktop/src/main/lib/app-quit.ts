import type { BrowserWindow } from 'electron'
import log from '../utils/logger'
import { stopAllAgentRuns } from './agent-chat-runner'
import { stopAllPromptRuns } from './ai-prompt-runner'
import { takeFoundationDisposal } from './foundation-disposal'
import { allowAppQuit } from './quit-confirmation-host'
import {
  stopAcquiredDesktopTranscription,
  stopDesktopInstagramProfileMappings
} from './task-queue-host'
import { takeTelemetryDisposal } from './telemetry-disposal'

let preparation: Promise<void> | null = null
let prepared = false

/** Check whether an approved quit has started, including update installation. */
export const isAppQuitting = (): boolean => preparation !== null

/** Check whether asynchronous shutdown work has finished. */
export const isAppQuitPrepared = (): boolean => prepared

/**
 * Close the window while its page can still save what was typed, such as a proxy address.
 *
 * Electron would close it only after the preparation, when nothing answers the page any more. A page
 * that does not close in time must not hold up the quit.
 */
const closeWindowBeforeQuit = async (window: BrowserWindow): Promise<void> => {
  // The close handler of the window lets it go only after the quit has been approved.
  await Promise.resolve()
  if (window.isDestroyed()) {
    return
  }
  await new Promise<void>((resolve) => {
    const deadline = setTimeout(() => {
      log.warn('The window did not close in time; continuing quit.')
      resolve()
    }, 2000)
    window.once('closed', () => {
      clearTimeout(deadline)
      resolve()
    })
    window.close()
  })
}

/** Complete the optional telemetry drain without delaying quit indefinitely. */
const stopTelemetryBeforeQuit = (): Promise<void> | undefined => {
  const dispose = takeTelemetryDisposal()
  if (!dispose) {
    return undefined
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      log.warn('Desktop telemetry shutdown timed out; continuing quit.')
      resolve()
    }, 2000)
  })
  const telemetry = Promise.resolve()
    .then(dispose)
    .catch(() => {
      log.warn('Desktop telemetry shutdown failed; continuing quit.')
    })
  return Promise.race([telemetry, deadline]).finally(() => {
    if (timer !== undefined) {
      clearTimeout(timer)
    }
    prepared = true
  })
}

const finishQuit = (): Promise<void> | undefined => {
  const telemetry = stopTelemetryBeforeQuit()
  if (telemetry) {
    return telemetry
  }
  prepared = true
  return undefined
}
const finishFoundation = (
  foundation: (() => Promise<void>) | undefined
): Promise<void> | undefined => (foundation ? foundation().then(finishQuit) : finishQuit())

const finishPreparedFoundation = (): Promise<void> | undefined =>
  finishFoundation(takeFoundationDisposal())

const finishTranscriptionBeforeQuit = (transcription: Promise<void>): Promise<void> =>
  transcription
    .catch((error) => {
      log.warn('Failed to finish desktop transcription before quitting:', error)
    })
    .then(finishPreparedFoundation)

/**
 * Stop AI work once and close the given window before the services behind them end.
 *
 * Leave the window out when its page has failed, because it can no longer save anything.
 */
export const prepareAppQuit = (window?: BrowserWindow | null): Promise<void> => {
  if (!preparation) {
    allowAppQuit()
    preparation = Promise.allSettled([
      stopAllPromptRuns(),
      stopAllAgentRuns(),
      stopDesktopInstagramProfileMappings(),
      ...(window ? [closeWindowBeforeQuit(window)] : [])
    ]).then((results) => {
      for (const result of results) {
        if (result.status === 'rejected') {
          log.warn('Failed to stop AI work before quitting:', result.reason)
        }
      }
      const transcription = stopAcquiredDesktopTranscription()
      return transcription === undefined
        ? finishPreparedFoundation()
        : finishTranscriptionBeforeQuit(transcription)
    })
  }
  return preparation
}
