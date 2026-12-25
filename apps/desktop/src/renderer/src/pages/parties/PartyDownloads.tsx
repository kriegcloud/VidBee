import type { TFunction } from 'i18next'
import { Download } from 'lucide-react'
import { type CSSProperties, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  DownloadBatch,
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
  const [open, setOpen] = useState(false)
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
          <DialogDescription>{t('partyDownloads.description')}</DialogDescription>
        </DialogHeader>
        <Planner {...props} />
      </PartyDialogContent>
    </Dialog>
  )
}

function Planner({ partyId, name, plan }: Props) {
  const { t } = useTranslation()
  const [scope, setScope] = useState<DownloadScope>({
    partyIds: partyId ? [partyId] : [],
    accountIds: plan?.accountId ? [plan.accountId] : [],
    listings: [],
    policy: plan?.policy ?? 'new',
    media: 'all'
  })
  const [preview, setPreview] = useState<DownloadPreview>()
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
  const batches = usePartyQuery(partyId ?? '', 0, async () =>
    (await partyClient())['Parties.DownloadBatches'](filter)
  )
  const { data, loading, retry } = batches
  // An agent can start or resume a batch while this dialog is open.
  usePartyPoll(
    { ...batches, loading: loading || controlling },
    data ? true : undefined,
    data?.some((row) => row.phase === 'running' || row.active > 0) ? 1500 : 5000
  )

  function change(next: DownloadScope) {
    setScope(next)
    setPreview(undefined)
    setError(undefined)
  }

  async function run(operation: 'preview' | 'start') {
    if (busy) {
      return
    }
    setBusy(true)
    setError(undefined)
    if (operation === 'preview') {
      setPreview(undefined)
    }
    try {
      const client = await partyClient()
      if (operation === 'preview') {
        setPreview(await client['Parties.PreviewDownloads'](scope))
      } else if (preview && preview.eligible > 0) {
        await client['Parties.StartDownloads']({ token: preview.token })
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
      {health.data && accounts === 0 && <p>{t('partyDownloads.empty')}</p>}
      {health.data && accounts > 0 && (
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
          {preview && (
            <Review
              busy={busy}
              labels={labels}
              preview={preview}
              renew={() => run('preview')}
              scope={scope}
              sources={health.data.sources}
              stale={error === 'stalePreview'}
              start={() => run('start')}
            />
          )}
        </>
      )}
      <PartyError code={error} />
      <h3 ref={activity} tabIndex={-1}>
        {t('partyDownloads.activity')}
      </h3>
      <PartyError code={controlError} />
      <PartyError code={batches.error} retry={retry} />
      {data?.length === 0 && <p className="party-muted">{t('partyDownloads.idle')}</p>}
      {data?.map((batch) => (
        <Batch
          batch={batch}
          busy={controlling}
          control={control}
          key={batch.id}
          labels={labels}
          partyId={partyId}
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

function Review({
  busy,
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
  readonly preview: DownloadPreview
  readonly renew: () => void
  readonly scope: DownloadScope
  readonly sources: Sources
  /** The server no longer accepts this preview. Keep it readable and offer a new one. */
  readonly stale: boolean
  readonly start: () => void
}) {
  const { t, i18n } = useTranslation()
  const review = useRef<HTMLElement>(null)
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
      <h4>
        {t(`partyDownloads.${scope.policy}`)} · {t(`partyDownloads.media_${scope.media}`)}
      </h4>
      <ScopeLabels labels={labels} scope={scope} />
      <div role="status">
        <dl className="party-download-stats">
          {(['eligible', 'excluded', 'duplicates', 'unavailable'] as const).map((key) => (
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
              {preview.eligible > 0 && preview.unknownSizes >= preview.eligible
                ? t('partyDownloads.sizeUnknown')
                : size(preview.knownBytes, i18n.language)}
            </dd>
          </div>
          <div>
            <dt>{t('partyDownloads.unknown')}</dt>
            <dd>{preview.unknownSizes}</dd>
          </div>
        </dl>
      </div>
      {preview.eligible === 0 && <NothingToDownload preview={preview} />}
      {!!preview.unknownFiles && <UnknownFiles scope={scope} sources={sources} />}
      {preview.destinations.length > 0 && <h4>{t('partyDownloads.destinations')}</h4>}
      <ul>
        {preview.destinations.map(({ path, free }) => (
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
      {preview.eligible > 0 && (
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
              <Button data-testid="downloads-start" disabled={busy} onClick={start}>
                {t('partyDownloads.start', { total: preview.eligible })}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  )
}

interface BatchProps {
  readonly batch: DownloadBatch
  readonly partyId?: string
  readonly labels: Labels
  readonly busy: boolean
  readonly control: (request: Control) => void
}

function Batch({ batch, labels, busy, control, partyId }: BatchProps) {
  const { t, i18n } = useTranslation()
  const scopeId = useId()
  const { id, phase, scope, reason } = batch
  const shared = partyId && (scope.partyIds.length !== 1 || scope.partyIds[0] !== partyId)
  const mayPauseOrResume = phase === 'running' || phase === 'paused'
  const mayRetry = phase !== 'cancelled' && batch.failed > 0
  const done = batch.completed + batch.failed + batch.skipped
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
    new Date(batch.createdAt).toLocaleString(i18n.language),
    t(`partyDownloads.${scope.policy}`),
    t(`partyDownloads.media_${scope.media}`)
  ].join(' · ')
  function action(value: Control['action']) {
    return (
      <Button
        aria-describedby={shared ? scopeId : undefined}
        data-testid={`downloads-${value}`}
        disabled={busy}
        onClick={() => control({ id, action: value })}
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
      <ScopeLabels labels={labels} scope={scope} />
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
      {reason && <p className="party-notice">{t(`partyDownloads.reason_${reason}`)}</p>}
      {shared && (mayPauseOrResume || mayRetry) && (
        <p className="party-notice" id={scopeId}>
          {t('partyDownloads.sharedBatch')}
        </p>
      )}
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
