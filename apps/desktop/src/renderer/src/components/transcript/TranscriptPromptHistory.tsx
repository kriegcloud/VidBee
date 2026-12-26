import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle
} from '@renderer/components/ui/sheet'
import { ipcEvents, ipcServices } from '@renderer/lib/ipc'
import { logger } from '@renderer/lib/logger'
import { transcriptMapAtom } from '@renderer/store/transcripts'
import type { AgentRunEvent, AgentThreadSummary } from '@shared/agent-chat'
import { AgentHistoryList } from '@vidbee/ui/components/agent-workspace'
import { useAtomValue } from 'jotai'
import type { FormEvent } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type AgentHistoryGroup,
  agentHistoryDisplayTitle,
  groupAgentHistory
} from '../../../../compatibility/shared/agent-history'
import {
  type CatalogMemoryEntry,
  mergeCatalogList,
  rememberCatalog
} from '../../../../compatibility/shared/agent-thread-patch'

interface TranscriptPromptHistoryProps {
  currentDownloadId: string
  currentPromptId: string | null
  currentThreadId?: string | null
  open: boolean
  promptLabel: (promptId: string) => string
  onDeleted: (item: AgentThreadSummary) => void
  onOpenChange: (open: boolean) => void
  onSelect: (item: AgentThreadSummary) => void
}

/**
 * Date-group heading for the conversation history drawer.
 *
 * @param group Group produced by `groupAgentHistory`.
 * @param t i18n function.
 */
function historyGroupLabel(
  group: AgentHistoryGroup<AgentThreadSummary>,
  t: (key: string) => string
): string {
  if (group.kind === 'today') {
    return t('transcript.promptHistoryToday')
  }
  if (group.kind === 'yesterday') {
    return t('transcript.promptHistoryYesterday')
  }
  return group.label ?? ''
}

/**
 * Conversation history drawer for transcript prompt tabs.
 */
export function TranscriptPromptHistory({
  currentDownloadId,
  currentPromptId,
  currentThreadId = null,
  open,
  promptLabel,
  onDeleted,
  onOpenChange,
  onSelect
}: TranscriptPromptHistoryProps) {
  const { t, i18n } = useTranslation()
  const transcripts = useAtomValue(transcriptMapAtom)
  const [items, setItems] = useState<AgentThreadSummary[]>([])
  const [loaded, setLoaded] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<AgentThreadSummary | null>(null)
  const [pendingRename, setPendingRename] = useState<AgentThreadSummary | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [loadFailed, setLoadFailed] = useState(false)
  const reload = useRef<(() => void) | null>(null)
  const [drawer, setDrawer] = useState<HTMLDivElement | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const savingRef = useRef(false)
  const catalogMemory = useRef(new Map<string, CatalogMemoryEntry>())
  const catalogClock = useRef(0)

  const titledItems = useMemo(
    () =>
      items.map((item) => ({
        ...item,
        title: item.title.trim() || transcripts[item.downloadId]?.title?.trim() || ''
      })),
    [items, transcripts]
  )
  const groups = useMemo(
    () => groupAgentHistory(titledItems, Date.now(), i18n.language),
    [i18n.language, titledItems]
  )

  /**
   * Replace the drawer list after a successful history IPC call.
   *
   * @param next Rows returned by main.
   */
  const accept = useCallback((next: AgentThreadSummary[], seen = catalogClock.current): void => {
    setItems(mergeCatalogList(next, catalogMemory.current, seen, { historyOnly: true }))
    setLoaded(true)
    setLoadFailed(false)
  }, [])

  /**
   * Load conversations when the drawer opens and keep them current while it stays open.
   */
  useEffect(() => {
    if (!open) {
      return
    }
    let cancelled = false
    const refresh = (): void => {
      const seen = catalogClock.current
      void ipcServices.ai
        .listAgentHistory()
        .then((next) => {
          if (!cancelled) {
            accept(next, seen)
          }
        })
        .catch((error) => {
          logger.error('Failed to load conversation history', error)
          if (!cancelled) {
            setLoadFailed(true)
          }
        })
    }
    const onEvent = (...args: unknown[]): void => {
      const notice = (args[0] as AgentRunEvent | undefined)?.catalog
      if (cancelled || !notice) {
        return
      }
      const next = rememberCatalog(catalogMemory.current, notice)
      if (!next.applied) {
        return
      }
      catalogMemory.current = next.memory
      catalogClock.current = Math.max(catalogClock.current, notice.revision)
      setItems((current) =>
        mergeCatalogList(current, catalogMemory.current, notice.revision - 1, {
          historyOnly: true
        })
      )
    }
    reload.current = refresh
    refresh()
    const off = ipcEvents.on('ai:agent-event', onEvent)
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    return () => {
      cancelled = true
      reload.current = null
      ipcEvents.removeListener('ai:agent-event', off)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
    }
  }, [accept, open])

  /** Run one change from a dialog. The dialog stays open with an error when it fails. */
  const saveChange = async (
    change: () => Promise<AgentThreadSummary[]>,
    onSaved: () => void,
    logMessage: string
  ): Promise<void> => {
    if (savingRef.current) {
      return
    }
    savingRef.current = true
    setSaving(true)
    setSaveFailed(false)
    const seen = catalogClock.current
    try {
      accept(await change(), seen)
      onSaved()
    } catch (error) {
      logger.error(logMessage, error)
      setSaveFailed(true)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  /** Close both dialogs, unless their request still runs. */
  const closeDialogs = (): void => {
    if (savingRef.current) {
      return
    }
    setSaveFailed(false)
    setPendingDelete(null)
    setPendingRename(null)
  }

  /**
   * Save the title chosen in the rename dialog.
   */
  const confirmRename = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (!(pendingRename && renameDraft.trim())) {
      return
    }
    const threadId = pendingRename.id
    await saveChange(
      () => ipcServices.ai.renameAgentThread({ threadId, title: renameDraft }),
      () => setPendingRename(null),
      'Failed to rename conversation'
    )
  }

  /**
   * Delete the conversation chosen in the confirm dialog.
   */
  const confirmDelete = async (): Promise<void> => {
    if (!pendingDelete) {
      return
    }
    const item = pendingDelete
    await saveChange(
      () => ipcServices.ai.deleteAgentThread(item.id),
      () => {
        setPendingDelete(null)
        onDeleted(item)
      },
      'Failed to delete conversation'
    )
  }

  return (
    <Sheet onOpenChange={onOpenChange} open={open}>
      <SheetContent
        className="flex h-full w-full flex-col gap-0 p-0 sm:max-w-sm"
        data-testid="transcript-prompt-history-drawer"
        onEscapeKeyDown={(event) => {
          // Escape answers the question on top first.
          if (pendingDelete || pendingRename) {
            event.preventDefault()
          }
        }}
        ref={setDrawer}
        side="right"
      >
        <SheetHeader className="shrink-0 space-y-1 border-border/60 border-b px-4 py-3 pe-12 text-start">
          <SheetTitle>{t('transcript.promptHistory')}</SheetTitle>
          <SheetDescription className="sr-only">
            {t('transcript.promptHistoryDescription')}
          </SheetDescription>
        </SheetHeader>
        {loadFailed ? (
          <div className="flex flex-col items-start gap-2 px-5 py-4" role="alert">
            <p className="text-destructive text-sm">{t('transcript.promptHistoryLoadFailed')}</p>
            <Button
              onClick={() => {
                setLoadFailed(false)
                reload.current?.()
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              {t('transcript.promptTryAgain')}
            </Button>
          </div>
        ) : null}
        <AgentHistoryList
          canRename={(item) => item.promptId === 'chat'}
          currentId={
            currentThreadId ??
            titledItems.find(
              (item) => item.downloadId === currentDownloadId && item.promptId === currentPromptId
            )?.id
          }
          emptyLabel={t('transcript.promptHistoryEmpty')}
          groups={groups.map((group) => ({ ...group, label: historyGroupLabel(group, t) }))}
          labels={{
            running: t('transcript.promptRunning'),
            more: t('transcript.promptHistoryMore'),
            rename: t('transcript.promptHistoryRename'),
            delete: t('transcript.promptHistoryDelete')
          }}
          loaded={loaded}
          onDelete={setPendingDelete}
          onRename={(row) => {
            setPendingRename(row)
            setRenameDraft(row.title.trim())
          }}
          onSelect={onSelect}
          title={(item) =>
            agentHistoryDisplayTitle(
              item,
              t('transcript.promptHistoryUntitled'),
              promptLabel(item.promptId)
            )
          }
        />
        {/* The drawer keeps the focus and the pointer to itself, so its questions open inside it. */}
        <Dialog
          onOpenChange={(next) => {
            if (!next) {
              closeDialogs()
            }
          }}
          open={Boolean(pendingDelete)}
        >
          <DialogContent container={drawer} showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>{t('transcript.promptHistoryDeleteTitle')}</DialogTitle>
              <DialogDescription>
                {t('transcript.promptHistoryDeleteDescription')}
              </DialogDescription>
            </DialogHeader>
            {saveFailed ? (
              <p className="text-destructive text-sm" role="alert">
                {t('transcript.promptHistoryDeleteFailed')}
              </p>
            ) : null}
            <DialogFooter>
              <Button disabled={saving} onClick={closeDialogs} type="button" variant="outline">
                {t('transcript.promptHistoryDeleteCancel')}
              </Button>
              <Button
                disabled={saving}
                onClick={() => void confirmDelete()}
                type="button"
                variant="destructive"
              >
                {t('transcript.promptHistoryDelete')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <Dialog
          onOpenChange={(next) => {
            if (!next) {
              closeDialogs()
            }
          }}
          open={Boolean(pendingRename)}
        >
          <DialogContent container={drawer} showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>{t('transcript.promptHistoryRenameTitle')}</DialogTitle>
              <DialogDescription>
                {t('transcript.promptHistoryRenameDescription')}
              </DialogDescription>
            </DialogHeader>
            <form className="contents" onSubmit={(event) => void confirmRename(event)}>
              <Input
                aria-label={t('transcript.promptHistoryRenamePlaceholder')}
                maxLength={80}
                onChange={(event) => setRenameDraft(event.target.value)}
                placeholder={t('transcript.promptHistoryRenamePlaceholder')}
                readOnly={saving}
                value={renameDraft}
              />
              {saveFailed ? (
                <p className="text-destructive text-sm" role="alert">
                  {t('transcript.promptHistoryRenameFailed')}
                </p>
              ) : null}
              <DialogFooter>
                <Button disabled={saving} onClick={closeDialogs} type="button" variant="outline">
                  {t('transcript.promptHistoryDeleteCancel')}
                </Button>
                <Button disabled={saving || !renameDraft.trim()} type="submit">
                  {t('transcript.promptHistoryRenameSave')}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </SheetContent>
    </Sheet>
  )
}
