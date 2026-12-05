import { TabUnderline } from '@renderer/components/transcript/TabUnderline'
import { TranscriptPromptHistory } from '@renderer/components/transcript/TranscriptPromptHistory'
import { TranscriptPromptPane } from '@renderer/components/transcript/TranscriptPromptPane'
import { usePromptRunStatuses } from '@renderer/hooks/use-prompt-run'
import { aiPromptLabel } from '@renderer/lib/ai-prompt-label'
import { ipcEvents, ipcServices } from '@renderer/lib/ipc'
import { logger } from '@renderer/lib/logger'
import { prefersReducedMotion } from '@renderer/lib/TranscriptFollow.model'
import { findTranscriptTab, scrollTranscriptTabIntoView } from '@renderer/lib/transcript-tab-scroll'
import {
  startTypedViewTransition,
  TRANSCRIPT_VT_TAB
} from '@renderer/lib/transcript-view-transition'
import { pendingPromptTabAtom } from '@renderer/store/transcript-prompt-tab'
import { AGENT_WORKSPACE_ID, type AgentRunEvent, type AgentThreadSummary } from '@shared/agent-chat'
import {
  buildOverviewPromptTranscriptText,
  buildPromptTranscriptText
} from '@shared/ai-prompt-text'
import type { AiSettingsSnapshot } from '@shared/ai-types'
import { useNavigate } from '@tanstack/react-router'
import { AgentWorkspaceTabs } from '@vidbee/ui/components/agent-workspace'
import { useAtom } from 'jotai'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type CatalogMemoryEntry,
  mergeCatalogList,
  rememberCatalog
} from '../../../compatibility/shared/agent-thread-patch'
import {
  AI_CHAT_PROMPT_ID,
  AI_OVERVIEW_PROMPT_ID,
  agentChatPrompt,
  isTranscriptSkillVisible,
  partitionTranscriptPromptTabs
} from '../../../compatibility/shared/ai-prompts'
import type { TranscriptSidePanelPorts } from '../pages/TranscriptRoute.props'

/**
 * Whether a completed or failed prompt result has already been opened.
 *
 * @param downloadId Current transcript id.
 * @param promptId Prompt tab id.
 * @param tab Active tab id.
 * @param updatedAt Run timestamp, if any.
 * @param viewedAt Opened-run timestamps by download and prompt.
 */
function isPromptTabViewed(
  downloadId: string,
  promptId: string,
  tab: string,
  updatedAt: number | undefined,
  viewedAt: Record<string, number>
): boolean {
  return tab === promptId || viewedAt[`${downloadId}:${promptId}`] === updatedAt
}

/** Own the existing prompt settings and Agent callbacks at the transcript route boundary. */
export const useTranscriptConversation: TranscriptSidePanelPorts['useConversation'] = (
  {
    collapsed,
    currentTimeMs,
    downloadId,
    failed = false,
    noSpeech,
    onOpenDownload,
    onRouteTabChange,
    onSeek,
    promptsReady,
    resolveSpeaker,
    routeTab,
    routeThreadId,
    running,
    segments,
    sourceCover,
    sourceDurationMs,
    sourceByline,
    sourceTitle,
    sourceUrl,
    transcriptLanguage,
    transcriptOrigin,
    hasStoredTranscript = false
  },
  captionTab
) => {
  const navigate = useNavigate()
  const { t } = useTranslation()
  const [pendingTab, setPendingTab] = useAtom(pendingPromptTabAtom)
  const tabsRef = useRef<HTMLDivElement>(null)
  const [snapshot, setSnapshot] = useState<AiSettingsSnapshot | null>(null)
  const [tab, setTab] = useState(routeTab ?? 'transcript')
  const [threadId, setThreadId] = useState<string | null>(routeThreadId ?? null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [videoThreads, setVideoThreads] = useState<AgentThreadSummary[]>([])
  const [chatLaunchDraft, setChatLaunchDraft] = useState<{
    threadId: string
    text: string
  } | null>(null)
  const [openChatIdsByVideo, setOpenChatIdsByVideo] = useState<Record<string, string[]>>(() =>
    routeTab === AI_CHAT_PROMPT_ID && routeThreadId ? { [downloadId]: [routeThreadId] } : {}
  )
  const [viewedAt, setViewedAt] = useState<Record<string, number>>({})
  const tabsViewportRef = useRef<HTMLDivElement>(null)
  const scrolledDownloadIdRef = useRef(downloadId)
  const scrolledTabIdRef = useRef<string | null>(null)
  const canUsePrompts = promptsReady ?? !running
  /**
   * Same wait control while the file is still downloading and after it finishes,
   * until a transcript exists. No-speech and failed runs keep the guidance.
   */
  const canWaitForTranscript = !(canUsePrompts || noSpeech || failed)

  /**
   * Load installed skills, sidebar preferences and the active provider.
   */
  const refresh = useCallback(async (): Promise<void> => {
    try {
      setSnapshot(await ipcServices.ai.getSnapshot())
    } catch (error) {
      logger.error('Failed to load AI prompts for transcript', error)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const listener = ipcEvents.on('ai:settings-changed', () => void refresh())
    return () => ipcEvents.removeListener('ai:settings-changed', listener)
  }, [refresh])

  /**
   * Close the overflow prompt menu.
   */
  const closeMenu = useCallback((): void => {
    setMenuOpen(false)
  }, [])

  /**
   * Switch the visible conversation, close menus, and keep the chip in view.
   *
   * @param id Transcript tab, prompt id, or blank-chat id.
   * @param nextThreadId Specific thread from history or New chat; omitted for prompt tabs.
   */
  const selectConversation = useCallback(
    (id: string, nextThreadId: string | null = null): void => {
      if (id === tab && nextThreadId === threadId) {
        closeMenu()
        setHistoryOpen(false)
        return
      }
      startTypedViewTransition(() => {
        const nextThread = id === 'transcript' ? null : nextThreadId
        setTab(id)
        setThreadId(nextThread)
        closeMenu()
        setHistoryOpen(false)
        onRouteTabChange?.(id, nextThread)
      }, [TRANSCRIPT_VT_TAB])
    },
    [closeMenu, onRouteTabChange, tab, threadId]
  )

  /**
   * Keep a chat thread visible on the tab bar without deleting it.
   *
   * @param id Thread to show.
   */
  const openChatTab = useCallback(
    (id: string): void => {
      setOpenChatIdsByVideo((current) => {
        const open = current[downloadId] ?? []
        if (open.includes(id)) {
          return current
        }
        return { ...current, [downloadId]: [...open, id] }
      })
    },
    [downloadId]
  )

  /**
   * Hide a chat tab. The conversation stays in history.
   *
   * @param id Thread to hide.
   */
  const closeChatTab = useCallback(
    (id: string): void => {
      setOpenChatIdsByVideo((current) => ({
        ...current,
        [downloadId]: (current[downloadId] ?? []).filter((entry) => entry !== id)
      }))
      if (threadId === id) {
        selectConversation('transcript', null)
      }
    },
    [downloadId, selectConversation, threadId]
  )

  /**
   * Switch tab, close the overflow menu, and keep the chip in view.
   *
   * @param id Transcript tab or prompt id.
   */
  const selectTab = useCallback(
    (id: string): void => {
      selectConversation(id, null)
    },
    [selectConversation]
  )

  /**
   * Open a history conversation: switch prompt on this video, or navigate to another.
   *
   * @param item History row that was chosen.
   */
  const openHistoryItem = useCallback(
    (item: AgentThreadSummary): void => {
      setHistoryOpen(false)
      if (item.downloadId === AGENT_WORKSPACE_ID) {
        void navigate({ to: '/chat', search: { thread: item.id } })
        return
      }
      if (item.promptId === AI_CHAT_PROMPT_ID) {
        openChatTab(item.id)
      }
      if (item.downloadId === downloadId) {
        selectConversation(item.promptId, item.id)
        return
      }
      setPendingTab({
        downloadId: item.downloadId,
        promptId: item.promptId,
        threadId: item.id
      })
      onOpenDownload?.(item.downloadId, { promptId: item.promptId, threadId: item.id })
    },
    [downloadId, navigate, onOpenDownload, openChatTab, selectConversation, setPendingTab]
  )

  /**
   * Leave a deleted conversation so the prompt tab does not recreate and auto-run it.
   *
   * @param item Conversation that was removed.
   */
  const onHistoryDeleted = useCallback(
    (item: AgentThreadSummary): void => {
      setVideoThreads((current) => current.filter((thread) => thread.id !== item.id))
      setOpenChatIdsByVideo((current) => ({
        ...current,
        [downloadId]: (current[downloadId] ?? []).filter((id) => id !== item.id)
      }))
      if (
        item.id === threadId ||
        (item.downloadId === downloadId && item.promptId === tab && !threadId)
      ) {
        selectConversation('transcript', null)
      }
    },
    [downloadId, selectConversation, tab, threadId]
  )

  /**
   * Reload this video's conversations so new chats stay on the tab bar.
   */
  const catalogMemory = useRef(new Map<string, CatalogMemoryEntry>())
  const catalogClock = useRef(0)
  const refreshVideoThreads = useCallback(async (): Promise<void> => {
    const seen = catalogClock.current
    try {
      const rows = await ipcServices.ai.listAgentThreads({ downloadId })
      setVideoThreads(mergeCatalogList(rows, catalogMemory.current, seen, { downloadId }))
    } catch (error) {
      logger.error('Failed to load video conversations', error)
    }
  }, [downloadId])

  /**
   * Start a new Agent chat on this video, optionally seeding an unsent composer draft.
   */
  const startNewChat = useCallback(
    async (initialDraft = ''): Promise<void> => {
      try {
        const thread = await ipcServices.ai.createAgentThread({ downloadId })
        setChatLaunchDraft(initialDraft ? { threadId: thread.id, text: initialDraft } : null)
        await refreshVideoThreads()
        openChatTab(thread.id)
        selectConversation(AI_CHAT_PROMPT_ID, thread.id)
      } catch (error) {
        logger.error('Failed to start a new chat', error)
      }
    },
    [downloadId, openChatTab, refreshVideoThreads, selectConversation]
  )

  /** Consume the initial draft after the new chat has hydrated, so reopening it never refills it. */
  const consumeChatLaunchDraft = useCallback((id: string): void => {
    setChatLaunchDraft((current) => (current?.threadId === id ? null : current))
  }, [])

  useEffect(() => {
    if (!onRouteTabChange) {
      return
    }
    const nextTab = routeTab ?? 'transcript'
    const nextThread = routeThreadId ?? null
    setTab((current) => (current === nextTab ? current : nextTab))
    setThreadId((current) => (current === nextThread ? current : nextThread))
    if (nextTab === AI_CHAT_PROMPT_ID && nextThread) {
      openChatTab(nextThread)
    }
  }, [onRouteTabChange, openChatTab, routeTab, routeThreadId])

  useEffect(() => {
    if (!pendingTab || pendingTab.downloadId !== downloadId) {
      return
    }
    if (pendingTab.promptId === AI_CHAT_PROMPT_ID && pendingTab.threadId) {
      openChatTab(pendingTab.threadId)
    }
    selectConversation(pendingTab.promptId, pendingTab.threadId ?? null)
    setPendingTab(null)
  }, [downloadId, openChatTab, pendingTab, selectConversation, setPendingTab])

  useEffect(() => {
    catalogMemory.current = new Map()
    catalogClock.current = 0
    void refreshVideoThreads()
    const listener = ipcEvents.on('ai:agent-event', (...args: unknown[]) => {
      const event = args[0] as AgentRunEvent
      const notice = event?.catalog
      if (!notice) {
        return
      }
      const owner = notice.kind === 'remove' ? notice.downloadId : notice.summary.downloadId
      if (owner !== downloadId) {
        return
      }
      const next = rememberCatalog(catalogMemory.current, notice)
      if (!next.applied) {
        return
      }
      catalogMemory.current = next.memory
      catalogClock.current = Math.max(catalogClock.current, notice.revision)
      setVideoThreads((current) =>
        mergeCatalogList(current, catalogMemory.current, notice.revision - 1, { downloadId })
      )
    })
    const repair = (): void => {
      void refreshVideoThreads()
    }
    window.addEventListener('focus', repair)
    window.addEventListener('online', repair)
    return () => {
      ipcEvents.removeListener('ai:agent-event', listener)
      window.removeEventListener('focus', repair)
      window.removeEventListener('online', repair)
    }
  }, [downloadId, refreshVideoThreads])

  const openChatIds = openChatIdsByVideo[downloadId] ?? []
  const chatThreads = openChatIds
    .map((id) =>
      videoThreads.find((thread) => thread.id === id && thread.promptId === AI_CHAT_PROMPT_ID)
    )
    .filter((thread): thread is AgentThreadSummary => Boolean(thread))
  const activeTabId = tab === AI_CHAT_PROMPT_ID ? (threadId ?? tab) : tab
  const activeTabPresent =
    tab === AI_CHAT_PROMPT_ID
      ? chatThreads.some((thread) => thread.id === activeTabId)
      : tab === 'transcript' ||
        Boolean(
          snapshot?.prompts.some(
            (prompt) => prompt.name === tab && isTranscriptSkillVisible(prompt)
          )
        )

  useLayoutEffect(() => {
    if (collapsed || !activeTabPresent) {
      return
    }
    const viewport = tabsViewportRef.current
    const list = tabsRef.current
    if (!(viewport && list)) {
      return
    }
    if (scrolledDownloadIdRef.current !== downloadId) {
      scrolledDownloadIdRef.current = downloadId
      scrolledTabIdRef.current = null
    }
    const behavior =
      prefersReducedMotion() ||
      scrolledTabIdRef.current === null ||
      scrolledTabIdRef.current === activeTabId
        ? 'auto'
        : 'smooth'
    let frame = 0
    /** Reveal the selected chip after tab insertion and scroll-area layout have settled. */
    const revealActiveTab = (): void => {
      const activeTab = findTranscriptTab(list, activeTabId)
      if (!activeTab) {
        return
      }
      scrolledTabIdRef.current = activeTabId
      scrollTranscriptTabIntoView(viewport, activeTab, behavior)
    }
    /** Coalesce layout updates so new and resized tabs use their final bounds. */
    const scheduleReveal = (): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(revealActiveTab)
    }
    const observer = new ResizeObserver(scheduleReveal)
    observer.observe(list)
    observer.observe(viewport)
    scheduleReveal()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [activeTabId, activeTabPresent, collapsed, downloadId])

  const allPrompts = snapshot?.prompts ?? []
  const prompts = allPrompts.filter(isTranscriptSkillVisible)
  const { overview, rest: otherPrompts } = partitionTranscriptPromptTabs(prompts)
  const runStatuses = usePromptRunStatuses(
    downloadId,
    prompts.map((prompt) => prompt.name)
  )

  useEffect(() => {
    if (
      !threadId &&
      snapshot?.prompts.some((prompt) => prompt.name === tab && !isTranscriptSkillVisible(prompt))
    ) {
      selectTab('transcript')
    }
  }, [selectTab, snapshot, tab, threadId])

  useEffect(() => {
    if (tab === 'transcript') {
      return
    }
    const run = runStatuses[tab]
    if (run?.status !== 'completed' && run?.status !== 'error') {
      return
    }
    setViewedAt((prev) => {
      const key = `${downloadId}:${tab}`
      return prev[key] === run.updatedAt ? prev : { ...prev, [key]: run.updatedAt }
    })
  }, [downloadId, runStatuses, tab])

  if (collapsed) {
    return null
  }

  const storedPrompt =
    allPrompts.find(
      (prompt) => prompt.name === tab && (threadId || isTranscriptSkillVisible(prompt))
    ) ?? null
  const activePrompt =
    tab === 'transcript'
      ? null
      : (storedPrompt ?? (tab === AI_CHAT_PROMPT_ID || threadId ? agentChatPrompt() : null))
  const settingsReady = snapshot !== null
  const hasProvider = Boolean(snapshot?.activeProviderId)
  const promptTranscriptText =
    activePrompt?.name === AI_OVERVIEW_PROMPT_ID
      ? buildOverviewPromptTranscriptText(segments, resolveSpeaker, {
          durationMs: sourceDurationMs,
          title: sourceTitle
        })
      : buildPromptTranscriptText(segments, resolveSpeaker)
  const tabs = (
    <AgentWorkspaceTabs
      activeId={activeTabId}
      historyOpen={historyOpen}
      labels={{
        newChat: t('transcript.promptHistoryNew'),
        history: t('transcript.promptHistory'),
        closeHistory: t('transcript.promptHistoryClose'),
        menu: t('transcript.promptMenu'),
        closeTab: t('transcript.promptTabClose')
      }}
      menuOpen={menuOpen}
      onHistory={() => {
        closeMenu()
        setHistoryOpen((current) => !current)
      }}
      onMenuOpenChange={setMenuOpen}
      onNewChat={() => {
        closeMenu()
        void startNewChat()
      }}
      onSelect={(id) => {
        const chat = chatThreads.find((item) => item.id === id)
        if (chat) {
          selectConversation(AI_CHAT_PROMPT_ID, chat.id)
        } else {
          selectTab(id)
        }
      }}
      tabs={[
        captionTab,
        ...[...(overview ? [overview] : []), ...otherPrompts].map((prompt, index) => ({
          id: prompt.name,
          label: aiPromptLabel(prompt, t),
          separate: prompt.name !== AI_OVERVIEW_PROMPT_ID && index === (overview ? 1 : 0),
          status: runStatuses[prompt.name]?.status,
          statusLabel: t(
            runStatuses[prompt.name]?.status === 'running'
              ? 'transcript.promptRunning'
              : runStatuses[prompt.name]?.status === 'error'
                ? 'transcript.promptTabError'
                : 'transcript.promptTabCompleted'
          ),
          viewed: isPromptTabViewed(
            downloadId,
            prompt.name,
            tab,
            runStatuses[prompt.name]?.updatedAt,
            viewedAt
          )
        })),
        ...chatThreads.map((thread) => ({
          id: thread.id,
          label: thread.title.trim() || t('transcript.promptHistoryChat'),
          status: thread.running ? 'running' : undefined,
          viewed: true,
          onClose: () => closeChatTab(thread.id)
        }))
      ]}
      tabsRef={tabsRef}
      underline={<TabUnderline activeId={activeTabId} />}
      viewportRef={tabsViewportRef}
    />
  )
  const active = activePrompt && (
    <TranscriptPromptPane
      currentTimeMs={currentTimeMs}
      downloadId={downloadId}
      hasProvider={hasProvider}
      hasStoredTranscript={hasStoredTranscript}
      initialDraft={chatLaunchDraft?.threadId === threadId ? chatLaunchDraft.text : undefined}
      onSeek={onSeek}
      onThreadChange={consumeChatLaunchDraft}
      prompt={activePrompt}
      ready={canUsePrompts}
      settingsReady={settingsReady}
      sourceByline={sourceByline}
      sourceCover={sourceCover}
      sourceDurationMs={sourceDurationMs}
      sourceTitle={sourceTitle}
      sourceUrl={sourceUrl}
      threadId={threadId}
      transcriptLanguage={transcriptLanguage}
      transcriptOrigin={transcriptOrigin}
      transcriptRunning={canWaitForTranscript}
      transcriptText={promptTranscriptText}
    />
  )
  const history = (
    <TranscriptPromptHistory
      currentDownloadId={downloadId}
      currentPromptId={tab === 'transcript' ? null : tab}
      currentThreadId={threadId}
      onDeleted={onHistoryDeleted}
      onOpenChange={setHistoryOpen}
      onSelect={openHistoryItem}
      open={historyOpen}
      promptLabel={(promptId) => {
        if (promptId === AI_CHAT_PROMPT_ID) {
          return t('transcript.promptHistoryChat')
        }
        const prompt = allPrompts.find((entry) => entry.name === promptId)
        return prompt ? aiPromptLabel(prompt, t) : promptId
      }}
    />
  )
  return {
    tabs,
    activePrompt: active,
    history,
    onTranslate: () => void startNewChat(`$translate ${t('transcript.translateSubtitlesPrompt')}`)
  }
}
