import { TRANSCRIBABLE_TASK_KINDS } from '@vidbee/task-queue-legacy'
import { AI_CHAT_PROMPT_ID } from '../../compatibility/shared/ai-prompts'
import { settingsManager } from '../settings.compatibility'
import { scopedLoggers } from '../utils/logger'
import { openAgentThread, sendAgentMessage } from './agent-chat-runner'
import { aiStore } from './ai-store'
import { peekDesktopTaskQueueRef } from './queue-ref'
import type { TranscriptSnapshot } from './transcript-host'

const finishedDownload = (downloadId: string) => {
  const download = peekDesktopTaskQueueRef()?.get(downloadId)
  return download?.status === 'completed' && TRANSCRIBABLE_TASK_KINDS.has(download.kind)
    ? download
    : null
}

const autoRunPrompts = () =>
  aiStore
    .getSnapshot()
    .prompts.filter(
      (prompt) => prompt.autoRun && !prompt.skillError && prompt.name !== AI_CHAT_PROMPT_ID
    )

/** Whether a stored transcript can start a skill, so its text must be loaded to decide. */
export const autoSkillsNeedText = (downloadId: string, resultKind: string): boolean =>
  resultKind === 'transcript' &&
  finishedDownload(downloadId) !== null &&
  autoRunPrompts().length > 0

/** Start each opted-in skill once when a completed download has usable subtitles. */
export function runAutoSkillsForTranscript(snapshot: TranscriptSnapshot): void {
  if (
    snapshot.record?.resultKind !== 'transcript' ||
    !snapshot.record.segments.some((segment) => segment.text.trim())
  ) {
    return
  }
  const download = finishedDownload(snapshot.downloadTaskId)
  if (!download) {
    return
  }
  for (const prompt of autoRunPrompts()) {
    try {
      const thread = openAgentThread(download.id, prompt.name)
      if (thread.messages.length) {
        continue
      }
      sendAgentMessage({
        downloadId: download.id,
        promptId: prompt.name,
        threadId: thread.id,
        uiLanguage: String(settingsManager.get('language') || 'en'),
        sourceTitle: snapshot.title ?? undefined
      })
    } catch (error) {
      scopedLoggers.ai.warn(
        `Automatic skill run failed: ${JSON.stringify({ downloadId: download.id, promptId: prompt.name, error: error instanceof Error ? error.message : String(error) })}`
      )
    }
  }
}
