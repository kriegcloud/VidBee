import * as Arr from 'effect/Array'
import * as HashMap from 'effect/HashMap'
import * as HashSet from 'effect/HashSet'
import * as Option from 'effect/Option'
import { Pause, Play, ScanFace, ScanSearch } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FailureCode } from '../../../../shared/Parties.model'
import { PartyFailure } from '../../../../shared/Parties.model'
import { Button } from '../../components/ui/button'
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '../../components/ui/dialog'
import { formatClock } from '../../lib/format-clock'
import { partyClient } from '../../runtime/PartyClient.entry'
import {
  FaceConflict,
  FaceDelete,
  FacePersonPicker,
  FaceViewer,
  faceClient
} from './PartyFaceDialogs'
import {
  type Face,
  type FaceControl,
  type FaceDecision,
  type FaceGroup,
  type FaceReport,
  groupFaces
} from './PartyFaces.model'
import { failureCode, usePartyQuery } from './PartyQueries'
import { EmptyPartyView, PartyDialogContent, PartyError } from './PartyUI'

const pageSize = 48
const pollDelay = 2000

interface FacesProps {
  partyId?: string
  name?: string
  revision: number
}

interface Batch {
  action: FaceDecision
  ids: readonly string[]
  partyId?: string
  revision: number
  decision?: 'keep' | 'review'
}

/** Review recognized faces for the whole library, or for one person. */
export function PartyFaces(props: FacesProps) {
  const { t } = useTranslation()
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button data-testid="faces-open" size="sm" variant="outline">
          <ScanFace aria-hidden="true" />
          {t('partyFaces.title')}
        </Button>
      </DialogTrigger>
      <PartyDialogContent className="party-health">
        <DialogHeader>
          <DialogTitle>
            {props.name ? `${t('partyFaces.title')} · ${props.name}` : t('partyFaces.title')}
          </DialogTitle>
          <DialogDescription>{t('partyFaces.description')}</DialogDescription>
        </DialogHeader>
        <FacesPanel {...props} />
      </PartyDialogContent>
    </Dialog>
  )
}

/** Read every loaded page, plus the names of the people in it. */
function useFaces({ partyId, name, revision }: FacesProps, unnamedOnly: boolean) {
  const pages = useRef(1)
  const names = useRef({ revision, known: HashMap.empty<string, string>() })
  const query = usePartyQuery(
    unnamedOnly ? `unnamed:${partyId}` : (partyId ?? ''),
    revision,
    async (active) => {
      const client = await faceClient()
      const read = (page: number) =>
        client['Parties.Faces']({
          action: 'list',
          ...(unnamedOnly ? { unnamedOnly: true } : {}),
          ...(partyId ? { partyId } : {}),
          offset: page * pageSize,
          limit: pageSize
        })
      // A scan can add faces between two pages. Keep the oldest revision, so the
      // host rejects an edit based on a list that has moved on.
      const report = await read(0)
      const rows = [...report.rows]
      let more = report.rows.length === pageSize
      for (let page = 1; more && page < pages.current; page += 1) {
        if (!active()) {
          throw PartyFailure.make({ code: 'cancelled' })
        }
        const next = await read(page)
        rows.push(...next.rows)
        more = next.rows.length === pageSize
      }
      let known =
        names.current.revision === revision ? names.current.known : HashMap.empty<string, string>()
      if (partyId && name) {
        known = HashMap.set(known, partyId, name)
      }
      const unknown = Arr.dedupe(rows.flatMap((face) => face.partyId ?? [])).filter(
        (id) => !HashMap.has(known, id)
      )
      if (unknown.length > 0) {
        const parties = await partyClient()
        const found = await Promise.all(
          // A person can be gone by now. The faces still need to be shown.
          unknown.map((id) => parties['Parties.Get']({ partyId: id }).catch(() => undefined))
        )
        for (const party of found) {
          if (party) {
            known = HashMap.set(known, party.id, party.name)
          }
        }
      }
      names.current = { revision, known }
      return {
        report,
        rows: Arr.dedupeWith(rows, (left, right) => left.id === right.id),
        more,
        names: known
      }
    }
  )
  return {
    ...query,
    more: () => {
      pages.current += 1
      query.retry()
    }
  }
}

function FacesPanel(props: FacesProps) {
  const { partyId } = props
  const { t } = useTranslation()
  const [choosing, setChoosing] = useState(false)
  const faces = useFaces(props, choosing)
  const report = faces.data?.report
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FailureCode>()
  const [notice, setNotice] = useState<{ text: string }>()
  const [checked, setChecked] = useState(HashSet.empty<string>())
  const [naming, setNaming] = useState<Batch & { from?: string }>()
  const [conflict, setConflict] = useState<Batch>()
  const [deleting, setDeleting] = useState(false)
  const [viewed, setViewed] = useState<{ face: Face; moments: readonly Face[]; title: string }>()
  const feedback = useRef<HTMLParagraphElement>(null)
  const scanning = report?.enabled === true && !report.paused && report.pending > 0

  useEffect(() => {
    if (!report?.enabled || report.paused || faces.loading) {
      return
    }
    const timer = window.setTimeout(faces.retry, scanning ? pollDelay : 5000)
    return () => window.clearTimeout(timer)
  }, [report?.enabled, report?.paused, scanning, faces.loading, faces.retry])

  // The faces an action applied to disappear, together with their buttons.
  useLayoutEffect(() => {
    if (notice) {
      feedback.current?.focus()
    }
  }, [notice])

  const run = async (task: () => Promise<void>) => {
    if (busy) {
      return
    }
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      await task()
    } catch (reason) {
      setError(failureCode(reason))
    } finally {
      setBusy(false)
      faces.retry()
    }
  }

  const control = (action: FaceControl, ids?: readonly string[]) =>
    run(async () => {
      try {
        const client = await faceClient()
        // These do not depend on the faces shown, so a running scan must not
        // make them stale.
        const { revision } = await client['Parties.Faces']({ action: 'list', offset: 0, limit: 1 })
        await client['Parties.Faces']({
          action,
          revision,
          ...(ids ? { ids } : {}),
          ...(action === 'delete' ? { confirmed: true } : {})
        })
        if (action === 'delete') {
          setChecked(HashSet.empty())
        }
        if (action === 'delete' || action === 'scan' || action === 'deep') {
          setNotice({ text: t(`partyFaces.done_${action}`) })
        }
      } finally {
        setDeleting(false)
      }
    })

  const apply = (batch: Batch) =>
    run(async () => {
      try {
        await (await faceClient())['Parties.Faces'](batch)
      } catch (reason) {
        if (batch.action === 'correct' && !batch.decision && failureCode(reason) === 'conflict') {
          setConflict(batch)
          return
        }
        setConflict(undefined)
        throw reason
      }
      setConflict(undefined)
      if (batch.action === 'approve') {
        setChoosing(false)
      }
      setChecked((previous) => HashSet.filter(previous, (id) => !batch.ids.includes(id)))
      setNotice({ text: `${t(`partyFaces.done_${batch.action}`)} · ${batch.ids.length}` })
    })

  const groups = groupFaces(faces.data?.rows ?? [])
  const unnamed = groups.filter((group) => group.kind === 'unnamed')
  const titleOf = (group: FaceGroup) =>
    group.partyId === null
      ? t('partyFaces.unnamed', { number: unnamed.indexOf(group) + 1 })
      : Option.getOrElse(HashMap.get(faces.data?.names ?? HashMap.empty(), group.partyId), () =>
          t('partyFaces.unknownPerson')
        )

  return (
    <div className="party-health-panel">
      <PartyError code={faces.error} retry={faces.retry} />
      <PartyError code={error} />
      {notice && (
        <p
          className="party-notice"
          data-testid="faces-notice"
          ref={feedback}
          role="status"
          tabIndex={-1}
        >
          {notice.text}
        </p>
      )}
      {!report && faces.loading && <p role="status">{t('parties.loading')}</p>}
      {report && (
        <>
          <FaceControls
            busy={busy}
            onControl={(action) => void control(action)}
            onDelete={partyId ? undefined : () => setDeleting(true)}
            report={report}
          />
          {report.enabled && partyId && (
            <label className="party-check">
              <input
                checked={choosing}
                data-testid="faces-choose-references"
                disabled={busy}
                onChange={(event) => {
                  setChecked(HashSet.empty())
                  setChoosing(event.target.checked)
                }}
                type="checkbox"
              />
              {t('partyFaces.chooseReferences', { name: props.name })}
            </label>
          )}
          {report.enabled && groups.length === 0 && (
            <EmptyPartyView>
              {t(scanning ? 'partyFaces.waiting' : 'partyFaces.empty')}
            </EmptyPartyView>
          )}
          {report.enabled && groups.length > 0 && (
            <p className="party-muted">{t('partyFaces.referenceHelp')}</p>
          )}
          {report.enabled &&
            groups.map((group) => (
              <FaceGroupSection
                busy={busy}
                checked={checked}
                choosing={choosing}
                group={group}
                key={group.key}
                onApply={(action, ids) =>
                  void apply({
                    action,
                    ids,
                    ...(choosing && partyId
                      ? { partyId }
                      : group.partyId && action !== 'correct'
                        ? { partyId: group.partyId }
                        : {}),
                    revision: report.revision
                  })
                }
                onCheck={(ids, add) =>
                  setChecked((previous) =>
                    ids.reduce(
                      (set, id) => (add ? HashSet.add(set, id) : HashSet.remove(set, id)),
                      previous
                    )
                  )
                }
                onDeep={(id) => void control('deep', [id])}
                onName={(action, ids) =>
                  setNaming({
                    action,
                    ids,
                    revision: report.revision,
                    ...(group.partyId ? { from: group.partyId } : {})
                  })
                }
                onOpen={(face, moments) => setViewed({ face, moments, title: titleOf(group) })}
                title={titleOf(group)}
              />
            ))}
          {report.enabled && faces.data?.more && (
            <div className="party-page-footer">
              <Button disabled={faces.loading} onClick={faces.more} size="sm" variant="outline">
                {t('parties.loadMore')}
              </Button>
            </div>
          )}
        </>
      )}
      {naming && (
        <FacePersonPicker
          close={() => setNaming(undefined)}
          count={naming.ids.length}
          except={naming.from}
          onChoose={(party) => {
            const { action, ids, revision } = naming
            setNaming(undefined)
            void apply({ action, ids, revision, partyId: party.id })
          }}
        />
      )}
      {conflict && (
        <FaceConflict
          busy={busy}
          close={() => setConflict(undefined)}
          count={conflict.ids.length}
          decide={(decision) => void apply({ ...conflict, decision })}
        />
      )}
      {deleting && (
        <FaceDelete
          busy={busy}
          close={() => setDeleting(false)}
          remove={() => void control('delete')}
        />
      )}
      {viewed && <FaceViewer {...viewed} close={() => setViewed(undefined)} />}
    </div>
  )
}

function FaceControls({
  busy,
  onControl,
  onDelete,
  report
}: {
  busy: boolean
  onControl: (action: FaceControl) => void
  onDelete?: () => void
  report: FaceReport
}) {
  const { t } = useTranslation()
  const { completed, enabled, failed, paused, pending } = report
  const finished = completed + failed
  const all = finished + pending
  const state = paused ? 'paused' : pending > 0 ? 'running' : 'complete'
  const toggle = paused ? 'resume' : 'pause'
  const ToggleIcon = paused ? Play : Pause
  return (
    <section aria-label={t('partyFaces.settings')} className="party-health-panel">
      {report.error && (
        <p className="party-notice" role="alert">
          {t('partyFaces.scanError')} <bdi>{report.error}</bdi>
        </p>
      )}
      {enabled && (
        <div className="party-health-progress">
          <span role="status">
            {t(`partyFaces.${state}`)} ·{' '}
            {t('partyHealth.progress', { checked: finished, total: all })}
            {failed > 0 && ` · ${t('partyFaces.failed')} ${failed}`}
          </span>
          <progress aria-label={t('partyFaces.title')} max={Math.max(1, all)} value={finished} />
        </div>
      )}
      <p className="party-muted">{t(enabled ? 'partyFaces.onHelp' : 'partyFaces.offHelp')}</p>
      <div className="party-row">
        {enabled ? (
          <>
            {/* Keep the controls stationary when a background job starts. */}
            <Button
              data-testid={`faces-${toggle}`}
              disabled={busy || (!paused && pending === 0)}
              onClick={() => onControl(toggle)}
              size="sm"
              variant="outline"
            >
              <ToggleIcon aria-hidden="true" />
              {t(`partyHealth.${toggle}`)}
            </Button>
            <Button
              data-testid="faces-scan"
              disabled={busy}
              onClick={() => onControl('scan')}
              size="sm"
              variant="outline"
            >
              <ScanSearch aria-hidden="true" />
              {t('partyFaces.scan')}
            </Button>
            <Button
              data-testid="faces-disable"
              disabled={busy}
              onClick={() => onControl('disable')}
              size="sm"
              variant="ghost"
            >
              {t('partyFaces.disable')}
            </Button>
          </>
        ) : (
          <Button
            data-testid="faces-enable"
            disabled={busy}
            onClick={() => onControl('enable')}
            size="sm"
          >
            {t('partyFaces.enable')}
          </Button>
        )}
        {onDelete && (
          <Button
            data-testid="faces-delete"
            disabled={busy}
            onClick={onDelete}
            size="sm"
            variant="ghost"
          >
            {t('partyFaces.delete')}…
          </Button>
        )}
      </div>
    </section>
  )
}

function FaceGroupSection({
  busy,
  checked,
  choosing,
  group,
  onApply,
  onCheck,
  onDeep,
  onName,
  onOpen,
  title
}: {
  busy: boolean
  choosing: boolean
  checked: HashSet.HashSet<string>
  group: FaceGroup
  onApply: (action: FaceDecision, ids: readonly string[]) => void
  onCheck: (ids: readonly string[], add: boolean) => void
  onDeep: (id: string) => void
  onName: (action: FaceDecision, ids: readonly string[]) => void
  onOpen: (face: Face, moments: readonly Face[]) => void
  title: string
}) {
  const { t } = useTranslation()
  const { faces, images, kind, videos } = group
  const selected = faces.filter((face) => HashSet.has(checked, face.id))
  const idsOf = (rows: readonly Face[]) => rows.map((face) => face.id)
  const unconfirmed = idsOf(selected.filter((face) => face.suggested || !face.confirmed))
  const candidates = idsOf(selected.filter((face) => !face.reference))
  // Naming a whole group is the usual case, so it needs no selection.
  const unnamed = idsOf(selected.length > 0 ? selected : faces)
  const action = (
    id: string,
    label: string,
    ids: readonly string[],
    run: (ids: readonly string[]) => void
  ) => (
    <Button
      aria-label={`${label} · ${title} · ${ids.length}`}
      data-testid={`faces-${id}`}
      disabled={busy || ids.length === 0}
      onClick={() => run(ids)}
      size="sm"
      variant="outline"
    >
      {label} · {ids.length}
    </Button>
  )
  const tiles = (rows: readonly Face[]) => (
    <ul className="party-gallery party-faces">
      {rows.map((face, index) => {
        const label = [title, face.kind === 'video' ? formatClock(face.seconds) : index + 1].join(
          ' · '
        )
        return (
          <li key={face.id}>
            <input
              aria-label={t('partyFaces.select', { name: label })}
              checked={HashSet.has(checked, face.id)}
              className="party-file-select"
              data-testid="faces-select"
              disabled={busy}
              onChange={(event) => onCheck([face.id], event.target.checked)}
              type="checkbox"
            />
            <button
              aria-label={t('partyFaces.open', { name: label })}
              className="party-tile"
              data-testid="faces-tile"
              onClick={() => onOpen(face, face.kind === 'video' ? rows : [])}
              type="button"
            >
              <span className="party-tile-media">
                <img alt="" decoding="async" src={`data:image/jpeg;base64,${face.crop}`} />
              </span>
            </button>
            <span className="party-tile-label">
              <small className="party-tile-status">
                {face.kind === 'video' && <span>{formatClock(face.seconds)}</span>}
                {kind === 'named' && face.confirmed && (
                  <span className="party-confirmed">{t('partyFaces.confirmed')}</span>
                )}
                {face.reference && <span>{t('partyFaces.reference')}</span>}
              </small>
            </span>
          </li>
        )
      })}
    </ul>
  )
  return (
    <section
      aria-label={title}
      className="party-face-group"
      data-kind={kind}
      data-testid="faces-group"
    >
      <div className="party-row party-between">
        <h3 className="party-break">
          {kind === 'suggested' ? t('partyFaces.suggestion', { name: title }) : <bdi>{title}</bdi>}{' '}
          <span className="party-count">{faces.length}</span>
        </h3>
        <label className="party-check">
          <input
            checked={selected.length === faces.length}
            data-testid="faces-select-all"
            disabled={busy}
            onChange={(event) => onCheck(idsOf(faces), event.target.checked)}
            type="checkbox"
          />
          {t('partyFaces.selectAll')}
        </label>
      </div>
      {images.length > 0 && tiles(images)}
      {videos.map(({ itemId, faceId, moments }) => (
        <div className="party-face-video" key={itemId}>
          <div className="party-row party-between">
            <h4>
              {t('parties.kind_video')} · {t('partyFaces.moments')} {moments.length}
            </h4>
            <Button
              data-testid="faces-deep"
              disabled={busy}
              onClick={() => onDeep(faceId)}
              size="sm"
              title={t('partyFaces.deepHelp')}
              variant="ghost"
            >
              <ScanSearch aria-hidden="true" />
              {t('partyFaces.deep')}
            </Button>
          </div>
          {tiles(moments)}
        </div>
      ))}
      <div className="party-row">
        {kind === 'unnamed' &&
          !choosing &&
          action('assign', t('partyFaces.assign'), unnamed, (ids) => onName('assign', ids))}
        {kind === 'suggested' &&
          action('reject', t('partyFaces.reject'), idsOf(selected), (ids) =>
            onApply('reject', ids)
          )}
        {(kind === 'suggested' || unconfirmed.length > 0) &&
          kind !== 'unnamed' &&
          action('confirm', t('partyFaces.confirm'), unconfirmed, (ids) => onApply('confirm', ids))}
        {(kind !== 'unnamed' || choosing) &&
          action('approve', t('partyFaces.approve'), candidates, (ids) => onApply('approve', ids))}
        {kind === 'named' && (
          <>
            {action('move', t('partyFaces.move'), idsOf(selected), (ids) => onName('correct', ids))}
            {action('remove', t('partyFaces.remove'), idsOf(selected), (ids) =>
              onApply('correct', ids)
            )}
          </>
        )}
      </div>
    </section>
  )
}
