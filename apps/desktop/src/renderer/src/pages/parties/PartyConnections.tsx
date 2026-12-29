import { Button } from '@vidbee/ui/components/ui/button'
import { Input } from '@vidbee/ui/components/ui/input'
import type { TFunction } from 'i18next'
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Network, UsersRound } from 'lucide-react'
import { lazy, Suspense, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  Connection,
  FriendSelection,
  SharedRecord,
  SharedView
} from '../../../../shared/PartyConnections.model'
import { partyClient } from '../../runtime/PartyClient.entry'
import { type DiscoveryProps, ReviewItem, SourceLabel } from './PartyDiscovery'
import { participantLabel } from './PartyParticipant'
import { usePartyQuery, usePartySearchField } from './PartyQueries'
import { PartyError, partySite } from './PartyUI'

const PartyNetwork = lazy(() => import('./PartyNetwork'))
const kinds = [
  'account',
  'suggestion',
  'source',
  'relationship',
  'media',
  'fact',
  'evidence'
] as const
type Kind = 'all' | Connection['kind']
const strings = (row: Connection | SharedRecord, t: TFunction) => {
  const site = row.site ? partySite(row.site) : ''
  if (
    row.relation === 'kind' &&
    (row.value === 'person' || row.value === 'organization' || row.value === 'collective')
  ) {
    return t(`parties.kind_${row.value}`)
  }
  const text =
    row.kind === 'media' && row.source === 'library'
      ? t(
          row.value === 'video'
            ? 'partyDiscovery.videoPreview'
            : row.value === 'audio'
              ? 'partyDiscovery.audioPreview'
              : 'partyDiscovery.imagePreview'
        )
      : row.kind === 'evidence'
        ? t('partyDiscovery.linkedReview')
        : row.value
  return (
    [site, participantLabel(t, row.source, row.label), text].filter(Boolean).join(' · ') ||
    t(`partyDiscovery.relations.${row.relation}`)
  )
}
const literalDate = (row: Connection | SharedRecord) => row.observed ?? row.acquired
function Direction({ row }: { row: Connection | SharedRecord }) {
  const { t } = useTranslation()
  const Icon =
    row.direction === 'in'
      ? ArrowDownLeft
      : row.direction === 'both'
        ? ArrowLeftRight
        : ArrowUpRight
  return (
    <span className="party-direction">
      <Icon aria-hidden="true" size={15} />
      <span className="sr-only">
        {t(
          row.direction === 'in'
            ? 'partyDiscovery.incoming'
            : row.direction === 'both'
              ? 'partyDiscovery.mutual'
              : 'partyDiscovery.outgoing'
        )}
      </span>
      {t(`partyDiscovery.relations.${row.relation}`)}
    </span>
  )
}

function Details({ row }: { row: Connection | SharedRecord }) {
  const { t, i18n } = useTranslation()
  const time = literalDate(row)
  return (
    <div className="party-review-observation">
      {row.url && <bdi dir="ltr">{row.url}</bdi>}
      <div className="party-row party-muted">
        {row.source && (
          <bdi>
            <SourceLabel source={row.source} />
          </bdi>
        )}
        {row.coverage && (
          <bdi>
            {row.coverage === 'observed'
              ? t('partySocial.status.observed')
              : t(`partyDiscovery.status.${row.coverage}`, { defaultValue: row.coverage })}
          </bdi>
        )}
        {time === null && row.kind !== 'fact' && t('partyDiscovery.timeUnknown')}
        {row.observed !== null &&
          t('partyDiscovery.sourceDate', {
            date: new Date(row.observed).toLocaleString(i18n.language)
          })}
        {row.acquired !== null &&
          t('partyDiscovery.acquired', {
            date: new Date(row.acquired).toLocaleString(i18n.language)
          })}
      </div>
    </div>
  )
}

function Inspection({ item, ...props }: DiscoveryProps & { item: Connection }) {
  const { t } = useTranslation()
  const { partyId, generation, revision } = props
  const candidateId = item.candidateId
  const scope = JSON.stringify([partyId, generation, item.id, candidateId])
  const account = usePartyQuery(
    scope,
    revision,
    async () => {
      if (!candidateId) {
        return
      }
      const client = await partyClient()
      const page = await client['Parties.ReviewAccounts']({
        partyId,
        candidateId,
        view: 'candidate',
        limit: 1
      })
      return page.rows[0]
    },
    Boolean(candidateId)
  )
  const media = usePartyQuery(
    scope,
    revision,
    async () => {
      const client = await partyClient()
      return client['Parties.ConnectionPreview']({ partyId, id: item.id })
    },
    item.kind === 'media' && item.choice === 'ready'
  )
  const [expanded, setExpanded] = useState(true)
  return (
    <div className="party-review-evidence">
      <Details row={item} />
      {item.kind === 'account' && !candidateId && <p>{t('partyDiscovery.localAccount')}</p>}
      {item.choice === 'verify' && <p>{t('partyDiscovery.verify')}</p>}
      <PartyError code={media.error} retry={media.retry} />
      <PartyError code={account.error} retry={account.retry} />
      {media.data && (
        <img alt={strings(item, t)} className="party-view-preview" src={media.data.preview} />
      )}
      {account.data && (
        <ul className="party-account-list">
          <ReviewItem
            {...props}
            busy={props.busy || account.loading || account.error !== undefined}
            expanded={expanded}
            inspect={() => setExpanded(!expanded)}
            picked={false}
            row={account.data}
            single
            toggle={() => undefined}
          />
        </ul>
      )}
    </div>
  )
}

interface Preview {
  token: string
  view: SharedView
  omitted: readonly string[]
  revision: number
}
function RecipientPreview({
  preview,
  remove,
  save,
  busy,
  active
}: {
  preview: Preview
  remove: () => void
  save: () => void
  busy: boolean
  active: boolean
}) {
  const { t } = useTranslation()
  const { view, omitted } = preview
  return (
    <section aria-label={t('partyDiscovery.preview')} className="party-recipient-preview">
      <strong>{t('partyDiscovery.preview')}</strong>
      <p>{t('partyDiscovery.exact')}</p>
      <ol className="party-account-list">
        {view.records.map((row) => {
          const peer = view.records.find((other) => other.id === row.related)
          return (
            <li key={row.id}>
              <Direction row={row} />
              <strong className="block">
                <bdi>{strings(row, t)}</bdi>
                {peer && (
                  <>
                    {' '}
                    · <bdi>{peer.site === row.site ? peer.value : strings(peer, t)}</bdi>
                  </>
                )}
              </strong>
              <Details row={row} />
              {row.preview && (
                <img alt={strings(row, t)} className="party-view-preview" src={row.preview} />
              )}
            </li>
          )
        })}
      </ol>
      <details>
        <summary>{t('partyDiscovery.viewId')}</summary>
        <pre dir="ltr">
          {JSON.stringify(
            view,
            (key, value) => (key === 'preview' && value ? 'image/jpeg' : value),
            2
          )}
        </pre>
      </details>
      {omitted.length > 0 ? (
        <>
          <p role="alert">
            {t('partyDiscovery.omitted')} · {omitted.length}
          </p>
          <Button disabled={busy} onClick={remove} variant="outline">
            {t('partyDiscovery.removeUnavailable')}
          </Button>
        </>
      ) : (
        <Button disabled={busy} onClick={save}>
          {t(active ? 'partyDiscovery.update' : 'partyDiscovery.save')}
        </Button>
      )}
    </section>
  )
}

export function PartyConnections({ name, ...props }: DiscoveryProps & { name: string }) {
  const { partyId, busy, generation, revision, onChanged, run } = props
  const { t, i18n } = useTranslation()
  const filterId = useId()
  const friendId = useId()
  const [kind, setKind] = useState<Kind>('all')
  const [typed, setTyped] = useState('')
  const { search, onKeyDown } = usePartySearchField(typed.trim())
  const [selected, inspect] = useState<string>()
  const [sharing, showSharing] = useState(false)
  const [target, choose] = useState<FriendSelection>()
  const [recipient, setRecipient] = useState('')
  const [chosen, setChosen] = useState<readonly string[]>([])
  const [preview, setPreview] = useState<Preview>()
  const [stopping, stop] = useState(false)
  const [notice, setNotice] = useState<'copied' | 'stopConfirmed'>()
  const [pagination, seek] = useState<{ key: string; pages: string[] }>({ key: '', pages: [] })
  // Cursors expire on revision changes. Keep the graph visible while the first page refreshes.
  const scope = JSON.stringify([partyId, generation, kind, search])
  const filter = JSON.stringify([scope, revision])
  const pages = pagination.key === filter ? pagination.pages : []
  const cursor = pages.at(-1)
  const query = usePartyQuery(
    scope,
    revision < 0 ? revision : JSON.stringify([revision, cursor]),
    async () => {
      const client = await partyClient()
      return client['Parties.Connections']({
        partyId,
        limit: 18,
        ...(kind === 'all' ? {} : { kind }),
        ...(search ? { search } : {}),
        ...(cursor ? { cursor } : {})
      })
    }
  )
  const friends = usePartyQuery(
    JSON.stringify([partyId, generation]),
    revision,
    async () => {
      const client = await partyClient()
      return client['Parties.FriendSelections']({ partyId })
    },
    sharing
  )
  const outdated = query.loading || query.error !== undefined
  const rows = query.data?.rows
  const points = useMemo(
    () =>
      (rows ?? []).map((row) => ({
        id: row.id,
        kind: row.kind,
        direction: row.direction,
        label: row.peerLabel
          ? [partySite(row.site), row.peerLabel, t(`partyDiscovery.relations.${row.relation}`)]
              .filter(Boolean)
              .join(' · ')
          : row.relation === 'name' || row.relation === 'kind'
            ? t(`partyDiscovery.relations.${row.relation}`)
            : strings(row, t)
      })),
    [rows, t]
  )
  const saved = friends.data?.find((friend) => friend.id === target?.id)
  const stale = Boolean(target && !friends.loading && saved?.version !== target.version)
  const fresh = preview?.revision === revision && !stale ? preview : undefined
  const edited =
    target &&
    (target.name !== recipient ||
      target.records.length !== chosen.length ||
      chosen.some((id) => !target.records.includes(id)))
  const change = (ids: readonly string[]) => {
    setChosen(ids)
    setPreview(undefined)
    setNotice(undefined)
    stop(false)
  }
  const toggle = (id: string) =>
    change(chosen.includes(id) ? chosen.filter((entry) => entry !== id) : [...chosen, id])
  const load = (friend?: FriendSelection) => {
    choose(friend)
    setRecipient(friend?.name ?? '')
    change(friend?.records ?? [])
    inspect(undefined)
  }
  const present = () =>
    void run(async () => {
      const client = await partyClient()
      const data = await client['Parties.PreviewFriend']({
        partyId,
        name: recipient.trim(),
        records: chosen,
        ...(target ? { id: target.id, version: target.version } : {})
      })
      setPreview({ ...data, revision })
    })
  const publish = () =>
    void run(async () => {
      if (!fresh || fresh.omitted.length > 0) {
        return
      }
      const client = await partyClient()
      load(await client['Parties.PublishFriend']({ partyId, token: fresh.token }))
      friends.retry()
      onChanged()
    })
  const connection = (action: 'stop' | 'connect') =>
    void run(async () => {
      if (!target) {
        return
      }
      const client = await partyClient()
      const input = { partyId, id: target.id, version: target.version }
      if (action === 'stop') {
        await client['Parties.StopFriend'](input)
        load()
        setNotice('stopConfirmed')
      } else {
        load(await client['Parties.ConnectFriend'](input))
        setNotice('copied')
      }
      friends.retry()
      onChanged()
    })
  const focus = (id: string) => {
    inspect(id)
    document.getElementById(`${filterId}-${id}`)?.focus({ preventScroll: false })
  }
  const move = (next: string[]) => {
    inspect(undefined)
    seek({ key: filter, pages: next })
  }
  const next = query.data?.next
  return (
    <section aria-label={t('partyDiscovery.graph')} className="party-connections">
      <div className="party-row party-between">
        <div className="party-row">
          <Button
            aria-pressed={!sharing}
            disabled={busy}
            onClick={() => showSharing(false)}
            size="sm"
            variant={sharing ? 'ghost' : 'secondary'}
          >
            <Network aria-hidden="true" size={16} />
            {t('partyDiscovery.graph')}
          </Button>
          <Button
            aria-pressed={sharing}
            disabled={busy}
            onClick={() => showSharing(true)}
            size="sm"
            variant={sharing ? 'secondary' : 'ghost'}
          >
            <UsersRound aria-hidden="true" size={16} />
            {t('partyDiscovery.share')}
          </Button>
        </div>
        <small className="party-muted tabular-nums">
          {query.data?.total ?? 0} · {t('partyDiscovery.all')}
        </small>
      </div>
      {sharing ? (
        <div className="party-review-inputs">
          <PartyError code={friends.error} retry={friends.retry} />
          <fieldset className="party-row">
            <legend className="sr-only">{t('partyDiscovery.savedChoices')}</legend>
            <Button
              aria-pressed={!target}
              disabled={busy}
              onClick={() => load()}
              size="sm"
              variant={target ? 'ghost' : 'secondary'}
            >
              {t('partyDiscovery.newFriend')}
            </Button>
            {friends.data?.map((friend) => (
              <Button
                aria-pressed={target?.id === friend.id}
                disabled={busy}
                key={friend.id}
                onClick={() => load(friend)}
                size="sm"
                variant={target?.id === friend.id ? 'secondary' : 'ghost'}
              >
                <bdi>{friend.name}</bdi> ·{' '}
                {t(friend.live ? 'partyDiscovery.connected' : 'partyDiscovery.offlineView')}
              </Button>
            ))}
          </fieldset>
          {stale && <p role="alert">{t('parties.error_stalePreview')}</p>}
          <label htmlFor={friendId}>{t('partyDiscovery.friendName')}</label>
          <Input
            disabled={busy}
            id={friendId}
            maxLength={80}
            onChange={(event) => {
              setRecipient(event.target.value)
              setPreview(undefined)
              setNotice(undefined)
            }}
            value={recipient}
          />
          <p>{t('partyDiscovery.shareHelp')}</p>
          <p className="party-muted">{t('partyDiscovery.limits')}</p>
          <div className="party-row">
            <Button
              disabled={
                busy || outdated || friends.loading || stale || !recipient.trim() || !chosen.length
              }
              onClick={present}
            >
              {t('partyDiscovery.preview')} · {chosen.length}
            </Button>
            <Button
              disabled={busy || !chosen.length}
              onClick={() => change([])}
              size="sm"
              variant="ghost"
            >
              {t('partyDiscovery.clearSelection')}
            </Button>
          </div>
          {fresh && (
            <RecipientPreview
              active={Boolean(target?.live)}
              busy={busy}
              preview={fresh}
              remove={() => change(chosen.filter((id) => !fresh.omitted.includes(id)))}
              save={publish}
            />
          )}
          {target && (
            <>
              <div className="party-row">
                <Button
                  disabled={busy || edited || stale || friends.loading}
                  onClick={() => connection('connect')}
                  size="sm"
                  variant="outline"
                >
                  {t(target.live ? 'partyDiscovery.replaceLive' : 'partyDiscovery.startLive')}
                </Button>
                <Button
                  disabled={busy || stale || friends.loading}
                  onClick={() => stop(true)}
                  size="sm"
                  variant="ghost"
                >
                  {t('partyDiscovery.stopLive')}
                </Button>
              </div>
              {stopping && !stale && (
                <div className="party-row">
                  <strong>{t('partyDiscovery.confirmStop')}</strong>
                  <Button
                    disabled={busy || friends.loading}
                    onClick={() => connection('stop')}
                    size="sm"
                    variant="destructive"
                  >
                    {t('partyDiscovery.stopLive')}
                  </Button>
                  <Button disabled={busy} onClick={() => stop(false)} size="sm" variant="outline">
                    {t('parties.cancel')}
                  </Button>
                </div>
              )}
              <p className="party-muted">{t('partyDiscovery.copyHelp')}</p>
            </>
          )}
          {notice && <strong role="status">{t(`partyDiscovery.${notice}`)}</strong>}
          <p className="party-muted">{t('partyDiscovery.liveHelp')}</p>
        </div>
      ) : (
        <p className="party-muted">{t('partyDiscovery.graphHelp')}</p>
      )}
      <div className="party-connection-filters">
        <Input
          aria-label={t('partyDiscovery.graphFilter')}
          id={filterId}
          maxLength={160}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={t('partyDiscovery.graphFilter')}
          type="search"
          value={typed}
        />
        <select
          aria-label={t('partyDiscovery.chooseRecords')}
          className="party-connection-filter"
          onChange={(event) => {
            const value = event.target.value
            setKind(kinds.find((item) => item === value) ?? 'all')
            inspect(undefined)
          }}
          value={kind}
        >
          <option value="all">{t('partyDiscovery.all')}</option>
          {kinds.map((item) => (
            <option key={item} value={item}>
              {t(`partyDiscovery.kinds.${item}`)}
            </option>
          ))}
        </select>
      </div>
      <PartyError
        code={query.error}
        retry={() => {
          move([])
          query.retry()
        }}
      />
      {rows?.length === 0 && <p>{t('partyDiscovery.empty')}</p>}
      {!sharing && points.length > 0 && (
        <Suspense fallback={null}>
          <PartyNetwork name={name} onInspect={focus} points={points} selected={selected} />
        </Suspense>
      )}
      <ul aria-busy={query.loading} className="party-account-list party-connection-list">
        {rows?.map((row) => {
          const active = row.id === selected
          const checked = chosen.includes(row.id)
          const mediaCount = chosen.filter((id) => id.startsWith('media/')).length
          const blocked =
            busy ||
            outdated ||
            (!checked && (chosen.length >= 50 || (row.kind === 'media' && mediaCount >= 3)))
          const label = strings(row, t)
          const peer = row.related
          return (
            <li data-active={active} key={row.id}>
              <div className="party-connection-heading">
                {sharing && row.choice === 'ready' && (
                  <input
                    aria-label={`${label} ${row.peerLabel}`}
                    checked={checked}
                    disabled={blocked}
                    onChange={() => toggle(row.id)}
                    type="checkbox"
                  />
                )}
                <button
                  aria-expanded={active}
                  className="party-connection-open"
                  id={`${filterId}-${row.id}`}
                  onClick={() => inspect(active ? undefined : row.id)}
                  type="button"
                >
                  <span>
                    <Direction row={row} />
                    <strong className="block">
                      <bdi>{label}</bdi>
                      {row.peerLabel && (
                        <>
                          {' '}
                          · <bdi>{row.peerLabel}</bdi>
                        </>
                      )}
                    </strong>
                  </span>
                  <span className="party-muted">
                    {t(`partyDiscovery.kinds.${row.kind}`)}
                    {literalDate(row) !== null && (
                      <small className="block">
                        {new Date(literalDate(row) ?? 0).toLocaleString(i18n.language)}
                      </small>
                    )}
                    {row.candidateId && (
                      <small className="block">
                        {t(
                          row.kind === 'account'
                            ? 'partyDiscovery.whyLinked'
                            : 'partyDiscovery.showEvidence'
                        )}
                      </small>
                    )}
                  </span>
                </button>
              </div>
              {sharing && row.choice !== 'ready' && (
                <small>
                  {t(
                    row.choice === 'verify'
                      ? 'partyDiscovery.verify'
                      : 'partyDiscovery.privateRecord'
                  )}
                </small>
              )}
              {sharing && checked && peer && !chosen.includes(peer) && (
                <Button
                  disabled={busy || outdated || chosen.length >= 50}
                  onClick={() => toggle(peer)}
                  size="sm"
                  variant="outline"
                >
                  {t('partyDiscovery.requires', {
                    record: [partySite(row.site), row.peerLabel].filter(Boolean).join(' · ')
                  })}
                </Button>
              )}
              {active && <Inspection {...props} busy={busy || outdated} item={row} />}
            </li>
          )
        })}
      </ul>
      {(pages.length > 0 || next) && (
        <div className="party-row party-between">
          <Button
            disabled={outdated || !pages.length}
            onClick={() => move(pages.slice(0, -1))}
            size="sm"
            variant="outline"
          >
            {t('parties.previous')}
          </Button>
          <span>{pages.length + 1}</span>
          <Button
            disabled={outdated || !next}
            onClick={() => next && move([...pages, next])}
            size="sm"
            variant="outline"
          >
            {t('parties.next')}
          </Button>
        </div>
      )}
    </section>
  )
}
