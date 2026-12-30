import { Plus, Search } from 'lucide-react'
import { type ReactNode, useCallback, useDeferredValue, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PartyLabel } from '../../../../shared/Parties.model'
import { PartyFailure } from '../../../../shared/Parties.model'
import { ZoomPanImage } from '../../components/media/ZoomPanImage'
import { TranscriptVideoJsPlayer } from '../../components/transcript/TranscriptVideoJsPlayer'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { formatClock } from '../../lib/format-clock'
import { partyClient } from '../../runtime/PartyClient.entry'
import { CreateParty } from './CreateParty'
import type { Face, FaceMethods } from './PartyFaces.model'
import { supportsFaces } from './PartyFaces.model'
import { PartyDialog } from './PartyMaintenance'
import { usePartyPages, usePartyQuery } from './PartyQueries'
import { EmptyPartyView, OriginLabel, PartyCover, PartyError, PartyPageFooter } from './PartyUI'

export const faceClient = async (): Promise<FaceMethods> => {
  const client = await partyClient()
  if (!supportsFaces(client)) {
    throw PartyFailure.make({ code: 'unavailable' })
  }
  return client
}

/** Choose one existing person for the selected faces, or create a new one. */
export function FacePersonPicker({
  close,
  count,
  except,
  onChoose
}: {
  close: () => void
  count: number
  except?: string
  onChoose: (party: Pick<PartyLabel, 'id' | 'name'>) => void
}) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [creating, setCreating] = useState(false)
  const query = useDeferredValue(search.trim())
  const parties = usePartyPages(query, 0, async (cursor) =>
    (await partyClient())['Parties.Find']({
      search: query,
      kind: 'person',
      ...(cursor ? { cursor } : {}),
      limit: 48
    })
  )
  const people = parties.data?.rows.filter((party) => party.id !== except)
  if (creating) {
    return (
      <CreateParty
        close={() => setCreating(false)}
        created={onChoose}
        initialName={people?.length === 0 ? search.trim() : ''}
        personOnly
      />
    )
  }
  return (
    <PartyDialog
      close={close}
      description={t('partyFaces.chooseHelp', { count })}
      title={t('partyFaces.choose')}
    >
      <label className="party-search">
        <Search aria-hidden="true" size={16} />
        <Input
          aria-label={t('parties.search')}
          maxLength={256}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t('parties.search')}
          type="search"
          value={search}
        />
      </label>
      <PartyError code={parties.error} retry={parties.retry} />
      {people?.length === 0 && !parties.data?.next && (
        <EmptyPartyView>{t('partyFaces.noPeople')}</EmptyPartyView>
      )}
      <ul className="party-link-options">
        {people?.map((party) => (
          <li key={party.id}>
            <button
              className="party-link-option"
              data-testid="faces-person"
              onClick={() => onChoose(party)}
              type="button"
            >
              <PartyCover cover={party.cover} name={party.name} portrait={party.portrait} />
              <bdi>{party.name}</bdi>
            </button>
          </li>
        ))}
      </ul>
      <PartyPageFooter loading={parties.loading} more={parties.more} page={parties.data} />
      <div className="party-actions">
        <Button data-testid="faces-new-person" onClick={() => setCreating(true)} variant="ghost">
          <Plus aria-hidden="true" />
          {t('partyFaces.newPerson')}
        </Button>
      </div>
    </PartyDialog>
  )
}

/** Open the original file. A video starts at the chosen moment and lists the others. */
export function FaceViewer({
  close,
  face,
  finalFocus,
  moments,
  question,
  title
}: {
  close: () => void
  face: Face
  finalFocus?: () => boolean
  moments: readonly Face[]
  /** What to decide about the marked face. It appears once the photo is on screen. */
  question?: (ready: boolean) => ReactNode
  title: string
}) {
  const { t } = useTranslation()
  const [failed, setFailed] = useState(false)
  const [current, setCurrent] = useState(face.id)
  const seek = useRef<((seconds: number) => void) | undefined>(undefined)
  const pending = useRef<number | undefined>(face.seconds)
  const media = usePartyQuery(face.id, 0, async () =>
    (await faceClient())['Parties.FaceMedia']({ id: face.id })
  )
  const seekReady = useCallback((next: (seconds: number) => void) => {
    seek.current = next
  }, [])
  // A seek only holds once the player knows how long the video is.
  const handleTime = useCallback((_time: number, duration: number) => {
    const target = pending.current
    if (target !== undefined && duration > 0 && seek.current) {
      pending.current = undefined
      seek.current(target)
    }
  }, [])
  const jump = (moment: Face) => {
    setCurrent(moment.id)
    if (pending.current === undefined && seek.current) {
      seek.current(moment.seconds)
    } else {
      pending.current = moment.seconds
    }
  }
  return (
    <PartyDialog
      close={close}
      description={`${face.file} · ${t('partyFaces.viewerHelp')}`}
      finalFocus={finalFocus}
      title={title}
    >
      <PartyError code={media.error} retry={media.retry} />
      {media.loading && !media.data && <p role="status">{t('parties.loading')}</p>}
      {media.data && (
        <div className="party-stage" data-kind={media.data.kind}>
          {media.data.kind === 'video' ? (
            <TranscriptVideoJsPlayer
              captionsSrc={null}
              isAudio={false}
              onSeekReady={seekReady}
              onTime={handleTime}
              src={media.data.url}
              title={title}
            />
          ) : failed ? (
            <p className="party-muted" role="alert">
              {t('parties.mediaUnavailable')}
            </p>
          ) : (
            <ZoomPanImage
              alt={title}
              className="h-full w-full"
              label={t('parties.imageViewer')}
              mark={question && media.data.box}
              onError={() => setFailed(true)}
              src={media.data.url}
            />
          )}
        </div>
      )}
      {!!media.data?.sources?.length && (
        <div className="party-row party-muted party-origin">
          <span>{t('parties.section_sources')}</span>
          {media.data.sources.map((origin) => (
            <OriginLabel
              key={JSON.stringify([origin.site, origin.account, origin.listing])}
              origin={origin}
            />
          ))}
        </div>
      )}
      {question?.(media.data?.box !== undefined && !media.error && !failed)}
      {media.data?.kind === 'video' && (
        <fieldset aria-label={t('partyFaces.moments')} className="party-row">
          {moments.map((moment) => (
            <Button
              aria-pressed={moment.id === current}
              data-testid="faces-jump"
              key={moment.id}
              onClick={() => jump(moment)}
              size="sm"
              variant={moment.id === current ? 'default' : 'outline'}
            >
              {formatClock(moment.seconds)}
            </Button>
          ))}
        </fieldset>
      )}
    </PartyDialog>
  )
}

/** Removing the last face behind a confirmed appearance needs an explicit answer. */
export function FaceConflict({
  busy,
  close,
  count,
  decide
}: {
  busy: boolean
  close: () => void
  count: number
  decide: (decision: 'keep' | 'review') => void
}) {
  const { t } = useTranslation()
  return (
    <PartyDialog
      close={() => {
        if (!busy) {
          close()
        }
      }}
      description={t('partyFaces.conflictHelp', { count })}
      title={t('partyFaces.conflict')}
    >
      <div className="party-impact">
        <p>{t('partyFaces.keepHelp')}</p>
        <p>{t('partyFaces.reviewHelp')}</p>
      </div>
      <div className="party-actions">
        <Button disabled={busy} onClick={close} variant="ghost">
          {t('parties.cancel')}
        </Button>
        <Button
          data-testid="faces-review"
          disabled={busy}
          onClick={() => decide('review')}
          variant="outline"
        >
          {t('partyFaces.review')}
        </Button>
        <Button
          data-testid="faces-keep"
          disabled={busy}
          onClick={() => decide('keep')}
          variant="outline"
        >
          {t('partyFaces.keep')}
        </Button>
      </div>
    </PartyDialog>
  )
}

export function FaceDelete({
  busy,
  close,
  remove
}: {
  busy: boolean
  close: () => void
  remove: () => void
}) {
  const { t } = useTranslation()
  const [agreed, setAgreed] = useState(false)
  return (
    <PartyDialog
      close={() => {
        if (!busy) {
          close()
        }
      }}
      description={t('partyFaces.deleteHelp')}
      title={t('partyFaces.delete')}
    >
      <label className="party-check">
        <input
          checked={agreed}
          data-testid="faces-delete-agree"
          disabled={busy}
          onChange={(event) => setAgreed(event.target.checked)}
          type="checkbox"
        />
        {t('partyFaces.deleteAgree')}
      </label>
      <div className="party-actions">
        <Button disabled={busy} onClick={close} variant="outline">
          {t('parties.cancel')}
        </Button>
        <Button
          data-testid="faces-delete-confirm"
          disabled={busy || !agreed}
          onClick={remove}
          variant="destructive"
        >
          {t('partyFaces.delete')}
        </Button>
      </div>
    </PartyDialog>
  )
}
