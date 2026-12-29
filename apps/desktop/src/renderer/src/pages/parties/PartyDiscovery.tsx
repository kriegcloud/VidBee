import { Button } from '@vidbee/ui/components/ui/button'
import { Input } from '@vidbee/ui/components/ui/input'
import { Textarea } from '@vidbee/ui/components/ui/textarea'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Request } from '../../../../shared/Parties.model'
import type { DiscoveryRun, ReviewRow } from '../../../../shared/PartyDiscovery.model'
import { partyClient } from '../../runtime/PartyClient.entry'
import { partyAccountBatchLimit } from './PartyAccounts.model'
import { isAcquisition, PartyAcquisition, PartyJobProgress } from './PartyAcquisition'
import { PartyParticipant, participantLabel } from './PartyParticipant'
import { usePartyPages, usePartySearchField } from './PartyQueries'
import { PartyError, PartyPageFooter, partySite } from './PartyUI'

export interface DiscoveryProps {
  partyId: string
  revision: number
  generation: number
  busy: boolean
  run: (work: () => Promise<void>) => Promise<boolean>
  onChanged: (revision?: number) => void
  onPreview: (input: Request<'PreviewReview'>) => void
}

type View = 'queue' | 'history' | 'sources' | 'run'
type Selection = NonNullable<ReviewRow['candidate']>
const onList = (ids: string[], id: string) =>
  ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]
// A decision, new identity or evidence change invalidates the old checkbox.
const choice = (row: ReviewRow) => JSON.stringify([row.id, row.runId, row.candidate?.version])
const pending = (row: ReviewRow) => row.state === 'pending' || row.state === 'deferred'
const eligible = (row: ReviewRow) =>
  pending(row) &&
  row.problem === 'eligible' &&
  row.contradictions === 0 &&
  row.candidate?.evidenceId === row.id

export function SourceLabel({ source }: { source: string }) {
  const { t } = useTranslation()
  const names: Record<string, string> = {
    owner: t('parties.localIndex'),
    library: t('parties.library'),
    social: t('partySocial.open'),
    saved: t('instagramResume.savedProfiles'),
    paste: t('partyDiscovery.pasted'),
    contact: t('partyDiscovery.contact'),
    instagram: 'Instagram',
    github: 'GitHub',
    discord: 'Discord',
    maigret: 'Maigret',
    socid: 'socid-extractor',
    profile: t('partyDiscovery.page')
  }
  return <>{Object.hasOwn(names, source) ? names[source] : partySite(source)}</>
}

function Observation({ row }: { row: ReviewRow }) {
  const { t, i18n } = useTranslation()
  return (
    <div className="party-review-observation">
      <div className="party-row">
        <strong>
          <SourceLabel source={row.source} />
        </strong>
        <span className="party-muted">
          {row.parser} · {row.member && <bdi>{row.member} · </bdi>}
          {new Date(row.acquired).toLocaleString(i18n.language)}
        </span>
      </div>
      <bdi>{row.original}</bdi>
      {row.url && row.url !== row.original && <bdi dir="ltr">{row.url}</bdi>}
      {row.label && (
        <span>
          <bdi>{participantLabel(t, row.source, row.label)}</bdi> · <bdi>{row.value}</bdi>
        </span>
      )}
      {row.observed !== null && (
        <span>
          {t('partyDiscovery.observed')} · {new Date(row.observed).toLocaleString(i18n.language)}
        </span>
      )}
      {row.native && (
        <bdi dir="ltr">
          {row.namespace} · {row.native}
        </bdi>
      )}
      {row.native && row.previousNative && row.previousNative !== row.native && (
        <strong>
          {t('partyDiscovery.changedId', { before: row.previousNative, after: row.native })}
        </strong>
      )}
      {row.verified !== null && (
        <span>{t(row.verified ? 'partyDiscovery.verified' : 'partyDiscovery.unverified')}</span>
      )}
      {row.visible !== null && (
        <span>{t(row.visible ? 'partyDiscovery.visible' : 'partyDiscovery.private')}</span>
      )}
      {row.twoWay && <span>{t('partyDiscovery.twoWay')}</span>}
      {row.revoked && <strong>{t('partyDiscovery.revoked')}</strong>}
      {row.withdrawn && <strong>{t('partyDiscovery.removed')}</strong>}
    </div>
  )
}

function EvidencePanel({
  partyId,
  revision,
  generation,
  candidate
}: Pick<DiscoveryProps, 'partyId' | 'revision' | 'generation'> & { candidate: Selection }) {
  const { t, i18n } = useTranslation()
  const scope = JSON.stringify([partyId, generation, candidate.id, candidate.version])
  const evidence = usePartyPages(scope, revision, async (cursor) => {
    const client = await partyClient()
    return client['Parties.ReviewAccounts']({
      partyId,
      view: 'evidence',
      candidateId: candidate.id,
      limit: 8,
      ...(cursor ? { cursor } : {})
    })
  })
  const decisions = usePartyPages(scope, revision, async (cursor) => {
    const client = await partyClient()
    return client['Parties.ReviewHistory']({
      partyId,
      candidateId: candidate.id,
      limit: 8,
      ...(cursor ? { cursor } : {})
    })
  })
  return (
    <div className="party-review-evidence">
      <PartyError code={decisions.error} retry={decisions.retry} />
      {decisions.data?.rows.map((item) => (
        <div className="party-row" key={item.id}>
          <strong>{t(`partyDiscovery.${item.state}`)}</strong>
          <span>{new Date(item.decided).toLocaleString(i18n.language)}</span>
          <bdi>{item.native ?? t('partyDiscovery.unknownId')}</bdi>
          <small>
            {item.reason === 'identityWithdrawn'
              ? t('partyDiscovery.removed')
              : item.actor === -1
                ? 'MCP'
                : item.actor === 0
                  ? t('partyDiscovery.ownershipChanged')
                  : t('partyDiscovery.desktop')}{' '}
            · {item.reason === 'identityChanged' && t('partyDiscovery.identityChanged')} v
            {item.version}
          </small>
        </div>
      ))}
      <PartyPageFooter {...decisions} page={decisions.data} />
      <PartyError code={evidence.error} retry={evidence.retry} />
      {evidence.data?.rows.map((row) => (
        <Observation key={row.id} row={row} />
      ))}
      <PartyPageFooter {...evidence} page={evidence.data} />
    </div>
  )
}

function ProfileInputs({
  partyId,
  revision,
  busy,
  generation,
  run,
  onRun
}: DiscoveryProps & { onRun: (run: DiscoveryRun) => void }) {
  const { t } = useTranslation()
  const pasteId = useId()
  const searchId = useId()
  const [paste, setPaste] = useState('')
  const [search, setSearch] = useState('')
  const [ids, setIds] = useState<string[]>([])
  const { search: term, onKeyDown } = usePartySearchField(search.trim())
  const saved = usePartyPages(
    JSON.stringify([partyId, generation, term]),
    revision,
    async (cursor) => {
      const client = await partyClient()
      return client['Parties.Profiles']({ search: term, limit: 25, ...(cursor ? { cursor } : {}) })
    }
  )
  const rows =
    saved.data?.rows.filter((row) => row.standing === 'live' && row.state === 'unclaimed') ?? []
  const urls = paste.split(/\s+/u).filter(Boolean)
  const total = ids.length + urls.length
  const valid = total <= partyAccountBatchLimit && urls.every((url) => url.length <= 2048)
  const request = useRef<{ key: string; id: string } | undefined>(undefined)
  const start = () =>
    void run(async () => {
      const key = JSON.stringify([urls, ids])
      if (request.current?.key !== key) {
        request.current = { key, id: crypto.randomUUID() }
      }
      const client = await partyClient()
      const result = await client['Parties.DiscoverAccounts']({
        partyId,
        requestId: request.current.id,
        urls,
        accountIds: ids
      })
      onRun(result)
    })
  return (
    <div className="party-review-inputs">
      <label className="font-medium" htmlFor={pasteId}>
        {t('partyDiscovery.paste')}
      </label>
      <Textarea
        aria-describedby={`${pasteId}-help`}
        dir="ltr"
        disabled={busy}
        id={pasteId}
        onChange={(event) => setPaste(event.target.value)}
        rows={3}
        value={paste}
      />
      <p className="party-muted" id={`${pasteId}-help`}>
        {t('partyDiscovery.pasteHelp')}
      </p>
      <details>
        <summary>
          {t('partyAccounts.savedProfiles')} · {ids.length}
        </summary>
        <label htmlFor={searchId}>{t('partyAccounts.search')}</label>
        <Input
          disabled={busy}
          id={searchId}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={onKeyDown}
          value={search}
        />
        <PartyError code={saved.error} retry={saved.retry} />
        {rows.length === 0 && !saved.loading && !saved.data?.next && (
          <p className="party-muted">{t('partyAccounts.noSaved')}</p>
        )}
        <ul className="party-account-list">
          {rows.map((profile) => {
            const id = profile.accountId
            return (
              id && (
                <li key={id}>
                  <label className="party-account-choice">
                    <input
                      checked={ids.includes(id)}
                      disabled={busy}
                      onChange={() => setIds((previous) => onList(previous, id))}
                      type="checkbox"
                    />
                    <span>
                      <bdi>
                        {partySite(profile.site)} · {profile.account}
                      </bdi>
                      <small className="block">
                        {t('parties.savedFiles', { count: profile.files })} · {t('parties.mapped')}{' '}
                        · {profile.posts}
                      </small>
                    </span>
                  </label>
                </li>
              )
            )
          })}
        </ul>
        <PartyPageFooter {...saved} page={saved.data} />
      </details>
      {!valid && <p role="alert">{t('partyAccounts.invalidDraft')}</p>}
      <div className="party-actions">
        <Button disabled={busy || !valid || total === 0} onClick={start}>
          {t('partyDiscovery.start')} · {total}
        </Button>
      </div>
    </div>
  )
}

export function ReviewItem({
  single = false,
  row,
  picked,
  toggle,
  inspect,
  expanded,
  ...props
}: DiscoveryProps & {
  row: ReviewRow
  single?: boolean
  picked: boolean
  toggle: () => void
  inspect: () => void
  expanded: boolean
}) {
  const { t, i18n } = useTranslation()
  const { partyId, busy, onPreview, run, onChanged } = props
  const { candidate, problem } = row
  const checkId = useId()
  const active =
    candidate && candidate.evidenceId === row.id && !row.withdrawn && problem !== 'duplicate'
  const decide = (action: Request<'DecideAccount'>['action']) => {
    if (!candidate) {
      return
    }
    void run(async () => {
      const client = await partyClient()
      const result = await client['Parties.DecideAccount']({
        partyId,
        candidate,
        action,
        requestId: crypto.randomUUID()
      })
      onChanged(result.revision)
    })
  }
  const preview = (action: Request<'PreviewReview'>['action']) => {
    if (candidate) {
      onPreview({ partyId, action, selection: [candidate] })
    }
  }
  const issue = {
    invalid: t('partyAccounts.invalid'),
    duplicate: t('partyDiscovery.repeat', { position: row.duplicateOf }),
    ambiguous: t('partyAccounts.ambiguous'),
    owned: t('partyAccounts.heldBy', { name: row.ownerName }),
    linked: t('partyAccounts.claimed'),
    eligible: t('partyAccounts.unclaimed'),
    former: t('partyDiscovery.former'),
    split: t('partyDiscovery.split'),
    changed: t('partyDiscovery.ownershipChanged'),
    conflict: t('partyDiscovery.conflict'),
    removed: t('partyDiscovery.removed'),
    record: ''
  }[problem]
  if (problem === 'record') {
    return (
      <li>
        <Observation row={row} />
      </li>
    )
  }
  const label = row.account
    ? t('partyAccounts.accountLabel', { account: row.account, site: partySite(row.site) })
    : row.original
  return (
    <li className="party-review-item" data-selected={picked}>
      <div className="party-review-heading">
        <div className="party-review-title">
          {eligible(row) && !single && (
            <input
              checked={picked}
              disabled={busy}
              id={checkId}
              onChange={toggle}
              type="checkbox"
            />
          )}
          <span>
            <small className="tabular-nums">
              {row.position} · <SourceLabel source={row.source} /> ·{' '}
              {new Date(row.acquired).toLocaleString(i18n.language)}
            </small>
            <strong className="block">
              {eligible(row) && !single ? (
                <label htmlFor={checkId}>
                  <bdi>{label}</bdi>
                </label>
              ) : (
                <bdi>{label}</bdi>
              )}
            </strong>
          </span>
        </div>
        {candidate && (
          <span className="party-review-state">{t(`partyDiscovery.${row.state}`)}</span>
        )}
      </div>
      {row.url && row.account && (
        <bdi className="party-muted" dir="ltr">
          {row.url}
        </bdi>
      )}
      <p>{issue}</p>
      {row.contradictions > 0 && (
        <strong>{t('partyDiscovery.contrary', { sources: row.contradictions })}</strong>
      )}
      {row.native && row.previousNative && row.previousNative !== row.native && (
        <p>{t('partyDiscovery.changedId', { before: row.previousNative, after: row.native })}</p>
      )}
      {candidate && (
        <>
          <small>
            {t('parties.savedFiles', { count: row.files })} · {t('parties.mapped')} · {row.posts} ·{' '}
            {row.native ? (
              <bdi>
                {row.namespace} · {row.native}
              </bdi>
            ) : (
              t('partyDiscovery.unknownId')
            )}
          </small>
          <div className="party-row">
            <Button aria-expanded={expanded} onClick={inspect} size="sm" variant="outline">
              {t('partyDiscovery.why')}
            </Button>
            {active && pending(row) && (
              <>
                {single && eligible(row) && (
                  <Button
                    disabled={busy}
                    onClick={() => preview('accept')}
                    size="sm"
                    variant="outline"
                  >
                    {t('partyDiscovery.reviewOne')}
                  </Button>
                )}
                {problem === 'former' && (
                  <>
                    <Button
                      disabled={busy}
                      onClick={() => preview('restore')}
                      size="sm"
                      variant="outline"
                    >
                      {t('partyAccounts.restore')}
                    </Button>
                    <Button
                      disabled={busy}
                      onClick={() => preview('separate')}
                      size="sm"
                      variant="outline"
                    >
                      {t('partyDiscovery.separate')}
                    </Button>
                  </>
                )}
                {(problem === 'split' || (problem === 'eligible' && row.contradictions > 0)) && (
                  <Button
                    disabled={busy}
                    onClick={() => preview('accept')}
                    size="sm"
                    variant="outline"
                  >
                    {t('partyAccounts.previewLink')}
                  </Button>
                )}
                {row.state === 'pending' && (
                  <Button disabled={busy} onClick={() => decide('defer')} size="sm" variant="ghost">
                    {t('partyDiscovery.defer')}
                  </Button>
                )}
                <Button disabled={busy} onClick={() => decide('reject')} size="sm" variant="ghost">
                  {t('partyDiscovery.reject')}
                </Button>
              </>
            )}
            {active && (row.state === 'rejected' || row.state === 'withdrawn') && (
              <Button disabled={busy} onClick={() => decide('reopen')} size="sm" variant="outline">
                {t('partyDiscovery.reopen')}
              </Button>
            )}
            {candidate.evidenceId === row.id &&
              row.state === 'accepted' &&
              row.owner === partyId && (
                <Button
                  disabled={busy}
                  onClick={() => preview('unlink')}
                  size="sm"
                  variant="outline"
                >
                  {t('partyAccountActions.remove')}
                </Button>
              )}
          </div>
          {expanded && (
            <>
              <p>
                {t('partyDiscovery.support', {
                  score: row.score,
                  origins: row.origins,
                  neighbors: row.neighbors
                })}
              </p>
              <p className="party-muted">{t('partyDiscovery.rankHelp')}</p>
              <EvidencePanel {...props} candidate={candidate} />
            </>
          )}
        </>
      )}
    </li>
  )
}

export function PartyDiscovery(props: DiscoveryProps) {
  const { t, i18n } = useTranslation()
  const { partyId, revision, generation, run, busy, onChanged, onPreview } = props
  const [view, setView] = useState<View>('queue')
  const [adding, setAdding] = useState(false)
  const [job, setJob] = useState<DiscoveryRun>()
  const runId = job?.id
  const [picked, setPicked] = useState<string[]>([])
  const [expanded, setExpanded] = useState<string>()
  const [removing, setRemoving] = useState<string>()
  const scope = JSON.stringify([partyId, generation, view, runId])
  const sources = usePartyPages(
    scope,
    revision,
    async (cursor) => {
      const client = await partyClient()
      return client['Parties.DiscoveryRuns']({ partyId, limit: 20, ...(cursor ? { cursor } : {}) })
    },
    view === 'sources'
  )
  const review = usePartyPages(
    scope,
    revision,
    async (cursor) => {
      const client = await partyClient()
      return client['Parties.ReviewAccounts']({
        partyId,
        view: view === 'sources' ? 'queue' : view,
        ...(view === 'run' && runId ? { runId } : {}),
        limit: 50,
        ...(cursor ? { cursor } : {})
      })
    },
    view !== 'sources'
  )
  const rows = [...(review.data?.rows ?? [])]
  const selection = rows.flatMap((row) =>
    eligible(row) && picked.includes(choice(row)) && row.candidate ? [row.candidate] : []
  )
  const navigate = (target: View, source?: DiscoveryRun) => {
    setView(target)
    setJob(source)
    setAdding(false)
    setPicked([])
    setExpanded(undefined)
    setRemoving(undefined)
  }
  const onRun = (result: DiscoveryRun) => {
    navigate('run', result)
    onChanged(result.revision)
  }
  const withdraw = (id: string) =>
    void run(async () => {
      const client = await partyClient()
      const result = await client['Parties.WithdrawDiscovery']({ partyId, runId: id })
      setRemoving(undefined)
      onChanged(result.revision)
    })
  return (
    <section aria-label={t('partyDiscovery.title')} className="party-discovery">
      <div className="party-row">
        <Button
          aria-expanded={adding}
          disabled={busy}
          onClick={() => setAdding(!adding)}
          variant={adding ? 'outline' : 'default'}
        >
          {adding ? t('parties.cancel') : t('partyDiscovery.add')}
        </Button>
        <p className="party-muted">{t('partyDiscovery.offline')}</p>
      </div>
      {adding && (
        <>
          <ProfileInputs {...props} onRun={onRun} />
          <PartyParticipant {...props} onRun={onRun} />
          <PartyAcquisition {...props} onRun={onRun} />
        </>
      )}
      <div className="party-row party-review-toolbar">
        {(['queue', 'history', 'sources'] as const).map((tab) => (
          <Button
            aria-pressed={view === tab}
            disabled={busy}
            key={tab}
            onClick={() => navigate(tab)}
            size="sm"
            variant={view === tab ? 'secondary' : 'ghost'}
          >
            {t(`partyDiscovery.${tab}`)}
          </Button>
        ))}
        {view === 'run' && (
          <strong>
            {t('partyDiscovery.batch')} · {review.data?.total ?? 0}
          </strong>
        )}
      </div>
      {view === 'run' && job && isAcquisition(job.source) && (
        <PartyJobProgress {...props} job={job} key={job.id} />
      )}
      {view === 'sources' ? (
        <>
          <PartyError code={sources.error} retry={sources.retry} />
          {sources.data?.total === 0 && <p className="party-muted">{t('partyDiscovery.empty')}</p>}
          <ul className="party-account-list">
            {sources.data?.rows.map((source) => (
              <li className="party-review-item" key={source.id}>
                <strong>
                  <SourceLabel source={source.source} /> ·{' '}
                  {new Date(source.started).toLocaleString(i18n.language)}
                </strong>
                <small>
                  {source.parser} · {source.count} · {t(`partyDiscovery.status.${source.status}`)}{' '}
                  {source.withdrawn !== null && t('partyDiscovery.removed')}
                </small>
                {source.detail && <bdi>{source.detail}</bdi>}
                <div className="party-row">
                  <Button
                    disabled={busy}
                    onClick={() => navigate('run', source)}
                    size="sm"
                    variant="outline"
                  >
                    {t('partyDiscovery.batch')}
                  </Button>
                  {source.withdrawn === null && source.finished !== null && (
                    <Button
                      disabled={busy}
                      onClick={() => setRemoving(source.id)}
                      size="sm"
                      variant="ghost"
                    >
                      {t('partyDiscovery.withdraw')}
                    </Button>
                  )}
                </div>
                {removing === source.id && (
                  <div className="party-row">
                    <p>{t('partyDiscovery.withdrawHint')}</p>
                    <Button
                      disabled={busy}
                      onClick={() => withdraw(source.id)}
                      size="sm"
                      variant="destructive"
                    >
                      {t('partyDiscovery.withdraw')}
                    </Button>
                    <Button
                      disabled={busy}
                      onClick={() => setRemoving(undefined)}
                      size="sm"
                      variant="outline"
                    >
                      {t('parties.cancel')}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <PartyPageFooter {...sources} page={sources.data} />
        </>
      ) : (
        <>
          <PartyError code={review.error} retry={review.retry} />
          {review.data?.total === 0 && <p className="party-muted">{t('partyDiscovery.empty')}</p>}
          {rows.some(eligible) && (
            <div className="party-row party-review-selection">
              <Button
                disabled={
                  busy ||
                  review.loading ||
                  !selection.length ||
                  selection.length > partyAccountBatchLimit
                }
                onClick={() => onPreview({ partyId, selection, action: 'accept' })}
              >
                {t('partyAccounts.previewLink')} · {selection.length}
              </Button>
              {selection.length > partyAccountBatchLimit && (
                <span role="alert">
                  {t('partyAccounts.selectionLimit', { limit: partyAccountBatchLimit })}
                </span>
              )}
            </div>
          )}
          <ul className="party-account-list">
            {rows.map((row) => (
              <ReviewItem
                {...props}
                busy={busy || review.loading}
                expanded={expanded === row.id}
                inspect={() => setExpanded(expanded === row.id ? undefined : row.id)}
                key={row.id}
                picked={picked.includes(choice(row))}
                row={row}
                toggle={() => setPicked((previous) => onList(previous, choice(row)))}
              />
            ))}
          </ul>
          <PartyPageFooter {...review} page={review.data} />
        </>
      )}
    </section>
  )
}
