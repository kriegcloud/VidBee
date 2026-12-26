import * as Arr from 'effect/Array'
import * as HashMap from 'effect/HashMap'
import * as HashSet from 'effect/HashSet'
import * as Option from 'effect/Option'
import {
  BookmarkCheck,
  CircleCheck,
  EyeOff,
  Images,
  Pause,
  Play,
  ScanFace,
  ScanLine,
  ScanSearch,
  UserRoundSearch,
  UsersRound
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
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
  type FaceQueue,
  type FaceReport,
  faceCounts,
  groupFaces
} from './PartyFaces.model'
import { failureCode, usePartyQuery } from './PartyQueries'
import { EmptyPartyView, PartyDialogContent, PartyError } from './PartyUI'

const queueIcons = {
  history: Images,
  groups: UsersRound,
  unassigned: ScanLine,
  suggestions: UserRoundSearch,
  ignored: EyeOff,
  confirmed: CircleCheck,
  references: BookmarkCheck
}
const pageSize = 48
const batchLimit = 500
const pollDelay = 2000

interface FacesProps {
  partyId?: string
  name?: string
  revision: number
  showName?: boolean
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
          {props.showName && <bdi>{props.name} · </bdi>}
          {t('partyFaces.title')}
        </Button>
      </DialogTrigger>
      <PartyDialogContent className="party-health party-face-review">
        <DialogHeader>
          <DialogTitle>
            {props.name ? `${t('partyFaces.title')} · ${props.name}` : t('partyFaces.title')}
          </DialogTitle>
          <DialogDescription className="sr-only">{t('partyFaces.description')}</DialogDescription>
        </DialogHeader>
        <FacesPanel {...props} />
      </PartyDialogContent>
    </Dialog>
  )
}

/** Read every loaded page, plus the names of the people in it. */
function useFaces({ partyId, name, revision }: FacesProps, unnamedOnly: boolean, queue: FaceQueue) {
  const scope = JSON.stringify([partyId, unnamedOnly, queue])
  const pages = useRef({ scope, count: 1 })
  const names = useRef({ revision, known: HashMap.empty<string, string>() })
  const query = usePartyQuery(scope, revision, async (active) => {
    if (pages.current.scope !== scope) {
      pages.current = { scope, count: 1 }
    }
    const client = await faceClient()
    const read = (page: number) =>
      client['Parties.Faces']({
        action: 'list',
        ...(unnamedOnly ? { unnamedOnly: true } : queue === 'history' ? {} : { queue }),
        ...(partyId ? { partyId } : {}),
        offset: page * pageSize,
        limit: pageSize
      })
    // Never mix rows from two snapshots in the same review batch.
    const report = await read(0)
    const rows = [...report.rows]
    let more = report.rows.length === pageSize && report.total > rows.length
    for (let page = 1; more && page < pages.current.count; page += 1) {
      if (!active()) {
        throw PartyFailure.make({ code: 'cancelled' })
      }
      const next = await read(page)
      if (next.revision !== report.revision) {
        throw PartyFailure.make({ code: 'staleCursor' })
      }
      rows.push(...next.rows)
      more = next.rows.length === pageSize && report.total > rows.length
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
  })
  return {
    ...query,
    more: () => {
      pages.current.count += 1
      query.retry()
    }
  }
}

function FacesPanel(props: FacesProps) {
  const { partyId } = props
  const { t } = useTranslation()
  const [choosing, setChoosing] = useState(false)
  const [queue, setQueue] = useState<FaceQueue>('history')
  const faces = useFaces(props, choosing, queue)
  const report = faces.data?.report
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FailureCode>()
  const [notice, setNotice] = useState<{ text: string; person?: { id: string; name: string } }>()
  const [checked, setChecked] = useState(HashSet.empty<string>())
  const [edited, setEdited] = useState(HashSet.empty<string>())
  const selectionRevision = useRef<number | undefined>(undefined)
  const resetSelection = useCallback(() => {
    setChecked(HashSet.empty())
    setEdited(HashSet.empty())
    selectionRevision.current = undefined
  }, [])
  const [naming, setNaming] = useState<Batch & { from?: string }>()
  const [conflict, setConflict] = useState<Batch>()
  const [deleting, setDeleting] = useState(false)
  const [viewed, setViewed] = useState<{ face: Face; moments: readonly Face[]; title: string }>()
  const feedback = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    if (
      report &&
      selectionRevision.current !== undefined &&
      selectionRevision.current !== report.revision
    ) {
      // Preserve the explicitly edited state so a stale draft cannot revert to naming everyone.
      setChecked(HashSet.empty())
      selectionRevision.current = undefined
      setNotice({ text: t('partyFaces.stale') })
    }
  }, [report, t])
  const scanning = report?.enabled === true && !report.paused && report.pending > 0

  useEffect(() => {
    if (!report?.enabled || report.paused || faces.loading || viewed || naming || conflict) {
      return
    }
    const timer = window.setTimeout(faces.retry, scanning ? pollDelay : 5000)
    return () => window.clearTimeout(timer)
  }, [
    report?.enabled,
    report?.paused,
    scanning,
    faces.loading,
    faces.retry,
    viewed,
    naming,
    conflict
  ])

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
        if (action === 'delete' || action === 'disable') {
          resetSelection()
        }
        if (action === 'delete' || action === 'scan' || action === 'deep') {
          setNotice({ text: t(`partyFaces.done_${action}`) })
        }
      } finally {
        setDeleting(false)
      }
    })

  const apply = (batch: Batch, person?: { id: string; name: string }) =>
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
      if (batch.action === 'approve' && choosing) {
        setChoosing(false)
        setEdited(HashSet.empty())
      }
      // A successful write cannot re-include exceptions in another group.
      setChecked(HashSet.empty())
      selectionRevision.current = undefined
      setNotice({ text: `${t(`partyFaces.done_${batch.action}`)} · ${batch.ids.length}`, person })
    })

  const rows = faces.data?.rows ?? []
  const groups = groupFaces(rows)
  const selected = rows.filter((row) => HashSet.has(checked, row.id))
  const change = (keys: readonly string[], remove: readonly string[], add: readonly string[]) => {
    const next = HashSet.union(
      HashSet.difference(checked, HashSet.fromIterable(remove)),
      HashSet.fromIterable(add)
    )
    if (HashSet.size(next) > batchLimit) {
      setNotice({ text: t('partyFaces.batchLimit') })
      return
    }
    selectionRevision.current = report?.revision
    setEdited((previous) => HashSet.union(previous, HashSet.fromIterable(keys)))
    setChecked(next)
  }
  const locked = busy || !!faces.error
  const queues: readonly FaceQueue[] = partyId
    ? ['history', 'confirmed', 'suggestions', 'references']
    : ['history', 'unassigned', 'groups', 'suggestions', 'ignored']
  const ignored = queue === 'ignored'
  const canHide = ignored || queue === 'groups' || queue === 'suggestions' || queue === 'unassigned'
  const selectionAction = ignored ? 'restore' : 'ignore'
  const unnamed = groups.filter((group) => group.kind === 'unnamed')
  const titleOf = (group: FaceGroup) =>
    group.partyId === null
      ? t('partyFaces.unnamed', { number: unnamed.indexOf(group) + 1 })
      : Option.getOrElse(HashMap.get(faces.data?.names ?? HashMap.empty(), group.partyId), () =>
          t('partyFaces.unknownPerson')
        )

  return (
    <div className="party-face-workspace" data-off={report?.enabled === false}>
      <div className="party-face-sidebar">
        {!choosing && (report?.enabled || !report) && (
          <fieldset aria-label={t('partyFaces.title')} className="party-face-queues">
            {queues.map((value) => {
              const Icon = queueIcons[value]
              return (
                <Button
                  aria-pressed={queue === value}
                  data-testid={`faces-queue-${value}`}
                  disabled={busy}
                  key={value}
                  onClick={() => {
                    if (queue === value) {
                      return
                    }
                    resetSelection()
                    setNotice(undefined)
                    setError(undefined)
                    setQueue(value)
                  }}
                  size="sm"
                  variant="ghost"
                >
                  <Icon aria-hidden="true" strokeWidth={1.75} />
                  {t(`partyFaces.${value}`)}
                </Button>
              )
            })}
          </fieldset>
        )}
      </div>
      <div className="party-health-panel party-face-results">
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
            {notice.person && (
              <PartyFaces
                name={notice.person.name}
                partyId={notice.person.id}
                revision={props.revision}
                showName
              />
            )}
          </p>
        )}
        {(report?.enabled || choosing) && partyId && (
          <label className="party-check">
            <input
              checked={choosing}
              data-testid="faces-choose-references"
              disabled={busy}
              onChange={(event) => {
                resetSelection()
                setChoosing(event.target.checked)
              }}
              type="checkbox"
            />
            {t('partyFaces.chooseReferences', { name: props.name })}
          </label>
        )}
        {!report && faces.loading && <p role="status">{t('parties.loading')}</p>}
        {report && (
          <>
            {report.enabled && (
              <div className="party-face-scope">
                <div className="party-row" data-testid="faces-counts" role="status">
                  <span>
                    {t('partyFaces.total')} ·{' '}
                    {t('partyFaces.counts', { faces: report.total, files: report.totalFiles })}
                  </span>
                  <span>
                    {t('partyFaces.loaded')} · {t('partyFaces.counts', faceCounts(rows))}
                  </span>
                  <strong>
                    {t('partyFaces.selected')} · {t('partyFaces.counts', faceCounts(selected))}
                  </strong>
                </div>
                {rows.length > 0 && (
                  <div className="party-row">
                    <Button
                      aria-disabled={selected.length === rows.length || undefined}
                      data-testid="faces-select-loaded"
                      disabled={locked || rows.length > batchLimit}
                      onClick={() =>
                        selected.length !== rows.length &&
                        change(
                          groups.map((g) => g.key),
                          [],
                          rows.map((row) => row.id)
                        )
                      }
                      size="sm"
                      variant="outline"
                    >
                      {t('partyFaces.selectLoaded')}
                    </Button>
                    <Button
                      aria-disabled={selected.length === 0 || undefined}
                      data-testid="faces-clear"
                      disabled={locked}
                      onClick={() =>
                        selected.length > 0 &&
                        change(
                          groups.map((g) => g.key),
                          rows.map((row) => row.id),
                          []
                        )
                      }
                      size="sm"
                      variant="ghost"
                    >
                      {t('partyFaces.clearSelection')}
                    </Button>
                    {canHide && !choosing && (
                      <Button
                        data-testid={`faces-${selectionAction}`}
                        disabled={locked || selected.length === 0}
                        onClick={() =>
                          void apply({
                            action: selectionAction,
                            revision: report.revision,
                            ids: selected.map((row) => row.id)
                          })
                        }
                        size="sm"
                        variant="outline"
                      >
                        {t(`partyFaces.${selectionAction}`)} · {selected.length}
                      </Button>
                    )}
                    {rows.length > batchLimit && <span>{t('partyFaces.batchLimit')}</span>}
                  </div>
                )}
              </div>
            )}
            {report.enabled && !faces.loading && !faces.error && groups.length === 0 && (
              <EmptyPartyView>
                {t(
                  scanning
                    ? 'partyFaces.waiting'
                    : queue === 'history'
                      ? 'partyFaces.empty'
                      : 'partyFaces.queueEmpty'
                )}
              </EmptyPartyView>
            )}
            {report.enabled &&
              !ignored &&
              (choosing || groups.some((group) => group.kind !== 'unnamed')) && (
                <p className="party-muted">{t('partyFaces.referenceHelp')}</p>
              )}
            {report.enabled &&
              groups.map((group) => (
                <FaceGroupSection
                  busy={locked}
                  checked={checked}
                  choosing={choosing}
                  edited={HashSet.has(edited, group.key)}
                  group={group}
                  ignored={ignored}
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
                  onCheck={(ids, add) => change([group.key], add ? [] : ids, add ? ids : [])}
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
                  onReplace={(ids) =>
                    change(
                      [group.key],
                      group.detections.map((row) => row.id),
                      ids
                    )
                  }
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
              void apply({ action, ids, revision, partyId: party.id }, party)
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
      {report && (
        <FaceControls
          busy={busy}
          onControl={(action) => void control(action)}
          onDelete={partyId ? undefined : () => setDeleting(true)}
          report={report}
        />
      )}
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
    <section
      aria-label={t('partyFaces.settings')}
      className="party-health-panel party-face-controls"
    >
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
          {pending > 0 && (
            <progress aria-label={t('partyFaces.title')} max={Math.max(1, all)} value={finished} />
          )}
        </div>
      )}
      <details className="party-face-settings" open={!enabled}>
        <summary>{t('partyFaces.settings')}</summary>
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
      </details>
    </section>
  )
}

function FaceGroupSection({
  busy,
  checked,
  edited,
  ignored,
  onReplace,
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
  edited: boolean
  ignored: boolean
  onReplace: (ids: readonly string[]) => void
  group: FaceGroup
  onApply: (action: FaceDecision, ids: readonly string[]) => void
  onCheck: (ids: readonly string[], add: boolean) => void
  onDeep: (id: string) => void
  onName: (action: FaceDecision, ids: readonly string[]) => void
  onOpen: (face: Face, moments: readonly Face[]) => void
  title: string
}) {
  const { t } = useTranslation()
  const { detections: faces, images, kind, videos } = group
  const selected = faces.filter((face) => HashSet.has(checked, face.id))
  const idsOf = (rows: readonly Face[]) => rows.map((face) => face.id)
  const unconfirmed = idsOf(selected.filter((face) => face.suggested || !face.confirmed))
  const candidates = idsOf(selected.filter((face) => !face.reference))
  // Once edited, an empty batch stays empty until the reviewer resets it.
  const trimming = kind === 'unnamed' && !choosing && !ignored
  const included = edited ? selected : faces
  const unnamed = idsOf(included)
  const action = (
    id: string,
    label: string,
    ids: readonly string[],
    run: (ids: readonly string[]) => void
  ) => (
    <Button
      aria-label={`${label} · ${title} · ${ids.length}`}
      data-testid={`faces-${id}`}
      disabled={busy || ids.length === 0 || ids.length > batchLimit}
      onClick={() => run(ids)}
      size="sm"
      variant={id === 'assign' || id === 'confirm' ? 'default' : 'outline'}
    >
      {label} · {ids.length}
    </Button>
  )
  const tiles = (rows: readonly Face[], video = 0, offset = 0) => (
    <ul className="party-gallery party-faces">
      {rows.map((face, index) => {
        const label =
          face.kind === 'video'
            ? [
                title,
                t('parties.kind_video'),
                video,
                formatClock(face.seconds),
                offset + index + 1
              ].join(' · ')
            : [title, t('parties.kind_image'), index + 1].join(' · ')
        return (
          <li data-excluded={trimming && edited && !HashSet.has(checked, face.id)} key={face.id}>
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
                {face.kind === 'video' && (
                  <span className="party-face-clock">{formatClock(face.seconds)}</span>
                )}
              </span>
            </button>
            {trimming && (
              <Button
                aria-label={`${t(edited && !HashSet.has(checked, face.id) ? 'partyFaces.include' : 'partyFaces.exclude')} · ${label}`}
                data-testid={
                  edited && !HashSet.has(checked, face.id) ? 'faces-include' : 'faces-exclude'
                }
                disabled={busy || (!edited && faces.length > batchLimit)}
                onClick={() =>
                  edited && !HashSet.has(checked, face.id)
                    ? onCheck([face.id], true)
                    : onReplace(unnamed.filter((id) => id !== face.id))
                }
                size="sm"
                variant="ghost"
              >
                {t(
                  edited && !HashSet.has(checked, face.id)
                    ? 'partyFaces.include'
                    : 'partyFaces.exclude'
                )}
              </Button>
            )}
            <span className="party-tile-label">
              <small className="party-tile-status">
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
          {!trimming && (
            <span className="party-count">{t('partyFaces.counts', faceCounts(faces))}</span>
          )}
        </h3>
        <label className="party-check">
          <input
            aria-label={`${t('partyFaces.selectAll')} · ${title}`}
            checked={selected.length === faces.length}
            data-testid="faces-select-all"
            disabled={busy || faces.length > batchLimit}
            onChange={(event) => onCheck(idsOf(faces), event.target.checked)}
            type="checkbox"
          />
          {t('partyFaces.selectAll')}
        </label>
      </div>
      {trimming && (
        <div className="party-row party-face-draft">
          <span data-testid="faces-included" role="status">
            {t('partyFaces.remaining')} · {t('partyFaces.counts', faceCounts(included))}
          </span>
          {edited && (
            <Button
              aria-label={`${t('partyFaces.reset')} · ${title}`}
              data-testid="faces-reset"
              disabled={busy || faces.length > batchLimit}
              onClick={() => onReplace(idsOf(faces))}
              size="sm"
              variant="ghost"
            >
              {t('partyFaces.reset')}
            </Button>
          )}
          {action('assign', t('partyFaces.assign'), unnamed, (ids) => onName('assign', ids))}
        </div>
      )}
      <div className="party-face-sources" data-paired={images.length === 1 && videos.length === 1}>
        {images.length > 0 && (
          <div className="party-face-video party-face-stills">
            <h4>{t('parties.kind_image')}</h4>
            {tiles(images)}
          </div>
        )}
        {videos.map(({ itemId, faceId, moments, extra }, videoIndex) => (
          <div className="party-face-video" key={itemId}>
            <div className="party-row party-between">
              <h4>
                {t('parties.kind_video')} {videoIndex + 1} · {t('partyFaces.moments')}{' '}
                {moments.length}
              </h4>
              <Button
                aria-label={`${t('partyFaces.deep')} · ${title} · ${t('parties.kind_video')} ${videoIndex + 1}`}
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
            {tiles(moments, videoIndex + 1)}
            {extra.length > 0 && (
              <details open={trimming}>
                <summary>
                  {t('partyFaces.detections')} · {extra.length}
                </summary>
                {tiles(extra, videoIndex + 1, moments.length)}
              </details>
            )}
          </div>
        ))}
      </div>
      {!(ignored || trimming) && (
        <div className="party-row party-face-actions">
          {kind === 'suggested' &&
            action('reject', t('partyFaces.reject'), idsOf(selected), (ids) =>
              onApply('reject', ids)
            )}
          {(kind === 'suggested' || unconfirmed.length > 0) &&
            kind !== 'unnamed' &&
            action('confirm', t('partyFaces.confirm'), unconfirmed, (ids) =>
              onApply('confirm', ids)
            )}
          {(kind !== 'unnamed' || choosing) &&
            action('approve', t('partyFaces.approve'), candidates, (ids) =>
              onApply('approve', ids)
            )}
          {kind === 'named' && (
            <>
              {action('move', t('partyFaces.move'), idsOf(selected), (ids) =>
                onName('correct', ids)
              )}
              {action('remove', t('partyFaces.remove'), idsOf(selected), (ids) =>
                onApply('correct', ids)
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}
