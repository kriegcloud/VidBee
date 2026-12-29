import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants, existsSync, readFileSync, realpathSync } from 'node:fs'
import {
  access,
  copyFile,
  lstat,
  mkdir,
  readdir,
  realpath,
  rename,
  stat,
  unlink,
  writeFile
} from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { onlyFansAdapter } from '@vidbee/browser-capture/onlyfans-profile'
import type { OnlyFansProfile } from '@vidbee/downloader-core/onlyfans-profile'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import type { Executor } from '@vidbee/task-queue-legacy'
import DatabaseConstructor from 'better-sqlite3'
import * as Effect from 'effect/Effect'
import * as HashSet from 'effect/HashSet'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import * as Semaphore from 'effect/Semaphore'
import {
  type OriginalCommand,
  OriginalReport,
  PartyFailure,
  PartyLabel
} from '../../../shared/Parties.model'
import {
  browserRoute,
  parsePartyPost,
  parsePartyProfile
} from '../../../shared/PartySourceUrls.model'
import { resolveBundledResourcesPath } from '../bundled-resources-path'
import { PartyChosenPath } from '../parties/PartyChosenPath'
import { fileVersion } from '../parties/PartyEvidence'
import { namedStamp, openPhysicalFile, physicalStamp } from '../parties/PartyFilesNode'
import type { PartyDesktop } from '../parties/PartyHost.entry'
import type { Session } from '../parties/PartySession'
import { fail, failUnexpected, failureDetail, type Store, TextId } from '../parties/PartyStore'

type Context = Parameters<Executor['run']>[0]
export const File = S.Struct({
  id: S.String,
  path: S.String,
  stamp: S.String,
  kind: S.String,
  sha: S.NullOr(S.String)
})
export type File = typeof File.Type
/** Enough names to find the files that did not move. The count covers the rest. */
const namedFiles = 5
const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => cause })
const io = <A>(run: () => Promise<A>) =>
  attempt(run).pipe(Effect.catch(failUnexpected('A library folder step failed')))

const Routes = S.Record(S.String, S.String)
export type Routes = typeof Routes.Type
const routesFile = (root: string) => join(root, 'party-destinations.json')
const digest = (key: string) => createHash('sha256').update(key).digest('hex')
export const accountKey = (site: string, handle: string) =>
  digest(JSON.stringify([site, handle.toLowerCase()]))
/**
 * The folder that a name of a joined account takes from its other names. It is worked out again with the
 * members, so it ends when the accounts are separated.
 */
export const sharedKey = (key: string) => `shared:${key}`
/** The account row that chose a direct route, even when its handle is later reused. */
export const routeOwnerKey = (key: string) => `owner:${key}`
/** The own folder of an account, also when it was saved under another of its names. */
export const accountFolder = (saved: Routes, site: string, handle: string): string | undefined => {
  const key = accountKey(site, handle)
  return saved[key] ?? saved[sharedKey(key)]
}
export const assetKey = (input: Context['input']) =>
  digest(JSON.stringify([input.url, input.options?.onlyFansMediaId]))
/**
 * Whether an address names one download. An address of a profile, a category or a playlist also
 * brings files of others, so it never gets an exact route.
 */
export const namesItem = ({ url, kind, options }: Context['input']) =>
  typeof options?.onlyFansMediaId === 'string' ||
  parsePartyPost(url) !== null ||
  resolveSocialSource(url)?.kind === 'post' ||
  (['video', 'audio'].includes(kind) &&
    parsePartyProfile(url) === null &&
    !/\/playlists?\b/i.test(url))
/** Exact routes for the downloads whose files were moved. */
export const assetRoutes = (
  placed: readonly { readonly input: Context['input']; readonly directory: string }[]
): Routes =>
  Object.fromEntries(
    placed.flatMap(({ input, directory }) =>
      namesItem(input) ? [[assetKey(input), directory]] : []
    )
  )
/** The folder of a party. Account and asset keys are plain digests, so they never meet these prefixes. */
export const partyKey = (partyId: string) => `party:${partyId}`
/** The party that an account belongs to, saved so that a dispatch needs no open library. */
export const memberKey = (site: string, handle: string) => `member:${accountKey(site, handle)}`
/** Former folders of a party share this prefix. A digest of the folder makes each key unique. */
export const formerPrefix = (partyId: string) => `former:${partyId}:`
/** The folders that a party had before. Its files can still lie there. */
export const formerFolders = (saved: Routes, partyId: string) =>
  Object.entries(saved).flatMap(([key, folder]) =>
    key.startsWith(formerPrefix(partyId)) ? [folder] : []
  )
/** The party that has, or had, the folder saved under a key. */
export const folderParty = (key: string) =>
  key.startsWith('party:')
    ? key.slice('party:'.length)
    : key.startsWith('former:')
      ? key.slice('former:'.length, key.lastIndexOf(':'))
      : undefined
/** Give a party its folder, or none, and remember the one that it had. */
export const withPartyFolder = (saved: Routes, partyId: string, folder: string | null): Routes => {
  const before = saved[partyKey(partyId)]
  const former = (path: string) => formerPrefix(partyId) + digest(path)
  const next: Record<string, string> = { ...saved }
  if (before !== undefined && before !== folder) {
    next[former(before)] = before
  }
  if (folder === null) {
    delete next[partyKey(partyId)]
  } else {
    next[partyKey(partyId)] = folder
    delete next[former(folder)]
  }
  return next
}
const contextSchema = S.Struct({ account: S.String, site: S.String })
const cache: { root: string; routes: Routes } = { root: '', routes: {} }

export function routes(root: string): Routes {
  if (cache.root !== root) {
    const path = routesFile(root)
    cache.routes = existsSync(path)
      ? S.decodeUnknownSync(S.fromJsonString(Routes))(readFileSync(path, 'utf8'))
      : {}
    cache.root = root
  }
  return cache.routes
}

const saving = Semaphore.makeUnsafe(1)
/** Replace the saved routes in one step. Two changes never overwrite each other. */
export const saveRoutes = (root: string, update: (current: Routes) => Routes) =>
  saving.withPermit(
    io(async () => {
      const current = routes(root)
      const next = update(current)
      if (JSON.stringify(next) === JSON.stringify(current)) {
        return
      }
      const path = routesFile(root)
      const temp = `${path}.${randomUUID()}`
      await writeFile(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600 })
      await rename(temp, path)
      cache.routes = next
    }).pipe(Effect.uninterruptible)
  )

/** Read the saved routes. A damaged file is reported, not replaced. */
export const readRoutes = (root: string) =>
  Effect.try({
    try: () => routes(root),
    catch: (cause) => cause
  }).pipe(Effect.catch(failUnexpected('The saved folders could not be read')))
export const without = (saved: Routes, drop: (key: string, folder: string) => boolean): Routes =>
  Object.fromEntries(Object.entries(saved).filter(([key, folder]) => !drop(key, folder)))

/** The folders that parties have or had. VidBeep arranges their files as in the general folder. */
export const partyFolders = (root: string): readonly string[] =>
  Object.entries(routes(root)).flatMap(([key, folder]) =>
    folderParty(key) === undefined ? [] : [folder]
  )

/** The own folder of one account. Its files are saved there directly. */
export function profileDestination(root: string, url: string) {
  const profile = parsePartyProfile(url)
  return profile ? accountFolder(routes(root), profile.site, profile.account) : undefined
}

/** The folder of the party that an account is linked to. It takes the place of the general folder. */
export function partyDestination(root: string, url: string) {
  const profile = parsePartyProfile(url)
  const saved = routes(root)
  const partyId = profile ? saved[memberKey(profile.site, profile.account)] : undefined
  return partyId ? saved[partyKey(partyId)] : undefined
}

interface Account {
  readonly site: string
  readonly account: string
}

/** What a dispatch asks the desktop. Tests and older callers can leave it out. */
export interface RouteHost {
  /** The general download folder as it is set now. */
  readonly general: () => string
  /** The profile that a subscription follows. */
  readonly subscription?: (taskId: string, subscriptionId?: string) => Account | null
  /** A linked account can inherit the general folder even when there are no saved routes. */
  readonly linked?: (profile: Account) => boolean
  /** The linked account that a post without an author in its address was mapped from. */
  readonly author?: (site: string, post: string) => Account | null
}

export const isInside = (folder: string, path: string) => {
  const rest = relative(folder, path)
  return !(rest === '..' || rest.startsWith(`..${sep}`) || isAbsolute(rest))
}
/** The most specific of the folders that hold a path. */
const holding = (folders: readonly string[], path: string): string | undefined =>
  isAbsolute(path)
    ? folders
        .filter((folder) => isAbsolute(folder) && isInside(folder, path))
        .map((folder) => resolve(folder))
        .sort((first, second) => second.length - first.length)[0]
    : undefined
/**
 * The part of a path below one of the general folders. It is undefined when the path lies elsewhere
 * or already in the folder that it would move to.
 */
export function belowGeneral(folder: string, generals: readonly string[], path: string) {
  const general = holding(generals, path)
  // The folder can lie below the general folder, or above it.
  if (
    general === undefined ||
    (isInside(folder, path) && resolve(folder).length >= general.length)
  ) {
    return
  }
  return relative(general, path)
}

const routed = [
  'video',
  'audio',
  'social-media',
  'vk-media',
  'instagram-profile-category',
  'subscription-item',
  'subtitles'
]
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined)
const settingsPath = S.Struct({ downloadPath: S.String })

/** Mapped batches can dispatch before subscription_items records the task ID. */
function subscriptionAccount({ input, taskId }: Context, host?: RouteHost) {
  const options = input.options
  const source = options?.sourceContext
  if (text(options?.batchId)?.startsWith('subscription_') && S.is(contextSchema)(source)) {
    return parsePartyProfile(source.account) ?? source
  }
  return host?.subscription?.(taskId, text(input.subscriptionId) ?? text(options?.subscriptionId))
}

/** Instagram adds Instagram/<handle>/<category> before dispatch. Other sites pass the root. */
function inheritedRoot(kind: string, path: string, bases: readonly (string | undefined)[]) {
  for (const base of bases) {
    if (!base) {
      continue
    }
    const root = join(base, 'Subscriptions')
    if (
      resolve(path) === resolve(root) ||
      (kind === 'instagram-profile-category' &&
        dirname(dirname(resolve(path))) === resolve(root, 'Instagram'))
    ) {
      return root
    }
  }
  return undefined
}

/** The accounts that a task can belong to, the most certain first. */
function* taskAccounts(
  { input }: Context,
  subscription: Account | null | undefined,
  host?: RouteHost
): Generator<Account> {
  const options = input.options ?? {}
  if (typeof options.profileCreator === 'string' && typeof options.onlyFansProfile === 'string') {
    yield {
      site: browserRoute(options.onlyFansProfile)?.site ?? 'onlyfans',
      account: options.profileCreator
    }
  }
  const source = options.sourceContext
  if (S.is(contextSchema)(source)) {
    yield parsePartyProfile(source.account) ?? source
  }
  if (subscription) {
    yield subscription
  }
  const listed = text(options.playlistUrl)
  const profile = parsePartyProfile(input.url) ?? (listed ? parsePartyProfile(listed) : null)
  if (profile) {
    yield profile
  }
  const post = parsePartyPost(input.url)
  const author = post?.author
    ? { site: post.site, account: post.author }
    : post && !S.is(contextSchema)(source)
      ? host?.author?.(post.site, post.post)
      : null
  if (author) {
    yield author
  }
}

const isRouted = ({ options, kind }: Context['input']) =>
  options !== undefined && !options.socialInspect && routed.includes(kind)

/**
 * The parties that a task can belong to, the most certain first. It is undefined when several parties
 * used the folder that the task was pasted into and they went to different places since.
 */
function taskParties(
  saved: Routes,
  options: Record<string, unknown>,
  members: readonly string[],
  pastedInto: string | undefined
): readonly string[] | undefined {
  const party = text(options.partyId)
  if (party) {
    // The account of a saved post decides, as it does for its files. It can have a new party by now.
    const known = members.length > 0 && S.is(contextSchema)(options.sourceContext)
    return known ? members : [party, ...members]
  }
  // Links that were pasted before their party was saved name only the folder that it had then.
  const holders = Object.entries(saved).flatMap(([key, folder]) =>
    folder === pastedInto ? (folderParty(key) ?? []) : []
  )
  const targets = HashSet.fromIterable(holders.map((id) => saved[partyKey(id)]))
  return HashSet.size(targets) > 1 ? undefined : [...holders, ...members]
}

/** Find the folder for one task among the saved routes. */
export function routeTask(saved: Routes, context: Context, host?: RouteHost): Context {
  const { input } = context
  const options = input.options
  if (!(options && isRouted(input))) {
    return context
  }
  const chosen = text(options.customDownloadPath) ?? text(options.downloadPath)
  // Without saved routes, only an inherited subscription folder can change.
  const empty = Object.keys(saved).length === 0
  if (empty && !(chosen && resolve(chosen).split(sep).includes('Subscriptions'))) {
    return context
  }
  const kept = S.is(settingsPath)(options.settings)
    ? text(options.settings.downloadPath)
    : undefined
  const general = host?.general()
  const inherited = chosen && inheritedRoot(input.kind, chosen, [kept, general])
  if (!inherited && empty) {
    return context
  }
  const subscription = subscriptionAccount(context, host)
  // A subscription picker choice is authoritative, even below the general folder or with a flat override.
  if (subscription && chosen && !inherited) {
    return context
  }
  const subscriptionRoot = subscription ? inherited : undefined
  if (subscription && subscriptionRoot) {
    const { site, account } = subscription
    if (
      !(
        saved[memberKey(site, account)] ||
        accountFolder(saved, site, account) ||
        host?.linked?.(subscription)
      )
    ) {
      return context
    }
  }
  const at = (changes: Record<string, unknown>): Context => ({
    ...context,
    input: { ...input, options: { ...options, ...changes } }
  })
  let flat: string | undefined = saved[assetKey(input)]
  const members: string[] = []
  if (!flat) {
    for (const { site, account } of taskAccounts(context, subscription, host)) {
      flat = accountFolder(saved, site, account)
      const member = saved[memberKey(site, account)]
      if (member) {
        members.push(member)
      }
      if (flat) {
        break
      }
    }
  }
  if (flat && isAbsolute(flat)) {
    return at({
      downloadPath: flat,
      customDownloadPath: flat,
      galleryDlBaseDirectory: flat,
      galleryDlDirectoryTemplate: flat,
      galleryDlDirectorySegments: undefined
    })
  }
  const pastedInto =
    kept && kept !== general && (chosen === undefined || isInside(kept, chosen)) ? kept : undefined
  const parties = taskParties(saved, options, members, pastedInto)
  if (!parties) {
    return context
  }
  const folder = parties
    .map((id) => saved[partyKey(id)])
    .find((path) => path !== undefined && isAbsolute(path))
  const formers = parties.flatMap((id) => formerFolders(saved, id))

  // Batches used to save the folder that the party had then, but named the general one in their settings.
  const savedByBatch = (former: string, path: string) =>
    (options.partyId === undefined && typeof options.recoveryOf === 'string') ||
    ((input.kind === 'social-media' || S.is(contextSchema)(options.sourceContext)) &&
      (path === former || isInside(join(former, 'Instagram'), path)))
  /** The folder that a path was planned in. Below it lie the usual subfolders. */
  const rootOf = (path: string) => {
    const base = holding([kept ?? '', general ?? ''], path)
    const former = holding(formers, path)
    if (former === undefined || (base !== undefined && base.length >= former.length)) {
      return base
    }
    // Another former folder can be a usual subfolder of the general one, or a folder that a person chose.
    return savedByBatch(former, path) || (base === undefined && options.partyId !== undefined)
      ? former
      : base
  }
  const move = (path: string) => {
    if (subscriptionRoot && isInside(subscriptionRoot, path)) {
      return join(folder ?? general ?? dirname(subscriptionRoot), relative(subscriptionRoot, path))
    }
    const root = rootOf(path)
    const target = folder ?? (root !== undefined && formers.includes(root) ? general : undefined)
    const rest = root && target ? belowGeneral(target, [root], path) : undefined
    return rest === undefined || !target ? path : join(target, rest)
  }
  const source = chosen ?? kept ?? general
  const target = source === undefined ? folder : move(source)
  if (target === undefined || target === source) {
    return context
  }
  // Captions without a folder of their own go to Exports, as they do in the general folder.
  const path = chosen === undefined && input.kind === 'subtitles' ? join(target, 'Exports') : target
  const template = text(options.galleryDlDirectoryTemplate)
  const base = text(options.galleryDlBaseDirectory)
  // Without a custom path the engine adds its usual subfolders to this folder.
  return at({
    downloadPath: path,
    customDownloadPath: path,
    ...(base ? { galleryDlBaseDirectory: move(base) } : {}),
    ...(template ? { galleryDlDirectoryTemplate: move(template) } : {})
  })
}

// Apply the saved folders at dispatch, including manual retries restored from the queue.
// The saved folders are read only for a task that they can apply to.
export const routePartyTask = (root: string, context: Context, host?: RouteHost): Context =>
  isRouted(context.input) ? routeTask(routes(root), context, host) : context

/**
 * Whether a saved folder is gone, as after its drive was unplugged. A missing general folder is
 * always created again, so a folder above or below it is created with it.
 */
const isGone = (folder: string, general: string) =>
  !(
    existsSync(folder) ||
    (isAbsolute(general) && (isInside(folder, general) || isInside(general, folder)))
  )

/** Whether new downloads of a party have no place, because its folder is gone. */
export const partyFolderIsGone = (root: string, partyId: string, general: string): boolean => {
  const folder = routes(root)[partyKey(partyId)]
  return folder !== undefined && isGone(folder, general)
}

/** The folder of an account, or else of its party, if it is gone. */
export const goneAccountFolder = (
  root: string,
  url: string,
  general: string
): string | undefined => {
  const folder = profileDestination(root, url) ?? partyDestination(root, url)
  return folder !== undefined && isGone(folder, general) ? folder : undefined
}

/**
 * The folder of a party or an account that a task would be saved in, if it is gone. The download
 * programs create missing folders, so the files would land unseen on the disk below the drive.
 */
export const goneTaskFolder = (
  root: string,
  context: Context,
  host: RouteHost
): string | undefined => {
  const { options } = context.input
  const path = text(options?.customDownloadPath) ?? text(options?.downloadPath)
  if (path === undefined || !isRouted(context.input)) {
    return
  }
  const saved = routes(root)
  const accounts = Array.from(
    taskAccounts(context, subscriptionAccount(context, host), host),
    ({ site, account }) => accountFolder(saved, site, account)
  )
  const named = (prefix: string) =>
    Object.entries(saved).flatMap(([key, folder]) => (key.startsWith(prefix) ? [folder] : []))
  const own = [...named(partyKey('')), ...accounts].filter((folder) => folder !== undefined)
  // A moved file keeps an exact route for its next download. It can lead below a former folder of the
  // party, where a missing subfolder is no sign of a missing drive.
  const exact = saved[assetKey(context.input)]
  const folder =
    holding(own, path) ?? (exact === path ? (holding(named('former:'), path) ?? exact) : undefined)
  return folder !== undefined && isGone(folder, host.general()) ? folder : undefined
}

const isErrno = (error: unknown, code: string) =>
  error instanceof Error && 'code' in error && error.code === code

/**
 * Create a folder and its missing parents. Node's recursive `mkdir` never answers when the file
 * system reports a new folder below an existing one as missing, as `/proc` does.
 */
const makeFolder = async (directory: string): Promise<void> => {
  const found = await stat(directory).then(
    () => true,
    (error: unknown) => {
      if (isErrno(error, 'ENOENT')) {
        return false
      }
      throw error
    }
  )
  if (found) {
    return
  }
  const parent = dirname(directory)
  if (parent === directory) {
    throw new Error('No such drive')
  }
  await makeFolder(parent)
  await mkdir(directory).catch((error: unknown) => {
    // Another start may have created it in the meantime.
    if (!isErrno(error, 'EEXIST')) {
      throw error
    }
  })
}

/**
 * Whether a new folder would take the place of a saved one that is gone. What is missing above it is
 * created too, so a saved folder anywhere in there tells that the drive of both is not connected.
 */
const replacesGoneFolder = (saved: Routes, directory: string, general: string): boolean => {
  if (!isGone(directory, general)) {
    return false
  }
  let missing = directory
  while (!existsSync(dirname(missing)) && dirname(missing) !== missing) {
    missing = dirname(missing)
  }
  // The route of a linked account holds the ID of its party instead of a folder.
  return Object.values(saved).some((folder) => isAbsolute(folder) && isInside(missing, folder))
}

/**
 * Refuse a folder that cannot take a file before anything is saved. A missing folder is created,
 * except on a drive that is not connected: the files would land unseen on the disk below it.
 */
export const prepareFolder = Effect.fnUntraced(function* (
  root: string,
  directory: string,
  general: string
) {
  const saved = yield* readRoutes(root)
  yield* Effect.tryPromise({
    try: async () => {
      if (!isAbsolute(directory)) {
        throw new Error('Not an absolute path')
      }
      if (replacesGoneFolder(saved, directory, general)) {
        throw new Error('The drive of this folder is not connected')
      }
      await makeFolder(directory)
      if (!(await stat(directory)).isDirectory()) {
        throw new Error('Not a folder')
      }
      await access(directory, constants.W_OK + constants.X_OK)
    },
    catch: () => PartyFailure.make({ code: 'folder' })
  })
})

async function fingerprint(path: string, stamp: string) {
  const handle = await openPhysicalFile(path)
  try {
    if (physicalStamp(await handle.stat({ bigint: true })) !== stamp) {
      throw new Error('File changed')
    }
    const hash = createHash('sha256')
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      hash.update(chunk)
    }
    if ((await namedStamp(path)) !== stamp) {
      throw new Error('File changed')
    }
    return hash.digest('hex')
  } finally {
    await handle.close()
  }
}

// Copy exclusively even across volumes. Keep the original until both owners acknowledge the copy.
export async function stageMedia(file: File, directory: string) {
  const hash = await fingerprint(file.path, file.stamp)
  if (file.sha && hash !== file.sha) {
    throw new Error('Content changed')
  }
  const ext = extname(file.path)
  const name = file.kind === 'image' ? hash + ext.toLowerCase() : basename(file.path)
  const target = join(directory, name)
  if (file.path === target) {
    return
  }
  let path = target
  try {
    await copyFile(file.path, path, constants.COPYFILE_EXCL)
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
      throw error
    }
    path = join(directory, `${basename(name, extname(name))}-${randomUUID()}${ext}`)
    await copyFile(file.path, path, constants.COPYFILE_EXCL)
  }
  const stamp = await namedStamp(path)
  if (!stamp) {
    throw new Error('Missing copy')
  }
  try {
    if ((await fingerprint(path, stamp)) !== hash || (await namedStamp(file.path)) !== file.stamp) {
      throw new Error('Copy verification failed')
    }
    return { path, stamp }
  } catch (error) {
    await removeUnchanged(path, stamp)
    throw error
  }
}

async function removeUnchanged(path: string, stamp: string) {
  if ((await namedStamp(path)) !== stamp) {
    throw new Error('File changed')
  }
  await unlink(path)
}

export const columns =
  'SELECT o.id,o.path,o.stamp,c.kind,c.sha FROM occurrence o JOIN content c ON c.id=o.item_id'
/** The files that the library lists. A missing file can come back, and its download can run again. */
export const listedFiles = 'o.current=1'
export const current = `${listedFiles} AND o.available=1`

export class QueueRollbackFailure extends Error {}

/** Why one file stayed where it was. `folder` says that its new folder does not take it. */
interface Stuck {
  readonly code: string
  readonly folder: boolean
}
const stuck = (error: unknown, folder = false): Stuck => ({
  // A failed queue rollback carries the reason of the queue.
  code: failureDetail(error instanceof QueueRollbackFailure ? (error.cause ?? error) : error).code,
  folder
})
/** The original was read just before the copy, so these name the new folder. */
const folderCodes = [
  'EACCES',
  'EDQUOT',
  'EFBIG',
  'ELOOP',
  'ENAMETOOLONG',
  'ENOSPC',
  'ENOTDIR',
  'EPERM',
  'EROFS'
]
const isFolderProblem = (error: unknown) =>
  error instanceof Error &&
  'syscall' in error &&
  error.syscall === 'copyfile' &&
  folderCodes.includes(failureDetail(error).code)

type Tasks = PartyDesktop['queue']['get']
/** A download of a file and the account that it ran for. */
const Owner = S.Struct({ taskId: S.String, accountId: S.String })

/** Move saved files with verified copies. The library and the queue follow each file. */
export function makeFileMover(task: Tasks, relocate: (from: string, to: string) => Promise<void>) {
  const attemptMove = Effect.fnUntraced(function* (db: Store, saved: File, directory: string) {
    const step = <A>(run: () => Promise<A>) =>
      attempt(run).pipe(Effect.mapError((error) => stuck(error, isFolderProblem(error))))
    const notUndone = ({ code }: Stuck) =>
      Effect.logError('A failed file move could not be undone', { file: saved.id, code })
    // After a restart the record can still hold the drive's former number. Move the file as it is now.
    const found = yield* step(() => namedStamp(saved.path))
    const file =
      found && fileVersion(found) === fileVersion(saved.stamp) ? { ...saved, stamp: found } : saved
    const copy = yield* step(() => stageMedia(file, directory))
    if (!copy) {
      return { moved: false, retained: false }
    }
    const undo = step(async () => {
      // If the source disappeared while a queue update failed, keep the verified copy.
      if ((await namedStamp(file.path)) === file.stamp) {
        await removeUnchanged(copy.path, copy.stamp)
      }
    })
    let referenced: Stuck | undefined
    yield* step(async () => {
      try {
        await relocate(file.path, copy.path)
      } catch (error) {
        referenced = error instanceof QueueRollbackFailure ? stuck(error) : undefined
        throw error
      }
    }).pipe(
      Effect.onError(() => (referenced ? notUndone(referenced) : Effect.catch(undo, notUndone)))
    )
    yield* db
      .write(
        Effect.gen(function* () {
          yield* db.one(
            TextId,
            `UPDATE occurrence SET path=?,stamp=? WHERE id=? AND path=? AND stamp IN (?,?)
        AND current=1 AND available=1 RETURNING id`,
            copy.path,
            copy.stamp,
            file.id,
            file.path,
            saved.stamp,
            file.stamp
          )
          yield* db.advance()
        })
      )
      .pipe(
        Effect.onError(() =>
          step(() => relocate(copy.path, file.path)).pipe(
            Effect.andThen(undo),
            Effect.catch(notUndone)
          )
        ),
        Effect.mapError((error) => stuck(error))
      )
    const removed = yield* step(() => removeUnchanged(file.path, file.stamp)).pipe(
      Effect.as(true),
      Effect.catch(({ code }) =>
        Effect.logWarning('The original of a moved library file could not be removed', {
          file: file.id,
          code
        }).pipe(Effect.as(false))
      )
    )
    return { moved: removed, retained: !removed }
  })
  const moveOne = (db: Store, saved: File, directory: string) =>
    attemptMove(db, saved, directory).pipe(
      Effect.mapError(({ folder }) =>
        PartyFailure.make({ code: folder ? 'folder' : 'unavailable' })
      )
    )
  /**
   * The downloads that saved a file and that the queue still knows. A tag of a post and the publisher of a
   * tagged post are observations too, but they name no download.
   */
  const downloads = Effect.fnUntraced(function* (db: Store, files: readonly File[]) {
    const found: (typeof Owner.Type & { readonly input: Context['input'] })[] = []
    for (const file of files) {
      const owners = yield* db.rows(
        Owner,
        'SELECT DISTINCT task_id taskId,account_id accountId FROM observation WHERE occurrence_id=?',
        file.id
      )
      for (const owner of owners) {
        const input = task(owner.taskId)?.input
        if (input) {
          found.push({ ...owner, input })
        }
      }
    }
    return found
  })
  /** Move each file into its folder. One failed file does not stop the others. `left` names the first of those. */
  const moveFiles = Effect.fnUntraced(function* (
    db: Store,
    files: readonly { readonly file: File; readonly directory: string }[]
  ) {
    let moved = 0
    let incomplete = 0
    let committed = 0
    let refused = 0
    const left: string[] = []
    const placed: {
      readonly taskId: string
      readonly input: Context['input']
      readonly directory: string
    }[] = []
    const remain = (file: File) => {
      incomplete++
      if (left.length < namedFiles) {
        left.push(basename(file.path))
      }
    }
    for (const { file, directory } of files) {
      const owners = yield* downloads(db, [file])
      const outcome = yield* attempt(() => makeFolder(directory)).pipe(
        Effect.mapError((error) => stuck(error, true)),
        Effect.andThen(attemptMove(db, file, directory)),
        Effect.catch(({ code, folder }) => {
          refused += folder ? 1 : 0
          return Effect.logWarning('A library file could not be moved', {
            file: file.id,
            code
          }).pipe(Effect.as(null))
        })
      )
      if (outcome === null) {
        remain(file)
        continue
      }
      committed++
      if (outcome.retained) {
        remain(file)
      }
      if (outcome.moved) {
        moved++
      }
      placed.push(...owners.map((owner) => ({ ...owner, directory })))
    }
    return { moved, incomplete, left, committed, refused, placed }
  })
  return { moveOne, moveFiles, downloads }
}
export type FileMover = ReturnType<typeof makeFileMover>

/** What a move reports about the files that are still at their old place. The names stay out of the log. */
export const unmoved = ({ incomplete, left }: { incomplete: number; left: readonly string[] }) =>
  incomplete > 0 ? { incomplete, left } : {}

/** The files that an account's own downloads saved. */
export const accountFiles = (db: Store, accountId: string, among = current) =>
  db.rows(
    File,
    `${columns} WHERE ${among} AND EXISTS (
      SELECT 1 FROM observation b WHERE b.occurrence_id=o.id AND b.account_id=? AND b.state IN ('supported','attached'))`,
    accountId
  )

/**
 * The files of a selection, and the items whose content is no longer the reviewed one.
 *
 * The first read of a file raises its version by one or joins it to a verified copy. Follow only that change, and
 * only to the path that was read. Any other version difference means other content, which the user has not selected.
 */
const selectedFiles = Effect.fnUntraced(function* (
  db: Store,
  partyId: string,
  items: readonly { readonly id: string; readonly version: number }[],
  resolved: Session['resolved']
) {
  const files: File[] = []
  const changed: string[] = []
  for (const item of items) {
    const read = resolved(item.id, item.version)
    const file = yield* db.first(
      File,
      `${columns} JOIN gallery g ON g.item_id=c.id
      WHERE ${current} AND g.party_id=? AND g.excluded=0 AND c.id=?
      AND (?=0 OR c.version=?) AND (? IS NULL OR o.path=?)
      ORDER BY o.saved DESC,o.id LIMIT 1`,
      partyId,
      read?.itemId ?? item.id,
      read && read.itemId !== item.id ? 0 : 1,
      read ? item.version + 1 : item.version,
      read?.path ?? null,
      read?.path ?? null
    )
    if (!file) {
      changed.push(item.id)
    } else if (!files.some((row) => row.id === file.id)) {
      files.push(file)
    }
  }
  return { files, changed }
})

const Handle = S.Struct({ site: S.String, handle: S.String })
/** SQL: whether an account that is not joined with `a` has the name of `a` too. */
export const commonName = `EXISTS(SELECT 1 FROM account b WHERE b.standing='live' AND b.site=a.site AND b.handle=a.handle
  AND coalesce(b.canonical,b.id)<>coalesce(a.canonical,a.id))`
/**
 * SQL: whether the name of `a` decides where its account saves. The present name does. The name of a joined
 * account does only while no other account has it, because its downloads can then belong to that account.
 */
export const ownName = `a.standing='live' AND (a.canonical IS NULL OR NOT ${commonName})`
/**
 * The route keys of an account linked to the party. A route knows only the site and the name. If an account of
 * another party has the same present name, a change would also be a change for that party, so it is refused.
 */
export const accountKeys = Effect.fnUntraced(function* (
  db: Store,
  partyId: string,
  accountId: string
) {
  const handles = yield* db.rows(
    S.Struct({ ...Handle.fields, rowId: S.String }),
    `SELECT a.id rowId,a.site,a.handle FROM claim c JOIN account a ON coalesce(a.canonical,a.id)=c.account_id
      WHERE c.account_id=? AND c.party_id=? AND ${ownName} ORDER BY a.canonical IS NULL,a.id`,
    accountId,
    partyId
  )
  if (handles.length === 0) {
    return yield* fail('missing')
  }
  const [holder] = yield* db.rows(
    PartyLabel,
    `SELECT p.id,p.name,p.kind FROM account a JOIN account b ON b.standing='live' AND b.site=a.site AND b.handle=a.handle
      JOIN claim c ON c.account_id=b.id JOIN party p ON p.id=c.party_id
      WHERE a.id=? AND p.id<>? ORDER BY p.id LIMIT 1`,
    accountId,
    partyId
  )
  if (holder) {
    return yield* PartyFailure.make({ code: 'claimed', holder })
  }
  // Keep the selected account's row with each route. Its primary name wins over an identical alias.
  return handles.map(({ site, handle, rowId }) => ({ key: accountKey(site, handle), rowId }))
})

/**
 * How an account gives up its folder for another one, or for none. Moved files keep an exact route for their
 * next download. It must not outlive the folder, so it follows to the next one. Every account of the party
 * whose present name gets the folder follows. One that only had such a name earlier loses what it borrowed,
 * but keeps a folder of its own.
 */
export const leaveFolder = Effect.fnUntraced(function* (
  root: string,
  db: Store,
  { downloads }: Pick<FileMover, 'downloads'>,
  partyId: string,
  selected: readonly { readonly key: string; readonly rowId: string }[],
  next: string | null
) {
  const keys = selected.map(({ key }) => key)
  const before = yield* readRoutes(root)
  const former = keys.flatMap((key) => before[key] ?? before[sharedKey(key)] ?? [])
  const rows = keys.length
    ? yield* db.rows(
        S.Struct({ id: S.String, ...Handle.fields, present: S.Int, common: S.Int }),
        `SELECT c.account_id id,a.site,a.handle,a.canonical IS NULL present,${commonName} common
          FROM claim c JOIN account a ON coalesce(a.canonical,a.id)=c.account_id
          WHERE c.party_id=? AND a.standing='live'`,
        partyId
      )
    : []
  const names = rows.map(({ site, handle, ...name }) => ({
    ...name,
    key: accountKey(site, handle)
  }))
  const leads = (key: string, folders = former) =>
    before[key] !== undefined && before[key] !== next && folders.includes(before[key])
  /** Whether a route leads to the own folder of an account. */
  const houses = Effect.fnUntraced(function* (accountId: string, key: string) {
    const [present] = yield* db.rows(
      Handle,
      'SELECT site,handle FROM account WHERE id=?',
      accountId
    )
    return present && accountFolder(before, present.site, present.handle) === before[key]
  })
  const following = [...keys]
  const ending: string[] = []
  for (const { id, key } of names.filter(({ present }) => present === 1)) {
    const others = names.filter((name) => name.id === id && name.key !== key)
    const follows = keys.includes(key)
    const borrows = before[key] === undefined && others.some((other) => keys.includes(other.key))
    if (!(follows || borrows)) {
      continue
    }
    if (follows) {
      const own = others.filter(({ common }) => common === 0).map((other) => other.key)
      ending.push(...own.filter((other) => !keys.includes(other) && leads(other)))
    }
    // Its posts can also have been moved to the folder of a joined name that belongs to another account now.
    const shared = others
      .filter(({ common }) => common === 1)
      .flatMap(({ key: k }) => before[k] ?? [])
    const held = follows ? [...former, ...shared] : former
    const files = held.length ? yield* accountFiles(db, id, listedFiles) : []
    const saved = (yield* downloads(db, files)).map((owner) => ({
      ...owner,
      route: assetKey(owner.input)
    }))
    const own = saved.filter(({ accountId }) => accountId === id)
    const tasks = HashSet.fromIterable(own.map(({ taskId }) => taskId))
    // The account can also be tagged in a post that another account downloaded.
    const foreign = saved.filter(({ taskId }) => !HashSet.has(tasks, taskId))
    const contested = HashSet.fromIterable(foreign.map(({ route }) => route))
    for (const { route } of own.filter((owner) => leads(owner.route, held))) {
      // Two accounts downloaded this post. Each finds its own folder without the exact route.
      ;(follows && !HashSet.has(contested, route) ? following : ending).push(route)
    }
    for (const { accountId, route } of foreign.filter((owner) => leads(owner.route))) {
      if (!(yield* houses(accountId, route))) {
        ending.push(route)
      }
    }
  }
  const owners = selected.map(({ key, rowId }) => [routeOwnerKey(key), rowId])
  const changed = HashSet.fromIterable([
    ...following,
    ...ending,
    ...keys.map(routeOwnerKey),
    ...ending.map(routeOwnerKey)
  ])
  return (saved: Routes): Routes => {
    const rest = without(saved, (key) => HashSet.has(changed, key))
    return next === null
      ? rest
      : {
          ...rest,
          ...Object.fromEntries(owners),
          ...Object.fromEntries(following.map((key) => [key, next]))
        }
  }
})

export function makeMediaDestinations(
  root: string,
  choose: () => Promise<string | undefined>,
  task: Tasks,
  relocate: (from: string, to: string) => Promise<void>,
  general: () => string
): NonNullable<PartyDesktop['destinations']> {
  const started = Date.now()
  const mover = makeFileMover(task, relocate)
  const { moveOne, moveFiles } = mover
  const ask = io(choose)
  return {
    choose: ask,
    originals: makeOriginalsPanel(root),
    check: Effect.fnUntraced(function* (db, { partyId, scope }, resolved) {
      yield* db.one(TextId, 'SELECT id FROM party WHERE id=?', partyId)
      if ('accountId' in scope) {
        yield* accountKeys(db, partyId, scope.accountId)
        return []
      }
      return (yield* selectedFiles(db, partyId, scope.items, resolved)).changed
    }),
    move: Effect.fnUntraced(function* (db, { partyId, scope }, resolved) {
      const keys = 'accountId' in scope ? yield* accountKeys(db, partyId, scope.accountId) : []
      const selected =
        'items' in scope
          ? yield* selectedFiles(db, partyId, scope.items, resolved)
          : { files: [], changed: [] }
      if (selected.changed.length > 0) {
        return { moved: 0, cancelled: false, changed: selected.changed }
      }
      const chosen = yield* PartyChosenPath
      const directory = Option.isSome(chosen) ? chosen.value : yield* ask
      if (!directory) {
        return { moved: 0, cancelled: true }
      }
      const files = 'accountId' in scope ? yield* accountFiles(db, scope.accountId) : selected.files
      yield* prepareFolder(root, directory, general())
      const leave = yield* leaveFolder(root, db, mover, partyId, keys, directory)
      const { moved, incomplete, left, committed, refused, placed } = yield* moveFiles(
        db,
        files.map((file) => ({ file, directory }))
      )
      if (incomplete && !committed) {
        return yield* fail(refused ? 'folder' : 'unavailable')
      }
      yield* saveRoutes(root, (saved) => ({ ...leave(saved), ...assetRoutes(placed) }))
      return { moved, cancelled: false, ...unmoved({ incomplete, left }) }
    }),
    nameImages: Effect.fnUntraced(function* (db) {
      // Only images created during this desktop session can be new downloads.
      let after = ''
      while (true) {
        const batch = yield* db.rows(
          File,
          `${columns} WHERE ${current} AND c.kind='image'
          AND o.saved>=? AND o.id>? AND EXISTS (SELECT 1 FROM observation b
          WHERE b.occurrence_id=o.id AND b.task_id<>'') ORDER BY o.id LIMIT 16`,
          started,
          after
        )
        for (const file of batch) {
          after = file.id
          if (/^[a-f0-9]{64}(-[a-f0-9-]+)?\.[^.]+$/i.test(basename(file.path))) {
            continue
          }
          const fresh = yield* attempt(
            async () => (await lstat(file.path)).birthtimeMs >= started
          ).pipe(Effect.orElseSucceed(() => false))
          if (fresh && !preservedOriginal(root, file.path)) {
            yield* moveOne(db, file, dirname(file.path)).pipe(Effect.uninterruptible, Effect.ignore)
          }
          yield* Effect.sleep(75)
        }
        if (batch.length < 16) {
          break
        }
      }
    })
  }
}

// Replacing an image to add metadata may reset its birth time. A pre-existing
// original must never be renamed as if it were a fresh download.
const preservedOriginal = (root: string, path: string) => {
  const index = join(root, 'party-originals.sqlite')
  if (!existsSync(index)) {
    return false
  }
  try {
    const db = new DatabaseConstructor(index, { readonly: true })
    try {
      return db.prepare('SELECT 1 FROM preserved WHERE path=? LIMIT 1').get(path) !== undefined
    } finally {
      db.close()
    }
  } catch {
    return true
  }
}

const originalWorker = () => {
  const program =
    process.env.VIDBEE_COLLECTION_PYTHON?.trim() ||
    (process.platform === 'win32' ? 'python' : 'python3')
  const worker = join(
    resolveBundledResourcesPath(['party-collection']),
    'party-collection',
    'originals.py'
  )
  return { program, worker }
}
const runOriginalWorker = promisify(execFile)
const readPublication = S.decodeUnknownSync(
  S.fromJsonString(S.Struct({ path: S.String, reused: S.Boolean }))
)

// Probe before sending any file paths. A launcher may exist without a working
// interpreter. Do not repeat a worker that may have already published the file.
const canPublish = (program: string) =>
  runOriginalWorker(
    program,
    ['-I', '-B', '-c', 'import sqlite3,sys; print(int(sys.version_info >= (3, 9)))'],
    { windowsHide: true, timeout: 5000 }
  ).then(
    ({ stdout }) => stdout.trim() === '1',
    () => false
  )

const canonicalFolder = (path: string) => {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

const nestedParties = (userData: string, folder: string) => {
  const root = canonicalFolder(folder)
  return Object.entries(routes(userData))
    .filter(([key]) => key.startsWith(partyKey('')))
    .map(([, path]) => canonicalFolder(path))
    .filter((path) => path !== root && isInside(root, path))
}

const originalMedia = /\.(?:jpe?g|webp|png|hei[cf]|tiff?|avif|gif|mp4|mov|m4v)$/i
/** Find a file with the same bytes on the same drive, without its former versions. */
const findIdentical = async (
  folder: string,
  { size, dev, sha }: { readonly size: bigint; readonly dev: bigint; readonly sha: string },
  excluded: readonly string[],
  signal?: AbortSignal
) => {
  const folders = [folder]
  while (folders.length) {
    signal?.throwIfAborted()
    const current = folders.pop()
    if (!current) {
      break
    }
    const entries = await readdir(current, { withFileTypes: true }).catch((error: unknown) => {
      if (current === folder) {
        throw error
      }
      return []
    })
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) {
        continue
      }
      const path = join(current, entry.name)
      if (entry.isDirectory()) {
        const dir = await lstat(path, { bigint: true }).catch(() => undefined)
        if (dir?.isDirectory() && dir.dev === dev && !excluded.includes(path)) {
          folders.push(path)
        }
        continue
      }
      if (!(entry.isFile() && originalMedia.test(path))) {
        continue
      }
      const candidate = await lstat(path, { bigint: true }).catch(() => undefined)
      if (!candidate || candidate.size !== size || candidate.dev !== dev) {
        continue
      }
      const stamp = physicalStamp(candidate)
      if (!stamp || (await realpath(path).catch(() => undefined)) !== path) {
        continue
      }
      if ((await fingerprint(path, stamp).catch(() => undefined)) === sha) {
        return { path, stamp }
      }
    }
  }
  return undefined
}

const publishWithoutPython = async (
  folder: string,
  target: string,
  excluded: readonly string[]
) => {
  const part = `${target}.part`
  const info = await lstat(part, { bigint: true })
  const stamp = physicalStamp(info)
  if (!stamp || info.size === 0n || info.nlink !== 1n || (await realpath(part)) !== part) {
    throw new Error('Expected a private, completed download')
  }
  const sha = await fingerprint(part, stamp)
  const known = await findIdentical(folder, { size: info.size, dev: info.dev, sha }, excluded)
  if (known) {
    if ((await namedStamp(part)) !== stamp || (await namedStamp(known.path)) !== known.stamp) {
      throw new Error('File changed before reuse')
    }
    await unlink(part)
    return { path: known.path, reused: true }
  }
  let path = target
  try {
    await copyFile(part, path, constants.COPYFILE_EXCL)
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
      throw error
    }
    const ext = extname(target)
    path = join(dirname(target), `${basename(target, ext)}-${randomUUID()}${ext}`)
    await copyFile(part, path, constants.COPYFILE_EXCL)
  }
  const saved = await namedStamp(path)
  if (!saved || (await fingerprint(path, saved)) !== sha || (await namedStamp(part)) !== stamp) {
    throw new Error('File changed before publication')
  }
  await unlink(part)
  return { path, reused: false }
}

/** The private folder of a party update, below the folder of its downloads. */
export const stageFolder = ['.vidbee', 'party-update']
/** Whether a path lies in such a private folder. Nothing may be published from there but by the update itself. */
export const isStaged = (path: string) => {
  const parts = path.split(/[/\\]/)
  return parts.some((part, index) => part === stageFolder[0] && parts[index + 1] === stageFolder[1])
}

/** The most specific folder that a party has now and that holds a path. */
const configuredFolder = (userData: string, path: string) =>
  holding(
    Object.entries(routes(userData))
      .filter(([key]) => key.startsWith(partyKey('')))
      .map(([, folder]) => folder),
    path
  )

/** Only current, explicitly configured party folders can supply an existing original. */
export const partyPublication = (userData: string, destination: string) => {
  const folder = isStaged(destination) ? undefined : configuredFolder(userData, destination)
  if (!folder) {
    return undefined
  }
  return {
    root: folder,
    database: join(userData, 'party-originals.sqlite'),
    excluded: nestedParties(userData, folder)
  }
}

export const galleryPartyOptions = (userData: string, destination: string) => {
  if (isStaged(destination)) {
    const file = join(
      resolveBundledResourcesPath(['gallery-dl-extractors']),
      'gallery-dl-extractors',
      'party_publication.py'
    )
    const processors = [{ name: 'python', event: 'after', function: `${file}:stage` }]
    return [
      '-o',
      'extractor.vidbee-social.staged=true',
      '-o',
      `extractor.postprocessors=${JSON.stringify(processors)}`
    ]
  }
  const publication = partyPublication(userData, destination)
  if (!publication) {
    return []
  }
  const hook = join(
    resolveBundledResourcesPath(['gallery-dl-extractors']),
    'gallery-dl-extractors',
    'party_publication.py'
  )
  const processors = [
    { name: 'python', event: 'prepare', function: `${hook}:prepare` },
    { name: 'python', event: 'file', function: `${hook}:publish` }
  ]
  return [
    '-o',
    `extractor.vidbee-social.publication=${JSON.stringify(publication)}`,
    '-o',
    `extractor.vidbee-publication=${JSON.stringify(publication)}`,
    '-o',
    `extractor.postprocessors=${JSON.stringify(processors)}`
  ]
}

const readVerifiedMember = S.decodeUnknownSync(
  S.fromJsonString(S.NullOr(S.Struct({ path: S.String, size: S.Finite })))
)

/**
 * Look only in the routed party. A missing or unverifiable receipt falls back to the provider.
 *
 * A party update takes files only from its private folder. It gets a verified copy there, and only of the exact
 * member. An older receipt that names just the page must not become the receipt of a member.
 */
export const verifiedPartyOriginal = async (
  userData: string,
  destination: string,
  source: string,
  member: string,
  single: boolean
) => {
  const folder = holding(
    Object.entries(routes(userData))
      .filter(([key]) => key.startsWith(partyKey('')))
      .map(([, path]) => path),
    destination
  )
  const database = join(userData, 'party-originals.sqlite')
  if (!(folder && existsSync(database))) {
    return undefined
  }
  const { program, worker } = originalWorker()
  const excluded = nestedParties(userData, folder)
  const stage = isStaged(destination) ? await realpath(destination) : undefined
  const { stdout } = await runOriginalWorker(
    program,
    [
      '-I',
      '-B',
      worker,
      stage ? '--stage-member' : '--lookup',
      folder,
      source,
      member,
      database,
      stage ?? (single ? 'single' : 'exact'),
      ...excluded
    ],
    { windowsHide: true, timeout: 30_000 }
  )
  const file = readVerifiedMember(stdout)
  if (
    !file ||
    file.size <= 0 ||
    !isInside(stage ?? (await realpath(folder)), file.path) ||
    excluded.some((path) => isInside(path, file.path))
  ) {
    return undefined
  }
  return file
}

export const publishPartyOriginal = async (
  userData: string,
  destination: string,
  target: string,
  source: string,
  member?: string
): Promise<{ readonly path: string; readonly reused: boolean } | undefined> => {
  const folder = isStaged(destination) ? undefined : configuredFolder(userData, destination)
  if (!folder) {
    return undefined
  }
  if (!isInside(folder, target)) {
    throw new Error('Unexpected party download path')
  }
  const { program, worker } = originalWorker()
  const canonical = await realpath(folder)
  const excluded = nestedParties(userData, folder)
  const output = join(canonical, relative(folder, target))
  if (excluded.some((path) => isInside(path, output))) {
    throw new Error('The output belongs to another party folder.')
  }
  if (!(await canPublish(program))) {
    console.warn('Python unavailable. Checking file bytes without embedding metadata.')
    return publishWithoutPython(canonical, output, excluded)
  }
  const database = join(userData, 'party-originals.sqlite')
  const { stdout, stderr } = await runOriginalWorker(
    program,
    member
      ? [
          '-I',
          '-B',
          worker,
          '--publish-member',
          folder,
          target,
          source,
          member,
          database,
          ...excluded
        ]
      : ['-I', '-B', worker, folder, target, source, database, ...excluded],
    { windowsHide: true }
  ).catch(() => {
    throw new Error('Could not safely save the party file. Check the folder and retry.')
  })
  if (stderr.trim()) {
    console.warn('Could not embed verified source metadata in the party image.')
  }
  const file = readPublication(stdout)
  if (!isInside(canonical, file.path)) {
    throw new Error('Unexpected party output path')
  }
  return file
}

const Bytes = S.Struct({ sha: S.String, size: S.Number })
type Bytes = typeof Bytes.Type
/** A file in the private folder of a party update, or one that it reused or placed. */
interface StagedBytes extends Bytes {
  /** The place that the download would get, or the place of the file now. */
  readonly path: string
  /** The bytes as they were received, before a source was embedded. */
  readonly origin?: Bytes
}
interface LinkedFile extends StagedBytes {
  readonly reused: boolean
  readonly source?: string
  /** The ID of a gallery file at its site, which spares a later transfer. */
  readonly member?: string
  /** The media ID of a browser download, which has a receipt of its own. */
  readonly browser?: string
}
const Settled = S.Struct({ ...Bytes.fields, embedding: S.optionalKey(S.String) })
/** The originals of a party, as an update needs them for its private files. */
export interface StagedOriginals {
  /** Whether a place below the folder of a party belongs to another party. */
  readonly foreign: (folder: string, path: string) => boolean
  /** Embed the source in a private image. */
  readonly tag: (folder: string, path: string, source: string) => Promise<void>
  /** Find verified files with the same bytes in the folder of the party. */
  readonly find: (
    folder: string,
    files: readonly StagedBytes[],
    signal: AbortSignal
  ) => Promise<readonly ({ readonly path: string; readonly sha: string } | undefined)[]>
  /** Verify the files once more, link their sources and tell their final content. */
  readonly settle: (
    folder: string,
    files: readonly LinkedFile[]
  ) => Promise<readonly (typeof Settled.Type)[]>
}

const runStaged = async (request: object, signal?: AbortSignal) => {
  const { program, worker } = originalWorker()
  const pending = runOriginalWorker(program, ['-I', '-B', worker, '--staged'], {
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
    ...(signal ? { signal } : {})
  })
  pending.child.stdin?.on('error', () => undefined)
  pending.child.stdin?.end(JSON.stringify(request))
  const { stdout, stderr } = await pending.catch(() => {
    signal?.throwIfAborted()
    throw new Error('Could not safely check the party originals')
  })
  if (stderr.trim()) {
    console.warn('Could not embed verified source metadata in the party image.')
  }
  return stdout
}
const readFound = S.decodeUnknownSync(
  S.fromJsonString(S.Array(S.NullOr(S.Struct({ path: S.String, sha: S.String }))))
)
const readSettled = S.decodeUnknownSync(S.fromJsonString(S.Array(Settled)))

export const makeStagedOriginals = (userData: string): StagedOriginals => {
  const request = (root: string) => ({
    root,
    database: join(userData, 'party-originals.sqlite'),
    excluded: nestedParties(userData, root)
  })
  const canRun = () => canPublish(originalWorker().program)
  return {
    foreign: (folder, path) => {
      const root = configuredFolder(userData, folder)
      if (!root) {
        return false
      }
      const place = isInside(root, path) ? join(canonicalFolder(root), relative(root, path)) : path
      return nestedParties(userData, root).some((other) => isInside(other, place))
    },
    tag: async (folder, path, source) => {
      if (configuredFolder(userData, folder) && (await canRun())) {
        await runStaged({ action: 'tag', path, source })
      }
    },
    find: async (folder, files, signal) => {
      const root = configuredFolder(userData, folder)
      if (!root) {
        return files.map(() => undefined)
      }
      const canonical = await realpath(root)
      const { excluded, ...rest } = request(root)
      if (await canRun()) {
        const found = readFound(
          await runStaged({ action: 'find', ...rest, excluded, files }, signal)
        )
        return files.map((_, index) => {
          const match = found[index]
          return match && isInside(canonical, match.path) ? match : undefined
        })
      }
      const { dev } = await stat(canonical, { bigint: true })
      const matches: ({ path: string; sha: string } | undefined)[] = []
      for (const { sha, size, origin } of files) {
        let match: { path: string; sha: string } | undefined
        for (const known of [origin, { sha, size }]) {
          if (known && !match) {
            const bytes = { sha: known.sha, size: BigInt(known.size), dev }
            const same = await findIdentical(canonical, bytes, excluded, signal)
            match = same && { path: same.path, sha: known.sha }
          }
        }
        matches.push(match)
      }
      return matches
    },
    settle: async (folder, files) => {
      const root = configuredFolder(userData, folder)
      if (root && (await canRun())) {
        const settled = readSettled(await runStaged({ action: 'settle', ...request(root), files }))
        if (settled.length !== files.length) {
          throw new Error('Unexpected answer about the party originals')
        }
        return settled
      }
      for (const { path, sha } of files) {
        const stamp = await namedStamp(path)
        if (!stamp || (await fingerprint(path, stamp)) !== sha) {
          throw new Error('File changed before reuse')
        }
      }
      return files.map(({ sha, size }) => ({ sha, size }))
    }
  }
}

/** Match an earlier download by the full mapped identity, then recheck its content on disk. */
export const tagMappedOriginals = async (
  userData: string,
  profile: OnlyFansProfile,
  verified: (
    site: string,
    account: string
  ) => readonly {
    path: string
    sha: string
    member: string
    post: string
  }[]
) => {
  const owner =
    profile.chatId || profile.purchasedUserId ? profile.creatorUsername : profile.username
  if (!owner) {
    return false
  }
  const folder = partyDestination(userData, `https://onlyfans.com/${owner}`)
  if (!folder) {
    return false
  }
  const pages = MutableHashMap.empty<string, string>()
  for (const item of profile.items) {
    if (item.category === 'photos') {
      const post = profile.chatId ? `chat:${profile.chatId}:${item.postId}` : item.postId
      MutableHashMap.set(pages, `${post}/${item.id}`, onlyFansAdapter.queueUrl(item, profile))
    }
  }
  const canonical = await realpath(folder)
  const excluded = nestedParties(userData, folder)
  const images = verified('onlyfans', owner).flatMap(({ path, sha, post, member }) => {
    const source = Option.getOrUndefined(MutableHashMap.get(pages, `${post}/${member}`))
    const file = isInside(folder, path) ? join(canonical, relative(folder, path)) : path
    if (!(source && isInside(canonical, file)) || excluded.some((dir) => isInside(dir, file))) {
      return []
    }
    return [{ path: file, sha, source }]
  })
  if (!images.length) {
    return false
  }
  const { program, worker } = originalWorker()
  const pending = runOriginalWorker(
    program,
    ['-I', '-B', worker, '--remap', folder, join(userData, 'party-originals.sqlite')],
    { windowsHide: true }
  )
  pending.child.stdin?.on('error', () => undefined)
  pending.child.stdin?.end(JSON.stringify(images))
  const { stdout, stderr } = await pending
  if (stderr.trim()) {
    console.warn('Could not verify source metadata for some mapped images.')
  }
  return stdout.trim() === 'changed'
}

// A preview grants one operation to the same window, party and configured
// destination. The worker independently recomputes the plan before writing.
const makeOriginalsPanel = (userData: string) => {
  const approvals = MutableHashMap.empty<
    string,
    { token: string; plan: string; folder: string; action: 'repair' | 'restore' }
  >()
  const decode = S.decodeUnknownSync(S.fromJsonString(OriginalReport))
  return (input: OriginalCommand, client: number) =>
    Effect.tryPromise({
      try: async (signal) => {
        const folder = routes(userData)[partyKey(input.partyId)]
        if (!(folder && isAbsolute(folder)) || process.platform !== 'linux') {
          return emptyOriginalReport
        }
        const canonical = await realpath(folder)
        if (nestedParties(userData, folder).length > 0) {
          return emptyOriginalReport
        }
        const keyFor = (operation: string) => JSON.stringify([client, input.partyId, operation])
        const key = keyFor(input.action === 'restore' ? 'restore' : 'repair')
        const approval = Option.getOrUndefined(MutableHashMap.get(approvals, key))
        const { action } = input
        const writing = action === 'repair' || action === 'restore'
        if (
          writing &&
          (!approval ||
            approval.token !== input.token ||
            approval.action !== action ||
            approval.folder !== canonical)
        ) {
          throw PartyFailure.make({ code: 'stalePreview' })
        }
        if (writing || action === 'scan' || action === 'preview') {
          MutableHashMap.remove(approvals, key)
        }
        const { program, worker } = originalWorker()
        const pending = runOriginalWorker(
          program,
          ['-I', '-B', join(dirname(worker), 'library_health.py')],
          { windowsHide: true, signal, maxBuffer: 4 * 1024 * 1024 }
        )
        pending.child.stdin?.on('error', () => undefined)
        pending.child.stdin?.end(
          JSON.stringify({
            root: canonical,
            data: userData,
            action,
            token: writing ? approval?.plan : undefined
          })
        )
        const report = decode((await pending).stdout)
        if (writing && report.state === 'unavailable') {
          throw PartyFailure.make({ code: 'unavailable' })
        }
        if (report.token && (action === 'preview' || action === 'repair' || action === 'status')) {
          const token = randomUUID()
          MutableHashMap.set(approvals, keyFor(action === 'preview' ? 'repair' : 'restore'), {
            token,
            plan: report.token,
            folder: canonical,
            action: action === 'preview' ? 'repair' : 'restore'
          })
          return { ...report, token }
        }
        return report
      },
      catch: (cause) =>
        cause instanceof PartyFailure ? cause : PartyFailure.make({ code: 'unavailable' })
    })
}

const emptyOriginalReport: OriginalReport = {
  state: 'unavailable',
  files: 0,
  bytes: 0,
  linked: 0,
  unknown: 0,
  metadataGaps: 0,
  multiSource: 0,
  duplicateGroups: 0,
  derivativePairs: 0,
  review: 0,
  rows: []
}
