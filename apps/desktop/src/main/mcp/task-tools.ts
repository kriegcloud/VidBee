import { randomUUID } from 'node:crypto'
import path from 'node:path'
import {
  buildSingleVideoFormatSelector,
  isMuxedVideoFormat
} from '@vidbee/downloader-core/format-selector'
import { resolveSubtitleLanguages } from '@vidbee/downloader-core/subtitle-languages'
import { ListInputSchema, sanitizeOutput, type Task } from '@vidbee/task-queue-legacy'
import { resolveDownloadPlatform } from '@vidbee/ui/lib/download-platform'
import { getDownloadQueueProgress } from '@vidbee/ui/lib/download-queue-progress'
import * as Effect from 'effect/Effect'
import { z } from 'zod'
import { agentSettingsSchema } from '../../compatibility/shared/agent-settings'
import { agentTaskParameters } from '../../compatibility/shared/agent-task'
import type { DownloadOptions } from '../../shared/types'
import {
  buildAudioFormatPreference,
  buildVideoFormatPreference
} from '../../shared/utils/format-preferences'
import { buildVideoInfoDownloadMetadata } from '../../shared/utils/video-info-metadata'
import { inspectAgentEngine } from '../lib/agent-capability-host'
import { createAgentTask, getAgentTask, manageAgentTask } from '../lib/agent-management-host'
import { downloadEngine, downloadGroupKey, prepareDownloadTaskInput } from '../lib/download-facade'
import { hydrateDownloadMetadata } from '../lib/download-metadata'
import { historyManager } from '../lib/history-manager'
import { resumeFailedGroups } from '../lib/legacy/FailurePause.driver'
import { subtitleDownloadSchema } from '../lib/subtitle-download'
import { getDesktopTaskQueue } from '../lib/task-queue-host'
import { settingsManager } from '../settings.compatibility'
import {
  countSites,
  countStatuses,
  downloadGroupResolver,
  downloadOrigins,
  groupDownloads,
  groupPosts,
  groupProblems,
  libraryDownloads,
  matchesDownloadFilters
} from './download-groups'
import { call } from './party-tool-runtime'
import { publicCommand } from './public-text'
import { defineMcpTool, mcpId, mcpLimit, mcpOffset, mcpPage, mcpWebUrl } from './tool'

/** Tasks of the gallery downloader have no download identity, so the queue cannot match a repeat. */
const GALLERY_REPEATS =
  'Posts that go through the gallery downloader are the exception: those of X, Reddit, TikTok, Threads, Pinterest, VSCO, LinkedIn and VK, Facebook photos, and Instagram posts other than reels. They get a new task each time, which keeps files already in its folder instead of fetching them again; search list_download_history for the post first to avoid a second task.'

const MAX_RETRIES = 100
const MAX_PROBLEMS = 10
const groupId = z.string().min(1).max(300)
const downloadFilters = {
  site: z.string().min(1).max(253).optional(),
  origin: z.enum(downloadOrigins).optional()
}

const downloadSchema = z.object({
  url: mcpWebUrl,
  type: z
    .enum(['video', 'audio', 'subtitles'])
    .default('video')
    .describe('Defaults to video, also for posts with photos.'),
  language: subtitleDownloadSchema.shape.language.describe(
    'Select one caption language when type is subtitles.'
  ),
  title: z.string().min(1).max(200).optional(),
  format: z
    .string()
    .min(1)
    .max(500)
    .optional()
    .describe(
      'A yt-dlp format selector, used as it is: a video-only format stays without sound. To pick one listed format use formatId instead.'
    ),
  formatId: mcpId
    .optional()
    .describe(
      'format_id of one format from get_video_info, chosen as in the Desktop window: sound is added to a video-only format, the best available format is used if the site refuses this one, and list_download_history then shows the choice as selectedFormat. Reads the page first. Not together with format, audioFormat or audioFormatIds.'
    ),
  singleVideo: z
    .boolean()
    .optional()
    .describe(
      'true downloads only the one video that url names with yt-dlp, not the whole post or collection with the gallery downloader. formatId implies it.'
    ),
  audioFormat: z.enum(['mp3', 'm4a', 'wav', 'flac', 'opus', 'vorbis', 'aac', 'best']).optional(),
  audioFormatIds: z.array(mcpId).max(20).optional(),
  containerFormat: z
    .enum(['auto', 'mp4', 'mkv', 'webm', 'original'])
    .optional()
    .describe('Only used for type video. Omitted, the container from the settings applies.'),
  startTime: z
    .string()
    .regex(/^(?:\d+:){0,2}\d+(?:\.\d+)?$/)
    .optional(),
  endTime: z
    .string()
    .regex(/^(?:\d+:){0,2}\d+(?:\.\d+)?$/)
    .optional(),
  customDownloadPath: z.string().min(1).max(4096).optional(),
  customFilenameTemplate: z.string().min(1).max(300).optional(),
  tags: z.array(z.string().max(100)).max(30).optional(),
  partyIds: z
    .array(mcpId)
    .min(1)
    .max(20)
    .optional()
    .describe(
      'Party ids from find_parties. The download joins the library of each of them when it has finished. This does not choose the folder: the file goes to customDownloadPath or the general download folder, and a folder set with set_party_folder counts only for posts of linked accounts. To save any other link into the folder of a party use add_party_links instead. Not for type subtitles.'
    ),
  subtitles: agentSettingsSchema
    .pick({
      downloadSubtitles: true,
      subtitleLanguages: true,
      embedSubs: true,
      writeAutoSubs: true
    })
    .optional()
})

/** Project queue data without runtime cookie/proxy settings or arbitrary execution arguments. */
export function mcpTask(task: Readonly<Task>) {
  return {
    id: task.id,
    kind: task.kind,
    parentId: task.parentId,
    groupKey: task.groupKey,
    url: task.input.url,
    title: task.input.title,
    status: task.status,
    statusReason: task.statusReason ? sanitizeOutput(task.statusReason) : null,
    progress: task.progress,
    attempt: task.attempt,
    maxAttempts: task.maxAttempts,
    nextRetryAt: task.nextRetryAt,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    output: task.output,
    error: task.lastError
      ? { ...task.lastError, rawMessage: sanitizeOutput(task.lastError.rawMessage) }
      : null
  }
}

/** Link a download that was already admitted. A failure is reported next to the task, never instead of it. */
async function linkToParties(taskId: string, partyIds: string[], signal: AbortSignal) {
  try {
    return await call('LinkMedia', { partyIds, taskIds: [taskId], linked: true }, signal)
  } catch (error) {
    const reason = error instanceof Error ? sanitizeOutput(error.message) : 'Linking failed.'
    return {
      error: `${reason} The download itself is not affected. To add the link, call link_party_media with this task id and party ids from find_parties.`
    }
  }
}

/** Admit a media download with validated options and the same defaults as the Desktop UI. */
async function downloadMedia(input: z.output<typeof downloadSchema>, signal: AbortSignal) {
  const { partyIds, ...request } = input
  if (partyIds && input.type === 'subtitles') {
    throw new Error('partyIds needs type video or audio: a caption file is not party media')
  }
  const result = await admitMedia(request, signal)
  return partyIds && result.task
    ? { ...result, parties: await linkToParties(result.task.id, partyIds, signal) }
    : result
}

/** The options the window sends for one format picked from the list of a video. */
async function pickedFormat(input: Omit<z.output<typeof downloadSchema>, 'partyIds'>, url: string) {
  if (input.format || input.audioFormat || input.audioFormatIds) {
    throw new Error('Pass formatId alone, without format, audioFormat or audioFormatIds')
  }
  const info = await downloadEngine.getVideoInfo(url)
  const picked = info.formats?.find((format) => format.format_id === input.formatId)
  if (!picked) {
    throw new Error('This video has no format with that formatId. Read get_video_info again.')
  }
  const missing = input.type === 'video' ? picked.vcodec : picked.acodec
  if (missing === 'none') {
    throw new Error(`The format of that formatId has no ${input.type}. Pick another one.`)
  }
  const metadata = buildVideoInfoDownloadMetadata(info)
  const video = input.type === 'video'
  return {
    url: info.webpage_url || url,
    options: {
      ...metadata,
      title: input.title ?? metadata.title,
      singleVideo: true,
      selectedFormat: picked,
      format: video ? buildSingleVideoFormatSelector(picked.format_id, picked) : picked.format_id,
      audioFormat: video && isMuxedVideoFormat(picked) ? '' : undefined
    }
  }
}

async function admitMedia(
  input: Omit<z.output<typeof downloadSchema>, 'partyIds'>,
  signal: AbortSignal
) {
  if (input.customDownloadPath && !path.isAbsolute(input.customDownloadPath)) {
    throw new Error('customDownloadPath must be an absolute path')
  }
  const settings = settingsManager.getAll()
  const queue = getDesktopTaskQueue()
  if (input.type === 'subtitles') {
    const {
      url: requested,
      type,
      title,
      language,
      format,
      customDownloadPath,
      ...mediaOptions
    } = input
    if (Object.values(mediaOptions).some((value) => value !== undefined)) {
      throw new Error(
        'Subtitle-only downloads accept url, type, title, language, format and customDownloadPath'
      )
    }
    const options = subtitleDownloadSchema.parse({ language, format })
    const url = await downloadEngine.resolveUrl(requested)
    const prepared = {
      url,
      kind: type,
      title,
      options: {
        ...options,
        origin: 'agent',
        customDownloadPath,
        languages: options.language
          ? [options.language]
          : resolveSubtitleLanguages(settings.subtitleLanguages, settings.language)
      }
    }
    signal.throwIfAborted()
    const duplicate = queue.findDuplicateDownload(prepared)
    if (duplicate) {
      return { created: false, task: mcpTask(duplicate) }
    }
    const metadata = await hydrateDownloadMetadata({ url, title }, signal)
    const id = randomUUID()
    const admitted = await queue.add({
      id,
      input: { ...prepared, title: metadata.title, thumbnail: metadata.thumbnail }
    })
    const task = queue.get(admitted.id)
    return { created: admitted.id === id, task: task ? mcpTask(task) : null }
  }
  if (input.language !== undefined) {
    throw new Error('language requires type: subtitles')
  }
  const { subtitles, language: _language, formatId, ...values } = input
  // Share-sheet links hide which post they name, so a duplicate shows only after expansion.
  const requested = await downloadEngine.resolveUrl(input.url)
  const picked = formatId ? await pickedFormat(input, requested) : undefined
  const url = picked?.url ?? requested
  const options: DownloadOptions = {
    ...values,
    url,
    type: input.type,
    origin: 'agent',
    format:
      input.format ??
      (input.type === 'audio'
        ? buildAudioFormatPreference(settings)
        : buildVideoFormatPreference(settings)),
    containerFormat:
      input.type === 'video' ? (input.containerFormat ?? settings.oneClickContainer) : undefined,
    ...picked?.options
  }
  signal.throwIfAborted()
  // The gallery downloader takes the whole post, so one video saved from it before is no repeat.
  const groupKey = downloadGroupKey(options)
  const duplicate = groupKey
    ? undefined
    : queue.findDuplicateDownload({ url, kind: input.type, options: { ...options } })
  if (duplicate) {
    return { created: false, task: mcpTask(duplicate) }
  }
  const id = randomUUID()
  const prepared = await prepareDownloadTaskInput(id, options)
  if (subtitles) {
    prepared.options = {
      ...prepared.options,
      settings: { ...(prepared.options?.settings as object), ...subtitles }
    }
  }
  signal.throwIfAborted()
  const admitted = await queue.add({ id, input: prepared, groupKey })
  const task = queue.get(admitted.id)
  return { created: admitted.id === id, task: task ? mcpTask(task) : null }
}

/** The yt-dlp command a task was saved with, or the reason why there is none to show. */
function savedCommand(task: Readonly<Task>) {
  const command = task.input.options?.ytDlpCommand
  if (typeof command !== 'string' || !command) {
    return { ytDlpCommandNote: 'The yt-dlp command of this task was not recorded.' }
  }
  const ytDlpCommand = publicCommand(command)
  return ytDlpCommand
    ? { ytDlpCommand }
    : {
        ytDlpCommandNote:
          'The saved yt-dlp command is left out because a sign-in in it could not be told apart.'
      }
}

const manageTaskSchema = z.object({
  id: mcpId.optional(),
  ids: z.array(mcpId).min(1).max(MAX_RETRIES).optional().describe('Only for retry.'),
  groupId: groupId.optional().describe('Only for retry and resume.'),
  cause: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe('Only for resume with groupId: one cause from problems in list_download_groups.'),
  action: z.enum(['pause', 'resume', 'cancel', 'retry', 'remove', 'rename', 'rename_file']),
  name: z.string().min(1).max(200).optional()
})

async function findGroup(groupId: string) {
  const groups = await groupDownloads(libraryDownloads())
  const group = groups.find((entry) => entry.groupId === groupId)
  if (!group) {
    throw new Error('No download group has this groupId. Read list_download_groups again.')
  }
  return group
}

/** The failed downloads that the window retries with the button of a group. */
const failedInGroup = async (groupId: string) =>
  (await findGroup(groupId)).downloads
    .filter((item) => item.status === 'error')
    .map((item) => item.id)

/** Start a stopped group again like the Resume button of its notice. */
async function resumeGroup(groupId: string, cause: string | undefined) {
  const problems = groupProblems(await findGroup(groupId)).filter((problem) =>
    cause === undefined ? problem.waiting > 0 : problem.cause === cause
  )
  if (!problems.length) {
    throw new Error(
      cause === undefined
        ? 'No download of this group waits after repeated failures. Use retry for its failed ones, and resume with id for one that was paused by hand.'
        : 'No download of this group failed or waits for this cause. Read problems in list_download_groups again.'
    )
  }
  const results: { cause: string; resumed: number }[] = []
  for (const problem of problems) {
    const resumed = await Effect.runPromise(resumeFailedGroups(problem.parts, problem.key))
    results.push({ cause: problem.cause, resumed })
  }
  return { results }
}

/** Act on one task, retry several with a result for each, or resume a group. */
async function manageTasks(input: z.output<typeof manageTaskSchema>, signal: AbortSignal) {
  const { id, ids, groupId, cause, action, name } = input
  if ([id, ids, groupId].filter((target) => target !== undefined).length !== 1) {
    throw new Error('Pass exactly one of id, ids and groupId')
  }
  if (cause !== undefined && !(groupId !== undefined && action === 'resume')) {
    throw new Error('cause only works with action resume and groupId')
  }
  if (id !== undefined) {
    return await manageAgentTask({ id, action, name }, 'mcp')
  }
  if (groupId !== undefined && action === 'resume') {
    return await resumeGroup(groupId, cause)
  }
  if (action !== 'retry') {
    throw new Error(
      'ids only works with action retry, and groupId with retry or resume. Pass id for other actions.'
    )
  }
  const targets = ids ?? (groupId === undefined ? [] : await failedInGroup(groupId))
  const results: Record<string, unknown>[] = []
  for (const target of targets.slice(0, MAX_RETRIES)) {
    signal.throwIfAborted()
    try {
      results.push({ id: target, ...(await manageAgentTask({ id: target, action }, 'mcp')) })
    } catch (error) {
      results.push({
        id: target,
        error: error instanceof Error ? sanitizeOutput(error.message) : 'Retry failed'
      })
    }
  }
  return { results, remaining: Math.max(0, targets.length - MAX_RETRIES) }
}

/** Expose queue operations, download options, conversion, metadata and paginated history. */
export function createMcpTaskTools() {
  return [
    defineMcpTool(
      'list_tasks',
      'List downloads, conversions, transcription and model tasks. Follow nextCursor with the same filters.',
      ListInputSchema.extend({ limit: mcpLimit }),
      (input) => {
        const page = getDesktopTaskQueue().list(input)
        return { tasks: page.tasks.map(mcpTask), nextCursor: page.nextCursor }
      },
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'get_task',
      'Read one task, local output paths, progress, retry state, child tasks and sanitized failure logs. statusReason says why a paused task waits: user for a person or an agent, repeated-failure: and the cause when its group stopped after several failures in a row (see list_download_groups). output.cookieSources names the sign-ins the download used, such as a browser or a cookies file; without it none was recorded. ytDlpCommand is the yt-dlp command as the window shows it, with sign-ins replaced; Desktop keeps it only for some older downloads, and ytDlpCommandNote says why it is missing. A download that is still reading its page has only status=starting, and one that failed there status=failed with its error.',
      z.object({ id: mcpId }),
      async ({ id }) => {
        const detail = await getAgentTask(id)
        const task = getDesktopTaskQueue().get(id)
        return { ...detail, ...(task ? { ...mcpTask(task), ...savedCommand(task) } : {}) }
      },
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'get_queue_stats',
      'Read task counts, execution capacity and running tasks per group. progress is the overall bar of the window: how much of the running downloads, and of the finished ones in the same groups, is done, with percent from 0 to 100; null means that nothing runs.',
      z.object({}),
      () => ({
        ...getDesktopTaskQueue().stats(),
        progress: getDownloadQueueProgress([
          ...downloadEngine
            .getActiveDownloads()
            .map((item) => ({ ...item, entryType: 'active' as const })),
          ...historyManager.getHistory().map((item) => ({ ...item, entryType: 'history' as const }))
        ])
      }),
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'create_task',
      'Queue video/audio from url, convert/trim/resize a completed parentId, transcribe parentId, or download an asrTier. Returns admission; poll get_task for completion. Formats and containers use saved preferences when omitted.',
      agentTaskParameters,
      (input, signal) => createAgentTask(input, signal)
    ),
    defineMcpTool(
      'download_media',
      `Queue one media URL: type video (the default), audio, or subtitles only. Video/audio support format selection (formatId for one format from get_video_info, or format for a yt-dlp selector), audio tracks, clipping, filenames, folders, tags and subtitle settings; anything omitted uses the saved settings, credentials, folder and file naming of the Desktop window. Pass partyIds to link the download to parties at once; parties then reports the link, and waiting counts it until the file is finished. A task.id can also be linked later with link_party_media, without waiting for completion. Use type: subtitles with optional language and format: srt (default) or vtt to fetch existing website captions without media or ASR; it also accepts title and customDownloadPath. Captions appear in the library and transcript detail; use the returned task ID as get_transcript.downloadId. Returns admission: created=false means that task already had this media. ${GALLERY_REPEATS} Poll get_task for completion and output.filePath.`,
      downloadSchema,
      downloadMedia,
      { openWorldHint: true }
    ),
    defineMcpTool(
      'download_batch',
      `Queue up to 50 media URLs serially with common options, which are those of download_media except formatId: type defaults to video, and partyIds links every download to these parties. Use type: subtitles to fetch the existing captions of many videos, for example YouTube transcripts, without media. Each result reports admission or error independently; media that a task already has is reported with created=false and not queued again. ${GALLERY_REPEATS} For the entries of a playlist use start_playlist_download, for saved posts of a mapped profile download_social_profile_items.`,
      z.object({
        urls: z.array(mcpWebUrl).min(1).max(50),
        options: downloadSchema.omit({ url: true, formatId: true }).optional()
      }),
      async ({ urls, options }, signal) => {
        const results: unknown[] = []
        for (const url of urls) {
          signal.throwIfAborted()
          try {
            results.push({
              url,
              ...(await downloadMedia(downloadSchema.parse({ ...options, url }), signal))
            })
          } catch (error) {
            signal.throwIfAborted()
            results.push({
              url,
              error:
                error instanceof Error ? sanitizeOutput(error.message) : 'Download admission failed'
            })
          }
        }
        return { results }
      },
      { openWorldHint: true }
    ),
    defineMcpTool(
      'manage_task',
      `Pause, resume, cancel, retry, remove history, rename title, or rename a completed media file. Inspect get_task before retrying. retry starts a failed or cancelled task again with the present sign-in, cookies and proxy of the settings, so fix those first. On a completed task of kind social-media (a profile, album or other collection) retry fetches what is new since then: task is the new task and updateOf the old id. remove retains physical files; name is required for renames. Every action takes id. retry also takes, instead of id, up to ${MAX_RETRIES} ids, or a groupId from list_download_groups to retry its failed downloads but not its cancelled ones. The answer then has results with a task or an error for each id, and remaining counts failed downloads of the group left for another call. After five failures in a row for one cause, such as a missing sign-in, the rest of a group waits as paused: remove the cause, then use resume with its groupId. That continues the waiting downloads with the present sign-in and proxy and retries those that failed for the same cause; results has the number for each cause.`,
      manageTaskSchema,
      manageTasks,
      { destructiveHint: true }
    ),
    defineMcpTool(
      'configure_queue_group',
      'Set a per-group concurrency limit (1–64); null restores the shared default. Global limits are available through update_settings.',
      z.object({ groupKey: mcpId, limit: z.number().int().min(1).max(64).nullable() }),
      async ({ groupKey, limit }) => {
        await getDesktopTaskQueue().setMaxPerGroup(groupKey, limit)
        return getDesktopTaskQueue().stats()
      },
      { idempotentHint: true }
    ),
    defineMcpTool(
      'inspect_media_engine',
      'Inspect yt-dlp/FFmpeg, paginate URL formats or playlist entries, probe a completed local task, or update/repair yt-dlp. No shell commands or arbitrary flags are accepted.',
      z.object({
        action: z.enum(['status', 'formats', 'playlist', 'probe', 'update_ytdlp', 'repair_ytdlp']),
        url: mcpWebUrl.optional(),
        taskId: mcpId.optional(),
        offset: mcpOffset
      }),
      (input, signal) => inspectAgentEngine(input, signal),
      { openWorldHint: true }
    ),
    defineMcpTool(
      'list_download_history',
      'Search persisted media history by ID/title/URL, with optional status. Each download carries playlistId and batchId when it was started as part of a group; pass one of them to read only that group (start_playlist_download returns it as groupId). Logs and execution commands are omitted; local paths are included. An id is also the task id for link_party_media. site filters by the key of a site, such as youtube, twitter or the host name of a less known one (list_download_groups lists them), and origin by who started the download: manual is the person in the window, agent an AI agent and subscription a followed feed or profile. groupId reads a group from list_download_groups. cookieSources names the sign-ins a download used, such as a browser or a cookies file. This list has only finished, failed and cancelled downloads; list_tasks has the running ones.',
      z.object({
        query: z.string().max(200).optional(),
        status: z
          .enum(['pending', 'downloading', 'processing', 'completed', 'error', 'cancelled'])
          .optional(),
        playlistId: mcpId.optional(),
        batchId: mcpId.optional(),
        groupId: groupId.optional(),
        ...downloadFilters,
        offset: mcpOffset,
        limit: mcpLimit
      }),
      async ({ query, status, playlistId, batchId, groupId, site, origin, offset, limit }) => {
        const needle = query?.toLocaleLowerCase() ?? ''
        const groupOf = groupId ? await downloadGroupResolver() : undefined
        const items = historyManager
          .getHistory()
          .filter(
            (item) =>
              (!status || item.status === status) &&
              (!playlistId || item.playlistId === playlistId) &&
              (!batchId || item.batchId === batchId) &&
              (!groupOf || groupOf(item)?.groupId === groupId) &&
              matchesDownloadFilters(item, { site, origin }) &&
              `${item.id}\n${item.title}\n${item.url}`.toLocaleLowerCase().includes(needle)
          )
        return mcpPage(
          items.map(({ ytDlpCommand: _command, ytDlpLog: _log, ...item }) => item),
          offset,
          limit
        )
      },
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'list_download_groups',
      'List the groups of the download list as the window shows them, newest first, with the count of each state. kind is profile (all posts of one creator), batch (links or a selection started together) or playlist. counts names the states pending, downloading, processing, completed, error (failed) and cancelled, and total adds them up; size is the length of the playlist, which can be more. problems says why downloads of the group stopped, up to 10 causes: failed counts those that failed for it, waiting those that are paused since because five failed in a row, and error is the latest message. cause browser-check needs a person to pass a check on the site in a browser, cookies a valid sign-in, rate-limit time. Start such a group again with manage_task action=resume and its groupId. sites lists every site in the download list with its key and count, for the site filter here and in list_download_history. With groupId the answer is that group with a page of its posts: each has url, counts and the downloads saved from it. Single downloads outside any group are missing here; read list_download_history or list_tasks for them. To retry the failed ones of a group pass its groupId to manage_task.',
      z.object({
        groupId: groupId.optional(),
        ...downloadFilters,
        offset: mcpOffset,
        limit: mcpLimit
      }),
      async ({ groupId, offset, limit, ...filters }) => {
        const downloads = libraryDownloads()
        const groups = (
          await groupDownloads(downloads.filter((item) => matchesDownloadFilters(item, filters)))
        ).filter((group) => !groupId || group.groupId === groupId)
        const summaries = groups.map(({ downloads: members, ...group }) => ({
          ...group,
          site: resolveDownloadPlatform(members[0].url).key,
          total: members.length,
          counts: countStatuses(members),
          problems: groupProblems({ downloads: members })
            .slice(0, MAX_PROBLEMS)
            .map(({ cause, failed, waiting, error }) => ({ cause, failed, waiting, error })),
          newestAt: members[0].createdAt
        }))
        if (!groupId) {
          return { ...mcpPage(summaries, offset, limit), sites: countSites(downloads) }
        }
        if (!groups.length) {
          throw new Error('No download group has this groupId with these filters')
        }
        const posts = groupPosts(groups[0]).map((members) => ({
          url: members[0].url,
          counts: countStatuses(members),
          downloads: members.map(({ id, title, type, status }) => ({ id, title, type, status }))
        }))
        return { group: summaries[0], ...mcpPage(posts, offset, limit) }
      },
      { readOnlyHint: true, idempotentHint: true }
    )
  ]
}
