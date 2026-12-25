import path from 'node:path'
import { z } from 'zod'
import { flattenErrorMessage } from '../../compatibility/shared/ai-run'
import {
  AGENT_MAX_MESSAGE_IMAGES,
  AGENT_THINKING_LEVELS,
  AGENT_WORKSPACE_ID,
  AgentRunStatus,
  type AgentThread,
  draftAgentImages,
  selectedAgentMessages
} from '../../shared/agent-chat'
import { agentUiResponseSchema } from '../../shared/agent-ui'
import { troubleshootMessage } from '../../shared/TroubleshootMessage.model'
import { copyAgentArtifact } from '../lib/agent-artifacts'
import {
  attachAgentImages,
  createAgentThread,
  decideAgentTool,
  deleteAgentThread,
  getAgentThinkingOptions,
  openAgentThread,
  readAgentEvents,
  readAgentThinkingOptions,
  removeAgentImage,
  renameAgentThread,
  selectAgentBranch,
  sendAgentMessage,
  setAgentThinkingLevel,
  stopAgentRun
} from '../lib/agent-chat-runner'
import { getAgentChatStore } from '../lib/agent-chat-store'
import { getAgentComposerOptions } from '../lib/agent-composer'
import { importAgentImageFiles, resolveAgentImageFile } from '../lib/agent-image-attachments'
import { agentDirectorySummary } from '../lib/agent-run-event'
import { getPromptRunSnapshot, startPromptRun, stopPromptRun } from '../lib/ai-prompt-runner'
import { aiStore } from '../lib/ai-store'
import { dislikeCloudResult } from '../lib/cloud-device'
import { getDesktopTaskQueue } from '../lib/task-queue-host'
import { readTranscriptDetail } from '../lib/transcript-host'
import { settingsManager } from '../settings.compatibility'
import { mcpAiError, mcpAiFailure } from './ai-failure'
import { defineMcpTool, mcpExportDirectory, mcpId, mcpLimit, mcpOffset, mcpPage } from './tool'
import { windowText } from './window-text'

const threadSchema = z.object({ threadId: mcpId })
const promptRunSchema = z.object({
  downloadId: mcpId,
  promptId: mcpId.describe('Name of a skill from get_ai_settings, for example overview.')
})
const imagePath = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => path.isAbsolute(value) && !value.includes('\0'), 'Use an absolute path')
const CREDITS =
  'A message to a VidBee Cloud model can spend AI credits; get_ai_settings shows the active model.'

/** Require an existing conversation so read operations never create hidden state. */
function requireThread(threadId: string): AgentThread {
  const thread = getAgentChatStore().get(threadId, { sessionEntries: false })
  if (!thread) {
    throw new Error(`Agent thread not found: ${threadId}`)
  }
  return thread
}

/** Publish run status, usage and approvals without SDK sessions or private system instructions. */
function threadStatus(thread: AgentThread) {
  return {
    ...agentDirectorySummary(thread),
    standalone: thread.downloadId === AGENT_WORKSPACE_ID,
    seq: thread.seq,
    leafId: thread.leafId,
    thinkingLevel: thread.thinkingLevel ?? null,
    runs: thread.runs.slice(-20).map((run) => ({
      id: run.id,
      messageId: run.messageId,
      status: run.status,
      error: mcpAiError(run.error),
      errorCode: run.errorCode,
      failure:
        run.status === 'error'
          ? mcpAiFailure({ error: run.error, usingCloud: run.model === 'vidbee-cloud' })
          : undefined,
      model: run.model,
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
      tools: run.tools,
      usage: run.usage,
      contextStatus: run.contextStatus,
      dislikeAvailable: Boolean(run.cloudResultId)
    })),
    artifacts: thread.artifacts,
    images: thread.images ?? [],
    unsentImageIds: draftAgentImages(thread).map((image) => image.id)
  }
}

/** Read the active model for images. Its fallback says "no images", which would hide the reason. */
async function imageModelOptions() {
  try {
    return await readAgentThinkingOptions()
  } catch (cause) {
    const error = flattenErrorMessage(cause) || 'unknown error'
    const usingCloud = !aiStore.getSnapshot().activeProviderId
    throw new Error(
      `Nothing was sent: the active model could not be checked for images (${mcpAiError(error)}). ${mcpAiFailure({ error, usingCloud }).nextStep}`
    )
  }
}

/**
 * Take the thinking level that the window would use: the given one, else the saved one while the
 * model supports it, else the default of the model. Images need a model that can read them.
 */
async function modelChoice(
  thread: AgentThread,
  level: AgentThread['thinkingLevel'],
  hasImages: boolean
) {
  const saved = level ? undefined : thread.thinkingLevel
  if (!(saved || hasImages)) {
    return level
  }
  const options = await (hasImages ? imageModelOptions() : getAgentThinkingOptions())
  if (hasImages && !options.vision) {
    throw new Error(
      'The active model cannot read images. Choose another model with manage_ai_settings, or send without imageIds.'
    )
  }
  return level ?? (saved && options.levels.includes(saved) ? saved : undefined)
}

/** Open the conversation of a skill as its tab does, and start the first run once. */
function openSkill(downloadId: string, promptId: string) {
  if (!aiStore.getSnapshot().prompts.some((prompt) => prompt.name === promptId)) {
    throw new Error(`Skill not found: ${promptId}. Read the names with get_ai_settings.`)
  }
  if (!readTranscriptDetail(downloadId).record?.segments.length) {
    throw new Error('The skill needs a transcript. Poll get_transcript until it has text.')
  }
  const thread = openAgentThread(downloadId, promptId)
  return sendAgentMessage({
    threadId: thread.id,
    downloadId,
    promptId,
    uiLanguage: settingsManager.get('language')
  })
}

/** Start the same conversation as the Troubleshoot button of a download. */
function openTroubleshoot(taskId: string) {
  if (!getDesktopTaskQueue().get(taskId)) {
    throw new Error('Task not found. Read the ids with list_tasks.')
  }
  const thread = createAgentThread(AGENT_WORKSPACE_ID)
  return sendAgentMessage({
    threadId: thread.id,
    downloadId: thread.downloadId,
    promptId: thread.promptId,
    text: troubleshootMessage(windowText('download.troubleshootPrompt', { taskId })),
    uiLanguage: settingsManager.get('language')
  })
}

/** Expose saved skills, prompt runs and persistent Agent conversations without native dialogs. */
export function createMcpAiTools() {
  return [
    defineMcpTool(
      'list_agent_threads',
      `Search the saved AI conversations, newest first. The list leaves out conversations without a message, unless downloadId is set. downloadId is ${AGENT_WORKSPACE_ID} for a conversation without a media task. Follow nextOffset.`,
      z.object({
        downloadId: mcpId.optional(),
        query: z.string().max(200).optional().describe('Part of the title or the id.'),
        status: z
          .enum([...AgentRunStatus.literals, 'idle'])
          .optional()
          .describe('State of the newest run. idle means that no run was started yet.'),
        approvalPending: z
          .boolean()
          .optional()
          .describe('true: only conversations in which a tool call waits for decide_agent_tool.'),
        offset: mcpOffset,
        limit: mcpLimit
      }),
      ({ downloadId, query, status, approvalPending, offset, limit }) => {
        const store = getAgentChatStore()
        const items = (downloadId ? store.listVideoThreads(downloadId) : store.listHistory())
          .map(agentDirectorySummary)
          .sort((left, right) => right.updatedAt - left.updatedAt)
        const needle = query?.toLocaleLowerCase() ?? ''
        return mcpPage(
          items.filter(
            (item) =>
              `${item.id}\n${item.title}`.toLocaleLowerCase().includes(needle) &&
              (status === undefined || item.status === status) &&
              (approvalPending === undefined || item.approvalPending === approvalPending)
          ),
          offset,
          limit
        )
      },
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'get_agent_thread',
      'Read the state of a conversation: runs with status, tokens and pending approvals, the saved thinking level (null means the default of the model), artifacts, images, and the messages of the selected branch in pages. A failed run has failure.cause and failure.nextStep; to run it again, call send_agent_message with retryMessageId = messageId of the run. runs[].tools[].ui holds an interactive card, answered with send_agent_message uiResponse. Read long texts with get_agent_message.',
      threadSchema.extend({
        offset: mcpOffset,
        limit: mcpLimit,
        allBranches: z.boolean().default(false)
      }),
      ({ threadId, offset, limit, allBranches }) => {
        const thread = requireThread(threadId)
        const messages = allBranches ? thread.messages : selectedAgentMessages(thread)
        const page = mcpPage(messages, offset, limit)
        return {
          ...threadStatus(thread),
          ...page,
          items: page.items.map(({ thinking: _thinking, ...message }) => ({
            ...message,
            text: message.text.slice(0, 10_000),
            textLength: message.text.length,
            truncated: message.text.length > 10_000
          }))
        }
      },
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'get_agent_message',
      'Read a long conversation message in character pages, optionally including model thinking.',
      threadSchema.extend({
        messageId: mcpId,
        offset: mcpOffset,
        limit: z.number().int().min(1).max(50_000).default(10_000),
        includeThinking: z.boolean().default(false)
      }),
      ({ threadId, messageId, offset, limit, includeThinking }) => {
        const message = requireThread(threadId).messages.find((item) => item.id === messageId)
        if (!message) {
          throw new Error('Message not found')
        }
        return {
          id: message.id,
          role: message.role,
          text: message.text.slice(offset, offset + limit),
          totalCharacters: message.text.length,
          nextOffset:
            offset + limit <
            Math.max(message.text.length, includeThinking ? message.thinking.length : 0)
              ? offset + limit
              : null,
          thinking: includeThinking ? message.thinking.slice(offset, offset + limit) : undefined,
          thinkingCharacters: includeThinking ? message.thinking.length : undefined
        }
      },
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'create_agent_thread',
      `Open an AI conversation. Without a field it is a blank one of its own, as on the Chat page. With downloadId it is a blank one that knows the transcript of this media task. With downloadId and promptId it is the conversation of a skill, as in the tab of the skill on the transcript page: the first call starts the run, later calls return the same conversation. With troubleshootTaskId a new conversation starts at once and looks for the cause of a problem with this task. promptId and troubleshootTaskId start a model run. ${CREDITS} A blank conversation runs nothing until send_agent_message.`,
      z.object({
        downloadId: mcpId.optional().describe('Id of a media task from list_tasks.'),
        promptId: mcpId
          .optional()
          .describe(
            'Name of a skill from get_ai_settings. Needs downloadId and a finished transcript: poll get_transcript first.'
          ),
        troubleshootTaskId: mcpId
          .optional()
          .describe('Id of a task from list_tasks. Not together with the other fields.')
      }),
      ({ downloadId, promptId, troubleshootTaskId }) => {
        if (troubleshootTaskId) {
          if (downloadId || promptId) {
            throw new Error('Use troubleshootTaskId without downloadId and promptId')
          }
          return threadStatus(openTroubleshoot(troubleshootTaskId))
        }
        if (!downloadId) {
          if (promptId) {
            throw new Error(
              'promptId needs downloadId. Without a media task, create a blank conversation and write $skill-name in the message.'
            )
          }
          return threadStatus(createAgentThread(AGENT_WORKSPACE_ID))
        }
        if (!getDesktopTaskQueue().get(downloadId)) {
          throw new Error('Media task not found. Read the ids with list_tasks.')
        }
        return threadStatus(
          promptId ? openSkill(downloadId, promptId) : createAgentThread(downloadId)
        )
      },
      { openWorldHint: true }
    ),
    defineMcpTool(
      'send_agent_message',
      `Send a message to a saved conversation, answer its interactive card, or make a reply again. Returns at once; poll get_agent_thread. The text can name skills as $skill-name, for example "$translate Translate the captions to German"; the names come from get_ai_settings. Desktop adds the transcript of the media task itself. ${CREDITS} The model is chosen with manage_ai_settings, not here.`,
      threadSchema.extend({
        text: z
          .string()
          .min(1)
          .max(20_000)
          .optional()
          .describe('Needed, unless imageIds, uiResponse or retryMessageId is given.'),
        imageIds: z
          .array(z.uuid())
          .min(1)
          .max(AGENT_MAX_MESSAGE_IMAGES)
          .optional()
          .describe('Ids from attach_agent_images. The model must be able to read images.'),
        uiResponse: agentUiResponseSchema
          .optional()
          .describe(
            'Answer to the card in runs[].tools[].ui of the newest reply: toolCallId is the id of the tool, title the title of the card, values the chosen option values or task ids. For MediaSettings, values is the format and, for a video, the height.'
          ),
        retryMessageId: mcpId
          .optional()
          .describe('Id of a reply to make again as a new branch. Use it without the other texts.'),
        thinkingLevel: z
          .enum(AGENT_THINKING_LEVELS)
          .optional()
          .describe('Only for this run. Left out: the saved level of the conversation.')
      }),
      async ({ threadId, text, imageIds, uiResponse, retryMessageId, thinkingLevel }) => {
        const thread = requireThread(threadId)
        if (retryMessageId && (text || imageIds || uiResponse)) {
          throw new Error(
            'retryMessageId sends the old question again. Leave out text, imageIds and uiResponse.'
          )
        }
        if (!(text?.trim() || imageIds || uiResponse || retryMessageId)) {
          throw new Error('Give text, imageIds, uiResponse or retryMessageId')
        }
        return threadStatus(
          sendAgentMessage({
            threadId,
            downloadId: thread.downloadId,
            promptId: thread.promptId,
            text:
              text ??
              (uiResponse ? `${uiResponse.title}: ${uiResponse.values.join(', ')}` : undefined),
            imageIds,
            uiResponse,
            retryMessageId,
            thinkingLevel: await modelChoice(thread, thinkingLevel, Boolean(imageIds)),
            uiLanguage: settingsManager.get('language')
          })
        )
      },
      { openWorldHint: true }
    ),
    defineMcpTool(
      'attach_agent_images',
      `Copy local image files into a conversation, for its next message. Returns images with their ids: send them with send_agent_message imageIds. Until then the window shows them in the composer; remove one with manage_agent_thread action=remove_image. A conversation holds at most ${AGENT_MAX_MESSAGE_IMAGES} unsent images. Nothing is sent to a model yet, and the original files stay as they are.`,
      threadSchema.extend({
        paths: z
          .array(imagePath)
          .min(1)
          .max(AGENT_MAX_MESSAGE_IMAGES)
          .describe(
            'Absolute paths of png, jpg, jpeg or webp files, at most 20 MB each. No links, and no files in private folders.'
          )
      }),
      async ({ threadId, paths }, signal) => {
        requireThread(threadId)
        const files = await Promise.all(paths.map(resolveAgentImageFile))
        signal.throwIfAborted()
        let added: string[] = []
        const thread = await attachAgentImages(threadId, async (remaining) => {
          if (files.length > remaining) {
            throw new Error(
              `Only ${remaining} more images fit. Send or remove the unsent images first.`
            )
          }
          const images = await importAgentImageFiles(threadId, files)
          added = images.map((image) => image.id)
          return images
        })
        return { threadId, imageIds: added, images: draftAgentImages(thread) }
      }
    ),
    defineMcpTool(
      'get_agent_options',
      'Read what the composer of a conversation offers: the usable models, the selected one, the thinking levels of the selected model with its default, and whether it reads images (thinking.vision). Loads the list of VidBee Cloud models from the network. Choose a model with manage_ai_settings: action=select_cloud_model with modelId = the part after "cloud:", or action=select_provider with id = the value, or id=null for VidBee Cloud. The choice counts for all conversations. Save a thinking level with manage_agent_thread action=set_thinking_level.',
      z.object({}),
      () => getAgentComposerOptions(),
      { readOnlyHint: true, idempotentHint: true, openWorldHint: true }
    ),
    defineMcpTool(
      'dislike_agent_reply',
      'Report a reply of a VidBee Cloud model as not helpful, like the thumbs-down button. Sends the id of the result to VidBee Cloud with the signed-in account and this device, not the text of the conversation. It cannot be taken back. Works only where get_agent_thread shows dislikeAvailable=true for the run.',
      threadSchema.extend({ messageId: mcpId.describe('Id of the reply (runs[].messageId).') }),
      async ({ threadId, messageId }) => {
        const thread = requireThread(threadId)
        const message = thread.messages.find(
          (item) => item.id === messageId && item.role === 'assistant'
        )
        if (!message) {
          throw new Error('Reply not found in this conversation')
        }
        const run = thread.runs.find((item) => item.id === message.runId)
        if (run?.status === 'running') {
          throw new Error('Wait until this reply is finished')
        }
        if (!run?.cloudResultId) {
          throw new Error('This reply did not come from VidBee Cloud, so nothing was sent')
        }
        await dislikeCloudResult(run.cloudResultId)
        return { reported: true }
      },
      { openWorldHint: true }
    ),
    defineMcpTool(
      'save_agent_file',
      'Copy a file of a conversation to a folder and return the new path. fileId is the id of an entry in artifacts (made by the Agent) or images of get_agent_thread. The copy gets a new name and overwrites nothing. A missing folder is created; without directory the copy goes to library/Exports.',
      threadSchema.extend({ fileId: mcpId, directory: mcpExportDirectory }),
      async ({ threadId, fileId, directory }) => {
        requireThread(threadId)
        return { path: await copyAgentArtifact(threadId, fileId, directory) }
      }
    ),
    defineMcpTool(
      'manage_agent_thread',
      'Change a conversation. stop ends its model run. rename needs title. select_branch shows another version of a reply and needs messageId. set_thinking_level saves how long the model thinks and needs thinkingLevel; the possible levels come from get_agent_options. remove_image takes an unsent image away and needs imageId. delete needs confirm=true: it removes the conversation with all messages and with the files that the Agent made in it, and cannot be undone; save wanted files first with save_agent_file.',
      threadSchema.extend({
        action: z.enum([
          'stop',
          'rename',
          'delete',
          'select_branch',
          'set_thinking_level',
          'remove_image'
        ]),
        title: z.string().min(1).max(200).optional(),
        messageId: mcpId.optional(),
        thinkingLevel: z.enum(AGENT_THINKING_LEVELS).optional(),
        imageId: mcpId.optional().describe('From unsentImageIds of get_agent_thread.'),
        confirm: z.boolean().optional().describe('Must be true for delete.')
      }),
      async ({ threadId, action, title, messageId, thinkingLevel, imageId, confirm }) => {
        requireThread(threadId)
        switch (action) {
          case 'stop': {
            const thread = await stopAgentRun(threadId)
            return thread ? threadStatus(thread) : null
          }
          case 'rename':
            if (!title) {
              throw new Error('title is required')
            }
            renameAgentThread(threadId, title)
            return threadStatus(requireThread(threadId))
          case 'delete':
            if (!confirm) {
              throw new Error(
                'delete removes the messages and the files of this conversation for good. Pass confirm=true.'
              )
            }
            await deleteAgentThread(threadId)
            return { deleted: true }
          case 'select_branch':
            if (!messageId) {
              throw new Error('messageId is required')
            }
            return threadStatus(selectAgentBranch(threadId, messageId))
          case 'set_thinking_level':
            if (!thinkingLevel) {
              throw new Error('thinkingLevel is required')
            }
            return threadStatus(setAgentThinkingLevel(threadId, thinkingLevel))
          case 'remove_image':
            if (!imageId) {
              throw new Error('imageId is required')
            }
            return threadStatus(await removeAgentImage(threadId, imageId))
          default:
            throw new Error('Unknown conversation action')
        }
      },
      { destructiveHint: true }
    ),
    defineMcpTool(
      'decide_agent_tool',
      'Approve or reject one pending tool call in the built-in Agent. Inspect its approval in get_agent_thread first; remember defaults false.',
      threadSchema.extend({
        toolCallId: mcpId,
        approved: z.boolean(),
        remember: z.boolean().default(false)
      }),
      (input) => {
        requireThread(input.threadId)
        decideAgentTool(input)
        return { submitted: true }
      },
      { destructiveHint: true }
    ),
    defineMcpTool(
      'get_agent_events',
      'Recover up to 50 committed conversation events after a sequence number. Follow nextAfter when hasMore is true.',
      threadSchema.extend({ after: z.number().int().nonnegative().default(0) }),
      ({ threadId, after }) => {
        requireThread(threadId)
        const result = readAgentEvents(threadId, after)
        const events = result.events.slice(0, 50)
        return {
          events,
          nextAfter: events.at(-1)?.seq ?? after,
          hasMore: result.events.length > events.length,
          thread: threadStatus(requireThread(threadId))
        }
      },
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'start_ai_prompt',
      `Run a saved skill once on the stored transcript, and read the text with get_ai_prompt_run. The result goes to an older store of its own: the window does not show it as a conversation, and it cannot be exported. To get the conversation that the window shows, use create_agent_thread with downloadId and promptId. While a transcription still runs, poll get_transcript first. ${CREDITS}`,
      promptRunSchema.extend({ forceRegenerate: z.boolean().default(false) }),
      ({ downloadId, promptId, forceRegenerate }) => {
        const snapshot = readTranscriptDetail(downloadId)
        if (!snapshot.record?.segments.length) {
          throw new Error(
            'A non-empty transcript is required. Poll get_transcript until it has text.'
          )
        }
        const result = startPromptRun({
          downloadId,
          promptId,
          forceRegenerate,
          transcriptText: snapshot.record.segments.map((segment) => segment.text).join('\n'),
          uiLanguage: settingsManager.get('language'),
          sourceUrl: getDesktopTaskQueue().get(downloadId)?.input.url,
          transcriptLanguage: snapshot.record.language ?? undefined,
          transcriptOrigin: snapshot.record.sourceKind === 'asr' ? 'ai' : 'human'
        })
        return { downloadId, promptId, status: result.status, error: mcpAiError(result.error) }
      },
      { openWorldHint: true }
    ),
    defineMcpTool(
      'get_ai_prompt_run',
      'Read a run of start_ai_prompt: status, generated text in pages and, with includeThinking=true, the thinking of the model. A failed run has failure.cause and failure.nextStep.',
      promptRunSchema.extend({
        offset: mcpOffset,
        limit: z.number().int().min(1).max(50_000).default(10_000),
        includeThinking: z.boolean().default(false)
      }),
      ({ downloadId, promptId, offset, limit, includeThinking }) => {
        const { thinking, text, ...snapshot } = getPromptRunSnapshot(downloadId, promptId)
        const end = offset + limit
        return {
          ...snapshot,
          error: mcpAiError(snapshot.error),
          failure:
            snapshot.status === 'error'
              ? mcpAiFailure({
                  error: snapshot.error,
                  errorCode: snapshot.errorCode,
                  // The snapshot does not name its model; the active one is the best guess.
                  usingCloud: !aiStore.getSnapshot().activeProviderId
                })
              : undefined,
          text: text.slice(offset, end),
          totalCharacters: text.length,
          thinking: includeThinking ? thinking.slice(offset, end) : undefined,
          thinkingCharacters: thinking.length,
          nextOffset:
            end < Math.max(text.length, includeThinking ? thinking.length : 0) ? end : null
        }
      },
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'stop_ai_prompt',
      'Cancel the identified AI prompt/skill run without stopping other conversations.',
      promptRunSchema,
      ({ downloadId, promptId }) => {
        const {
          text: _text,
          thinking: _thinking,
          ...snapshot
        } = stopPromptRun(downloadId, promptId)
        return { ...snapshot, error: mcpAiError(snapshot.error) }
      }
    )
  ]
}
