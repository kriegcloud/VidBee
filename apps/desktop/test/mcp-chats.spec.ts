import { randomUUID } from 'node:crypto'
import { it } from '@effect/vitest'
import { beforeEach, describe, expect, vi } from 'vitest'
import { AGENT_WORKSPACE_ID, type AgentChatRun, type AgentThread } from '../src/shared/agent-chat'

const runner = vi.hoisted(() => ({
  attachAgentImages: vi.fn(),
  createAgentThread: vi.fn(),
  decideAgentTool: vi.fn(),
  deleteAgentThread: vi.fn(),
  getAgentThinkingOptions: vi.fn(),
  openAgentThread: vi.fn(),
  readAgentEvents: vi.fn(),
  readAgentThinkingOptions: vi.fn(),
  removeAgentImage: vi.fn(),
  renameAgentThread: vi.fn(),
  selectAgentBranch: vi.fn(),
  sendAgentMessage: vi.fn(),
  setAgentThinkingLevel: vi.fn(),
  stopAgentRun: vi.fn()
}))
const store = vi.hoisted(() => ({ get: vi.fn(), listHistory: vi.fn(), listVideoThreads: vi.fn() }))
const images = vi.hoisted(() => ({
  importAgentImageFiles: vi.fn(),
  resolveAgentImageFile: vi.fn()
}))
const prompts = vi.hoisted(() => ({
  getPromptRunSnapshot: vi.fn(),
  startPromptRun: vi.fn(),
  stopPromptRun: vi.fn()
}))
const copy = vi.hoisted(() => vi.fn())
const composer = vi.hoisted(() => vi.fn())
const dislike = vi.hoisted(() => vi.fn())
const transcript = vi.hoisted(() => vi.fn())
const task = vi.hoisted(() => vi.fn())
const aiSettings = vi.hoisted(() => vi.fn())
vi.mock('../src/main/lib/agent-chat-runner', () => runner)
vi.mock('../src/main/lib/agent-chat-store', () => ({ getAgentChatStore: () => store }))
vi.mock('../src/main/lib/agent-image-attachments', () => images)
vi.mock('../src/main/lib/agent-artifacts', () => ({ copyAgentArtifact: copy }))
vi.mock('../src/main/lib/agent-composer', () => ({ getAgentComposerOptions: composer }))
vi.mock('../src/main/lib/ai-prompt-runner', () => prompts)
vi.mock('../src/main/lib/ai-store', () => ({ aiStore: { getSnapshot: aiSettings } }))
vi.mock('../src/main/lib/cloud-device', () => ({ dislikeCloudResult: dislike }))
vi.mock('../src/main/lib/task-queue-host', () => ({
  getDesktopTaskQueue: () => ({ get: task }),
  peekDesktopTaskQueueRef: () => null
}))
vi.mock('../src/main/lib/transcript-host', () => ({ readTranscriptDetail: transcript }))
vi.mock('../src/main/settings.compatibility', () => ({ settingsManager: { get: () => 'en' } }))

import { createMcpAiTools } from '../src/main/mcp/ai-tools'

const tools = createMcpAiTools()
async function invoke(name: string, input: unknown = {}) {
  const tool = tools.find((candidate) => candidate.definition.name === name)
  if (!tool) {
    throw new Error(`Missing tool ${name}`)
  }
  return await tool.execute(input, new AbortController().signal)
}
const run = (fields: Partial<AgentChatRun> = {}): AgentChatRun => ({
  id: 'run-1',
  messageId: 'reply-1',
  status: 'completed',
  error: null,
  model: 'own-model',
  instruction: '',
  createdAt: 1,
  updatedAt: 1,
  rawMessages: [],
  tools: [],
  usage: null,
  ...fields
})
const conversation = (fields: Partial<AgentThread> = {}): AgentThread => ({
  id: 'thread-1',
  downloadId: AGENT_WORKSPACE_ID,
  promptId: 'chat',
  leafId: null,
  seq: 1,
  messages: [],
  runs: [],
  artifacts: [],
  images: [],
  ...fields
})
const reply = {
  id: 'reply-1',
  role: 'assistant' as const,
  text: 'An answer',
  thinking: '',
  createdAt: 1,
  parentId: null,
  runId: 'run-1'
}

describe('Desktop conversation tools', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    store.get.mockReturnValue(conversation())
    runner.sendAgentMessage.mockReturnValue(conversation())
    runner.createAgentThread.mockReturnValue(conversation())
    task.mockReturnValue({ id: 'video-1' })
    transcript.mockReturnValue({ record: { segments: [{ text: 'Hello' }] } })
    aiSettings.mockReturnValue({ prompts: [{ name: 'overview' }], activeProviderId: null })
  })

  it('pages selected replies and recent runs without exposing private session data', async () => {
    const target = { threadId: 'thread-1' }
    const text = 'a'.repeat(10_000)
    const runs = Array.from({ length: 21 }, (_, index) =>
      run({
        id: `run-${index}`,
        sessionEntries: ['private session'],
        instruction: 'private prompt'
      })
    )
    store.get.mockReturnValue(
      conversation({
        leafId: reply.id,
        messages: [
          { ...reply, id: 'parent', role: 'user', runId: null, text: 'Question' },
          { ...reply, id: 'other', parentId: 'parent', text: 'Other', thinking: 'private thought' },
          { ...reply, parentId: 'parent', text: `${text}b`, thinking: 'hidden' }
        ],
        runs
      })
    )

    const state = await invoke('get_agent_thread', target)
    expect(store.get).toHaveBeenCalledWith(target.threadId, { sessionEntries: false })
    expect(state).toMatchObject({
      items: [
        { id: 'parent', truncated: false },
        { id: reply.id, text, textLength: 10_001, truncated: true }
      ],
      runs: runs.slice(1).map(({ id }) => ({ id }))
    })
    expect(JSON.stringify(state)).not.toMatch(
      /private session|private prompt|hidden|private thought/
    )
    expect(
      await invoke('get_agent_thread', { ...target, allBranches: true, offset: 1, limit: 1 })
    ).toMatchObject({ items: [{ id: 'other', text: 'Other' }] })
    expect(
      await invoke('get_agent_message', { ...target, messageId: reply.id, offset: 10_000 })
    ).toMatchObject({ text: 'b', nextOffset: null })
    const other = { ...target, messageId: 'other', offset: 5, limit: 3 }
    expect(await invoke('get_agent_message', other)).toMatchObject({
      text: '',
      thinking: undefined,
      nextOffset: null
    })
    expect(await invoke('get_agent_message', { ...other, includeThinking: true })).toMatchObject({
      text: '',
      thinking: 'te ',
      nextOffset: 8
    })
  })

  it('creates a standalone conversation without a media task', async () => {
    expect(await invoke('create_agent_thread')).toMatchObject({ standalone: true })
    expect(runner.createAgentThread).toHaveBeenCalledWith(AGENT_WORKSPACE_ID)
    expect(runner.sendAgentMessage).not.toHaveBeenCalled()
  })

  it('opens the conversation of a skill and starts its first run without a text', async () => {
    runner.openAgentThread.mockReturnValue(conversation({ id: 'thread-2' }))
    await invoke('create_agent_thread', { downloadId: 'video-1', promptId: 'overview' })
    expect(runner.openAgentThread).toHaveBeenCalledWith('video-1', 'overview')
    expect(runner.sendAgentMessage).toHaveBeenCalledWith({
      threadId: 'thread-2',
      downloadId: 'video-1',
      promptId: 'overview',
      uiLanguage: 'en'
    })
  })

  it('refuses an unknown skill, a missing transcript and a skill without a media task', async () => {
    const input = { downloadId: 'video-1', promptId: 'missing' }
    await expect(invoke('create_agent_thread', input)).rejects.toThrow('get_ai_settings')
    await expect(invoke('create_agent_thread', { promptId: 'overview' })).rejects.toThrow(
      'downloadId'
    )
    transcript.mockReturnValue({ record: null })
    await expect(
      invoke('create_agent_thread', { downloadId: 'video-1', promptId: 'overview' })
    ).rejects.toThrow('get_transcript')
    expect(runner.openAgentThread).not.toHaveBeenCalled()
  })

  it('starts the troubleshoot conversation of the window', async () => {
    await invoke('create_agent_thread', { troubleshootTaskId: 'video-1' })
    const [message] = runner.sendAgentMessage.mock.calls[0]
    expect(message.downloadId).toBe(AGENT_WORKSPACE_ID)
    expect(message.text).toMatch(/^\$diagnose-task .*video-1/s)
    task.mockReturnValue(null)
    await expect(invoke('create_agent_thread', { troubleshootTaskId: 'gone' })).rejects.toThrow(
      'list_tasks'
    )
    expect(runner.createAgentThread).toHaveBeenCalledTimes(1)
  })

  it('repeats a reply and answers a card without another text', async () => {
    await invoke('send_agent_message', { threadId: 'thread-1', retryMessageId: 'reply-1' })
    expect(runner.sendAgentMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ retryMessageId: 'reply-1', text: undefined })
    )
    const uiResponse = { toolCallId: 'call-1', title: 'Format', values: ['mp4', '720'] }
    await invoke('send_agent_message', { threadId: 'thread-1', uiResponse })
    expect(runner.sendAgentMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ uiResponse, text: 'Format: mp4, 720' })
    )
    runner.sendAgentMessage.mockClear()
    for (const input of [{}, { text: '  ' }, { text: 'More', retryMessageId: 'reply-1' }]) {
      await expect(
        invoke('send_agent_message', { threadId: 'thread-1', ...input })
      ).rejects.toThrow('retryMessageId')
    }
    expect(runner.sendAgentMessage).not.toHaveBeenCalled()
  })

  it('sends images only to a model that reads them, and keeps the saved thinking level', async () => {
    const imageIds = [randomUUID()]
    store.get.mockReturnValue(conversation({ thinkingLevel: 'high' }))
    runner.readAgentThinkingOptions.mockResolvedValue({ levels: ['low', 'high'], vision: true })
    await invoke('send_agent_message', { threadId: 'thread-1', imageIds })
    expect(runner.sendAgentMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ imageIds, thinkingLevel: 'high', text: undefined })
    )
    runner.readAgentThinkingOptions.mockResolvedValue({ levels: ['low'], vision: false })
    await expect(invoke('send_agent_message', { threadId: 'thread-1', imageIds })).rejects.toThrow(
      'cannot read images'
    )
    // The new model does not know the saved level, so its default applies.
    runner.getAgentThinkingOptions.mockResolvedValue({ levels: ['low'], vision: false })
    await invoke('send_agent_message', { threadId: 'thread-1', text: 'Hello' })
    expect(runner.sendAgentMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ thinkingLevel: undefined })
    )
  })

  it('says why the model could not be checked for images', async () => {
    const input = { threadId: 'thread-1', imageIds: [randomUUID()] }
    runner.getAgentThinkingOptions.mockResolvedValue({ levels: ['low'], vision: false })
    for (const [reason, step] of [
      ['Sign in required', 'must sign in'],
      ['fetch failed', 'was not reached']
    ] as const) {
      runner.readAgentThinkingOptions.mockRejectedValue(new Error(reason))
      const sent = invoke('send_agent_message', input)
      await expect(sent).rejects.toThrow(reason)
      await expect(sent).rejects.toThrow(step)
      await expect(sent).rejects.not.toThrow('cannot read images')
    }
    expect(runner.sendAgentMessage).not.toHaveBeenCalled()
    // Without images the level alone matters, and its fallback stays.
    store.get.mockReturnValue(conversation({ thinkingLevel: 'low' }))
    await invoke('send_agent_message', { threadId: 'thread-1', text: 'Hello' })
    expect(runner.sendAgentMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ thinkingLevel: 'low' })
    )
  })

  it('attaches checked image files and returns their ids', async () => {
    images.resolveAgentImageFile.mockImplementation((file) => Promise.resolve(`/real${file}`))
    images.importAgentImageFiles.mockResolvedValue([{ id: 'image-1', runId: null }])
    runner.attachAgentImages.mockImplementation(async (_id, load) =>
      conversation({ images: await load(2) })
    )
    const input = { threadId: 'thread-1', paths: ['/a.png'] }
    expect(await invoke('attach_agent_images', input)).toMatchObject({ imageIds: ['image-1'] })
    expect(images.importAgentImageFiles).toHaveBeenCalledWith('thread-1', ['/real/a.png'])
    await expect(
      invoke('attach_agent_images', { threadId: 'thread-1', paths: ['/a.png', '/b.png', '/c.png'] })
    ).rejects.toThrow('Only 2')
    await expect(
      invoke('attach_agent_images', { threadId: 'thread-1', paths: ['a.png'] })
    ).rejects.toThrow()
    images.resolveAgentImageFile.mockRejectedValue(new Error('This folder is private'))
    await expect(invoke('attach_agent_images', input)).rejects.toThrow('private')
    expect(images.importAgentImageFiles).toHaveBeenCalledTimes(1)
  })

  it('changes the thinking level and takes an unsent image away', async () => {
    runner.setAgentThinkingLevel.mockReturnValue(conversation({ thinkingLevel: 'low' }))
    runner.removeAgentImage.mockResolvedValue(conversation())
    const threadId = 'thread-1'
    expect(
      await invoke('manage_agent_thread', {
        threadId,
        action: 'set_thinking_level',
        thinkingLevel: 'low'
      })
    ).toMatchObject({ thinkingLevel: 'low' })
    await invoke('manage_agent_thread', { threadId, action: 'remove_image', imageId: 'image-1' })
    expect(runner.removeAgentImage).toHaveBeenCalledWith(threadId, 'image-1')
  })

  it('deletes a conversation only with confirm=true', async () => {
    const input = { threadId: 'thread-1', action: 'delete' }
    await expect(invoke('manage_agent_thread', input)).rejects.toThrow('confirm=true')
    expect(runner.deleteAgentThread).not.toHaveBeenCalled()
    await invoke('manage_agent_thread', { ...input, confirm: true })
    expect(runner.deleteAgentThread).toHaveBeenCalledWith('thread-1')
  })

  it('reports only a finished reply of the Cloud, and never returns the result id', async () => {
    const input = { threadId: 'thread-1', messageId: 'reply-1' }
    store.get.mockReturnValue(conversation({ messages: [reply], runs: [run()] }))
    await expect(invoke('dislike_agent_reply', input)).rejects.toThrow('nothing was sent')
    const cloud = { cloudResultId: 'secret-result', model: 'vidbee-cloud' }
    store.get.mockReturnValue(
      conversation({ messages: [reply], runs: [run({ ...cloud, status: 'running' })] })
    )
    await expect(invoke('dislike_agent_reply', input)).rejects.toThrow('finished')
    expect(dislike).not.toHaveBeenCalled()
    store.get.mockReturnValue(conversation({ messages: [reply], runs: [run(cloud)] }))
    await invoke('dislike_agent_reply', input)
    expect(dislike).toHaveBeenCalledWith('secret-result')
    const state = await invoke('get_agent_thread', { threadId: 'thread-1' })
    expect(state).toMatchObject({ runs: [{ dislikeAvailable: true }] })
    expect(JSON.stringify(state)).not.toContain('secret-result')
  })

  it('saves a file of the conversation to a chosen folder', async () => {
    copy.mockResolvedValue('/out/clip-1.mp4')
    expect(
      await invoke('save_agent_file', {
        threadId: 'thread-1',
        fileId: 'file-1',
        directory: '/out'
      })
    ).toEqual({ path: '/out/clip-1.mp4' })
    expect(copy).toHaveBeenCalledWith('thread-1', 'file-1', '/out')
    store.get.mockReturnValue(null)
    await expect(invoke('save_agent_file', { threadId: 'gone', fileId: 'file-1' })).rejects.toThrow(
      'not found'
    )
  })

  it('names the cause of a failed run and hides a key in its error', async () => {
    const key = 'sk-abcdefghijklmnopqrstuvwx12345678'
    store.get.mockReturnValue(
      conversation({
        runs: [run({ status: 'error', error: `401 Unauthorized: Authorization: Bearer ${key}` })]
      })
    )
    const state = await invoke('get_agent_thread', { threadId: 'thread-1' })
    expect(state).toMatchObject({
      runs: [{ failure: { cause: 'auth', nextStep: expect.any(String) } }]
    })
    expect(JSON.stringify(state)).not.toContain(key)
  })

  it('filters the conversations by run status and by a waiting approval', async () => {
    const waiting = run({
      status: 'running',
      tools: [
        {
          id: 'call-1',
          name: 'delete_task',
          args: '{}',
          status: 'pending-approval',
          result: '',
          approval: { state: 'pending' }
        }
      ]
    } as Partial<AgentChatRun>)
    store.listHistory.mockReturnValue([
      conversation({ id: 'done', runs: [run()] }),
      conversation({ id: 'waiting', runs: [waiting] }),
      conversation({ id: 'fresh' })
    ])
    const ids = async (input: object) => {
      const page = await invoke('list_agent_threads', input)
      return JSON.stringify(page).match(/"id":"\w+"/g)
    }
    expect(await ids({ status: 'completed' })).toEqual(['"id":"done"'])
    expect(await ids({ status: 'idle' })).toEqual(['"id":"fresh"'])
    expect(await ids({ status: 'running', approvalPending: true })).toEqual(['"id":"waiting"'])
  })

  it('pages the thinking of a skill run and explains its failure', async () => {
    prompts.getPromptRunSnapshot.mockReturnValue({
      status: 'error',
      text: 'abc',
      thinking: 'abcdef',
      error: 'Not signed in',
      errorCode: 'sign-in-required',
      updatedAt: 1
    })
    const input = { downloadId: 'video-1', promptId: 'overview', limit: 4 }
    expect(await invoke('get_ai_prompt_run', input)).toMatchObject({
      thinkingCharacters: 6,
      nextOffset: null,
      failure: { cause: 'sign-in-required' }
    })
    expect(await invoke('get_ai_prompt_run', { ...input, includeThinking: true })).toMatchObject({
      text: 'abc',
      thinking: 'abcd',
      nextOffset: 4
    })
  })

  it('hides a key in the error of a skill run that is stopped too late', async () => {
    prompts.stopPromptRun.mockReturnValue({ status: 'error', error: 'x-api-key: invented-key' })
    const state = await invoke('stop_ai_prompt', { downloadId: 'video-1', promptId: 'overview' })
    expect(state).toMatchObject({ status: 'error' })
    expect(JSON.stringify(state)).not.toContain('invented-key')
  })

  it('shows the models and thinking levels of the composer', async () => {
    composer.mockResolvedValue({ models: [], thinking: { vision: false } })
    expect(await invoke('get_agent_options')).toEqual({ models: [], thinking: { vision: false } })
  })
})
