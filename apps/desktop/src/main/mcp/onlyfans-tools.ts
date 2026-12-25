import path from 'node:path'
import {
  type OnlyFansRecoveryRequest,
  type OnlyFansRecoveryView,
  onlyFansProfile
} from '@vidbee/downloader-core/onlyfans-profile'
import * as Effect from 'effect/Effect'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as MutableHashSet from 'effect/MutableHashSet'
import * as Option from 'effect/Option'
import { z } from 'zod'
import { downloadEngine } from '../lib/download-facade'
import { onlyFansRecovery } from '../lib/legacy/OnlyFansRecovery.entry'
import { defineMcpTool, mcpId, mcpLimit, mcpOffset, mcpPage, mcpWebUrl } from './tool'

type Selection = OnlyFansRecoveryView['requests'][number]

const fileState = z.enum(['present', 'missing', 'never', 'active', 'unverified', 'unavailable'])
/** How long a call waits for the file check, and for the outcome of a selection. */
const CHECK_MS = 10_000
const OUTCOME_MS = 3000
const POLL_MS = 250
/** The most items that one selection of the window holds. */
const MAX_ITEMS = 10_000

const ask = (input: OnlyFansRecoveryRequest) => Effect.runPromise(onlyFansRecovery(input))

/** Repeat a read until it has settled or the time is over. The work itself goes on without the caller. */
async function settle<T>(
  first: T,
  read: () => Promise<T>,
  open: (value: T) => boolean,
  waitMs: number,
  signal: AbortSignal
): Promise<T> {
  let value = first
  for (let waited = 0; waited < waitMs && open(value); waited += POLL_MS) {
    await Effect.runPromise(Effect.sleep(POLL_MS))
    signal.throwIfAborted()
    value = await read()
  }
  return value
}

/** The address under which the app saves the map. */
function mappedUrl(value: string): string {
  const url = onlyFansProfile(value)?.profileUrl
  if (!url) {
    throw new Error(
      'Pass the url of an OnlyFans profile, chat or purchases page, as browser_profile_command lists it in sources'
    )
  }
  return url
}

const readMap = (url: string) =>
  downloadEngine.onlyFansProfileCommand({ url, action: 'get', category: 'media' })

/** A selection can hold thousands of ids, so an answer counts them. */
const summary = ({ id, action, phase, itemIds, queued, skipped, failed }: Selection) => ({
  id,
  action,
  phase,
  total: itemIds.length,
  queued,
  skipped: skipped.length,
  failed: failed.length
})

const findSelection = ({ requests }: OnlyFansRecoveryView, id: string) => {
  const selection = requests.find((request) => request.id === id)
  if (!selection) {
    throw new Error(
      'No such request. The app keeps the latest ones of each url until it quits; read them with get_onlyfans_files.'
    )
  }
  return selection
}

const checkFiles = async (url: string, recheck: boolean, signal: AbortSignal) => {
  const status = () => ask({ url, action: 'status' })
  const first = await (recheck ? ask({ url, action: 'verify' }) : status())
  return settle(first, status, (view) => view.checking, CHECK_MS, signal)
}

const isOpen = ({ phase }: Selection) => phase === 'waiting' || phase === 'running'

/** What the buttons of the window would select for this action, as much of it as one selection holds. */
async function selectAll(url: string, action: Selection['action'], signal: AbortSignal) {
  const view = await checkFiles(url, false, signal)
  if (view.checking) {
    throw new Error(
      'The files are still being checked. Call get_onlyfans_files until checking is false, then try again.'
    )
  }
  const wanted = action === 'restore' ? 'missing' : 'never'
  const states = MutableHashMap.fromIterable(view.files.map(({ id, state }) => [id, state]))
  const chosen = MutableHashSet.fromIterable(
    view.requests.filter(isOpen).flatMap(({ itemIds }) => itemIds)
  )
  const { state: map, items } = await readMap(url)
  const ids = items
    .filter(
      ({ id, state }) =>
        state === 'available' &&
        Option.contains(MutableHashMap.get(states, id), wanted) &&
        !MutableHashSet.has(chosen, id)
    )
    .map(({ id }) => id)
  const itemIds = ids.slice(0, MAX_ITEMS)
  return { itemIds, map, remaining: ids.length - itemIds.length }
}

/** Expose the saved-file check of the OnlyFans dialog, and its downloads and restores. */
export function createMcpOnlyFansTools() {
  return [
    defineMcpTool(
      'get_onlyfans_files',
      'Read which mapped items of one OnlyFans url are really on disk, also after VidBeep moved them to another folder, and what became of the selections sent with manage_onlyfans_files or in the window. Map the url first with browser_profile_command; each of its sources has a map and files of its own. While map is mapping more items can follow, and lastResponseAt is the time in ms of the last answer from OnlyFans. counts and items use these file states: present, missing (downloaded before, but no longer where it was saved: deleted, or moved or renamed outside VidBeep), never (not downloaded through this url yet), active (queued or running), unverified (downloaded once, but no record says where) and unavailable (nobody could tell whether the file is there, for example because its drive is not connected or the check took too long). file returns only the items in that state. access is available, locked, drm or unsupported, and only available items can be downloaded or restored. recheck=true reads the disk again. While checking is true, items and counts are left out: call again without recheck. requests lists the latest selections, newest first. With requestId the page holds the items of that selection that were skipped or failed, with the reason: a file state, access (no longer accessible), changed (the item changed in the meantime) or failed (it could not be queued).',
      z.object({
        url: mcpWebUrl,
        file: fileState.optional(),
        requestId: mcpId.optional(),
        recheck: z.boolean().default(false),
        offset: mcpOffset,
        limit: mcpLimit
      }),
      async ({ url: address, file, requestId, recheck, offset, limit }, signal) => {
        if (file && requestId) {
          throw new Error('Pass file or requestId, not both')
        }
        const url = mappedUrl(address)
        if (requestId) {
          const selection = findSelection(await ask({ url, action: 'status' }), requestId)
          const issues = [
            ...selection.failed.map((issue) => ({ ...issue, outcome: 'failed' })),
            ...selection.skipped.map((issue) => ({ ...issue, outcome: 'skipped' }))
          ]
          return { url, request: summary(selection), ...mcpPage(issues, offset, limit) }
        }
        const view = await checkFiles(url, recheck, signal)
        const { state: map, items } = await readMap(url)
        const answer = {
          url,
          map,
          lastResponseAt: view.lastResponseAt,
          checking: view.checking,
          requests: view.requests.map(summary)
        }
        if (view.checking) {
          return answer
        }
        const mapped = MutableHashMap.fromIterable(items.map((item) => [item.id, item]))
        const files = file ? view.files.filter(({ state }) => state === file) : view.files
        const page = mcpPage([...files], offset, limit)
        return {
          ...answer,
          counts: Object.fromEntries(
            fileState.options.map((state) => [
              state,
              view.files.filter((entry) => entry.state === state).length
            ])
          ),
          ...page,
          items: page.items.map(({ id, state, path: saved }) => {
            const item = Option.getOrUndefined(MutableHashMap.get(mapped, id))
            return {
              id,
              file: state,
              path: saved,
              postId: item?.postId,
              category: item?.category,
              access: item?.state
            }
          })
        }
      },
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'manage_onlyfans_files',
      'Download mapped OnlyFans items that were never downloaded, or restore the ones whose file is gone. Pass itemIds from get_onlyfans_files: download takes items with file never, restore takes items with file missing. all=true takes every such item that is accessible instead, but only what is mapped now and at most 10000 at once: remaining counts the others, and more can follow while map is mapping, so call it again for them. Someone may have deleted or moved a file on purpose, so ask the user before restoring all. Each item is checked again when its turn comes, and what does not fit any more is skipped with a reason, so nothing is downloaded twice for the same url. Media that was saved through another url of the same creator counts as never here and may be downloaded again. While a map uses the browser the selection has phase waiting and starts by itself afterwards; there is no need to stop the map. cancel withdraws a waiting selection by requestId; one that is running or done stays, so use list_tasks and manage_task for its downloads. Returns the selections with their phase and counts. Follow them with get_onlyfans_files and requestId until phase is done, and the queued downloads with list_tasks. A waiting selection is lost when the app quits. The files go into customDownloadPath, or else into the usual download folder. For Fansly use download_browser_profile.',
      z.object({
        url: mcpWebUrl,
        action: z.enum(['download', 'restore', 'cancel']),
        itemIds: z
          .array(z.string().regex(/^\d{1,40}$/))
          .min(1)
          .max(1000)
          .optional(),
        all: z.boolean().default(false),
        requestId: mcpId.optional(),
        customDownloadPath: z
          .string()
          .min(1)
          .max(4096)
          .refine(path.isAbsolute, 'Use an absolute destination path')
          .optional()
      }),
      async (
        { url: address, action, itemIds, all, requestId, customDownloadPath: folder },
        signal
      ) => {
        const url = mappedUrl(address)
        if (action === 'cancel') {
          if (!requestId || itemIds || all) {
            throw new Error('Pass the requestId of the selection to cancel, and no items')
          }
          const view = await ask({ url, action, requestId })
          const selection = findSelection(view, requestId)
          return { cancelled: selection.phase === 'cancelled', requests: [summary(selection)] }
        }
        if (requestId || all === Boolean(itemIds)) {
          throw new Error('Pass either itemIds or all=true, and requestId only with action cancel')
        }
        const { itemIds: wanted, ...rest } = itemIds
          ? { itemIds }
          : await selectAll(url, action, signal)
        if (!wanted.length) {
          return { ...rest, requests: [] }
        }
        // The newest selection comes first.
        const [sent] = (await ask({ url, action, itemIds: wanted, customDownloadPath: folder }))
          .requests
        const read = async () => findSelection(await ask({ url, action: 'status' }), sent.id)
        const selection = await settle(sent, read, isOpen, OUTCOME_MS, signal)
        return { ...rest, requests: [summary(selection)] }
      },
      { openWorldHint: true }
    )
  ]
}
