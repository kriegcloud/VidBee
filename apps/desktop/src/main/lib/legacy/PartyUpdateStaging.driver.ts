import { createHash, randomUUID } from 'node:crypto'
import type { BigIntStats } from 'node:fs'
import {
  link,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
  unlink,
  writeFile
} from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, parse, relative, resolve } from 'node:path'
import type { GalleryMemberOffer } from '@vidbee/downloader-core/GalleryDlExecutorHost.service'
import { ClassifiedError, type ErrorCategory, TaskOutput } from '@vidbee/task-queue/Task.model'
import { type Executor, virtualError } from '@vidbee/task-queue-legacy'
import Database from 'better-sqlite3'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as MutableHashSet from 'effect/MutableHashSet'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import { PartyFailure } from '../../../shared/Parties.model'
import { BrowserManifestJson } from '../../../shared/PartySources.model'
import { readPost } from '../parties/PartyCollection.model'
import { deviceFromStamp, openPhysicalFile, probePhysicalFile } from '../parties/PartyFilesNode'
import {
  type FileDecision,
  PartyUpdateRef,
  type StagedFile,
  type UpdatePlan,
  type UpdateReason,
  type UpdateRecord
} from '../parties/PartyUpdateFiles'
import { isInside, type StagedOriginals, stageFolder } from './PartyDestinations.driver'

type Context = Parameters<Executor['run']>[0]
type Events = Parameters<Executor['run']>[1]
type Finish = Parameters<Events['onFinish']>[0]
type Input = Context['input']

/** What the staging needs from the library and the queue. */
export interface StagingHost {
  readonly plan: (ref: PartyUpdateRef) => Promise<UpdatePlan>
  readonly decide: (
    ref: PartyUpdateRef,
    files: readonly StagedFile[]
  ) => Promise<{
    readonly decisions: readonly FileDecision[]
    readonly missing: readonly { readonly member?: string }[]
  }>
  readonly record: (taskId: string, result: UpdateRecord) => Promise<void>
  readonly offer: (offer: GalleryMemberOffer) => void
  /** The files that the party has already. Without them every new file gets its own place. */
  readonly originals?: () => StagedOriginals
  /** The time between two questions to a library that is not open yet. */
  readonly waitMs?: number
  /** Replaced in tests of drives without hard links. */
  readonly link?: typeof link
}

const Marked = S.Struct({ ...PartyUpdateRef.fields, taskId: S.String })
/** The task ID ties the mark to one task. A manual recovery copies the options, but must work as it always did. */
export const partyUpdateOption = (taskId: string, ref: PartyUpdateRef) => ({ ...ref, taskId })
const refOf = ({ taskId, input }: Context): PartyUpdateRef | undefined => {
  const marked = input.options?.partyUpdate
  return S.is(Marked)(marked) && marked.taskId === taskId ? marked : undefined
}

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined)
/** Whether every place that a download can write to follows from options that the staging replaces. */
export const canStage = ({ options, rawArgs }: Input): boolean => {
  const name = text(options?.customFilenameTemplate)
  const segments = options?.galleryDlDirectorySegments
  return !(
    rawArgs?.length ||
    (name && (isAbsolute(name) || name.split(/[/\\]/).includes('..'))) ||
    (Array.isArray(segments) && segments.includes('..')) ||
    text(options?.galleryDlFilenameTemplate)?.includes('/')
  )
}

const media =
  /\.(?:jpe?g|png|webp|gif|avif|hei[cf]|bmp|tiff?|jxl|mp4|m4v|mov|mkv|webm|avi|flv|ts|m4a|mp3|aac|opus|ogg|oga|wav|flac|alac|aiff|mka|wma)$/i
const imageFile = /\.(?:jpe?g|png|webp|gif|avif|hei[cf]|bmp|tiff?|jxl)$/i
const unfinished = /\.(?:part|ytdl|temp|tmp|quality-failed)$/i
const errno = (error: unknown) =>
  error instanceof Error && 'code' in error ? String(error.code) : undefined
const absent = (error: unknown) => {
  if (errno(error) !== 'ENOENT') {
    throw error
  }
  return undefined
}

class StagingFailure extends Error {
  readonly category: ErrorCategory
  constructor(category: ErrorCategory, message: string) {
    super(message)
    this.category = category
  }
}
/** The queue counts equal failures of a site. This wording tells it that the reason concerns one post only. */
class RefusedPost extends StagingFailure {
  constructor(reason: UpdateReason) {
    super('output-missing', `party-update:${reason}: this post is not available`)
  }
}
const failureOf = (error: unknown): ClassifiedError => {
  if (S.is(ClassifiedError)(error)) {
    return error
  }
  if (error instanceof StagingFailure) {
    return virtualError(error.category, error.message)
  }
  if (S.is(PartyFailure)(error)) {
    return error.code === 'missing'
      ? virtualError('output-missing', new RefusedPost('withdrawn').message)
      : virtualError('unknown', 'party-update:library: the library did not answer')
  }
  const code = errno(error)
  if (code === 'ENOSPC' || code === 'EDQUOT') {
    return virtualError('disk-full', 'party-update:space: the drive is full')
  }
  return code === undefined
    ? virtualError('unknown', 'party-update:failed: the files could not be checked')
    : virtualError('permission-denied', `party-update:storage: a file step failed (${code})`)
}

interface Slot {
  /** The private folder that the downloader writes to. */
  readonly from: string
  /** The folder that it stands for. */
  readonly to: string
}
const below = (slots: readonly Slot[], path: string): string | undefined => {
  const slot = slots.find(({ from }) => isInside(from, path))
  return slot && join(slot.to, relative(slot.from, path))
}

/** A file that this task made, with its identity from the drive. */
const Made = S.Struct({ to: S.String, id: S.String })
type Made = typeof Made.Type
/**
 * A final name that a run is about to use for a staged file, noted before it exists. The time of birth tells whether
 * the file there is the one that the run made. A drive can get another number after a restart, so that is left out.
 */
const Claim = S.Struct({
  to: S.String,
  from: S.String,
  born: S.String,
  inode: S.optionalKey(S.String),
  ticket: S.optionalKey(S.String)
})
type Claim = typeof Claim.Type
const Bytes = S.Struct({ sha: S.String, size: S.Number })
/** What the gallery hook notes about a file before it embeds the source. */
const Note = S.fromJsonString(
  S.Struct({ ...Bytes.fields, source: S.NullOr(S.String), member: S.NullOr(S.String) })
)
const decodeNote = S.decodeUnknownOption(Note)
const notePath = (path: string) =>
  join(dirname(path), `.vidbee-origin-${createHash('sha256').update(basename(path)).digest('hex')}`)
const Placed = S.Struct({ path: S.String, sha: S.String })
const Staged = S.Struct({
  path: S.String,
  sha: S.String,
  size: S.Number,
  member: S.optionalKey(S.String),
  post: S.optionalKey(S.String),
  metadata: S.optionalKey(S.String),
  /** The bytes as they were received, if a source was embedded since. */
  origin: S.optionalKey(Bytes),
  source: S.optionalKey(S.String),
  /** The ID that a later gallery download of this file has. */
  known: S.optionalKey(S.String)
})
type Staged = typeof Staged.Type
const Journal = S.fromJsonString(
  S.Struct({
    version: S.Literal(1),
    path: S.String,
    slots: S.Array(S.Struct({ from: S.String, to: S.String })),
    files: S.Array(Staged),
    output: TaskOutput,
    claims: S.Array(Claim),
    /** Set once every file has its final name. A restart then only repeats the report. */
    placed: S.optionalKey(
      S.Struct({
        files: S.Array(Placed),
        metadata: S.Array(S.Struct({ path: S.String, metadata: S.String }))
      })
    )
  })
)
type Journal = typeof Journal.Type
const decodeJournal = S.decodeUnknownOption(Journal)
/** Replace one file of a stage in a single step. A killed app or a full drive leaves the former one whole. */
const saveIn = async (stage: string, name: string, content: object) => {
  const temp = join(stage, `journal.${randomUUID()}`)
  const file = await open(temp, 'wx', 0o600)
  try {
    await file.writeFile(JSON.stringify(content))
    await file.sync()
  } finally {
    await file.close()
  }
  await rename(temp, join(stage, name))
}
const saveJournal = (stage: string, journal: Journal) => saveIn(stage, 'journal.json', journal)

/** Two names of one file that exist at the same time. Later the drive can give the number to another file. */
const nodeId = ({ dev, ino }: BigIntStats) => `${dev}:${ino}`
/** A file or a folder for as long as it exists, or nothing if the drive does not tell when it was made. */
const birthId = (info: BigIntStats) =>
  info.birthtimeNs > 0n ? `${nodeId(info)}:${info.birthtimeNs}` : undefined
/** One version of a file. Another link to it changes nothing here. */
const versionId = (info: BigIntStats) =>
  `${nodeId(info)}:${info.birthtimeNs}:${info.size}:${info.mtimeNs}`
const bornAt = (info: BigIntStats) => String(info.birthtimeNs)
const identity = (info: BigIntStats) => ({ born: bornAt(info), inode: String(info.ino) })
const matchesClaim = (info: BigIntStats, claim: Claim) =>
  info.birthtimeNs > 0n &&
  claim.born === bornAt(info) &&
  (claim.inode === undefined || claim.inode === String(info.ino))
// On a volume without hard links a new copy has its own identity. A one-use marker
// identifies the placeholder until that identity has reached the journal.
const placeholder = (ticket: string) => Buffer.from(`VidBeep partial ${ticket}`)
const lookAt = (path: string) => lstat(path, { bigint: true }).catch(absent)

/** Hash one regular file or its first bytes. A symbolic link or a file that changes meanwhile has no digest. */
const digest = async (
  path: string,
  stopped: () => void,
  length?: bigint
): Promise<string | undefined> => {
  const file = await openPhysicalFile(path).catch((error) => {
    if (errno(error) === 'ELOOP') {
      return
    }
    throw error
  })
  if (!file) {
    return
  }
  try {
    const before = await file.stat({ bigint: true })
    if (!before.isFile()) {
      return
    }
    const hash = createHash('sha256')
    const buffer = Buffer.alloc(1024 * 1024)
    let left = length ?? before.size
    while (left > 0n) {
      stopped()
      const wanted = left < BigInt(buffer.length) ? Number(left) : buffer.length
      const { bytesRead } = await file.read(buffer, 0, wanted, null)
      if (!bytesRead) {
        return
      }
      hash.update(buffer.subarray(0, bytesRead))
      left -= BigInt(bytesRead)
    }
    const after = await file.stat({ bigint: true })
    return after.size === before.size && after.mtimeNs === before.mtimeNs
      ? hash.digest('hex')
      : undefined
  } finally {
    await file.close()
  }
}

/** Whether two names lead to one file or to two regular files with equal bytes. */
const sameBytes = async (first: string, second: string, stopped: () => void) => {
  const [one, other] = [await lookAt(first), await lookAt(second)]
  if (!(one?.isFile() && other?.isFile() && one.size === other.size)) {
    return false
  }
  if (nodeId(one) === nodeId(other)) {
    return true
  }
  const sha = await digest(first, stopped)
  return sha !== undefined && sha === (await digest(second, stopped))
}

/**
 * Remove the copies that a killed run cut off. Only the staged files prove what they are, so this comes before the
 * stage is emptied. Otherwise such a part would keep the name of the picture for good. Any other content stays.
 */
const dropCutOff = async (
  stage: string,
  { slots, claims }: Pick<Journal, 'slots' | 'claims'>
): Promise<void> => {
  // A stopped task still finishes this, because it removes its stage next.
  const stopped = () => undefined
  for (const claim of claims) {
    const { to, from, ticket } = claim
    if (!(isInside(stage, from) && slots.some((slot) => isInside(slot.to, to)))) {
      continue
    }
    const [part, whole] = [await lookAt(to), await lookAt(from)]
    if (!(part?.isFile() && whole?.isFile())) {
      continue
    }
    const mark = ticket && ticket.length === 36 ? placeholder(ticket) : undefined
    const pending = mark && part.size === BigInt(mark.length)
    const partial = part.size < whole.size && matchesClaim(part, claim)
    if (!(pending || partial)) {
      continue
    }
    const sha = await digest(to, stopped)
    const cut =
      sha !== undefined &&
      ((pending && sha === createHash('sha256').update(mark).digest('hex')) ||
        (partial && sha === (await digest(from, stopped, part.size))))
    // Another file can have taken the name during the comparison.
    const there = cut ? await lookAt(to) : undefined
    if (there && versionId(there) === versionId(part)) {
      await unlink(to)
    }
  }
}

/** The folders from the first one that was made to the last. */
const madeFolders = async (first: string | undefined, last: string): Promise<Made[]> => {
  const made: Made[] = []
  for (let to = last; first && isInside(first, to); to = dirname(to)) {
    const id = await lookAt(to).then((info) => info && birthId(info))
    if (id) {
      made.unshift({ to, id })
    }
  }
  return made
}

/** Where a path leads, also when its last folders are still missing. */
const resolved = async (path: string): Promise<string | undefined> => {
  for (let folder = path; ; folder = dirname(folder)) {
    if (await lookAt(folder)) {
      const real = await realpath(folder).catch(absent)
      return real && join(real, relative(folder, path))
    }
    if (dirname(folder) === folder) {
      return
    }
  }
}

interface Asset {
  readonly id: string
  readonly path: string
}
const Assets = S.decodeUnknownSync(S.Array(S.Struct({ id: S.String, path: S.String })))
const readAssets = (manifest: string): readonly Asset[] => {
  const db = new Database(manifest, { readonly: true, fileMustExist: true })
  try {
    return Assets(
      db.prepare('SELECT id,path FROM assets WHERE path IS NOT NULL ORDER BY id LIMIT 4096').all()
    )
  } finally {
    db.close()
  }
}
/** The library reads the member IDs of X and TikTok only from a list. Keep one for this task and leave the shared one. */
const writeAssets = async (
  path: string,
  source: string,
  placed: readonly {
    readonly from: string
    readonly to: string
    readonly sha: string
    readonly size: number
  }[]
) => {
  const temp = `${path}.${randomUUID()}`
  const from = new Database(source, { readonly: true, fileMustExist: true })
  try {
    const to = new Database(temp)
    try {
      to.exec(
        `CREATE TABLE assets (id TEXT PRIMARY KEY, path TEXT, size INTEGER, sha256 TEXT, width INTEGER,
        height INTEGER, quality TEXT, origin_sha256 TEXT)`
      )
      const add = to.prepare(
        'INSERT INTO assets(id,path,size,sha256,width,height,quality,origin_sha256) VALUES(@id,@path,@size,@sha256,@width,@height,@quality,@origin_sha256)'
      )
      const select = from.prepare(
        'SELECT id,size,sha256,width,height,quality,origin_sha256 FROM assets WHERE path=?'
      )
      for (const file of placed) {
        for (const row of select.all(file.from)) {
          add.run({ ...(row as object), path: file.to, sha256: file.sha, size: file.size })
        }
      }
    } finally {
      to.close()
    }
    // The task ID is part of the name, so only an interrupted run of this task can have left one.
    await rename(temp, path)
  } finally {
    from.close()
    await rm(temp, { force: true })
  }
}

const assetPost = (id: string) => /^(?:twitter|tiktok):(\d+):/.exec(id)?.[1]
const instagramMember = (input: Input, path: string) =>
  input.kind === 'instagram-profile-category'
    ? /^\d{4}-\d{2}-\d{2}_(\d+(?:_\d+)?)\.[a-z0-9]+$/i.exec(basename(path))?.[1]
    : undefined
const contextMember = (input: Input) => {
  const source = input.options?.sourceContext
  return typeof source === 'object' && source !== null && 'member' in source
    ? text(source.member)
    : undefined
}
/** Name a file as the library will: by its publication, the list of its post, its request or its own name. */
const identify = (
  input: Input,
  path: string,
  metadata: string | undefined,
  assets: readonly Asset[]
) => {
  const browser = text(input.options?.onlyFansMediaId)
  if (browser) {
    return { member: browser }
  }
  const publication = metadata === undefined ? undefined : Option.getOrUndefined(readPost(metadata))
  if (publication) {
    return { member: publication.member, post: publication.post }
  }
  const own = assets.filter((asset) => asset.path === path)
  const target = /\/(?:status|video|photo)\/(\d+)/.exec(input.url)?.[1]
  const asset = own.find(({ id }) => assetPost(id) === target) ?? own[0]
  if (asset) {
    return { member: asset.id, post: assetPost(asset.id) }
  }
  const member = instagramMember(input, path) ?? contextMember(input)
  return member ? { member } : {}
}

const collectors = MutableHashMap.empty<string, (offer: GalleryMemberOffer) => void>()
/** Keep the report of a staged attempt until its files have their final names. Pass every other one on. */
export const collectStagedMembers =
  (offer: StagingHost['offer']) =>
  (report: GalleryMemberOffer): void =>
    Option.match(MutableHashMap.get(collectors, report.attemptId), {
      onNone: () => offer(report),
      onSome: (collect) => collect(report)
    })

const noLinks = ['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EMLINK', 'EINVAL']
const week = 7 * 24 * 60 * 60 * 1000

/** The run that a private folder belongs to now. A retry takes the folder of the finished run over. */
const active = MutableHashMap.empty<string, object>()
/** Folders that are being removed. A new run waits for that. */
const closing = MutableHashMap.empty<string, Promise<void>>()
const ownerFile = 'owner.json'
const Owner = S.fromJsonString(S.Struct({ version: S.Literal(1), task: S.String }))
const isOwner = S.decodeUnknownOption(Owner)
/** The names that a run gives to the entries of its folder. Anything else there is not ours. */
const stageEntry = /^(?:\d+|owner\.json|journal\.(?:json|[\da-f-]{36}))$/
/** What can lie in a folder that was interrupted before it got its mark. */
const unmarkedEntry = /^(?:owner\.json|journal\.[\da-f-]{36})$/

/** Whether a private folder was made for this task and holds nothing else. */
const isOwnStage = async (stage: string) => {
  const names = await readdir(stage)
  if (!names.every((name) => stageEntry.test(name))) {
    return false
  }
  const saved = await readFile(join(stage, ownerFile), 'utf8').catch(absent)
  const owner = Option.getOrUndefined(isOwner(saved))
  return owner === undefined
    ? names.every((name) => unmarkedEntry.test(name))
    : owner.task === basename(stage)
}
const emptyStage = async (stage: string) => {
  for (const name of await readdir(stage)) {
    if (name !== ownerFile && stageEntry.test(name)) {
      await rm(join(stage, name), { recursive: true, force: true })
    }
  }
}
/** Remove a private folder if this run still has it. A folder with other content stays. */
const discard = async (
  stage: string,
  run: object,
  first?: () => Promise<void>
): Promise<boolean> => {
  if (Option.getOrUndefined(MutableHashMap.get(active, stage)) !== run) {
    return false
  }
  const removal = Promise.resolve(first?.())
    .then(() => emptyStage(stage))
    // The mark goes last. Without it a killed app would leave a folder that no later run may use.
    .then(() => rm(join(stage, ownerFile), { force: true }))
    .then(() => rmdir(stage))
    .catch(() => undefined)
    .then(() => {
      MutableHashMap.remove(closing, stage)
      MutableHashMap.remove(active, stage)
    })
  MutableHashMap.set(closing, stage, removal)
  await removal
  return true
}
/** Take a private folder for one run. */
const occupy = async (stage: string, run: object) => {
  for (;;) {
    const removal = Option.getOrUndefined(MutableHashMap.get(closing, stage))
    if (removal === undefined) {
      MutableHashMap.set(active, stage, run)
      return
    }
    await removal
  }
}

/** Make one private folder. A link or a file in its place is refused. */
const privateFolder = async (path: string) => {
  await mkdir(path, { mode: 0o700 }).catch((error) => {
    if (errno(error) !== 'EEXIST') {
      throw error
    }
  })
  if (!(await lstat(path)).isDirectory()) {
    throw new StagingFailure('permission-denied', 'party-update:storage: unsafe folder')
  }
}

/** Only current writes can be rolled back. Another update that uses one makes it permanent. */
const retractable = MutableHashSet.empty<string>()

let turn: Promise<unknown> = Promise.resolve()
/** Two updates that bring the same bytes must not both find that the party lacks them. */
const inTurn = async <A>(signal: AbortSignal, run: () => Promise<A>): Promise<A> => {
  const before = turn
  const own = Promise.withResolvers<void>()
  const stopped = Promise.withResolvers<void>()
  const stop = () => stopped.resolve()
  turn = before.then(() => own.promise)
  signal.addEventListener('abort', stop, { once: true })
  try {
    if (!signal.aborted) {
      await Promise.race([before, stopped.promise])
    }
    signal.throwIfAborted()
    return await run()
  } finally {
    signal.removeEventListener('abort', stop)
    own.resolve()
  }
}

/** Combine the answers for two versions of one file. What stands against either version counts. */
const combine = (first: FileDecision, second: FileDecision): FileDecision => {
  if ('reason' in first) {
    return first.reason === 'unproven' ? second : first
  }
  if ('reason' in second) {
    return second.reason === 'unproven' && first.outcome === 'restored' ? first : second
  }
  return second.outcome === 'restored' || first.outcome === 'new' ? second : first
}

interface Original {
  readonly path: string
  readonly sha: string
  readonly size: number
}
/** The final name of a staged file, or the file of the party that takes its place. */
interface Place {
  readonly file: Staged
  readonly original: Original | undefined
  readonly to: string
  readonly root: string
  readonly outcome: UpdateRecord['files'][number]['outcome']
}
interface Added extends Omit<Place, 'original'> {
  /** The file was there before, so neither it nor the files beside it are ours. */
  readonly reused: boolean
  readonly sha: string
  readonly size: number
  readonly metadata?: string
}
const Fields = S.fromJsonString(S.Record(S.String, S.Unknown))
/** Say how the file that the party keeps names its source, not how the discarded one did. */
const withEmbedding = (metadata: string, embedding: string) =>
  Option.match(S.decodeUnknownOption(Fields)(metadata), {
    onNone: () => metadata,
    onSome: (fields) => JSON.stringify({ ...fields, embedding })
  })

/** The nearest folder of a path that exists, as the drive below it tells whether the right one is connected. */
const volumeOf = async (path: string) => {
  for (let folder = path; ; folder = dirname(folder)) {
    const info = await stat(folder, { bigint: true }).catch(absent)
    if (info) {
      return String(info.dev)
    }
    if (dirname(folder) === folder) {
      return ''
    }
  }
}

const folderOptions = ['galleryDlBaseDirectory', 'galleryDlDirectoryTemplate']
/** The folders that a download writes to by itself. */
const targetsOf = ({ options }: Input) =>
  [
    text(options?.customDownloadPath) ?? text(options?.downloadPath),
    ...folderOptions.map((key) => text(options?.[key]))
  ].flatMap((path) => (path ? [resolve(path)] : []))

/** Point all folders of a download into its stage. The rest of its options stays as it is. */
const redirect = async (input: Input, stage: string) => {
  const options = { ...input.options }
  const slots: Slot[] = []
  const slot = async (to: string) => {
    const known = slots.find((entry) => entry.to === to)
    if (known) {
      return known.from
    }
    const from = join(stage, String(slots.length))
    await mkdir(from, { recursive: true })
    slots.push({ from, to })
    return from
  }
  const target = text(options.customDownloadPath) ?? text(options.downloadPath)
  if (!(target && isAbsolute(target))) {
    throw new StagingFailure('permission-denied', 'party-update:storage: the folder is not known')
  }
  options.customDownloadPath = await slot(resolve(target))
  options.downloadPath = options.customDownloadPath
  for (const key of folderOptions) {
    const path = text(options[key])
    if (path) {
      if (!isAbsolute(path) || (key === 'galleryDlDirectoryTemplate' && path.includes('{'))) {
        throw new StagingFailure('permission-denied', 'party-update:storage: unsupported folder')
      }
      options[key] = await slot(resolve(path))
    }
  }
  return { slots, input: { ...input, options } }
}

/** Ask for the wanted files of an Instagram post alone. */
const single = (input: Input, wanted: readonly string[]): Input | undefined => {
  const { options, kind } = input
  const expected = options?.expectedAssetCount
  if (
    kind !== 'instagram-profile-category' ||
    wanted.length === 0 ||
    typeof expected !== 'number' ||
    wanted.length >= expected ||
    !wanted.every((member) => /^\d+(?:_\d+)?$/.test(member))
  ) {
    return
  }
  const filter = `str(media_id) in (${wanted.map((member) => `'${member}',`).join('')})`
  const known = text(options?.galleryDlFilter)
  return {
    ...input,
    options: {
      ...options,
      galleryDlFilter: known ? `(${known}) and ${filter}` : filter,
      expectedAssetCount: wanted.length
    }
  }
}
// These would stop a transfer of the whole post as well.
const lasting: readonly ErrorCategory[] = [
  'http-429',
  'auth-required',
  'geo-blocked',
  'disk-full',
  'permission-denied',
  'binary-missing',
  'network-transient',
  'stalled'
]

type PlaceResult = 'added' | 'held' | 'refused'

/** One attempt of one staged task. */
class StagedRun {
  readonly #executor: Executor
  readonly #context: Context
  readonly #events: Events
  readonly #host: StagingHost
  readonly #ref: PartyUpdateRef
  readonly #originals: StagedOriginals | undefined
  readonly #abort = new AbortController()
  readonly #created: Made[] = []
  readonly #folders: Made[] = []
  #finished = false
  #inner: ReturnType<Executor['run']> | undefined
  #folder = ''
  #stage = ''
  #claims: Claim[] = []
  #tails = { stdoutTail: '', stderrTail: '' }

  constructor(
    executor: Executor,
    context: Context,
    events: Events,
    host: StagingHost,
    ref: PartyUpdateRef
  ) {
    this.#executor = executor
    this.#context = context
    this.#events = events
    this.#host = host
    this.#ref = ref
    this.#originals = host.originals?.()
  }

  readonly stop = async (how: 'cancel' | 'pause', timeout?: number) => {
    this.#abort.abort()
    await (how === 'pause' ? this.#inner?.pause() : this.#inner?.cancel(timeout))
  }

  readonly #check = () => this.#abort.signal.throwIfAborted()

  /** The queue stops a download that says nothing for a while, but hashing a long video is silent. */
  #busy() {
    const { taskId, attemptId } = this.#context
    this.#events.onStd({
      taskId,
      attemptId,
      stream: 'stdout',
      line: '[party-update] Checking the downloaded files',
      expectedSilenceMs: 30 * 60 * 1000
    })
  }

  #finish(result: Finish['result']) {
    this.#finished = true
    const { taskId, attemptId } = this.#context
    this.#events.onFinish({ taskId, attemptId, result, closedAt: Date.now(), ...this.#tails })
  }

  /** A restarted queue can be faster than the library. Other answers of the library are final. */
  async #ask<A>(question: () => Promise<A>): Promise<A> {
    for (let left = 30; ; left -= 1) {
      this.#check()
      try {
        return await question()
      } catch (error) {
        if (left === 0 || !(S.is(PartyFailure)(error) && error.code === 'unavailable')) {
          throw error
        }
        this.#busy()
        await new Promise((done) => setTimeout(done, this.#host.waitMs ?? 2000))
      }
    }
  }

  async #transfer(input: Input) {
    this.#check()
    const { attemptId } = this.#context
    const offers: GalleryMemberOffer[] = []
    MutableHashMap.set(collectors, attemptId, (offer) => offers.push(offer))
    try {
      const event = await new Promise<Finish>((done, failed) => {
        try {
          this.#inner = this.#executor.run(
            { ...this.#context, input },
            { ...this.#events, onFinish: done }
          )
          // A stop can arrive while the executor starts.
          if (this.#abort.signal.aborted) {
            this.#inner.cancel().catch(failed)
          }
        } catch (error) {
          failed(error)
        }
      })
      this.#tails = { stdoutTail: event.stdoutTail, stderrTail: event.stderrTail }
      return { event, offers }
    } finally {
      this.#inner = undefined
      MutableHashMap.remove(collectors, attemptId)
    }
  }

  /** Hash one staged file and learn which bytes and which page it came from. */
  async #read(
    path: string,
    metadata: string | undefined,
    slots: readonly Slot[]
  ): Promise<Staged | undefined> {
    const read = async () => {
      const sha = await digest(path, this.#check)
      const info = await lookAt(path)
      return sha === undefined || !info ? undefined : { sha, size: Number(info.size) }
    }
    const { input } = this.#context
    const note = Option.getOrUndefined(
      decodeNote(await readFile(notePath(path), 'utf8').catch(absent))
    )
    const browser = text(input.options?.onlyFansMediaId) ? input.url : undefined
    let origin = note && { sha: note.sha, size: note.size }
    let now = await read()
    const slot = slots.find(({ from }) => isInside(from, path))
    if (now && browser && !note && slot && this.#originals && imageFile.test(path)) {
      origin = now
      await this.#originals.tag(slot.to, path, browser)
      now = await read()
    }
    if (!now) {
      return
    }
    const publication =
      metadata === undefined ? undefined : Option.getOrUndefined(readPost(metadata))
    const source = note?.source ?? publication?.page ?? browser
    return {
      path,
      ...now,
      ...(origin && origin.sha !== now.sha ? { origin } : {}),
      ...(source ? { source } : {}),
      ...(note?.member ? { known: note.member } : {})
    }
  }

  async #collect(
    output: TaskOutput,
    offers: readonly GalleryMemberOffer[],
    slots: readonly Slot[]
  ): Promise<Staged[]> {
    const { input } = this.#context
    const manifest = output.collectionSummary?.manifestPath
    const metadata = MutableHashMap.empty<string, string>()
    for (const entry of offers.flatMap((offer) => offer.metadata ?? [])) {
      MutableHashMap.set(metadata, entry.path, entry.metadata)
    }
    const assets =
      manifest?.endsWith('.sqlite') && isInside(this.#stage, manifest) ? readAssets(manifest) : []
    const paths = MutableHashSet.fromIterable([
      ...offers.flatMap((offer) => offer.paths),
      output.filePath,
      ...(output.memberPaths ?? []),
      ...assets.map((asset) => asset.path)
    ])
    const files: Staged[] = []
    for (const path of paths) {
      const known = path && path !== manifest && isInside(this.#stage, path) && media.test(path)
      const info = known ? await lookAt(path) : undefined
      if (!(info?.isFile() && info.size > 0n)) {
        continue
      }
      this.#busy()
      const encoded = Option.getOrUndefined(MutableHashMap.get(metadata, path))
      const file = await this.#read(path, encoded, slots)
      if (file) {
        files.push({
          ...file,
          ...identify(input, path, encoded, assets),
          ...(encoded === undefined ? {} : { metadata: encoded })
        })
      }
    }
    return files
  }

  /** Bring the files into the stage. One wanted file alone comes first, the whole post only if that fails. */
  async #acquire(plan: Extract<UpdatePlan, { wanted: unknown }>): Promise<Journal> {
    const { input } = this.#context
    const alone = single(input, plan.wanted)
    for (const request of alone ? [alone, input] : [input]) {
      await emptyStage(this.#stage)
      const staged = await redirect(request, this.#stage)
      const { event, offers } = await this.#transfer(staged.input)
      this.#check()
      const { result } = event
      if (result.type === 'cancelled') {
        this.#abort.abort()
        this.#check()
      }
      if (result.type === 'error') {
        if (request === alone && !lasting.includes(result.error.category)) {
          continue
        }
        throw result.error
      }
      if (result.type === 'success') {
        const files = await this.#collect(result.output, offers, staged.slots)
        const got = files.map(({ member }) => member)
        if (request === alone && !plan.wanted.every((member) => got.includes(member))) {
          continue
        }
        const journal: Journal = {
          version: 1,
          path: this.#folder,
          slots: staged.slots,
          files,
          output: result.output,
          claims: this.#claims
        }
        await saveJournal(this.#stage, journal)
        return journal
      }
    }
    throw new RefusedPost('notFound')
  }

  /**
   * Give one staged file its name. A name that exists is never replaced. `held` means that the same bytes were there
   * before, so that file is not ours.
   */
  async #place(from: string, to: string, root: string, journal: Journal): Promise<PlaceResult> {
    this.#check()
    const folder = dirname(to)
    const [base, target] = [await resolved(root), await resolved(folder)]
    if (!(base && target && isInside(base, target))) {
      return 'refused'
    }
    const made = await mkdir(folder, { recursive: true })
    this.#folders.push(...(await madeFolders(made, folder)))
    if (!isInside(await realpath(root), await realpath(folder))) {
      return 'refused'
    }
    try {
      await (this.#host.link ?? link)(from, to)
    } catch (error) {
      const code = errno(error)
      if (code === 'EEXIST') {
        return this.#take(from, to)
      }
      if (code !== undefined && noLinks.includes(code)) {
        return this.#copy(from, to, journal)
      }
      throw error
    }
    return this.#own(to, await lstat(from, { bigint: true }))
  }

  #remember(to: string, info: BigIntStats) {
    const id = versionId(info)
    MutableHashSet.add(retractable, id)
    this.#created.push({ to, id })
  }

  /** Remember a file that this run added, unless something else has its name by now. */
  async #own(to: string, file: BigIntStats): Promise<PlaceResult> {
    const there = await lookAt(to)
    if (!there || nodeId(there) !== nodeId(file)) {
      return 'refused'
    }
    this.#remember(to, there)
    return 'added'
  }

  /** The name exists. It counts when this task made it before an interruption, or when it holds the same bytes. */
  async #take(from: string, to: string): Promise<PlaceResult> {
    const there = await lookAt(to)
    if (!(there && (await sameBytes(from, to, this.#check)))) {
      return 'refused'
    }
    // A completed file from an interrupted run counts towards its result, but it predates
    // this attempt and another task may already be using it.
    return (await this.#isOurs(there, await lookAt(from))) ? 'added' : 'held'
  }

  /** Whether an interrupted run of this task gave a file its name. */
  async #isOurs(there: BigIntStats, staged: BigIntStats | undefined) {
    if (staged && nodeId(there) === nodeId(staged)) {
      return true
    }
    for (const claim of this.#claims) {
      if (matchesClaim(there, claim)) {
        const named = await lookAt(claim.to)
        if (named && nodeId(named) === nodeId(there)) {
          return true
        }
      }
    }
    return false
  }

  /** The place that a killed run gave a staged file already, if the file is still there. */
  async #earlier({ path }: Staged): Promise<string | undefined> {
    const to = this.#claims.find(({ from }) => from === path)?.to
    const there = to === undefined ? undefined : await lookAt(to)
    return to !== undefined &&
      there &&
      (await this.#isOurs(there, await lookAt(path))) &&
      (await sameBytes(path, to, this.#check))
      ? to
      : undefined
  }

  /** Note the free names that the files get, so that a run after a kill can tell its own files and parts of them. */
  async #claim(places: readonly Place[], journal: Journal) {
    const fresh: Claim[] = []
    for (const { file, to } of places) {
      const staged = await lookAt(file.path)
      if (staged && !(await lookAt(to))) {
        // A hard link shares the birth of the staged file. A copy notes its own as soon as it exists.
        fresh.push({ to, from: file.path, ...identity(staged), ticket: randomUUID() })
      }
    }
    if (fresh.length) {
      const names = fresh.map(({ to }) => to)
      this.#claims = [...this.#claims.filter(({ to }) => !names.includes(to)), ...fresh]
      await saveJournal(this.#stage, { ...journal, claims: this.#claims })
    }
  }

  async #copy(from: string, to: string, journal: Journal): Promise<PlaceResult> {
    let target: Awaited<ReturnType<typeof open>>
    try {
      target = await open(to, 'wx')
    } catch (error) {
      if (errno(error) === 'EEXIST') {
        return this.#take(from, to)
      }
      throw error
    }
    let whole = false
    let made: BigIntStats | undefined
    try {
      made = await target.stat({ bigint: true })
      const { ticket } = this.#claims.find((claim) => claim.from === from && claim.to === to) ?? {}
      if (ticket) {
        const mark = placeholder(ticket)
        await target.write(mark, 0, mark.length, 0)
      }
      const others = this.#claims.filter((claim) => claim.to !== to)
      this.#claims = [...others, { to, from, ...identity(made), ...(ticket ? { ticket } : {}) }]
      await saveJournal(this.#stage, { ...journal, claims: this.#claims })
      if (ticket) {
        await target.truncate(0)
      }
      const source = await openPhysicalFile(from)
      try {
        const buffer = Buffer.alloc(1024 * 1024)
        for (;;) {
          this.#check()
          const { bytesRead } = await source.read(buffer, 0, buffer.length, null)
          if (!bytesRead) {
            break
          }
          await target.writeFile(buffer.subarray(0, bytesRead))
        }
        const { atime, mtime } = await source.stat()
        await target.utimes(atime, mtime)
      } finally {
        await source.close()
      }
      await target.sync()
      whole = true
    } finally {
      // While the file is open, the drive cannot give its number to another one.
      const there = whole ? undefined : await lookAt(to).catch(() => undefined)
      if (made && there && nodeId(there) === nodeId(made)) {
        await unlink(to).catch(() => undefined)
      }
      await target.close()
    }
    return this.#own(to, made)
  }

  /** Take back only what this run added. A file that changed, was replaced or serves another update since stays. */
  async #rollback() {
    for (const { to, id } of this.#created.splice(0).reverse()) {
      const there = await lookAt(to).catch(() => undefined)
      const ours = MutableHashSet.has(retractable, id)
      MutableHashSet.remove(retractable, id)
      if (there && versionId(there) === id && ours) {
        await unlink(to).catch(() => undefined)
      }
    }
  }

  /** Remove the folders that this run made. One with content refuses. */
  async #dropFolders() {
    for (const { to, id } of this.#folders.splice(0).reverse()) {
      const there = await lookAt(to).catch(() => undefined)
      if (there?.isDirectory() && birthId(there) === id) {
        await rmdir(to).catch(() => undefined)
      }
    }
  }

  /**
   * The place of a lost file, if it can have it again, or else the usual place of the download. The file can be on
   * record at several places. If it came back at one of them meanwhile, it must not get another copy.
   */
  async #target(
    { path }: Staged,
    decision: Extract<FileDecision, { outcome: unknown }>,
    slots: readonly Slot[]
  ): Promise<{ readonly to: string; readonly root: string } | UpdateReason> {
    const usual = below(slots, path)
    const own = slots.find(({ from }) => isInside(from, path))
    if (!(usual && own)) {
      return 'unproven'
    }
    let free: { readonly to: string; readonly root: string } | undefined
    let taken: typeof free
    for (const place of decision.former) {
      const found = await probePhysicalFile(place.path, deviceFromStamp(place.stamp))
      // A drive without this file is another matter than a drive that is not there.
      if (found.state === 'unavailable') {
        return 'offline'
      }
      const root = slots.find(({ to }) => isInside(to, place.path))
      const back = found.state === 'present'
      if (root && extname(place.path).toLowerCase() === extname(path).toLowerCase()) {
        const former = { to: place.path, root: root.to }
        if (!back) {
          free ??= former
        } else if (await sameBytes(path, place.path, this.#check)) {
          return former
        } else {
          taken ??= former
        }
      } else if (back) {
        return 'changed'
      }
    }
    return free ?? taken ?? { to: usual, root: own.to }
  }

  /** Files that the downloader wrote beside a media file, such as its source note or captions. */
  async #companions(file: Staged, to: string, root: string, journal: Journal) {
    const name = basename(file.path)
    const { name: stem } = parse(name)
    for (const other of await readdir(dirname(file.path))) {
      const path = join(dirname(file.path), other)
      if (
        other === name ||
        other === `${name}.manifest.json` ||
        unfinished.test(other) ||
        // An unlisted picture or video could be a member of the post that nothing has proven.
        media.test(other) ||
        !other.startsWith(`${stem}.`) ||
        !(await lookAt(path))?.isFile()
      ) {
        continue
      }
      const rest = other.startsWith(`${name}.`)
        ? basename(to) + other.slice(name.length)
        : parse(to).name + other.slice(stem.length)
      await this.#place(path, join(dirname(to), rest), root, journal)
    }
  }

  /** Point the output of the downloader at the files that were added or reused. */
  async #output(raw: TaskOutput, placed: readonly Added[], { slots, path }: Journal) {
    const main = placed.find(({ file }) => file.path === raw.filePath) ?? placed[0]
    const total = placed.reduce((sum, { size }) => sum + size, 0)
    const existing = placed.filter(({ reused }) => reused).length
    const fresh = placed.length - existing
    const browser = text(this.#context.input.options?.onlyFansMediaId)
    const usual = raw.outputDirectory && below(slots, raw.outputDirectory)
    const directory = usual && (await lookAt(usual)) ? usual : dirname(main.to)
    const { collectionSummary: summary, ...rest } = raw
    const output: TaskOutput = {
      ...rest,
      filePath: main.to,
      size: placed.length > 1 ? total : main.size,
      sha256: raw.sha256 === null ? null : main.sha,
      ...(raw.outputDirectory === undefined ? {} : { outputDirectory: directory }),
      ...(raw.memberPaths === undefined && placed.length === 1
        ? {}
        : { memberPaths: placed.map(({ to }) => to) }),
      ...(raw.fileCount === undefined ? {} : { fileCount: placed.length }),
      ...(raw.downloadedCount === undefined ? {} : { downloadedCount: fresh }),
      // A saved browser file has no list. The queue knows it by this count, also at another place.
      ...(raw.skippedCount === undefined
        ? {}
        : { skippedCount: browser ? raw.skippedCount : existing }),
      ...(raw.totalSize === undefined ? {} : { totalSize: total })
    }
    if (!summary) {
      return output
    }
    let manifestPath = `${main.to}.manifest.json`
    if (summary.manifestPath.endsWith('.sqlite')) {
      const folder = join(path, stageFolder[0])
      manifestPath = join(folder, `party-update-${this.#context.taskId}.sqlite`)
      await writeAssets(
        manifestPath,
        summary.manifestPath,
        placed.map(({ file, to, sha, size }) => ({ from: file.path, to, sha, size }))
      )
      const written = await lookAt(manifestPath)
      if (written) {
        this.#remember(manifestPath, written)
      }
      output.outputDirectory = path
    } else if (main.reused) {
      // As in an ordinary download, a file that was there before gets no list of its own.
      return { ...output, memberPaths: [main.to], fileCount: 1, skippedCount: 1 }
    } else {
      await this.#browserManifest(summary.manifestPath, manifestPath, main.to)
    }
    const images = placed.filter(({ to }) => imageFile.test(to)).length
    output.collectionSummary = {
      ...summary,
      images,
      videos: placed.length - images,
      downloaded: fresh,
      existing,
      totalSize: total,
      manifestPath
    }
    return output
  }

  /** The list of a browser download names its one file. An older list for the same name says the same and stays. */
  async #browserManifest(from: string, to: string, file: string) {
    const saved = S.decodeUnknownSync(BrowserManifestJson)(await readFile(from, 'utf8'))
    try {
      await writeFile(to, JSON.stringify({ ...saved, files: [file] }), { flag: 'wx' })
      const written = await lookAt(to)
      if (written) {
        this.#remember(to, written)
      }
    } catch (error) {
      if (errno(error) !== 'EEXIST') {
        throw error
      }
    }
  }

  /**
   * Ask the library about every file, also about the bytes that it had before its source was embedded. Each question
   * names the other version too, because either one can show that the owner forgot the file.
   */
  async #decide(files: readonly Staged[]) {
    const ask = (version: 'tagged' | 'received') =>
      this.#ask(() =>
        this.#host.decide(
          this.#ref,
          files.map(({ sha, origin, member, post }) => ({
            ...(origin === undefined
              ? { sha }
              : version === 'tagged'
                ? { sha, version: origin.sha }
                : { sha: origin.sha, version: sha }),
            ...(member === undefined ? {} : { member }),
            ...(post === undefined ? {} : { post })
          }))
        )
      )
    const tagged = await ask('tagged')
    if (files.every(({ origin }) => origin === undefined)) {
      return tagged
    }
    const received = await ask('received')
    return {
      decisions: tagged.decisions.map((entry, index) => combine(entry, received.decisions[index])),
      missing: received.missing.length < tagged.missing.length ? received.missing : tagged.missing
    }
  }

  /** Find the files of the party that hold the bytes of new ones. The library must not refuse them either. */
  async #find(
    { files, slots }: Journal,
    decisions: FileDecision[]
  ): Promise<readonly (Original | undefined)[]> {
    const found: (Original | undefined)[] = files.map(() => undefined)
    const originals = this.#originals
    if (!originals) {
      return found
    }
    const content = files.map(({ sha }) => sha)
    for (const { from, to } of slots) {
      const asked = [...files.entries()].filter(([index, { path }]) => {
        const decision = decisions[index]
        return 'outcome' in decision && decision.outcome !== 'restored' && isInside(from, path)
      })
      if (asked.length === 0) {
        continue
      }
      this.#busy()
      const matches = await originals.find(
        to,
        asked.map(([, { path, sha, size, origin }]) => ({
          path: join(to, relative(from, path)),
          sha,
          size,
          ...(origin ? { origin } : {})
        })),
        this.#abort.signal
      )
      for (const [position, [index, file]] of asked.entries()) {
        const match = matches[position]
        const there = match && (await lookAt(match.path))
        // An interrupted run of this task can have placed the file itself.
        if (match && there && !(await this.#isOurs(there, await lookAt(file.path)))) {
          found[index] = { path: match.path, sha: match.sha, size: Number(there.size) }
          content[index] = match.sha
        }
      }
    }
    const fresh = files.some(
      ({ sha, origin }, index) => ![sha, origin?.sha].includes(content[index])
    )
    if (fresh) {
      const known = await this.#decide(
        files.map((file, index) => ({ ...file, sha: content[index] }))
      )
      for (const [index, original] of found.entries()) {
        const decision = known.decisions[index]
        if (original && 'reason' in decision) {
          decisions[index] = decision
        }
      }
    }
    return found
  }

  /** Link the sources of all files, and learn the final content of those that got another source embedded. */
  async #settle(placed: readonly Added[]): Promise<Added[]> {
    const settled = [...placed]
    const originals = this.#originals
    const browser = text(this.#context.input.options?.onlyFansMediaId)
    const roots = MutableHashSet.fromIterable(placed.map(({ root }) => root))
    for (const folder of originals ? roots : []) {
      const own = [...placed.entries()].filter(([, { root }]) => root === folder)
      this.#busy()
      const answers = await originals?.settle(
        folder,
        own.map(([, { file, to, sha, size, reused }]) => ({
          path: to,
          sha,
          size,
          reused,
          ...(file.origin ? { origin: file.origin } : {}),
          ...(file.source ? { source: file.source } : {}),
          ...(file.known ? { member: file.known } : browser ? { browser } : {})
        }))
      )
      for (const [position, [index, entry]] of own.entries()) {
        const answer = answers?.[position]
        if (answer) {
          const { sha, size, embedding } = answer
          const metadata =
            entry.metadata !== undefined && embedding !== undefined
              ? { metadata: withEmbedding(entry.metadata, embedding) }
              : {}
          settled[index] = { ...entry, sha, size, ...metadata }
        }
      }
    }
    return settled
  }

  async #publish(journal: Journal) {
    const { files, slots } = journal
    this.#claims = [...journal.claims]
    const unresolved: UpdateRecord['unresolved'][number][] = []
    const leave = (reason: UpdateReason, member?: string) => {
      // Files that the party has are the usual companions of a missing one.
      if (!['present', 'repeated', 'unrelated'].includes(reason)) {
        unresolved.push({ reason, ...(member === undefined ? {} : { member }) })
      }
    }
    let calm: UpdateReason = 'notFound'
    this.#busy()
    const { placed, missing } = await inTurn(this.#abort.signal, async () => {
      // Another update can take long. What the owner hid or deleted in that time must not come back.
      const answer = await this.#decide(files)
      const decisions = [...answer.decisions]
      for (const [index, file] of files.entries()) {
        const decision = decisions[index]
        if ('reason' in decision && ['present', 'changed'].includes(decision.reason)) {
          // The library can have seen what a killed run gave back. That is still the result of this task.
          const path = await this.#earlier(file)
          if (path) {
            decisions[index] = { outcome: 'restored', former: [{ path, stamp: '' }] }
          }
        }
      }
      const originals = await this.#find(journal, decisions)
      const places: Place[] = []
      // A lost file has an older right to its name than a new one, wherever the site lists them now.
      const isLost = (index: number) => {
        const decision = decisions[index]
        return 'outcome' in decision && decision.outcome === 'restored'
      }
      const entries = [...files.entries()]
      const order = [
        ...entries.filter(([index]) => isLost(index)),
        ...entries.filter(([index]) => !isLost(index))
      ]
      for (const [index, file] of order) {
        const decision = decisions[index]
        if ('reason' in decision) {
          calm = decision.reason
          leave(decision.reason, file.member)
          continue
        }
        this.#busy()
        const target = await this.#target(file, decision, slots)
        if (typeof target === 'string') {
          leave(target, file.member)
          continue
        }
        const original = originals[index]
        const to = original?.path ?? target.to
        const { root } = target
        const rival = places.find((place) => place.to === to)
        if (original && rival?.original) {
          // One file of the party stands for both.
          continue
        }
        if (rival || (!original && this.#originals?.foreign(root, to))) {
          leave('conflict', file.member)
          continue
        }
        places.push({ file, original, to, root, outcome: decision.outcome })
      }
      await this.#claim(places, journal)
      const added: Added[] = []
      for (const { file, original, to, root, outcome } of places) {
        this.#busy()
        const state = original ? 'held' : await this.#place(file.path, to, root, journal)
        if (state === 'refused') {
          leave('conflict', file.member)
          continue
        }
        const reused = state === 'held'
        if (reused) {
          const there = await lookAt(to)
          if (there) {
            MutableHashSet.remove(retractable, versionId(there))
          }
        } else {
          await this.#companions(file, to, root, journal)
        }
        added.push({
          file,
          to,
          root,
          reused,
          outcome: reused && outcome === 'new' ? 'copy' : outcome,
          sha: (original ?? file).sha,
          size: (original ?? file).size,
          ...(file.metadata === undefined ? {} : { metadata: file.metadata })
        })
      }
      this.#check()
      added.sort((first, second) => files.indexOf(first.file) - files.indexOf(second.file))
      return { placed: await this.#settle(added), missing: answer.missing }
    })
    for (const { member } of missing) {
      if (!unresolved.some((entry) => entry.member === member)) {
        leave('notFound', member)
      }
    }
    if (placed.length === 0) {
      const reason = unresolved[0]?.reason ?? calm
      const record = { files: [], unresolved: unresolved.length ? unresolved : [{ reason }] }
      await this.#ask(() => this.#host.record(this.#context.taskId, record))
      throw new RefusedPost(reason)
    }
    const output = await this.#output(journal.output, placed, journal)
    await this.#ask(() =>
      this.#host.record(this.#context.taskId, {
        files: placed.map(({ file: { member }, sha, outcome }) => ({
          sha,
          outcome,
          ...(member === undefined ? {} : { member })
        })),
        unresolved
      })
    )
    const done: Journal = {
      ...journal,
      claims: this.#claims,
      output,
      placed: {
        files: placed.map(({ to, sha }) => ({ path: to, sha })),
        metadata: placed.flatMap(({ to, metadata }) =>
          metadata === undefined ? [] : [{ path: to, metadata }]
        )
      }
    }
    await saveJournal(this.#stage, done)
    return done
  }

  /** Drop the staged names first. That changes the link count, and with it the version that the library compares. */
  async #report({ placed, output, slots }: Journal) {
    for (const { from } of slots) {
      await rm(from, { recursive: true, force: true })
    }
    // From here to the end nothing waits, so a stop comes either before the files count or after the task is done.
    this.#check()
    const { taskId, attemptId } = this.#context
    if (placed) {
      this.#host.offer({
        taskId,
        attemptId,
        paths: placed.files.map(({ path }) => path),
        ...(placed.metadata.length ? { metadata: placed.metadata } : {})
      })
    }
    for (const { id } of this.#created) {
      MutableHashSet.remove(retractable, id)
    }
    this.#created.length = 0
    this.#folders.length = 0
    this.#finish({ type: 'success', output })
  }

  /** An earlier run can have ended between the transfer and its report. */
  async #resume(): Promise<Journal | undefined> {
    const saved = await readFile(join(this.#stage, 'journal.json'), 'utf8').catch(absent)
    const journal = Option.getOrUndefined(decodeJournal(saved))
    if (!journal || journal.path !== this.#folder) {
      return
    }
    // The journal lies in a folder that others can write to. It must not lead anywhere else.
    const targets = targetsOf(this.#context.input)
    if (
      !(
        journal.slots.every(
          ({ from, to }) =>
            isInside(this.#stage, from) && from !== this.#stage && targets.includes(to)
        ) && journal.files.every(({ path }) => below(journal.slots, path) !== undefined)
      )
    ) {
      return
    }
    await dropCutOff(this.#stage, journal).catch(() => undefined)
    this.#claims = [...journal.claims]
    for (const file of journal.placed?.files ?? journal.files) {
      if (!(await lookAt(file.path)) || (await digest(file.path, this.#check)) !== file.sha) {
        return
      }
    }
    return journal
  }

  async #open() {
    const { input, taskId } = this.#context
    const target = text(input.options?.customDownloadPath) ?? text(input.options?.downloadPath)
    if (!(target && isAbsolute(target) && canStage(input) && /^[\w-]+$/.test(taskId))) {
      throw new StagingFailure('permission-denied', 'party-update:storage: unsupported download')
    }
    this.#folder = resolve(target)
    // The folder of the party can change while a task waits. Then the drive of the former one says nothing.
    if (
      this.#folder === resolve(this.#ref.path) &&
      (await volumeOf(this.#folder)) !== this.#ref.volume
    ) {
      throw new StagingFailure('permission-denied', 'party-update:storage: another drive is there')
    }
    for (let left = 3; ; left -= 1) {
      try {
        return await this.#enter()
      } catch (error) {
        // Another task can remove the folders that it made and left empty.
        if (left === 0 || errno(error) !== 'ENOENT') {
          throw error
        }
      }
    }
  }

  async #enter() {
    const made = await mkdir(this.#folder, { recursive: true })
    this.#folders.push(...(await madeFolders(made, this.#folder)))
    let parent = await realpath(this.#folder)
    for (const name of stageFolder) {
      parent = join(parent, name)
      await privateFolder(parent)
    }
    const stage = join(parent, this.#context.taskId)
    await occupy(stage, this)
    try {
      await privateFolder(stage)
      if ((await realpath(stage)) !== stage || !(await isOwnStage(stage))) {
        throw new StagingFailure('permission-denied', 'party-update:storage: unsafe folder')
      }
      await saveIn(stage, ownerFile, { version: 1, task: basename(stage) })
    } catch (error) {
      MutableHashMap.remove(active, stage)
      throw error
    }
    this.#stage = stage
    return parent
  }

  /** Remove what a crashed app or a removed task left behind long ago. */
  async #sweep(parent: string) {
    for (const name of await readdir(parent)) {
      const stage = join(parent, name)
      const old = async (path: string) => {
        const info = await lookAt(path)
        return info !== undefined && Date.now() - Number(info.mtimeMs) > week
      }
      if (
        MutableHashMap.has(active, stage) ||
        !((await lookAt(stage))?.isDirectory() && (await old(stage)) && (await isOwnStage(stage)))
      ) {
        continue
      }
      const saved = await readFile(join(stage, ownerFile), 'utf8').catch(absent)
      const entries = await readdir(stage, { recursive: true })
      const ages = await Promise.all(entries.map((entry) => old(join(stage, entry))))
      // Another app on the same drive can still write there. A task that starts meanwhile takes the folder.
      if (saved === undefined || !ages.every(Boolean) || MutableHashMap.has(active, stage)) {
        continue
      }
      const sweeper = {}
      MutableHashMap.set(active, stage, sweeper)
      await discard(stage, sweeper, async () => {
        const text = await readFile(join(stage, 'journal.json'), 'utf8').catch(absent)
        const journal = Option.getOrUndefined(decodeJournal(text))
        if (journal) {
          await dropCutOff(stage, journal)
        }
      })
    }
  }

  /** Remove the folder of this run and the private ones above it, if they are empty. */
  async #close(parent: string) {
    if (!(await discard(this.#stage, this))) {
      return
    }
    let folder = parent
    for (const _ of stageFolder) {
      await rmdir(folder)
      folder = dirname(folder)
    }
  }

  async run() {
    let parent: string | undefined
    const clean = async () => {
      if (parent && this.#stage) {
        await this.#close(parent).catch(() => undefined)
      }
    }
    // The queue saves the completion after the report. Until then the journal can still be needed.
    const cleanLater = () => setTimeout(clean, 10_000).unref()
    try {
      parent = await this.#open()
      await this.#sweep(parent).catch(() => undefined)
      const journal = (await this.#resume()) ?? (await this.#acquire(await this.#plan()))
      await this.#report(journal.placed ? journal : await this.#publish(journal))
      cleanLater()
    } catch (error) {
      if (this.#finished) {
        cleanLater()
        return
      }
      // Wait for any update already choosing originals to finish sharing them.
      await inTurn(new AbortController().signal, () => this.#rollback())
      if (!(error instanceof RefusedPost)) {
        // An earlier attempt can have left another answer.
        await this.#host
          .record(this.#context.taskId, { files: [], unresolved: [] })
          .catch(() => undefined)
      }
      // A retry uses the same folder, so it has to be gone before the queue hears of the end.
      await clean()
      await this.#dropFolders()
      this.#finish(
        this.#abort.signal.aborted
          ? { type: 'cancelled' }
          : { type: 'error', error: failureOf(error), exitCode: null }
      )
    }
  }

  async #plan() {
    const plan = await this.#ask(() => this.#host.plan(this.#ref))
    if ('reason' in plan) {
      const unresolved = [{ reason: plan.reason }]
      await this.#ask(() => this.#host.record(this.#context.taskId, { files: [], unresolved }))
      throw new RefusedPost(plan.reason)
    }
    return plan
  }
}

/**
 * Run the downloads of a party update in a private folder on the drive of their destination. Their files join the
 * party only after the library has recognized them, under names that are free. All other tasks pass through unchanged.
 */
export const stagePartyUpdates = (executor: Executor, host: StagingHost): Executor => ({
  run: (context, events) => {
    const ref = refOf(context)
    if (ref === undefined) {
      return executor.run(context, events)
    }
    const run = new StagedRun(executor, context, events, host, ref)
    void run.run()
    return {
      cancel: (timeout) => run.stop('cancel', timeout),
      pause: () => run.stop('pause')
    }
  }
})
