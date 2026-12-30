import { Button } from '@renderer/components/ui/button'
import { ContextMenuItem } from '@renderer/components/ui/context-menu'
import { ipcServices } from '@renderer/lib/ipc'
import { logger } from '@renderer/lib/logger'
import { AGENT_WORKSPACE_ID } from '@shared/agent-chat'
import { useNavigate } from '@tanstack/react-router'
import * as Effect from 'effect/Effect'
import { Loader2, Sparkles } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AI_CHAT_PROMPT_ID } from '../../../../compatibility/shared/ai-prompts'
import { runDownloadTroubleshoot } from './AiTroubleshoot.program'

/** Open a dedicated diagnostic conversation and durably send one task-specific request. */
export function DownloadTroubleshootButton({
  taskId,
  report,
  grouped = false
}: {
  taskId: string
  report?: string | (() => Promise<string>)
  grouped?: boolean
}) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)

  /** Admit before navigating so revisiting or reloading Chat cannot resend the request. */
  async function troubleshoot(): Promise<void> {
    if (pending.current) {
      return
    }
    pending.current = true
    setBusy(true)
    try {
      await Effect.runPromise(
        runDownloadTroubleshoot({
          diagnoseText: grouped
            ? t('download.diagnostics.prompt')
            : t('download.troubleshootPrompt', { taskId }),
          report: typeof report === 'function' ? await report() : report,
          uiLanguage: i18n.language,
          workspaceDownloadId: AGENT_WORKSPACE_ID,
          chatPromptId: AI_CHAT_PROMPT_ID,
          createThread: (downloadId) =>
            Effect.tryPromise({
              try: () => ipcServices.ai.createAgentThread({ downloadId }),
              catch: (error) => error
            }).pipe(Effect.orDie),
          sendMessage: (payload) =>
            Effect.tryPromise({
              try: () => ipcServices.ai.sendAgentMessage(payload),
              catch: (error) => error
            }).pipe(Effect.orDie),
          onNavigate: (threadId) =>
            Effect.tryPromise({
              try: () => navigate({ to: '/chat', search: { thread: threadId } }),
              catch: (error) => error
            }).pipe(Effect.orDie)
        })
      )
    } catch (error) {
      logger.error('Failed to start download troubleshooting:', error)
      toast.error(t('download.troubleshootFailed'))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  if (grouped) {
    return (
      <ContextMenuItem disabled={busy} onSelect={() => void troubleshoot()}>
        <Sparkles className="size-4" />
        {t('download.diagnostics.selected')}
      </ContextMenuItem>
    )
  }
  return (
    <Button
      className="h-6 gap-1 px-1.5 text-[10px] [&_svg]:size-3"
      disabled={busy}
      onClick={(event) => {
        event.stopPropagation()
        void troubleshoot()
      }}
      size="sm"
      type="button"
      variant="default"
    >
      {busy ? <Loader2 className="size-3 animate-spin" /> : <Sparkles className="size-3" />}
      {t('download.troubleshoot')}
    </Button>
  )
}
