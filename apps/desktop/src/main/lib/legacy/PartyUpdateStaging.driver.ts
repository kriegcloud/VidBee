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
import { isInside } from './PartyDestinations.driver'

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

/** A file that this task made, with the number that the drive gave it. */
const Claim = S.Struct({ to: S.String, id: S.String })
type Claim = typeof Claim.Type
const Placed = S.Struct({ path: S.String, sha: S.String })
const Staged = S.Struct({
  path: S.String,
  sha: S.String,
  size: S.Number,
  member: S.optionalKey(S.String),
  post: S.optionalKey(S.String),
  metadata: S.optionalKey(S.String)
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
        created: S.Array(Claim),
        metadata: S.Array(S.Struct({ path: S.String, metadata: S.String }))
      })
    )
  })
)
type Journal = typeof Journal.Type
const decodeJournal = S.decodeUnknownOption(Journal)
const saveJournal = async (stage: string, journal: Journal) => {
  const temp = join(stage, `journal.${randomUUID()}`)
  const file = await open(temp, 'wx', 0o600)
  try {
    await file.writeFile(JSON.stringify(journal))
    await file.sync()
  } finally {
    await file.close()
  }
  await rename(temp, join(stage, 'journal.json'))
}

const nodeId = ({ dev, ino }: BigIntStats) => `${dev}:${ino}`
const lookAt = (path: string) => lstat(path, { bigint: true }).catch(absent)

/** Hash one regular file. A symbolic link or a file that changes meanwhile has no digest. */
const digest = async (path: string, stopped: () => void): Promise<string | undefined> => {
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
    for (;;) {
      stopped()
      const { bytesRead } = await file.read(buffer, 0, buffer.length, null)
      if (!bytesRead) {
        break
      }
      hash.update(buffer.subarray(0, bytesRead))
    }
    const after = await file.stat({ bigint: true })
    return after.size === before.size && after.mtimeNs === before.mtimeNs
      ? hash.digest('hex')
      : undefined
  } finally {
    await file.close()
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
  placed: readonly { readonly from: string; readonly to: string }[]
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
          add.run({ ...(row as object), path: file.to })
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
    return { member: publication.member }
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
const stageFolder = ['.vidbee', 'party-update']
const active = MutableHashSet.empty<string>()
const week = 7 * 24 * 60 * 60 * 1000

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
  for (const key of ['galleryDlBaseDirectory', 'galleryDlDirectoryTemplate']) {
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

/** One attempt of one staged task. */
class StagedRun {
  readonly #executor: Executor
  readonly #context: Context
  readonly #events: Events
  readonly #host: StagingHost
  readonly #ref: PartyUpdateRef
  readonly #abort = new AbortController()
  readonly #created: Claim[] = []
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

  async #collect(output: TaskOutput, offers: readonly GalleryMemberOffer[]): Promise<Staged[]> {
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
      const sha = await digest(path, this.#check)
      if (sha === undefined) {
        continue
      }
      const encoded = Option.getOrUndefined(MutableHashMap.get(metadata, path))
      files.push({
        path,
        sha,
        size: Number(info.size),
        ...identify(input, path, encoded, assets),
        ...(encoded === undefined ? {} : { metadata: encoded })
      })
    }
    return files
  }

  async #clearStage() {
    for (const name of await readdir(this.#stage)) {
      await rm(join(this.#stage, name), { recursive: true, force: true })
    }
  }

  /** Bring the files into the stage. One wanted file alone comes first, the whole post only if that fails. */
  async #acquire(plan: Extract<UpdatePlan, { wanted: unknown }>): Promise<Journal> {
    const { input } = this.#context
    const alone = single(input, plan.wanted)
    for (const request of alone ? [alone, input] : [input]) {
      await this.#clearStage()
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
        const files = await this.#collect(result.output, offers)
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
          claims: []
        }
        await saveJournal(this.#stage, journal)
        return journal
      }
    }
    throw new RefusedPost('notFound')
  }

  /** Give one staged file its name. A name that exists is never replaced. */
  async #place(from: string, to: string, root: string, journal: Journal) {
    this.#check()
    await mkdir(dirname(to), { recursive: true })
    if (!isInside(await realpath(root), await realpath(dirname(to)))) {
      return false
    }
    const source = await lstat(from, { bigint: true })
    try {
      await (this.#host.link ?? link)(from, to)
      this.#created.push({ to, id: nodeId(source) })
      return true
    } catch (error) {
      const code = errno(error)
      if (code !== 'EEXIST') {
        if (code !== undefined && noLinks.includes(code)) {
          return this.#copy(from, to, journal)
        }
        throw error
      }
    }
    return this.#take(from, to, journal)
  }

  /** The name exists. It counts when this task made it before an interruption, or when it holds the same bytes. */
  async #take(from: string, to: string, journal: Journal): Promise<boolean> {
    const [mine, there] = [await lookAt(from), await lookAt(to)]
    if (!(mine && there?.isFile())) {
      return false
    }
    const id = nodeId(there)
    const claimed = this.#claims.some((claim) => claim.to === to && claim.id === id)
    if (id === nodeId(mine)) {
      this.#created.push({ to, id })
      return true
    }
    if ((await digest(from, this.#check)) === (await digest(to, this.#check))) {
      if (claimed) {
        this.#created.push({ to, id })
      }
      return true
    }
    if (!claimed) {
      return false
    }
    // An interrupted copy of this task.
    await unlink(to)
    return this.#copy(from, to, journal)
  }

  async #copy(from: string, to: string, journal: Journal): Promise<boolean> {
    let target: Awaited<ReturnType<typeof open>>
    try {
      target = await open(to, 'wx')
    } catch (error) {
      if (errno(error) === 'EEXIST') {
        return this.#take(from, to, journal)
      }
      throw error
    }
    let whole = false
    let id = ''
    try {
      id = nodeId(await target.stat({ bigint: true }))
      this.#claims = [...this.#claims.filter((claim) => claim.to !== to), { to, id }]
      await saveJournal(this.#stage, { ...journal, claims: this.#claims })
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
      await target.close()
      if (!whole) {
        await this.#withdraw({ to, id })
      }
    }
    this.#created.push({ to, id })
    return true
  }

  async #withdraw({ to, id }: Claim) {
    const there = await lookAt(to).catch(() => undefined)
    if (there && nodeId(there) === id) {
      await unlink(to).catch(() => undefined)
    }
  }

  /** Take back only what this run added. */
  async #rollback() {
    for (const entry of this.#created.splice(0).reverse()) {
      await this.#withdraw(entry)
    }
  }

  /** The place of a lost file, if it can have it again, or else the usual place of the download. */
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
    let former: { readonly to: string; readonly root: string } | undefined
    for (const place of decision.former) {
      const found = await probePhysicalFile(place.path, deviceFromStamp(place.stamp))
      // A drive without this file is another matter than a drive that is not there.
      if (found.state === 'unavailable') {
        return 'offline'
      }
      const root = slots.find(({ to }) => isInside(to, place.path))
      if (root && extname(place.path).toLowerCase() === extname(path).toLowerCase()) {
        former ??= { to: place.path, root: root.to }
      } else if (found.state === 'present') {
        return 'changed'
      }
    }
    return former ?? { to: usual, root: own.to }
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

  /** Point the output of the downloader at the files that were added. */
  async #output(
    raw: TaskOutput,
    placed: readonly { readonly file: Staged; readonly to: string }[],
    { slots, path }: Journal
  ): Promise<TaskOutput> {
    const main = placed.find(({ file }) => file.path === raw.filePath) ?? placed[0]
    const total = placed.reduce((sum, { file }) => sum + file.size, 0)
    const usual = raw.outputDirectory && below(slots, raw.outputDirectory)
    const directory = usual && (await lookAt(usual)) ? usual : dirname(main.to)
    const output: TaskOutput = {
      ...raw,
      filePath: main.to,
      size: placed.length > 1 ? total : main.file.size,
      sha256: raw.sha256 === null ? null : main.file.sha,
      ...(raw.outputDirectory === undefined ? {} : { outputDirectory: directory }),
      ...(raw.memberPaths === undefined && placed.length === 1
        ? {}
        : { memberPaths: placed.map(({ to }) => to) }),
      ...(raw.fileCount === undefined ? {} : { fileCount: placed.length }),
      ...(raw.downloadedCount === undefined ? {} : { downloadedCount: placed.length }),
      ...(raw.skippedCount === undefined ? {} : { skippedCount: 0 }),
      ...(raw.totalSize === undefined ? {} : { totalSize: total })
    }
    const summary = raw.collectionSummary
    if (!summary) {
      return output
    }
    let manifestPath = `${main.to}.manifest.json`
    if (summary.manifestPath.endsWith('.sqlite')) {
      const folder = join(path, '.vidbee')
      manifestPath = join(folder, `party-update-${this.#context.taskId}.sqlite`)
      await writeAssets(
        manifestPath,
        summary.manifestPath,
        placed.map(({ file, to }) => ({ from: file.path, to }))
      )
      const written = await lookAt(manifestPath)
      if (written) {
        this.#created.push({ to: manifestPath, id: nodeId(written) })
      }
      output.outputDirectory = path
    } else {
      await this.#browserManifest(summary.manifestPath, manifestPath, main.to)
    }
    const images = placed.filter(({ to }) => imageFile.test(to)).length
    output.collectionSummary = {
      ...summary,
      images,
      videos: placed.length - images,
      downloaded: placed.length,
      existing: 0,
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
        this.#created.push({ to, id: nodeId(written) })
      }
    } catch (error) {
      if (errno(error) !== 'EEXIST') {
        throw error
      }
    }
  }

  async #publish(journal: Journal) {
    const { files, slots } = journal
    this.#claims = [...journal.claims]
    const answer = await this.#ask(() =>
      this.#host.decide(
        this.#ref,
        files.map(({ sha, member, post }) => ({
          sha,
          ...(member === undefined ? {} : { member }),
          ...(post === undefined ? {} : { post })
        }))
      )
    )
    const placed: { file: Staged; to: string; outcome: UpdateRecord['files'][number] }[] = []
    const unresolved: UpdateRecord['unresolved'][number][] = []
    const leave = (reason: UpdateReason, member?: string) => {
      // Files that the party has are the usual companions of a missing one.
      if (!['present', 'repeated', 'unrelated'].includes(reason)) {
        unresolved.push({ reason, ...(member === undefined ? {} : { member }) })
      }
    }
    let calm: UpdateReason = 'notFound'
    for (const [index, file] of files.entries()) {
      const decision = answer.decisions[index]
      if ('reason' in decision) {
        calm = decision.reason
        leave(decision.reason, file.member)
        continue
      }
      this.#busy()
      const target = await this.#target(file, decision, slots)
      if (typeof target === 'string') {
        leave(target, file.member)
      } else if (await this.#place(file.path, target.to, target.root, journal)) {
        const { outcome } = decision
        const { sha, member } = file
        placed.push({
          file,
          to: target.to,
          outcome: { sha, outcome, ...(member === undefined ? {} : { member }) }
        })
        await this.#companions(file, target.to, target.root, journal)
      } else {
        leave('conflict', file.member)
      }
    }
    for (const { member } of answer.missing) {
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
        files: placed.map(({ outcome }) => outcome),
        unresolved
      })
    )
    const done: Journal = {
      ...journal,
      claims: this.#claims,
      output,
      placed: {
        created: [...this.#created],
        files: placed.map(({ file, to }) => ({ path: to, sha: file.sha })),
        metadata: placed.flatMap(({ file, to }) =>
          file.metadata === undefined ? [] : [{ path: to, metadata: file.metadata }]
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
    this.#finish({ type: 'success', output })
  }

  /** An earlier run can have ended between the transfer and its report. */
  async #resume(): Promise<Journal | undefined> {
    const saved = await readFile(join(this.#stage, 'journal.json'), 'utf8').catch(absent)
    const journal = Option.getOrUndefined(decodeJournal(saved))
    if (!journal || journal.path !== this.#folder) {
      return
    }
    for (const file of journal.placed?.files ?? journal.files) {
      if (!(await lookAt(file.path)) || (await digest(file.path, this.#check)) !== file.sha) {
        return
      }
    }
    this.#created.push(...(journal.placed?.created ?? []))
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
    const made = await mkdir(this.#folder, { recursive: true })
    const parent = join(await realpath(this.#folder), ...stageFolder)
    this.#stage = join(parent, taskId)
    await mkdir(this.#stage, { recursive: true, mode: 0o700 })
    if ((await realpath(this.#stage)) !== this.#stage) {
      this.#stage = ''
      throw new StagingFailure('permission-denied', 'party-update:storage: unsafe folder')
    }
    return { parent, made }
  }

  /** Remove what a crashed app or a removed task left behind long ago. */
  async #sweep(parent: string) {
    for (const name of await readdir(parent)) {
      const path = join(parent, name)
      const info = MutableHashSet.has(active, path) ? undefined : await lookAt(path)
      if (info?.isDirectory() && Date.now() - Number(info.mtimeMs) > week) {
        await rm(path, { recursive: true, force: true })
      }
    }
  }

  async #close(parent: string, made: string | undefined) {
    await rm(this.#stage, { recursive: true, force: true })
    // Leave no empty folders of this run. A folder with other content refuses.
    let folder = parent
    for (const _ of stageFolder) {
      await rmdir(folder)
      folder = dirname(folder)
    }
    for (folder = this.#folder; made && isInside(made, folder); folder = dirname(folder)) {
      await rmdir(folder)
    }
  }

  async run() {
    let opened: { readonly parent: string; readonly made: string | undefined } | undefined
    const clean = async (made?: string) => {
      const stage = this.#stage
      if (opened && stage) {
        await this.#close(opened.parent, made).catch(() => undefined)
        MutableHashSet.remove(active, stage)
      }
    }
    try {
      opened = await this.#open()
      MutableHashSet.add(active, this.#stage)
      await this.#sweep(opened.parent).catch(() => undefined)
      const journal = (await this.#resume()) ?? (await this.#acquire(await this.#plan()))
      await this.#report(journal.placed ? journal : await this.#publish(journal))
      // The queue saves the completion after this call. Until then the journal can still be needed.
      setTimeout(clean, 10_000).unref()
    } catch (error) {
      await this.#rollback()
      if (!(error instanceof RefusedPost)) {
        // An earlier attempt can have left another answer.
        await this.#host
          .record(this.#context.taskId, { files: [], unresolved: [] })
          .catch(() => undefined)
      }
      // A retry uses the same folder, so it has to be gone before the queue hears of the end.
      await clean(opened?.made)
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
