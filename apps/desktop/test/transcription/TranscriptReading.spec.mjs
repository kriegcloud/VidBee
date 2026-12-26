// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { createInstance } from 'i18next'
import { createStore, Provider } from 'jotai'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import { AgentModelSelect } from '../../../../packages/ui/src/components/agent-model-select.js'
import { AgentChat } from '../../src/renderer/src/components/agent/AgentChat.js'
import { AsrUpgradeDialog } from '../../src/renderer/src/components/transcript/AsrUpgradeDialog.js'
import { SpeakerCountDialog } from '../../src/renderer/src/components/transcript/SpeakerCountDialog.js'
import { TranscriptPromptGuidance } from '../../src/renderer/src/components/transcript/TranscriptPromptGuidance.js'
import { TranscriptPromptHistory } from '../../src/renderer/src/components/transcript/TranscriptPromptHistory.js'
import { TranscriptSpeakersPane } from '../../src/renderer/src/components/transcript/TranscriptSpeakersPane.js'
import { transcriptWidgetPorts } from '../../src/renderer/src/composition/TranscriptWidgets.js'
import { ipcServices } from '../../src/renderer/src/lib/ipc.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

vi.hoisted(() => {
  Object.assign(window, {
    electron: {
      ipcRenderer: { invoke: async () => undefined, on: () => ({}), removeListener() {} }
    },
    api: { on: () => () => undefined, removeListener() {}, send() {} },
    getUser: async () => null
  })
})
vi.mock('../../src/renderer/src/lib/ipc.js', () => {
  const ai = {
    createAgentThread: vi.fn(),
    deleteAgentThread: vi.fn(),
    getAgentComposerOptions: vi.fn(async () => ({
      models: [{ value: 'cloud', label: 'Cloud' }],
      selected: 'cloud'
    })),
    getAgentEvents: vi.fn(async () => ({ snapshot: null })),
    getAgentThinkingOptions: vi.fn(async () => ({ levels: ['off'], defaultLevel: 'off' })),
    getAgentThread: vi.fn(),
    listAgentHistory: vi.fn(),
    renameAgentThread: vi.fn(),
    sendAgentMessage: vi.fn()
  }
  return {
    ipcServices: { account: { getAiCredits: async () => null }, ai, fs: {} },
    ipcEvents: { on: vi.fn(() => vi.fn()), removeListener: vi.fn() }
  }
})
// The brand icons come from a build plugin that the tests do not load.
vi.mock('../../../../packages/ui/src/components/ai-provider-icon.js', () => ({
  AiProviderIcon: () => null,
  aiModelIconComponent: () => () => null,
  aiProviderIconComponent: () => () => null
}))
vi.mock('../../src/renderer/src/components/settings/asr-family-icon.js', () => ({
  AsrFamilyIcon: () => null
}))
// The real list is virtual and shows no rows without a layout.
vi.mock('../../../../packages/ui/src/components/agent-workspace.js', async (importOriginal) => ({
  ...(await importOriginal()),
  AgentHistoryList: ({ emptyLabel, groups, loaded, onDelete, onRename }) =>
    createElement(
      'div',
      null,
      loaded && groups.length === 0 ? emptyLabel : null,
      groups
        .flatMap((group) => group.items)
        .flatMap((item) => [
          createElement(
            'button',
            { key: `r${item.id}`, onClick: () => onRename(item), type: 'button' },
            `rename ${item.id}`
          ),
          createElement(
            'button',
            { key: `d${item.id}`, onClick: () => onDelete(item), type: 'button' },
            `delete ${item.id}`
          )
        ])
    )
}))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
// The browser stand-in rejects a cancelled animation, which a real browser does not report.
Reflect.deleteProperty(Element.prototype, 'animate')

const { ai } = ipcServices
const { agentChat, transcript } = en
const noop = () => undefined
const find = (selector) => document.querySelector(selector)
const button = (text) =>
  [...document.querySelectorAll('button')].find((node) => node.textContent.trim() === text)
const click = (node) => act(async () => node.click())
const alerts = () =>
  [...document.querySelectorAll('[role="alert"]')].map((node) => node.textContent)

const mounted = (check) =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      const store = createStore()
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          act(() => root.unmount())
          host.remove()
          for (const mock of Object.values(ai)) {
            mock.mockClear()
          }
        })
      )
      yield* fromPromise(async () => {
        const i18n = createInstance()
        await i18n.init({ lng: 'en', resources: { en: { translation: en } } })
        const render = (component, props) =>
          act(async () =>
            root.render(
              component === null
                ? null
                : createElement(
                    Provider,
                    { store },
                    createElement(I18nextProvider, { i18n }, createElement(component, props))
                  )
            )
          )
        await check({ host, render })
      })
    })
  )

const thread = (id, promptId = 'chat') => ({
  id,
  downloadId: 'agent-workspace',
  promptId,
  leafId: null,
  seq: 1,
  title: '',
  messages: [],
  runs: [],
  artifacts: [],
  images: [],
  updatedAt: 1
})

it.live('keeps a chat draft per conversation and clears it only after a successful send', () =>
  mounted(async ({ render }) => {
    ai.getAgentThread.mockImplementation(async ({ threadId }) => ({
      ...thread(threadId),
      downloadId: 'video'
    }))
    const props = (threadId, extra) => ({
      downloadId: 'video',
      hasProvider: true,
      settingsReady: true,
      hasStoredTranscript: true,
      threadId,
      ...extra
    })
    const text = () => find('[contenteditable="true"]')?.textContent
    await render(AgentChat, props('one', { initialDraft: 'A long question' }))
    await vi.waitFor(() => expect(text()).toBe('A long question'))
    await render(AgentChat, props('two'))
    await vi.waitFor(() => expect(text()).toBe(''))
    await render(null)
    await render(AgentChat, props('one'))
    await vi.waitFor(() => expect(text()).toBe('A long question'))

    ai.sendAgentMessage.mockRejectedValueOnce(new Error('E_RAW'))
    await click(find(`button[aria-label="${agentChat.send}"]`))
    await vi.waitFor(() => expect(alerts()).toEqual([agentChat.sendFailed]))
    expect(find('details').textContent).toContain('E_RAW')
    await vi.waitFor(() => expect(text()).toBe('A long question'))

    ai.sendAgentMessage.mockResolvedValueOnce({ ...thread('one'), downloadId: 'video', seq: 2 })
    await click(find(`button[aria-label="${agentChat.send}"]`))
    await vi.waitFor(() => expect(ai.sendAgentMessage).toHaveBeenCalledTimes(2))
    await render(null)
    await render(AgentChat, props('one'))
    await vi.waitFor(() => expect(find('[contenteditable="true"]')).not.toBeNull())
    expect(text()).toBe('')
  })
)

it.live('says that a conversation did not load, and loads it on Try again', () =>
  mounted(async ({ render }) => {
    ai.createAgentThread.mockRejectedValueOnce(new Error('SQLITE_BUSY'))
    ai.createAgentThread.mockResolvedValue(thread('new'))
    await render(AgentChat, { hasProvider: true, settingsReady: true })
    await vi.waitFor(() => expect(alerts()).toEqual([agentChat.loadFailed]))
    expect(find('details').textContent).toContain('SQLITE_BUSY')
    await click(find('[data-testid="agent-chat-retry"]'))
    await vi.waitFor(() => expect(alerts()).toEqual([]))
    expect(ai.createAgentThread).toHaveBeenCalledTimes(2)
  })
)

it.live('offers a failed automatic prompt again, without the empty text', () =>
  mounted(async ({ host, render }) => {
    const summary = { ...thread('sum', 'summary'), downloadId: 'video' }
    ai.getAgentThread.mockResolvedValue(summary)
    ai.sendAgentMessage.mockRejectedValueOnce(new Error('offline'))
    ai.sendAgentMessage.mockResolvedValue({ ...summary, seq: 2 })
    await render(AgentChat, {
      downloadId: 'video',
      hasProvider: true,
      hasStoredTranscript: true,
      prompt: { name: 'summary', content: '', builtin: true },
      settingsReady: true
    })
    await vi.waitFor(() => expect(alerts()).toEqual([agentChat.sendFailed]))
    expect(host.textContent).not.toContain(transcript.promptEmpty)
    await click(find('[data-testid="agent-chat-retry"]'))
    await vi.waitFor(() => expect(ai.sendAgentMessage).toHaveBeenCalledTimes(2))
    expect(alerts()).toEqual([])
  })
)

it.live('leads from the model list to the providers and says that Cloud needs a sign-in', () =>
  mounted(async ({ render }) => {
    const onManageProviders = vi.fn()
    await render(AgentModelSelect, {
      levels: ['off'],
      models: [{ value: 'cloud', label: 'Cloud' }],
      note: agentChat.cloudNeedsSignIn,
      onChange: noop,
      onManageProviders,
      onModelChange: async () => undefined,
      selectedModel: 'cloud',
      t: (key) => key,
      value: 'off'
    })
    await click(find('[data-testid="agent-thinking-select"]'))
    await click(find('[data-testid="agent-model-submenu-trigger"]'))
    expect(document.body.textContent).toContain(agentChat.cloudNeedsSignIn)
    await click(find('[data-testid="agent-manage-providers"]'))
    expect(onManageProviders).toHaveBeenCalledOnce()
    expect(find('[data-testid="agent-model-menu"]')).toBeNull()
  })
)

const chat = { ...thread('chat-1'), title: 'Old title', running: false, updatedAt: Date.now() }
const history = {
  currentDownloadId: 'video',
  currentPromptId: null,
  onDeleted: noop,
  onOpenChange: noop,
  onSelect: noop,
  open: true,
  promptLabel: (id) => id
}

it.live('shows a failed history load instead of an empty history', () =>
  mounted(async ({ render }) => {
    ai.listAgentHistory.mockRejectedValueOnce(new Error('offline'))
    ai.listAgentHistory.mockResolvedValue([])
    await render(TranscriptPromptHistory, history)
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(transcript.promptHistoryLoadFailed)
    )
    expect(document.body.textContent).not.toContain(transcript.promptHistoryEmpty)
    await click(button(transcript.promptTryAgain))
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain(transcript.promptHistoryEmpty)
    )
    expect(document.body.textContent).not.toContain(transcript.promptHistoryLoadFailed)
  })
)

/** The playback clock standing still at one moment. */
const timeAt = (ms) => ({ read: () => ms, subscribe: () => noop })
const player = {
  currentSpeakerId: null,
  durationMs: 10_000,
  info: { channel: 'Northline' },
  onSeek: noop,
  ports: transcriptWidgetPorts.speakers,
  resolveSpeaker: (id) => id ?? 'nobody',
  segments: [],
  speakers: [],
  time: timeAt(3000)
}
const segment = (id, startMs) => ({
  id,
  startMs,
  endMs: startMs + 1000,
  text: id,
  speakerId: 'rei',
  words: [],
  confidence: null,
  sortIndex: 0
})
const rei = [{ id: 'rei', displayName: 'Rei', sortIndex: 0 }]

it.live('keeps Info and Adjust speakers reachable in the narrow layout', () =>
  mounted(async ({ render }) => {
    const onAdjustSpeakers = vi.fn()
    await render(TranscriptSpeakersPane, {
      ...player,
      canAdjustSpeakers: true,
      compact: true,
      onAdjustSpeakers
    })
    await click(find('[data-testid="transcript-adjust-speakers"]'))
    expect(onAdjustSpeakers).toHaveBeenCalledOnce()
    const toggle = () => find('[data-testid="transcript-compact-info-toggle"]')
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    await click(toggle())
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    expect(find('[data-testid="transcript-compact-info"]').textContent).toContain('Northline')
    await click(toggle())
    expect(find('[data-testid="transcript-compact-info"]')).toBeNull()
  })
)

it.live('leaves the speakers tab when the speakers are gone', () =>
  mounted(async ({ host, render }) => {
    await render(TranscriptSpeakersPane, { ...player, segments: [segment('a', 0)], speakers: rei })
    await click(find('[data-testid="transcript-tab-speakers"]'))
    await render(TranscriptSpeakersPane, player)
    expect(find('[data-testid="transcript-tab-info"]').getAttribute('aria-selected')).toBe('true')
    expect(host.textContent).toContain('Northline')
  })
)

it.live('sends a key press on a timeline to the next segment of that speaker', () =>
  mounted(async ({ render }) => {
    const onSeek = vi.fn()
    const props = {
      ...player,
      onSeek,
      resolveSpeaker: () => 'Rei',
      segments: [segment('a', 1000), segment('b', 6000)],
      speakers: rei
    }
    const track = () => find('button[aria-label="Jump to the next part by Rei"]')
    await render(TranscriptSpeakersPane, props)
    await click(track())
    await render(TranscriptSpeakersPane, { ...props, time: timeAt(9000) })
    await click(track())
    expect(onSeek.mock.calls).toEqual([[6], [1]])
    track().getBoundingClientRect = () => ({ left: 0, width: 100 })
    await act(async () =>
      track().dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, detail: 1 }))
    )
    expect(onSeek).toHaveBeenLastCalledWith(5)
  })
)

it.live('lets the person open the sign-in page again', () =>
  mounted(async ({ render }) => {
    const requestAuth = vi.fn(async () => undefined)
    Object.assign(window, {
      onAuthenticated: () => noop,
      onAuthError: () => noop,
      requestAuth
    })
    await render(TranscriptPromptGuidance, { errorCode: 'sign-in-required' })
    await click(button(en.settings.account.signIn))
    const again = button(transcript.promptSignInReopen)
    expect(again.disabled).toBe(false)
    await click(again)
    expect(requestAuth).toHaveBeenCalledTimes(2)
  })
)

const run = (invoke, onSuccess, onError, onSettled) =>
  void invoke().then(onSuccess, onError).finally(onSettled)

it.live('shows loading, failure and Try again for the transcription models', () =>
  mounted(async ({ render }) => {
    let finish
    const status = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            finish = reject
          })
      )
      .mockResolvedValue({ downloads: [], recommended: [], tiers: [] })
    await render(AsrUpgradeDialog, {
      currentTier: null,
      downloadId: 'video',
      onOpenChange: noop,
      onUpgraded: noop,
      open: true,
      ports: { ...transcriptWidgetPorts.upgrade, AsrModelRow: () => null, run, status }
    })
    expect(document.body.textContent).toContain(transcript.modelsLoading)
    await act(async () => finish(new Error('raw text')))
    expect(alerts().join()).toContain(transcript.modelsLoadFailed)
    expect(document.body.textContent).not.toContain('raw text')
    await click(button(transcript.promptTryAgain))
    expect(alerts()).toEqual([])
    expect(document.body.textContent).not.toContain(transcript.modelsLoading)
  })
)

it.live('keeps the speaker dialog open with a translated error', () =>
  mounted(async ({ render }) => {
    const onOpenChange = vi.fn()
    await render(SpeakerCountDialog, {
      currentCount: null,
      downloadId: 'video',
      onOpenChange,
      onUpdated: noop,
      open: true,
      ports: {
        ...transcriptWidgetPorts.speakerCount,
        rediarize: async () => {
          throw new Error('raw text')
        },
        run
      }
    })
    await click(button(transcript.speakerCount.apply))
    expect(alerts()).toEqual([transcript.speakerCount.failed])
    expect(onOpenChange).not.toHaveBeenCalled()
  })
)

it.live('says that a model or speaker change failed after its dialog closed', () =>
  mounted(async ({ render }) => {
    const { toast } = await import('sonner')
    const toastError = vi.spyOn(toast, 'error').mockReturnValue('')
    let fail
    const pending = () =>
      new Promise((_, reject) => {
        fail = reject
      })
    const dialogs = [
      [
        SpeakerCountDialog,
        {
          currentCount: null,
          onUpdated: noop,
          ports: { ...transcriptWidgetPorts.speakerCount, rediarize: pending, run }
        },
        transcript.speakerCount.apply,
        transcript.speakerCount.failed
      ],
      [
        AsrUpgradeDialog,
        {
          currentTier: null,
          onUpgraded: noop,
          ports: {
            ...transcriptWidgetPorts.upgrade,
            AsrModelRow: ({ onSelect, tier }) =>
              createElement('button', { onClick: () => onSelect(tier), type: 'button' }, tier),
            run,
            status: async () => ({ downloads: [], recommended: [], tiers: [] }),
            upgrade: pending
          }
        },
        undefined,
        transcript.changeModelFailed
      ]
    ]
    for (const [Dialog, props, start, message] of dialogs) {
      const show = (open) =>
        render(Dialog, { ...props, downloadId: 'video', onOpenChange: noop, open })
      await show(true)
      const first = () => find('[role="dialog"] button')
      await vi.waitFor(() => expect(start ? button(start) : first()).toBeTruthy())
      await click(start ? button(start) : first())
      await show(false)
      await act(async () => fail(new Error('raw text')))
      expect(toastError.mock.calls).toEqual([[message]])
      toastError.mockClear()
      // The next look at the dialog starts without the old message.
      await show(true)
      expect(alerts()).toEqual([])
      await show(false)
    }
    toastError.mockRestore()
  })
)

const input = (field, value) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

// The drawer holds the focus and switches the pointer off outside itself.
const usable = (element) => {
  element.focus()
  let top = element
  while (top && !top.style.pointerEvents) {
    top = top.parentElement
  }
  return document.activeElement === element && top?.style.pointerEvents !== 'none'
}
const pressEscape = () =>
  act(async () =>
    document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
    )
  )

it.live('keeps the questions of the history drawer usable, and Escape closes only them', () =>
  mounted(async ({ render }) => {
    ai.listAgentHistory.mockResolvedValue([chat])
    const onOpenChange = vi.fn()
    await render(TranscriptPromptHistory, { ...history, onOpenChange })
    await vi.waitFor(() => expect(button('rename chat-1')).toBeDefined())
    for (const [start, control] of [
      [
        'rename chat-1',
        () => find(`input[aria-label="${transcript.promptHistoryRenamePlaceholder}"]`)
      ],
      ['delete chat-1', () => button(transcript.promptHistoryDelete)]
    ]) {
      button(start).focus()
      await click(button(start))
      await vi.waitFor(() =>
        expect(find('[data-slot="dialog-content"]').contains(document.activeElement), start).toBe(
          true
        )
      )
      expect(usable(control()), start).toBe(true)
      await pressEscape()
      await vi.waitFor(() => expect(find('[data-slot="dialog-content"]')).toBeNull())
      expect(onOpenChange, start).not.toHaveBeenCalled()
    }
    await pressEscape()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
)

it.live('renames a conversation with Enter, once, and keeps the dialog open on failure', () =>
  mounted(async ({ render }) => {
    ai.listAgentHistory.mockResolvedValue([chat])
    let fail
    ai.renameAgentThread.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = reject
        })
    )
    ai.renameAgentThread.mockResolvedValue([{ ...chat, title: 'New title' }])
    await render(TranscriptPromptHistory, history)
    await vi.waitFor(() => expect(button('rename chat-1')).toBeDefined())
    await click(button('rename chat-1'))
    const field = () => find(`input[aria-label="${transcript.promptHistoryRenamePlaceholder}"]`)
    await act(async () => input(field(), 'New title'))
    const submit = () => act(async () => field().form.requestSubmit())
    await submit()
    await submit()
    expect(ai.renameAgentThread).toHaveBeenCalledOnce()
    expect(button(transcript.promptHistoryRenameSave).disabled).toBe(true)
    expect(button(transcript.promptHistoryDeleteCancel).disabled).toBe(true)
    await act(async () => fail(new Error('offline')))
    expect(alerts()).toEqual([transcript.promptHistoryRenameFailed])
    expect(field().value).toBe('New title')
    await submit()
    expect(ai.renameAgentThread).toHaveBeenLastCalledWith({
      threadId: 'chat-1',
      title: 'New title'
    })
    expect(field()).toBeNull()
  })
)

it.live('deletes a conversation once and shows a failure in the dialog', () =>
  mounted(async ({ render }) => {
    const onDeleted = vi.fn()
    ai.listAgentHistory.mockResolvedValue([chat])
    ai.deleteAgentThread.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([])
    await render(TranscriptPromptHistory, { ...history, onDeleted })
    await vi.waitFor(() => expect(button('delete chat-1')).toBeDefined())
    await click(button('delete chat-1'))
    const confirm = () => button(transcript.promptHistoryDelete)
    await click(confirm())
    expect(alerts()).toEqual([transcript.promptHistoryDeleteFailed])
    expect(onDeleted).not.toHaveBeenCalled()
    await act(async () => {
      confirm().click()
      confirm().click()
    })
    expect(ai.deleteAgentThread).toHaveBeenCalledTimes(2)
    expect(onDeleted).toHaveBeenCalledOnce()
    expect(confirm()).toBeUndefined()
  })
)
