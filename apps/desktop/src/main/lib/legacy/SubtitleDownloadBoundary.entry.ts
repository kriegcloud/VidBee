import type {
  Executor,
  ExecutorContext,
  ExecutorEvents,
  ExecutorRun
} from '@vidbee/task-queue-legacy'
import type * as ManagedRuntime from 'effect/ManagedRuntime'
import { z } from 'zod'
import { legacyPromise } from '../../runtime/LegacyEffect.entry'
import type { SubtitleOptions } from '../SubtitleDownload.model'
import { SubtitleDownload, SubtitleDownloadExecutorService } from '../SubtitleDownload.service'

export const subtitleDownloadSchema = z.object({
  language: z
    .string()
    .trim()
    .max(64)
    .regex(/^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$/i)
    .refine((value) => value.toLowerCase() !== 'all', 'Provide one subtitle language tag')
    .optional(),
  format: z.enum(['srt', 'vtt']).default('srt')
})

export const taskOptionsSchema = subtitleDownloadSchema.extend({
  languages: z.array(z.string()).optional(),
  customDownloadPath: z.string().optional()
})

type Runtime = ManagedRuntime.ManagedRuntime<
  SubtitleDownload | SubtitleDownloadExecutorService,
  never
>

/** Fetch one caption track and preserve the caller's original cancellation reason. */
export const bindSubtitleDownload = (runtime: Runtime) =>
  function downloadSubtitles(url: string, options: SubtitleOptions, signal: AbortSignal) {
    return legacyPromise({
      runtime,
      effect: SubtitleDownload.use((owner) => owner.download(url, options, signal))
    })
  }

/** Run one subtitle attempt on the existing desktop queue and transcript store owners. */
export const bindSubtitleDownloadExecutor = (runtime: Runtime) =>
  class SubtitleDownloadExecutor implements Executor {
    run(context: ExecutorContext, events: ExecutorEvents): ExecutorRun {
      const controller = new AbortController()
      const done = legacyPromise({
        runtime,
        effect: SubtitleDownloadExecutorService.use((owner) =>
          owner.execute(context, events, controller.signal)
        )
      })
      const cancel = async (): Promise<void> => {
        controller.abort()
        await done
      }
      return { cancel, pause: cancel }
    }
  }
