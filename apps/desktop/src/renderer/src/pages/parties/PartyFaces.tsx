import * as Arr from 'effect/Array'
import * as HashMap from 'effect/HashMap'
import * as HashSet from 'effect/HashSet'
import * as Option from 'effect/Option'
import { Pause, Play, RefreshCw, ScanFace, ScanSearch } from 'lucide-react'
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
import { failureCode, usePartyPoll, usePartyQuery } from './PartyQueries'
import { EmptyPartyView, PartyDialogContent, PartyError } from './PartyUI'

const pageSize = 48
/** The most rows that the host returns at once. */
const readLimit = 500

interface FacesProps {
  partyId?: string
  name?: string
}

interface Batch {
  action: FaceDecision
  ids: readonly string[]
  partyId?: string
  from?: string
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

interface Notice {
  text: string
  /** `result` takes the focus, because the pressed button disappears. `request` ends with the scan. */
  kind: 'result' | 'request'
}

/** One change at a time for the whole dialog, with one place for its outcome. */
function useFaceAction(settled: () => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ code: FailureCode; message?: string }>()
  const [notice, setNotice] = useState<Notice>()
  const run = async (
    task: () => Promise<Notice | undefined>,
    explain?: (code: FailureCode) => string | undefined
  ) => {
    if (busy) {
      return
    }
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      setNotice(await task())
    } catch (reason) {
      const code = failureCode(reason)
      setError({ code, message: explain?.(code) })
    } finally {
      setBusy(false)
      settled()
    }
  }
  return { busy, error, notice, run, setNotice }
}

type FaceAction = ReturnType<typeof useFaceAction>

function FacesPanel(props: FacesProps) {
  const { t } = useTranslation()
  const [deleting, setDeleting] = useState(false)
  const status = usePartyQuery('status', 0, async () =>
    (await faceClient())['Parties.Faces']({ action: 'status' })
  )
  const action = useFaceAction(status.retry)
  const { busy, error, notice, run, setNotice } = action
  const feedback = useRef<HTMLParagraphElement>(null)
  const report = status.data
  const scanning = report?.enabled === true && !report.paused && report.pending > 0
  usePartyPoll(status, report?.enabled && !report.paused, scanning ? 2000 : 5000)

  useLayoutEffect(() => {
    if (notice?.kind === 'result') {
      feedback.current?.focus({ preventScroll: true })
    }
  }, [notice])
  const wasScanning = useRef(scanning)
  useEffect(() => {
    if (wasScanning.current !== scanning) {
      wasScanning.current = scanning
      setNotice((shown) => (shown?.kind === 'request' ? undefined : shown))
    }
  }, [scanning, setNotice])

  const control = (name: FaceControl) =>
    run(async () => {
      try {
        const client = await faceClient()
        await client['Parties.Faces']({
          action: name,
          ...(name === 'delete' ? { confirmed: true } : {})
        })
      } finally {
        setDeleting(false)
      }
      return name === 'delete' || name === 'scan'
        ? { text: t(`partyFaces.done_${name}`), kind: name === 'delete' ? 'result' : 'request' }
        : undefined
    })

  return (
    <div className="party-health-panel">
      <div className="party-face-feedback">
        <PartyError code={error?.code} message={error?.message} />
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
      </div>
      <PartyError code={status.error} retry={status.retry} />
      {!report && status.loading && <p role="status">{t('parties.loading')}</p>}
      {report && (
        <FaceControls
          busy={busy}
          onControl={(name) => void control(name)}
          onDelete={props.partyId ? undefined : () => setDeleting(true)}
          report={report}
        />
      )}
      {report?.enabled && (
        <FaceReview {...props} action={action} latest={report.revision} scanning={scanning} />
      )}
      {deleting && (
        <FaceDelete
          busy={busy}
          close={() => setDeleting(false)}
          remove={() => void control('delete')}
        />
      )}
    </div>
  )
}

/** Read as many moments as are on screen, plus the names of the people in them. */
function useFaces({ partyId, name }: FacesProps, unnamedOnly: boolean) {
  const wanted = useRef(pageSize)
  const names = useRef(HashMap.empty<string, string>())
  const query = usePartyQuery(unnamedOnly ? 'unnamed' : 'all', 0, async (active) => {
    const client = await faceClient()
    const read = (offset: number, limit: number) =>
      client['Parties.Faces']({
        action: 'list',
        ...(unnamedOnly ? { unnamedOnly: true } : {}),
        ...(partyId ? { partyId } : {}),
        offset,
        limit
      })
    // A scan can add faces between two reads. The first revision then offers another update.
    const { revision, ...first } = await read(0, Math.min(readLimit, wanted.current))
    const rows = [...first.rows]
    let { total } = first
    while (rows.length < Math.min(wanted.current, total)) {
      if (!active()) {
        throw PartyFailure.make({ code: 'cancelled' })
      }
      const next = await read(rows.length, Math.min(readLimit, wanted.current - rows.length))
      if (next.rows.length === 0) {
        break
      }
      rows.push(...next.rows)
      total = next.total
    }
    if (partyId && name) {
      names.current = HashMap.set(names.current, partyId, name)
    }
    const unknown = Arr.dedupe(rows.flatMap((face) => face.partyId ?? [])).filter(
      (id) => !HashMap.has(names.current, id)
    )
    if (unknown.length > 0) {
      const parties = await partyClient()
      const found = await Promise.all(
        // A person can be gone by now. The faces still need to be shown.
        unknown.map((id) => parties['Parties.Get']({ partyId: id }).catch(() => undefined))
      )
      for (const party of found) {
        if (party) {
          names.current = HashMap.set(names.current, party.id, party.name)
        }
      }
    }
    const faces = Arr.dedupeWith(rows, (left, right) => left.id === right.id)
    return { faces, names: names.current, revision, total: Math.max(total, faces.length) }
  })
  const { data, retry } = query
  return {
    ...query,
    more: () => {
      wanted.current = (data?.faces.length ?? 0) + pageSize
      retry()
    },
    reset: () => {
      wanted.current = pageSize
    }
  }
}

/** The faces change only on request, so that a running scan never moves what someone is judging. */
function FaceReview({
  action,
  latest,
  name,
  partyId,
  scanning
}: FacesProps & { action: FaceAction; latest: number; scanning: boolean }) {
  const { t } = useTranslation()
  const [choosing, setChoosing] = useState(false)
  const list = useFaces({ partyId, name }, choosing)
  const [checked, setChecked] = useState(HashSet.empty<string>())
  const [naming, setNaming] = useState<Batch>()
  const [conflict, setConflict] = useState<Batch>()
  const [viewed, setViewed] = useState<{ face: Face; moments: readonly Face[]; title: string }>()
  const { data, error, loading, retry } = list
  // Rows that are being replaced can be outdated. They stay readable, but take no decisions.
  const busy = action.busy || loading
  const outdated = data !== undefined && latest > data.revision
  const empty = data?.faces.length === 0

  useEffect(() => {
    if (empty && outdated && !loading && !error) {
      retry()
    }
  }, [empty, outdated, loading, error, retry])

  const choose = (next: boolean) => {
    list.reset()
    setChecked(HashSet.empty())
    setChoosing(next)
  }

  const apply = async (batch: Batch) => {
    await action.run(
      async () => {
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
        if (batch.action === 'approve' && choosing) {
          choose(false)
        }
        setChecked((previous) => HashSet.filter(previous, (id) => !batch.ids.includes(id)))
        return {
          text: `${t(`partyFaces.done_${batch.action}`)} · ${batch.ids.length}`,
          kind: 'result'
        }
      },
      (code) =>
        code === 'missing' || code === 'changed' || code === 'conflict'
          ? t(`partyFaces.error_${code}`)
          : undefined
    )
    // A refused decision can mean that some faces are gone. The others keep their selection.
    retry()
  }

  const deepen = (itemId: string) =>
    action.run(async () => {
      await (await faceClient())['Parties.Faces']({ action: 'deep', itemId })
      return { text: t('partyFaces.done_deep'), kind: 'request' }
    })

  const groups = groupFaces(data?.faces ?? [])
  const unnamed = groups.filter((group) => group.kind === 'unnamed')
  const titleOf = (group: FaceGroup) =>
    group.partyId === null
      ? t('partyFaces.unnamed', { number: unnamed.indexOf(group) + 1 })
      : Option.getOrElse(HashMap.get(data?.names ?? HashMap.empty(), group.partyId), () =>
          t('partyFaces.unknownPerson')
        )
  const more = data !== undefined && data.faces.length < data.total

  return (
    <>
      {partyId && (
        <label className="party-check">
          <input
            checked={choosing}
            data-testid="faces-choose-references"
            disabled={action.busy}
            onChange={(event) => choose(event.target.checked)}
            type="checkbox"
          />
          {t('partyFaces.chooseReferences', { name })}
        </label>
      )}
      <div className="party-row party-between">
        <span className="party-count" data-testid="faces-shown">
          {data && !empty && t('partyFaces.shown', { shown: data.faces.length, total: data.total })}
        </span>
        {/* It stays in place and keeps the focus. Only its state follows the scan. */}
        <Button
          aria-disabled={busy || !outdated}
          data-testid="faces-latest"
          onClick={() => {
            if (!busy && outdated) {
              retry()
            }
          }}
          size="sm"
          variant="outline"
        >
          <RefreshCw aria-hidden="true" />
          {t('partyFaces.latest')}
        </Button>
      </div>
      <PartyError code={error} retry={retry} />
      {!data && loading && <p role="status">{t('parties.loading')}</p>}
      {empty && (
        <EmptyPartyView>{t(scanning ? 'partyFaces.waiting' : 'partyFaces.empty')}</EmptyPartyView>
      )}
      {groups.length > 0 && <p className="party-muted">{t('partyFaces.referenceHelp')}</p>}
      {groups.map((group) => (
        <FaceGroupSection
          busy={busy}
          checked={checked}
          choosing={choosing}
          group={group}
          key={group.key}
          onApply={(decision, ids) => {
            const target = choosing ? partyId : group.partyId
            void apply({
              action: decision,
              ids,
              ...(target && (decision === 'correct' ? { from: target } : { partyId: target }))
            })
          }}
          onCheck={(ids, add) =>
            setChecked((previous) =>
              ids.reduce(
                (set, id) => (add ? HashSet.add(set, id) : HashSet.remove(set, id)),
                previous
              )
            )
          }
          onDeep={(itemId) => void deepen(itemId)}
          onName={(decision, ids) =>
            setNaming({
              action: decision,
              ids,
              ...(group.partyId ? { from: group.partyId } : {})
            })
          }
          onOpen={(face, moments, title) => setViewed({ face, moments, title })}
          title={titleOf(group)}
        />
      ))}
      {more && (
        <div className="party-page-footer">
          {loading && <span role="status">{t('parties.loading')}</span>}
          <Button
            aria-disabled={busy}
            onClick={() => {
              if (!busy) {
                list.more()
              }
            }}
            size="sm"
            variant="outline"
          >
            {t('parties.loadMore')}
          </Button>
        </div>
      )}
      {naming && (
        <FacePersonPicker
          close={() => setNaming(undefined)}
          count={naming.ids.length}
          except={naming.from}
          onChoose={(party) => {
            setNaming(undefined)
            void apply({ ...naming, partyId: party.id })
          }}
        />
      )}
      {conflict && (
        <FaceConflict
          busy={action.busy}
          close={() => setConflict(undefined)}
          count={conflict.ids.length}
          decide={(decision) => void apply({ ...conflict, decision })}
        />
      )}
      {viewed && <FaceViewer {...viewed} close={() => setViewed(undefined)} />}
    </>
  )
}

const stateOf = ({ failed, paused, pending }: FaceReport) => {
  if (paused) {
    return 'paused'
  }
  if (pending > 0) {
    return 'running'
  }
  return failed > 0 ? 'problems' : 'complete'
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
  const { completed, enabled, failed, failures, paused, pending, stopped, waiting } = report
  const total = completed + failed + pending + waiting
  const toggle = paused ? 'resume' : 'pause'
  const ToggleIcon = paused ? Play : Pause
  return (
    <section aria-label={t('partyFaces.settings')} className="party-health-panel">
      {enabled && stopped && (
        <p className="party-notice" data-testid="faces-stopped" role="alert">
          {t('partyFaces.stopped', { action: t('partyHealth.resume') })}
        </p>
      )}
      {enabled && (
        <div className="party-health-progress" data-problems={failed > 0 || undefined}>
          <span data-testid="faces-state" role="status">
            {t(`partyFaces.${stateOf(report)}`)} ·{' '}
            {t('partyHealth.progress', { checked: completed, total })}
          </span>
          <progress aria-label={t('partyFaces.title')} max={Math.max(1, total)} value={completed} />
        </div>
      )}
      {enabled && waiting > 0 && (
        <p className="party-muted" data-testid="faces-waiting">
          {t('partyFaces.waitingFiles', { count: waiting })}
        </p>
      )}
      {enabled && failed > 0 && (
        <details className="party-social-disclosure" data-testid="faces-failures">
          <summary>{t('partyFaces.failures', { count: failed })}</summary>
          <div className="party-social-panel">
            <p className="party-muted">
              {t('partyFaces.failuresHelp', { action: t('partyFaces.scan') })}
              {failed > failures.length &&
                ` ${t('partyFaces.shown', { shown: failures.length, total: failed })}`}
            </p>
            <ul className="party-face-failures">
              {failures.map(({ id, file, reason }) => (
                <li key={id}>
                  <bdi>{file}</bdi>
                  <small>{t(`partyFaces.reason_${reason}`)}</small>
                </li>
              ))}
            </ul>
          </div>
        </details>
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
        {/* Every stored face belongs to a file in these counts. */}
        {onDelete && total > 0 && (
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
  onDeep: (itemId: string) => void
  onName: (action: FaceDecision, ids: readonly string[]) => void
  onOpen: (face: Face, moments: readonly Face[], title: string) => void
  title: string
}) {
  const { t } = useTranslation()
  const { faces, images, kind, total, videos } = group
  const partial = faces.length < total
  const heading = kind === 'suggested' ? t('partyFaces.suggestion', { name: title }) : title
  const all = partial
    ? t('partyFaces.selectShown', { shown: faces.length })
    : t('partyFaces.selectAll')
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
      aria-label={`${label} · ${ids.length} · ${title}`}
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
      {rows.map((face) => {
        const clock = face.kind === 'video' ? formatClock(face.seconds) : undefined
        const label = [title, face.file, clock].filter(Boolean).join(' · ')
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
              onClick={() => onOpen(face, face.kind === 'video' ? rows : [], heading)}
              type="button"
            >
              <span className="party-tile-media">
                <img alt="" decoding="async" src={`data:image/jpeg;base64,${face.crop}`} />
              </span>
            </button>
            <span className="party-tile-label">
              {!clock && (
                <strong title={face.file}>
                  <bdi>{face.file}</bdi>
                </strong>
              )}
              <small className="party-tile-status">
                {clock && <span>{clock}</span>}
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
          {kind === 'suggested' ? heading : <bdi>{heading}</bdi>}{' '}
          <span className="party-count">
            {partial ? t('partyFaces.shown', { shown: faces.length, total }) : total}
          </span>
        </h3>
        <label className="party-check">
          <input
            aria-label={`${all} · ${title}`}
            checked={selected.length === faces.length}
            data-testid="faces-select-all"
            disabled={busy}
            onChange={(event) => onCheck(idsOf(faces), event.target.checked)}
            type="checkbox"
          />
          {all}
        </label>
      </div>
      {images.length > 0 && tiles(images)}
      {videos.map(({ itemId, file, moments }) => (
        <div className="party-face-video" key={itemId}>
          <div className="party-row party-between">
            <h4 className="party-break">
              <bdi>{file}</bdi>{' '}
              <span className="party-count">
                {t('partyFaces.moments')} {moments.length}
              </span>
            </h4>
            <Button
              aria-label={`${t('partyFaces.deep')} · ${file}`}
              data-testid="faces-deep"
              disabled={busy}
              onClick={() => onDeep(itemId)}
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
