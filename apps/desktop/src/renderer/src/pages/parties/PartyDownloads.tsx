import * as HashSet from 'effect/HashSet'
import type { TFunction } from 'i18next'
import { Download } from 'lucide-react'
import { type CSSProperties, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  DownloadBatch,
  DownloadBatchItem,
  DownloadPreview,
  DownloadScope,
  FailureCode,
  HealthReport,
  Request
} from '../../../../shared/Parties.model'
import { Button } from '../../components/ui/button'
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '../../components/ui/dialog'
import { partyClient } from '../../runtime/PartyClient.entry'
import { isLiveProfile } from './PartyAccounts.model'
import { type HealthSelection, PartyHealth } from './PartyHealth'
import { failureCode, usePartyPoll, usePartyQuery } from './PartyQueries'
import { PartyDialogContent, PartyError, partyListing, partyProfile } from './PartyUI'

/** Choices that another view makes before it opens this dialog. */
export interface DownloadPlan {
  readonly accountId?: string
  readonly policy: DownloadScope['policy']
  readonly trigger: HTMLElement
}

interface Props {
  readonly initialBatch?: string
  readonly onShared?: (id: string) => void
  readonly partyId?: string
  readonly name?: string
  readonly plan?: DownloadPlan
  readonly onPlanClose?: () => void
}

const policies = ['new', 'missing', 'partial', 'all'] as const
const media = ['all', 'image', 'video'] as const
const groups = ['partyIds', 'accountIds', 'listings'] as const
type Group = (typeof groups)[number]
type Sources = HealthReport['sources']
type Control = Request<'ControlDownloads'>
type Labels = Readonly<Record<Group, Readonly<Record<string, string>>>>

const accountLabel = (t: TFunction, source: Sources[number]) =>
  `${source.party} · ${partyProfile(t, source)}`

function labelsFor(sources: Sources, t: TFunction, { partyId, name }: Props): Labels {
  return {
    partyIds: {
      ...Object.fromEntries(sources.map((s) => [s.partyId, s.party])),
      ...(partyId && name ? { [partyId]: name } : {})
    },
    accountIds: Object.fromEntries(
      sources.map((source) => [source.accountId, accountLabel(t, source)])
    ),
    listings: Object.fromEntries(
      sources.filter((s) => s.listing).map((s) => [s.listing, partyListing(t, s.listing)])
    )
  }
}

function size(bytes: number, language: string) {
  const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte']
  const index = Math.min(4, Math.floor(Math.log10(Math.max(bytes, 1)) / 3))
  return (bytes / 1000 ** index).toLocaleString(language, {
    style: 'unit',
    unit: units[index],
    maximumFractionDigits: 2
  })
}

export function PartyDownloads(props: Props) {
  const { t } = useTranslation()
  const { plan, onPlanClose } = props
  const [batchId, setBatchId] = useState(props.initialBatch)
  const [open, setOpen] = useState(!!batchId)
  const returnTo = useRef<HTMLElement | undefined>(undefined)
  if (plan) {
    returnTo.current = plan.trigger
  }
  return (
    <Dialog
      onOpenChange={(next) => {
        setOpen(next)
        if (next) {
          returnTo.current = undefined
        } else {
          setBatchId(undefined)
          onPlanClose?.()
        }
      }}
      open={open || plan !== undefined}
    >
      <DialogTrigger asChild>
        <Button data-testid="downloads-open" size="sm" variant="outline">
          <Download aria-hidden="true" />
          {t('partyDownloads.title')}
        </Button>
      </DialogTrigger>
      <PartyDialogContent
        className="party-health"
        finalFocus={() => (returnTo.current?.isConnected ? returnTo.current : true)}
      >
        <DialogHeader>
          <DialogTitle className="party-break">
            {t('partyDownloads.title')}
            {props.name && ` · ${props.name}`}
          </DialogTitle>
          <DialogDescription className={batchId ? 'sr-only' : undefined}>
            {t(batchId ? 'partyDownloads.sharedBatch' : 'partyDownloads.description')}
          </DialogDescription>
        </DialogHeader>
        <Planner {...props} initialBatch={batchId} />
      </PartyDialogContent>
    </Dialog>
  )
}

function Planner({ partyId, name, plan, initialBatch: requested, onShared }: Props) {
  const [focusedBatch, setFocusedBatch] = useState(requested)
  const { t } = useTranslation()
  const [scope, setScope] = useState<DownloadScope>({
    partyIds: partyId ? [partyId] : [],
    accountIds: plan?.accountId ? [plan.accountId] : [],
    listings: [],
    policy: plan?.policy ?? 'new',
    media: 'all'
  })
  const [preview, setPreview] = useState<DownloadPreview>()
  const [reviewing, setReviewing] = useState<DownloadBatch>()
  const [error, setError] = useState<FailureCode>()
  const [busy, setBusy] = useState(false)
  // A preview can wait for slow drives. Batches already running stay under control meanwhile.
  const [controlError, setControlError] = useState<FailureCode>()
  const [controlling, setControlling] = useState(false)
  const activity = useRef<HTMLHeadingElement>(null)
  const filter = partyId ? { partyId } : {}
  const health = usePartyQuery(partyId ?? '', 0, async () =>
    (await partyClient())['Parties.Health']({ ...filter, offset: 0, limit: 1 })
  )
  const labels = useMemo(
    () => labelsFor(health.data?.sources ?? [], t, { partyId, name }),
    [health.data, t, partyId, name]
  )
  // A former account has nothing to download. Earlier downloads can still name it.
  const choices = useMemo(
    () => labelsFor(health.data?.sources.filter(isLiveProfile) ?? [], t, { partyId, name }),
    [health.data, t, partyId, name]
  )
  const accounts = Object.keys(choices.accountIds).length
  const readTime = useRef(0)
  const batches = usePartyQuery(focusedBatch ?? partyId ?? '', 0, async () => {
    const began = performance.now()
    const rows = await (await partyClient())['Parties.DownloadBatches'](
      focusedBatch ? { id: focusedBatch } : filter
    )
    readTime.current = performance.now() - began
    return rows
  })
  const { data, loading, retry } = batches
  // Large history reads share the queue's admission permit. Leave room for handoffs and controls.
  const moving = data?.some(
    (row) => row.phase === 'running' || row.active > 0 || row.files?.waiting > 0
  )
  const interval = Math.max(moving ? 1500 : 5000, Math.min(15_000, readTime.current * 5))
  usePartyPoll({ ...batches, loading: loading || controlling }, data ? true : undefined, interval)

  function change(next: DownloadScope) {
    setReviewing(undefined)
    setScope(next)
    setPreview(undefined)
    setError(undefined)
  }

  async function run(
    operation: 'preview' | 'start',
    changed?: DownloadBatch,
    approval?: Request<'StartDownloads'>
  ) {
    if (busy) {
      return
    }
    setBusy(true)
    setError(undefined)
    if (operation === 'preview') {
      setPreview(undefined)
      setReviewing(changed)
    }
    try {
      const client = await partyClient()
      if (operation === 'preview') {
        setPreview(
          await client['Parties.PreviewDownloads'](
            changed ? { ...changed.scope, review: { batchId: changed.id } } : scope
          )
        )
      } else if (preview && approval) {
        const started = await client['Parties.StartDownloads'](approval)
        if (focusedBatch) {
          setFocusedBatch(started.id)
        }
        setReviewing(undefined)
        setPreview(undefined)
        retry()
        activity.current?.focus()
      }
    } catch (reason) {
      setError(failureCode(reason))
    } finally {
      setBusy(false)
    }
  }

  async function control(request: Control) {
    if (controlling) {
      return
    }
    setControlling(true)
    setControlError(undefined)
    try {
      await (await partyClient())['Parties.ControlDownloads'](request)
      retry()
    } catch (reason) {
      setControlError(failureCode(reason))
    } finally {
      setControlling(false)
    }
  }

  return (
    <div className="party-health-panel">
      <PartyError code={health.error} retry={health.retry} />
      {health.loading && <p role="status">{t('parties.loading')}</p>}
      {!focusedBatch && health.data && accounts === 0 && <p>{t('partyDownloads.empty')}</p>}
      {!focusedBatch && health.data && accounts > 0 && (
        <>
          {groups.some(
            (group) => !(partyId && group === 'partyIds') && Object.keys(choices[group]).length > 1
          ) && <p className="party-muted">{t('partyDownloads.scope')}</p>}
          <div className="party-download-options">
            {groups.map((group) => {
              const options = Object.entries(choices[group])
              if ((partyId && group === 'partyIds') || options.length === 0) {
                return null
              }
              const selected = scope[group]
              const only = options.length === 1 ? options[0] : undefined
              return (
                <fieldset disabled={busy} key={group}>
                  <legend>
                    {t(`partyDownloads.${group}`)}{' '}
                    {!only && selected.length > 0 && (
                      <span className="party-muted">
                        {selected.length}/{options.length}
                      </span>
                    )}
                  </legend>
                  {only && selected.every((id) => id === only[0]) ? (
                    <p data-testid={`downloads-${group}-only`}>
                      <bdi>{only[1]}</bdi>
                    </p>
                  ) : (
                    <div>
                      <label>
                        <input
                          checked={selected.length === 0}
                          data-testid={`downloads-${group}-all`}
                          onChange={() => selected.length > 0 && change({ ...scope, [group]: [] })}
                          type="checkbox"
                        />
                        {t('partyDownloads.included')}
                      </label>
                      {options.map(([id, label]) => (
                        <label key={id}>
                          <input
                            checked={selected.includes(id)}
                            data-testid={`downloads-${group}`}
                            onChange={(event) =>
                              change({
                                ...scope,
                                [group]: event.target.checked
                                  ? [...selected, id]
                                  : selected.filter((item) => item !== id)
                              })
                            }
                            type="checkbox"
                            value={id}
                          />
                          <bdi>{label}</bdi>
                        </label>
                      ))}
                    </div>
                  )}
                </fieldset>
              )
            })}
          </div>
          <div className="party-row">
            <label className="party-grow">
              {t('partyDownloads.policy')}
              <select
                data-testid="downloads-policy"
                disabled={busy}
                onChange={(event) => {
                  const policy = policies.find((value) => value === event.target.value)
                  if (policy) {
                    change({ ...scope, policy })
                  }
                }}
                value={scope.policy}
              >
                {policies.map((value) => (
                  <option key={value} value={value}>
                    {t(`partyDownloads.${value}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="party-grow">
              {t('partyDownloads.media')}
              <select
                data-testid="downloads-media"
                disabled={busy}
                onChange={(event) => {
                  const next = media.find((value) => value === event.target.value)
                  if (next) {
                    change({ ...scope, media: next })
                  }
                }}
                value={scope.media}
              >
                {media.map((value) => (
                  <option key={value} value={value}>
                    {t(`partyDownloads.media_${value}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {scope.media !== 'all' && <small>{t('partyDownloads.specific')}</small>}
          <div className="party-actions">
            <Button
              data-testid="downloads-preview"
              disabled={busy}
              onClick={() => run('preview')}
              variant={preview ? 'outline' : 'default'}
            >
              {t('partyDownloads.preview')}
            </Button>
            {busy && <span role="status">{t('parties.loading')}</span>}
          </div>
        </>
      )}
      {preview && (
        <Review
          busy={busy}
          changed={!!reviewing}
          key={preview.token}
          labels={labels}
          preview={preview}
          renew={() => run('preview', reviewing)}
          scope={reviewing?.scope ?? scope}
          sources={health.data?.sources ?? []}
          stale={error === 'stalePreview'}
          start={(approval) => run('start', undefined, approval)}
        />
      )}
      <PartyError code={error} />
      <h3 ref={activity} tabIndex={-1}>
        {t('partyDownloads.activity')}
      </h3>
      <PartyError code={controlError} />
      <PartyError code={batches.error} retry={retry} />
      {focusedBatch && busy && <p role="status">{t('parties.loading')}</p>}
      {data?.length === 0 && <p className="party-muted">{t('partyDownloads.idle')}</p>}
      {data
        ?.filter((batch) => !focusedBatch || batch.id === focusedBatch)
        .map((batch) => (
          <Batch
            batch={batch}
            busy={controlling}
            control={control}
            key={batch.id}
            labels={labels}
            onShared={onShared}
            partyId={partyId}
            previewBusy={busy}
            previewChanges={() => run('preview', batch)}
          />
        ))}
    </div>
  )
}

function ScopeLabels({
  labels,
  scope
}: {
  readonly labels: Labels
  readonly scope: DownloadScope
}) {
  const { t } = useTranslation()
  return (
    <>
      {scope.partyIds.length === 0 && scope.accountIds.length === 0 && (
        <small>{t('partyHealth.global')}</small>
      )}
      {groups.map((group) => {
        const keys = scope[group]
        if (!keys.length) {
          return null
        }
        const names = keys.map((key) =>
          group === 'listings'
            ? partyListing(t, key)
            : Object.hasOwn(labels[group], key) && labels[group][key]
        )
        return (
          <small key={group}>
            {t(`partyDownloads.${group}`)} ·{' '}
            <bdi>{names.every(Boolean) ? names.join(', ') : keys.length}</bdi>
          </small>
        )
      })}
    </>
  )
}

/** Say why nothing is left and which choice to change. Each count has its own reason. */
function NothingToDownload({ preview }: { readonly preview: DownloadPreview }) {
  const { t } = useTranslation()
  const reasons = (['excluded', 'duplicates', 'unavailable'] as const).filter(
    (key) => preview[key] > 0
  )
  // The notice about unknown files gives its own reason.
  const unexplained = reasons.length === 0 && !preview.unknownFiles
  return (
    <div className="party-notice" data-testid="downloads-nothing">
      <strong>{t('partyDownloads.nothing')}</strong>
      {unexplained && <p>{t('partyDownloads.nothing_scope')}</p>}
      {reasons.map((key) => (
        <p key={key}>{t(`partyDownloads.nothing_${key}`)}</p>
      ))}
    </div>
  )
}

/** The part of the library that Check files can show for these choices: one account, one party or everything. */
function checkScope(
  t: TFunction,
  sources: Sources,
  scope: DownloadScope
): { readonly partyId?: string; readonly name?: string; readonly initial?: HealthSelection } {
  const matches = sources.filter(
    (source) =>
      (scope.partyIds.length === 0 || scope.partyIds.includes(source.partyId)) &&
      (scope.accountIds.length === 0 || scope.accountIds.includes(source.accountId))
  )
  const [first] = matches
  const narrowed = scope.partyIds.length > 0 || scope.accountIds.length > 0
  if (!first) {
    return scope.partyIds.length === 1 ? { partyId: scope.partyIds[0] } : {}
  }
  if (!(narrowed && matches.every((source) => source.partyId === first.partyId))) {
    return {}
  }
  const { partyId, accountId, party: name } = first
  return scope.accountIds.length > 0 && matches.every((source) => source.accountId === accountId)
    ? { partyId, name, initial: { scope: { partyId, accountId }, label: accountLabel(t, first) } }
    : { partyId, name }
}

/** VidBee cannot tell whether these files are gone. Lead to the check of what the person chose. */
function UnknownFiles({
  scope,
  sources
}: {
  readonly scope: DownloadScope
  readonly sources: Sources
}) {
  const { t } = useTranslation()
  return (
    <div className="party-notice" data-testid="downloads-unknown">
      <strong>{t('partyDownloads.unknownFiles')}</strong>
      <p>{t('partyDownloads.unknownFilesHelp')}</p>
      <PartyHealth {...checkScope(t, sources, scope)} revision={0} />
    </div>
  )
}

function FolderChoice({
  paths,
  downloads,
  selected,
  onChange,
  disabled
}: {
  readonly paths: ReadonlyArray<{ path: string; owners: string; free: number | null }>
  readonly downloads: number
  readonly selected?: string
  readonly onChange: (path: string) => void
  readonly disabled: boolean
}) {
  const { t, i18n } = useTranslation()
  const name = useId()
  return (
    <fieldset className="party-download-choices" disabled={disabled}>
      <legend>
        {t('partyDownloads.chooseFolder')} {t('partyDownloads.downloads', { count: downloads })}
      </legend>
      {paths.map(({ path, owners, free }) => (
        <label key={path}>
          <input
            checked={path === selected}
            data-testid="downloads-folder"
            name={name}
            onChange={() => onChange(path)}
            type="radio"
            value={path}
          />
          <span>
            <bdi>{path}</bdi>
            <small>
              {owners} ·{' '}
              {free == null
                ? t('partyDownloads.unchecked')
                : t('partyDownloads.free', { size: size(free, i18n.language) })}
            </small>
          </span>
        </label>
      ))}
    </fieldset>
  )
}

type GallerySelection = 'all' | Readonly<Record<string, boolean>>

function GalleryChoices({
  preview,
  selected,
  onChange,
  disabled
}: {
  readonly preview: DownloadPreview
  readonly selected: GallerySelection
  readonly onChange: (next: GallerySelection) => void
  readonly disabled: boolean
}) {
  const { t } = useTranslation()
  const { galleries, repairs } = preview
  const all =
    selected === 'all' ||
    (galleries.length === repairs.downloads && galleries.every(({ id }) => selected[id] === true))
  const some = !all && galleries.some(({ id }) => selected[id] === true)
  return (
    <fieldset className="party-download-choices" disabled={disabled}>
      <legend>{t('partyDownloads.wholeGallery')}</legend>
      <p className="party-muted">{t('partyHealth.warning')}</p>
      {repairs.downloads > 1 && (
        <label>
          <input
            checked={all}
            data-testid="downloads-gallery-all"
            onChange={() => onChange(all ? {} : 'all')}
            ref={(input) => {
              if (input) {
                input.indeterminate = some
              }
            }}
            type="checkbox"
          />
          {t('partyDownloads.approveAll')} ({repairs.downloads})
        </label>
      )}
      <div className="party-download-gallery-list">
        {galleries.map(({ id, site, post, missing, files: expected, partyIds }) => (
          <label key={id}>
            <input
              checked={selected === 'all' || selected[id] === true}
              data-testid="downloads-gallery"
              onChange={(event) =>
                onChange(
                  selected === 'all'
                    ? Object.fromEntries(galleries.map((item) => [item.id, item.id !== id]))
                    : { ...selected, [id]: event.target.checked }
                )
              }
              type="checkbox"
              value={id}
            />
            <span>
              <bdi>
                {preview.parties
                  .filter((party) => partyIds.includes(party.partyId))
                  .map((party) => party.name)
                  .join(', ')}{' '}
                · {site} · {post}
              </bdi>
              <small>
                {missing != null && t('partyHealth.missingCount', { missing })}
                {missing != null && expected != null && ' · '}
                {expected != null && t('partyDownloads.repeat', { count: expected })}
              </small>
            </span>
          </label>
        ))}
      </div>
      {repairs.downloads > galleries.length && (
        <p>{t('parties.gapMore', { count: repairs.downloads - galleries.length })}</p>
      )}
    </fieldset>
  )
}

function Review({
  busy,
  changed,
  labels,
  preview,
  renew,
  scope,
  sources,
  stale,
  start
}: {
  readonly busy: boolean
  readonly labels: Labels
  readonly changed: boolean
  readonly preview: DownloadPreview
  readonly renew: () => void
  readonly scope: DownloadScope
  readonly sources: Sources
  /** The server no longer accepts this preview. Keep it readable and offer a new one. */
  readonly stale: boolean
  readonly start: (approval: Request<'StartDownloads'>) => void
}) {
  const { t, i18n } = useTranslation()
  const review = useRef<HTMLElement>(null)
  const [selected, setSelected] = useState<GallerySelection>({})
  const [folders, setFolders] = useState<Readonly<Record<string, string>>>({})
  const chosen = (preview.galleries ?? []).filter(
    ({ id }) => selected === 'all' || selected[id] === true
  )
  const all = selected === 'all'
  const additionalPosts = all
    ? preview.repairs.additionalPosts
    : HashSet.size(HashSet.fromIterable(chosen.flatMap((gallery) => gallery.additionalPosts)))
  const count = preview.eligible + (all ? preview.repairs.downloads : chosen.length)
  const expected =
    preview.files?.unknown === 0 &&
    (all ? !preview.repairs.unknownFiles : chosen.every((item) => item.files !== null))
      ? preview.files.known +
        (all ? preview.repairs.files : chosen.reduce((sum, item) => sum + (item.files ?? 0), 0))
      : null
  const conflicts = (preview.conflicts ?? [])
    .map((group) => ({
      ...group,
      count:
        group.downloads +
        (all ? group.galleries : chosen.filter((item) => item.conflictId === group.id).length)
    }))
    .filter((group) => group.count > 0)
  // Possible destinations include unchosen alternatives. Only list folders in this approval.
  const destinations = preview.destinations.filter(
    ({ path, downloads }) =>
      downloads !== 0 ||
      conflicts.some(({ id }) => folders[id] === path) ||
      chosen.some((gallery) => !gallery.conflictId && gallery.path === path) ||
      (all && preview.repairs.downloads > chosen.length)
  )
  const ready =
    count > 0 &&
    conflicts.every(({ id, folders: options }) => options.some(({ path }) => path === folders[id]))
  const bytes =
    preview.knownBytes +
    (all ? preview.repairs.knownBytes : chosen.reduce((sum, item) => sum + (item.bytes ?? 0), 0))
  const unknown =
    preview.unknownSizes +
    (all ? preview.repairs.unknownSizes : chosen.filter((item) => item.bytes === null).length)
  function approve() {
    if (!ready) {
      return
    }
    start({
      token: preview.token,
      ...(all
        ? { galleries: 'all' as const }
        : chosen.length
          ? { galleries: chosen.map(({ id }) => id) }
          : {}),
      ...(conflicts.length
        ? { folders: conflicts.map(({ id }) => ({ conflictId: id, path: folders[id] })) }
        : {})
    })
  }
  useEffect(() => {
    review.current?.focus()
  }, [])
  return (
    <section
      aria-label={t('partyDownloads.preview')}
      className="party-download-card"
      data-testid="downloads-review"
      ref={review}
      tabIndex={-1}
    >
      <div>
        <h4 aria-live="polite" className="party-download-summary" data-testid="downloads-counts">
          {preview.posts !== undefined && (
            <>
              {t('partyDownloads.posts', {
                count: preview.posts + additionalPosts
              })}{' '}
              ·{' '}
            </>
          )}
          {t('partyDownloads.downloads', { count })}
          {expected != null && count > 0 && (
            <> · {t('partyDownloads.expected', { count: expected })}</>
          )}
        </h4>
        <p className="party-muted">
          {changed ? (
            t('partyDownloads.reviewOnly')
          ) : (
            <>
              {t(`partyDownloads.${scope.policy}`)} · {t(`partyDownloads.media_${scope.media}`)}
            </>
          )}
        </p>
      </div>
      <ScopeLabels labels={labels} scope={scope} />
      <div aria-live="polite" role="status">
        <dl className="party-download-stats">
          {(['excluded', 'duplicates', 'unavailable'] as const).map((key) => (
            <div key={key}>
              <dt>{t(`partyDownloads.${key}`)}</dt>
              <dd>{preview[key]}</dd>
            </div>
          ))}
          {!!preview.unknownFiles && (
            <div>
              <dt>{t('partyDownloads.unknownFiles')}</dt>
              <dd>{preview.unknownFiles}</dd>
            </div>
          )}
          <div>
            <dt>{t('partyDownloads.estimate')}</dt>
            <dd>
              {count > 0 && unknown >= count
                ? t('partyDownloads.sizeUnknown')
                : size(bytes, i18n.language)}
            </dd>
          </div>
          <div>
            <dt>{t('partyDownloads.unknown')}</dt>
            <dd>{unknown}</dd>
          </div>
        </dl>
      </div>
      {!preview.repairs?.downloads && preview.eligible === 0 && (
        <NothingToDownload preview={preview} />
      )}
      {!!preview.unknownFiles && <UnknownFiles scope={scope} sources={sources} />}
      {!!preview.repairs?.downloads && (
        <GalleryChoices
          disabled={busy || stale}
          onChange={setSelected}
          preview={preview}
          selected={selected}
        />
      )}
      {conflicts.map((group) => (
        <FolderChoice
          disabled={busy || stale}
          downloads={group.count}
          key={group.id}
          onChange={(path) => setFolders({ ...folders, [group.id]: path })}
          paths={group.folders.map(({ path, partyIds, free }) => ({
            path,
            free,
            owners: preview.parties
              .filter((party) => partyIds.includes(party.partyId))
              .map((party) => party.name)
              .join(', ')
          }))}
          selected={folders[group.id]}
        />
      ))}
      {destinations.length > 0 && <h4>{t('partyDownloads.destinations')}</h4>}
      <ul data-testid="downloads-destinations">
        {destinations.map(({ path, free }) => (
          <li className="party-row party-between" key={path}>
            <bdi>{path}</bdi>
            <span>
              {free === null
                ? t('partyDownloads.unchecked')
                : t('partyDownloads.free', { size: size(free, i18n.language) })}
            </span>
          </li>
        ))}
      </ul>
      {(preview.eligible > 0 || !!preview.repairs?.downloads) && (
        <>
          <div className="party-impact">
            <section>
              <h4>{t('parties.whatChanges')}</h4>
              <p>{t('partyDownloads.changes')}</p>
            </section>
            <section>
              <h4>{t('parties.whatStays')}</h4>
              <p>{t('partyDownloads.stays')}</p>
            </section>
          </div>
          <div className="party-actions">
            {stale ? (
              <Button data-testid="downloads-renew" disabled={busy} onClick={renew}>
                {t('partyDownloads.previewAgain')}
              </Button>
            ) : (
              <Button data-testid="downloads-start" disabled={busy || !ready} onClick={approve}>
                {t('partyDownloads.start', { count })}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  )
}

function FileResults({ files }: { readonly files: DownloadBatch['files'] }) {
  const { t } = useTranslation()
  return (
    <div className="party-health-progress" data-testid="downloads-verification" role="status">
      {files.waiting > 0 && <span>{t('partyDownloads.checking')}</span>}
      {files.unavailable > 0 && <strong>{t('partyDownloads.drive')}</strong>}
      {files.expected != null && !files.unavailable && !files.waiting ? (
        <strong>
          {t('partyDownloads.verified', { count: files.expected, present: files.present })}
        </strong>
      ) : (
        <>
          {files.present > 0 && (
            <span>
              {t('partyHealth.present')} · {files.present}
            </span>
          )}
          {files.missing > 0 && (
            <strong>{t('partyHealth.missingCount', { missing: files.missing })}</strong>
          )}
        </>
      )}
      {files.unknown > 0 && (
        <span>
          {t('partyDownloads.unknownFiles')} · {files.unknown}
        </span>
      )}
    </div>
  )
}

function itemResult(t: TFunction, item: DownloadBatchItem) {
  if (item.state === 'review') {
    switch (item.reason) {
      case 'wider':
        return t('partyHealth.warning')
      case 'destination':
        return t('partyDownloads.folderChanged')
      case 'source':
      case 'account':
        return t('partyDownloads.sourceChanged')
      case 'files':
        return t('partyDownloads.repairChanged')
      default:
        return t('partyDownloads.planChanged')
    }
  }
  const { files } = item
  if (files?.state === 'unavailable') {
    return t('partyDownloads.drive')
  }
  if (files?.state === 'waiting') {
    return t('partyDownloads.checking')
  }
  if (!files || files.state === 'unknown') {
    return t('partyDownloads.unknownFiles')
  }
  if (files.expected != null) {
    return t('partyDownloads.verified', { count: files.expected, present: files.present })
  }
  return files.missing > 0
    ? t('partyHealth.missingCount', { missing: files.missing })
    : t('partyDownloads.unknownFiles')
}

function BatchItems({
  id,
  partyId,
  itemState,
  revision
}: {
  readonly id: string
  readonly partyId?: string
  readonly itemState: 'completed' | 'review'
  readonly revision: number | string
}) {
  const { t } = useTranslation()
  const [pages, setPages] = useState([0])
  const itemsOffset = pages.at(-1) ?? 0
  const result = usePartyQuery(
    JSON.stringify([id, partyId, itemState, itemsOffset]),
    revision,
    async () =>
      (await partyClient())['Parties.DownloadBatches']({
        id,
        ...(partyId ? { partyId } : {}),
        itemState,
        itemsOffset
      })
  )
  const page = result.data?.find((row) => row.id === id)
  const next = page?.nextItemsOffset
  return (
    <div className="party-health-progress">
      <PartyError code={result.error} retry={result.retry} />
      {result.loading && <span role="status">{t('parties.loading')}</span>}
      <ul className="party-download-gallery-list">
        {page?.items
          ?.filter(
            (item) =>
              item.state === itemState &&
              (!partyId || item.partyId === partyId || item.partyIds.includes(partyId))
          )
          .map((item) => (
            <li className="party-download-item" key={item.taskId}>
              <span>
                <bdi>
                  {item.site} · {item.post}
                </bdi>{' '}
                — {itemResult(t, item)}
              </span>
              {item.path && (
                <small>
                  <bdi>{item.path}</bdi>
                </small>
              )}
            </li>
          ))}
      </ul>
      {(pages.length > 1 || next != null) && (
        <div className="party-actions">
          <Button
            disabled={pages.length < 2}
            onClick={() => setPages(pages.slice(0, -1))}
            variant="outline"
          >
            {t('parties.previous')}
          </Button>
          <Button
            disabled={next == null}
            onClick={() => next != null && setPages([...pages, next])}
            variant="outline"
          >
            {t('parties.next')}
          </Button>
        </div>
      )}
    </div>
  )
}

interface BatchProps {
  readonly previewChanges: () => void
  readonly previewBusy: boolean
  readonly onShared?: (id: string) => void
  readonly batch: DownloadBatch
  readonly partyId?: string
  readonly labels: Labels
  readonly busy: boolean
  readonly control: (request: Control) => void
}

function Batch({
  batch: whole,
  labels,
  busy,
  control,
  partyId,
  onShared,
  previewChanges,
  previewBusy
}: BatchProps) {
  const { t, i18n } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const { id, phase, scope, reason } = whole
  const local = partyId ? whole.parties?.find((party) => party.partyId === partyId) : undefined
  const batch = local ?? whole
  const shared =
    partyId && (whole.shared ?? (scope.partyIds.length !== 1 || scope.partyIds[0] !== partyId))
  const showShared = shared && onShared && (
    <Button data-testid="downloads-shared" onClick={() => onShared(id)} size="sm" variant="outline">
      {t('partyDownloads.viewShared')}
    </Button>
  )
  const mayPauseOrResume = !shared && (phase === 'running' || phase === 'paused')
  const mayRetry = !shared && phase !== 'cancelled' && batch.failed > 0
  const done =
    batch.completed + batch.failed + batch.skipped + (batch.review ?? 0) + (batch.present ?? 0)
  const result = [
    `${t('partyDownloads.completed')} ${batch.completed}/${batch.total}`,
    batch.failed > 0 && `${t('partyDownloads.failed')} ${batch.failed}`
  ]
    .filter(Boolean)
    .join(' · ')
  // The filled part of the bar shows its saved, failed and skipped downloads one after another.
  const share = (count: number) => `${(100 * count) / (done || 1)}%`
  const shares: CSSProperties & Record<'--party-saved' | '--party-failed', string> = {
    '--party-saved': share(batch.completed),
    '--party-failed': share(batch.completed + batch.failed)
  }
  const title = [
    new Date(whole.createdAt).toLocaleString(i18n.language),
    t(`partyDownloads.${scope.policy}`),
    t(`partyDownloads.media_${scope.media}`)
  ].join(' · ')
  if (shared && !(local && whole.partiesKnown)) {
    return (
      <article className="party-download-card" data-id={id} data-testid="downloads-batch">
        <h4>{title}</h4>
        <p>{t('partyDownloads.noBreakdown')}</p>
        {showShared}
      </article>
    )
  }
  function action(value: Control['action']) {
    return (
      <Button
        data-testid={`downloads-${value}`}
        disabled={busy}
        onClick={() => control({ id, action: value, ...(partyId ? { partyId } : {}) })}
        size="sm"
        variant="outline"
      >
        {value === 'retry' && phase === 'paused'
          ? t('partyDownloads.retryPaused')
          : t(`partyDownloads.${value}`)}
      </Button>
    )
  }
  return (
    <article
      aria-label={title}
      className="party-download-card"
      data-id={id}
      data-phase={phase}
      data-testid="downloads-batch"
    >
      <div className="party-row party-between">
        <h4>{title}</h4>
        <strong role="status">
          {t(`partyDownloads.${phase}`)} · {result}
        </strong>
      </div>
      {!partyId && <ScopeLabels labels={labels} scope={scope} />}
      {!partyId && whole.shared && <p className="party-muted">{t('partyDownloads.sharedBatch')}</p>}
      {whole.parties
        ?.filter((party) => !partyId || party.partyId === partyId)
        .map((party) => (
          <div className="party-health-progress" key={party.partyId}>
            <strong>
              <bdi>
                {party.name ?? labels.partyIds[party.partyId] ?? t('parties.accountUnavailable')}
              </bdi>
              {party.posts != null && <> · {t('partyDownloads.posts', { count: party.posts })}</>}
              {' · '}
              {t('partyDownloads.downloads', { count: party.total })}
            </strong>
            {party.folders.map(({ path, downloads }) => (
              <small key={path}>
                <bdi>{path}</bdi> · {t('partyDownloads.downloads', { count: downloads })}
              </small>
            ))}
          </div>
        ))}
      <progress
        aria-label={title}
        aria-valuetext={result}
        max={batch.total || 1}
        style={shares}
        value={done}
      />
      <dl className="party-download-stats">
        {(['completed', 'failed', 'skipped'] as const).map((key) => (
          <div key={key}>
            <dt>{t(`partyDownloads.${key}`)}</dt>
            <dd>{batch[key]}</dd>
          </div>
        ))}
      </dl>
      {batch.completed > 0 && batch.files && (
        <div className="party-health-progress">
          <FileResults files={batch.files} />
          <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
            <summary data-testid="downloads-file-details">{t('parties.fileDetails')}</summary>
            {expanded && (
              <BatchItems
                id={id}
                itemState="completed"
                partyId={partyId}
                revision={JSON.stringify([batch.completed, batch.files])}
              />
            )}
          </details>
        </div>
      )}
      {batch.present > 0 && (
        <p>
          {t('partyDownloads.alreadyPresent')} · {batch.present}
        </p>
      )}
      {batch.review > 0 && (
        <>
          <div className="party-notice" data-testid="downloads-exceptions">
            <strong>
              {t('partyDownloads.needsReview')} · {batch.review}
            </strong>
            <BatchItems
              id={id}
              itemState="review"
              key={batch.review}
              partyId={partyId}
              revision={batch.review}
            />
          </div>
          {!shared && (
            <Button
              data-testid="downloads-review-changes"
              disabled={previewBusy || busy}
              onClick={previewChanges}
              variant="outline"
            >
              {t('partyDownloads.reviewChanges')}
            </Button>
          )}
        </>
      )}
      {reason && !shared && <p className="party-notice">{t(`partyDownloads.reason_${reason}`)}</p>}
      {showShared}
      <div className="party-batch-queue">
        <section>
          <h5>
            {t('partyDownloads.pending')} · {batch.pending}
          </h5>
          {mayPauseOrResume && (
            <>
              <p className="party-muted">{t('partyDownloads.queue')}</p>
              <div className="party-row">
                {action(phase === 'running' ? 'pause' : 'resume')}
                {action('cancel')}
              </div>
            </>
          )}
        </section>
        <section>
          <h5>
            {t('partyDownloads.active')} · {batch.active}
          </h5>
          {(mayPauseOrResume || batch.active > 0) && (
            <p className="party-muted">{t('partyDownloads.continue')}</p>
          )}
        </section>
      </div>
      {mayRetry && <div className="party-actions">{action('retry')}</div>}
    </article>
  )
}
