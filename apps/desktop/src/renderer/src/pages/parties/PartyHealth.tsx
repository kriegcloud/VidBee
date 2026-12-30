import { Activity, ChevronLeft, ChevronRight, Pause, Play, ScanSearch } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  AccountGap,
  FailureCode,
  HealthCounts,
  HealthMedia,
  HealthPreview,
  HealthResult,
  HealthScope,
  HealthState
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
import { PartyDialog } from './PartyMaintenance'
import { PartyOriginals } from './PartyOriginals'
import { failureCode, usePartyPoll, usePartyQuery, usePartyRetained } from './PartyQueries'
import {
  gapText,
  PartyDialogContent,
  PartyError,
  partyListing,
  partyProfile,
  partySite
} from './PartyUI'

const states = [
  'missing',
  'partial',
  'never',
  'unavailable',
  'unknown',
  'changed',
  'present'
] as const
const pageSize = 25
const countPosts = (counts: HealthCounts) => states.reduce((sum, key) => sum + counts[key], 0)
const scopeKey = (scope: HealthScope) =>
  JSON.stringify([scope.partyId, scope.accountId, scope.listing, scope.mappedId, scope.itemId])

export interface HealthSelection {
  scope: HealthScope
  label: string
}
function FileTotals({ media }: { media: HealthMedia }) {
  const { t } = useTranslation()
  return (
    <p className="party-muted" data-testid="health-files">
      {t('partyHealth.files')}: {t('partyHealth.fileCounts', { ...media })}
      {(['uncounted', 'sourceChanged'] as const).map(
        (key) =>
          media[key] > 0 && (
            <span key={key}> · {t(`partyHealth.${key}`, { posts: media[key] })}</span>
          )
      )}
    </p>
  )
}

interface HealthProps {
  partyId?: string
  name?: string
  revision: number
  /** Start at a part of the party, such as one account. */
  initial?: HealthSelection
  /** What is incomplete for the accounts of the party. */
  gaps?: readonly AccountGap[]
  /** Open the download planner for missing files. This dialog closes first, and focus returns to the element. */
  onMissing?: (trigger: HTMLElement) => void
}

export function PartyHealth(props: HealthProps) {
  const { t } = useTranslation()
  const { onMissing } = props
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const leaving = useRef(false)
  return (
    <Dialog
      onOpenChange={(next) => {
        leaving.current = false
        setOpen(next)
      }}
      open={open}
    >
      <DialogTrigger asChild>
        <Button data-testid="health-open" ref={trigger} size="sm" variant="outline">
          <Activity aria-hidden="true" />
          {t('partyHealth.title')}
        </Button>
      </DialogTrigger>
      {/* The planner takes the focus when it opens in place of this dialog. */}
      <PartyDialogContent className="party-health" finalFocus={() => !leaving.current}>
        <DialogHeader>
          <DialogTitle>{t('partyHealth.title')}</DialogTitle>
          <DialogDescription>{t('partyHealth.description')}</DialogDescription>
        </DialogHeader>
        <HealthPanel
          {...props}
          onMissing={
            onMissing &&
            (() => {
              if (trigger.current) {
                leaving.current = true
                setOpen(false)
                onMissing(trigger.current)
              }
            })
          }
        />
      </PartyDialogContent>
    </Dialog>
  )
}

function HealthPanel({
  partyId,
  name,
  revision,
  initial,
  gaps = [],
  onMissing
}: Omit<HealthProps, 'onMissing'> & { onMissing?: () => void }) {
  const { t, i18n } = useTranslation()
  const fileGaps = gaps.filter(({ cause }) => cause === 'files')
  const base: HealthScope = partyId ? { partyId } : {}
  const [selection, setSelection] = useState<HealthSelection | undefined>(initial)
  const scope = selection?.scope ?? base
  const label = selection?.label ?? name ?? t('partyHealth.global')
  const [state, setState] = useState<HealthState>()
  const [offset, setOffset] = useState(0)
  const [pending, setPending] = useState<'scan' | 'preview' | 'apply'>()
  const busy = pending !== undefined
  const [error, setError] = useState<FailureCode>()
  const [preview, setPreview] = useState<HealthPreview>()
  const [result, setResult] = useState<HealthResult>()
  const heading = useRef<HTMLHeadingElement>(null)
  const query = usePartyQuery(JSON.stringify([scope, state, offset]), revision, async () => {
    const page = await (await partyClient())['Parties.Health']({
      ...scope,
      ...(state ? { state } : {}),
      offset,
      limit: pageSize
    })
    // The report stays on screen while the next page loads, so it carries its own offset.
    return { ...page, offset }
  })
  const { data: report, held } = usePartyRetained(query, scopeKey(scope), true)
  const lastPage = report !== undefined && report.offset + pageSize >= report.total
  const scan = report?.scan
  const action = scan?.phase === 'running' ? 'pause' : scan?.phase === 'paused' ? 'resume' : 'start'
  const ScanIcon = action === 'pause' ? Pause : action === 'resume' ? Play : ScanSearch

  usePartyPoll(query, scan && scan.phase === 'running', 1000)

  useEffect(() => {
    if (report?.offset === offset && offset > 0 && offset >= report.total) {
      setOffset(0)
    }
  }, [report, offset])

  const showPage = (next: number, filter?: HealthState) => {
    setState(filter)
    setOffset(next)
  }

  const change = (next?: typeof selection) => {
    setSelection(next)
    showPage(0)
    // Another scope starts a new report, which removes the button that was pressed.
    heading.current?.focus()
    setError(undefined)
    setResult(undefined)
  }

  const run = async (operation: 'scan' | 'preview' | 'apply') => {
    if (busy) {
      return
    }
    setPending(operation)
    setError(undefined)
    setResult(undefined)
    try {
      const client = await partyClient()
      if (operation === 'scan') {
        await client['Parties.ScanHealth']({
          ...(action === 'start' ? scope : scan?.scope),
          action
        })
        query.retry()
      } else if (operation === 'preview') {
        setPreview(await client['Parties.PreviewRecovery'](scope))
      } else if (preview && preview.eligible > 0) {
        setResult(await client['Parties.ApplyRecovery']({ token: preview.token }))
        query.retry()
      }
    } catch (reason) {
      setError(failureCode(reason))
    } finally {
      if (operation === 'apply') {
        setPreview(undefined)
      }
      setPending(undefined)
    }
  }

  return (
    <div className="party-health-panel">
      <div className="party-row party-between">
        <h3 className="party-break" ref={heading} tabIndex={-1}>
          {label}
        </h3>
        {selection && (
          <Button
            data-testid="health-reset"
            disabled={busy}
            onClick={() => change()}
            size="sm"
            variant="ghost"
          >
            {t('partyHealth.reset')}
          </Button>
        )}
      </div>
      {!selection && partyId && fileGaps.length > 0 && (
        <ul className="party-gaps">
          {fileGaps.map((gap) => {
            const account = `${partySite(gap.site)} · ${gap.account}`
            return (
              <li className="party-gap" key={gap.accountId}>
                <span>{gapText(t, i18n.language, gap)}</span>
                <Button
                  aria-label={`${t('partyHealth.account')} · ${account}`}
                  data-testid="health-gap"
                  disabled={busy}
                  onClick={() =>
                    change({ scope: { partyId, accountId: gap.accountId }, label: account })
                  }
                  size="sm"
                  variant="outline"
                >
                  {t('partyHealth.account')}
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      {/* The folder belongs to the whole party, so a narrower selection does not show it. */}
      {scope.partyId && scopeKey(scope) === scopeKey({ partyId: scope.partyId }) && (
        <PartyOriginals
          key={scope.partyId}
          name={label}
          onMissing={scope.partyId === partyId ? onMissing : undefined}
          partyId={scope.partyId}
        />
      )}
      <PartyError code={query.error} retry={query.retry} />
      <PartyError code={error} />
      {result && (
        <p className="party-notice" data-testid="health-result" role="status">
          {t('partyHealth.result', { ...result })}
        </p>
      )}
      {!report && query.loading && <p role="status">{t('parties.loading')}</p>}
      {report && scan && (
        <>
          <div className="party-row party-between">
            <div className="party-row">
              <Button
                data-testid={`health-${action}`}
                disabled={busy}
                onClick={() => void run('scan')}
                size="sm"
                variant="outline"
              >
                <ScanIcon aria-hidden="true" />
                {t(`partyHealth.${action}`)}
              </Button>
              {scan.phase !== 'idle' && (
                <div className="party-health-progress">
                  <span role="status">
                    {t(`partyHealth.${scan.phase}`)} ·{' '}
                    {t('partyHealth.progress', { checked: scan.checked, total: scan.total })}
                  </span>
                  <progress
                    aria-label={t(`partyHealth.${scan.phase}`)}
                    max={Math.max(1, scan.total)}
                    value={scan.checked}
                  />
                  {scopeKey(scan.scope) !== scopeKey(scope) && (
                    <small>{t('partyHealth.otherScope')}</small>
                  )}
                </div>
              )}
            </div>
            <Button
              data-testid="health-preview"
              disabled={busy}
              onClick={() => void run('preview')}
              size="sm"
            >
              <span role="status">
                {pending === 'preview' ? t('partyHealth.previewing') : t('partyHealth.preview')}
              </span>
            </Button>
          </div>
          <div className="party-health-filters">
            {(['all', ...states] as const).map((key) => (
              <button
                aria-pressed={(state ?? 'all') === key}
                data-testid={`health-filter-${key}`}
                disabled={busy}
                key={key}
                onClick={() => showPage(0, key === 'all' ? undefined : key)}
                type="button"
              >
                <span>{t(`partyHealth.${key}`)}</span>
                <strong>{key === 'all' ? countPosts(report.counts) : report.counts[key]}</strong>
              </button>
            ))}
          </div>
          <FileTotals media={report.media} />
          {!scope.mappedId && report.sources.length > 0 && (
            <details>
              <summary data-testid="health-sources">
                {t('partyHealth.sources')} · {report.sources.length}
              </summary>
              <ul className="party-health-sources">
                {report.sources.map((source) => {
                  const { partyId, accountId, listing, party, counts, media } = source
                  const profile = `${party} · ${partyProfile(t, source)}`
                  const category = partyListing(t, listing)
                  return (
                    <li
                      className="party-health-row"
                      key={scopeKey({ partyId, accountId, listing })}
                    >
                      <div>
                        <strong>
                          {profile} · {category || t('partyHealth.noSource')}
                        </strong>
                        <p className="party-muted">
                          {t('partyHealth.all')} {countPosts(counts)}
                          {states.map(
                            (key) =>
                              counts[key] > 0 && (
                                <span key={key}>
                                  {' '}
                                  · {t(`partyHealth.${key}`)} {counts[key]}
                                </span>
                              )
                          )}
                        </p>
                        <FileTotals media={media} />
                      </div>
                      <div className="party-row">
                        {!scope.partyId && (
                          <Button
                            aria-label={`${t('partyHealth.party')} · ${party}`}
                            data-testid="health-party"
                            disabled={busy}
                            onClick={() => change({ scope: { partyId }, label: party })}
                            size="sm"
                            variant="outline"
                          >
                            {t('partyHealth.party')}
                          </Button>
                        )}
                        <Button
                          aria-label={`${t('partyHealth.account')} · ${profile}`}
                          data-testid="health-account"
                          disabled={busy}
                          onClick={() => change({ scope: { partyId, accountId }, label: profile })}
                          size="sm"
                          variant="outline"
                        >
                          {t('partyHealth.account')}
                        </Button>
                        {listing && (
                          <Button
                            aria-label={`${t('partyHealth.source')} · ${profile} · ${category}`}
                            data-testid="health-source"
                            disabled={busy}
                            onClick={() =>
                              change({
                                scope: { partyId, accountId, listing },
                                label: `${profile} · ${category}`
                              })
                            }
                            size="sm"
                            variant="outline"
                          >
                            {t('partyHealth.source')}
                          </Button>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ul>
            </details>
          )}
          {report.total === 0 ? (
            <p className="party-muted" role="status">
              {t('partyHealth.empty')}
            </p>
          ) : (
            <div className="party-row party-between">
              <span role="status">
                {t('partyHealth.range', {
                  first: report.offset + 1,
                  last: report.offset + report.rows.length,
                  total: report.total
                })}
              </span>
              <div className="party-row">
                <Button
                  aria-disabled={busy || held || report.offset === 0}
                  onClick={() => {
                    if (!(busy || held) && report.offset > 0) {
                      showPage(report.offset - pageSize, state)
                    }
                  }}
                  size="sm"
                  variant="outline"
                >
                  <ChevronLeft aria-hidden="true" />
                  {t('partyHealth.previous')}
                </Button>
                <Button
                  aria-disabled={busy || held || lastPage}
                  onClick={() => {
                    if (!(busy || held || lastPage)) {
                      showPage(report.offset + pageSize, state)
                    }
                  }}
                  size="sm"
                  variant="outline"
                >
                  {t('partyHealth.next')}
                  <ChevronRight aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}
          <ul aria-busy={held && query.loading} inert={held}>
            {report.rows.map((row) => {
              const { partyId, accountId, listing, mappedId } = row
              const postScope = { partyId, accountId, listing, mappedId }
              const profile = [row.party, partyProfile(t, row), partyListing(t, listing)]
                .filter(Boolean)
                .join(' · ')
              const post = `${profile} · ${row.post}`
              return (
                <li className="party-health-row" key={scopeKey(postScope)}>
                  <div>
                    <small>{profile}</small>
                    <p>
                      <strong>{row.post}</strong>
                    </p>
                    <span className={row.state === 'present' ? 'party-confirmed' : undefined}>
                      {t(`partyHealth.${row.state}`)}
                    </span>
                    <span className="party-muted">
                      {' '}
                      ·{' '}
                      {row.expected === null || row.saved > row.expected
                        ? t('parties.savedFiles', { count: row.saved })
                        : t('partyHealth.saved', { saved: row.saved, expected: row.expected })}
                      {(row.expected !== null || row.missing > 0) && (
                        <> · {t('partyHealth.missingCount', { missing: row.missing })}</>
                      )}
                    </span>
                  </div>
                  {!scope.mappedId && (
                    <Button
                      aria-label={`${t('partyHealth.post')} · ${post}`}
                      data-testid="health-post"
                      disabled={busy}
                      onClick={() => change({ scope: postScope, label: post })}
                      size="sm"
                      variant="outline"
                    >
                      {t('partyHealth.post')}
                    </Button>
                  )}
                  {!scope.itemId && row.members.length > 0 && (
                    <details>
                      <summary>
                        {t('partyHealth.members')} · {row.members.length}
                      </summary>
                      <ul>
                        {row.members.map(({ itemId, name }) => (
                          <li className="party-row party-between" key={itemId}>
                            <span>{name}</span>
                            <Button
                              aria-label={`${t('partyHealth.member')} · ${name}`}
                              data-testid="health-member"
                              disabled={busy}
                              onClick={() =>
                                change({
                                  scope: { ...postScope, itemId },
                                  label: `${post} · ${name}`
                                })
                              }
                              size="sm"
                              variant="outline"
                            >
                              {t('partyHealth.member')}
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}
      {preview?.eligible === 0 && (
        <PartyDialog
          close={() => setPreview(undefined)}
          description={t('partyHealth.nothingQueued')}
          title={t('partyHealth.previewComplete')}
        >
          <strong className="party-break">{label}</strong>
          {preview.queued === 0 && preview.unavailable === 0 && (
            <p>{t('partyHealth.noRecovery')}</p>
          )}
          {(['queued', 'unavailable'] as const).map((key) =>
            preview[key] > 0 ? (
              <section key={key}>
                <h4>
                  {t(`partyHealth.${key}`)} · {preview[key]}
                </h4>
                <p>{t(`partyHealth.${key}Hint`)}</p>
              </section>
            ) : null
          )}
          <div className="party-actions">
            <Button onClick={() => setPreview(undefined)}>{t('parties.close')}</Button>
          </div>
        </PartyDialog>
      )}
      {preview && preview.eligible > 0 && (
        <PartyDialog
          close={() => {
            if (!busy) {
              setPreview(undefined)
            }
          }}
          description={t('partyHealth.warning')}
          title={t('partyHealth.preview')}
        >
          <strong className="party-break">{label}</strong>
          <dl className="party-recovery-stats">
            {(['eligible', 'retry', 'queued', 'unavailable'] as const).map((key) => (
              <div className="party-row party-between" key={key}>
                <dt>{t(`partyHealth.${key}`)}</dt>
                <dd>{key === 'retry' ? preview.failed : preview[key]}</dd>
              </div>
            ))}
          </dl>
          <div className="party-impact">
            <section>
              <h4>{t('parties.whatChanges')}</h4>
              <p>{t('partyHealth.changes')}</p>
            </section>
            <section>
              <h4>{t('parties.whatStays')}</h4>
              <p>{t('partyHealth.stays')}</p>
            </section>
          </div>
          <div className="party-actions">
            <Button disabled={busy} onClick={() => setPreview(undefined)} variant="outline">
              {t('parties.cancel')}
            </Button>
            <Button data-testid="health-apply" disabled={busy} onClick={() => void run('apply')}>
              <span role="status">
                {pending === 'apply' ? t('partyHealth.queueing') : t('partyHealth.apply')} ·{' '}
                {preview.eligible}
              </span>
            </Button>
          </div>
        </PartyDialog>
      )}
    </div>
  )
}
