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
  RefreshCw,
  ScanFace,
  ScanLine,
  ScanSearch,
  UserRoundSearch,
  UsersRound
} from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FailureCode, PartyLabel } from '../../../../shared/Parties.model'
import { PartyFailure } from '../../../../shared/Parties.model'
import { faceLimit } from '../../../../shared/PartyFaces.model'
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
  type FaceView,
  faceCounts,
  faceLabels,
  groupFaces
} from './PartyFaces.model'
import { failureCode, usePageVisible, usePartyPoll, usePartyQuery } from './PartyQueries'
import { EmptyPartyView, PartyDialogContent, PartyError } from './PartyUI'

const pageSize = 48
const viewIcons = {
  history: Images,
  unassigned: ScanLine,
  groups: UsersRound,
  suggestions: UserRoundSearch,
  ignored: EyeOff,
  confirmed: CircleCheck,
  references: BookmarkCheck
}
const libraryViews: readonly FaceView[] = [
  'history',
  'unassigned',
  'groups',
  'suggestions',
  'ignored'
]
const personViews: readonly FaceView[] = ['history', 'confirmed', 'suggestions', 'references']
/** Only a face without a confirmed name can be ignored. */
const hidingViews: readonly FaceView[] = ['unassigned', 'groups', 'suggestions', 'ignored']

type Person = Pick<PartyLabel, 'id' | 'name'>

interface FacesProps {
  partyId?: string
  name?: string
  /** Put the name on the button too, where the page around it does not show the person. */
  showName?: boolean
  /** Open the suggestions first, from the page that asks who appears. */
  suggestions?: boolean
  /** Show the files in which this person is confirmed. */
  onShowConfirmed?: () => void
}

interface Batch {
  action: FaceDecision
  ids: readonly string[]
  partyId?: string
  from?: string
  decision?: 'keep' | 'review'
  /** The mark of the file answers that the decision is about. */
  answers?: string
}

/** Review recognized faces for the whole library, or for one person. */
export function PartyFaces(props: FacesProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { onShowConfirmed, suggestions } = props
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger asChild>
        <Button
          data-testid={suggestions ? 'faces-open-suggestions' : 'faces-open'}
          size="sm"
          variant="outline"
        >
          <ScanFace aria-hidden="true" />
          {props.showName && <bdi>{props.name} · </bdi>}
          {t(suggestions ? 'partyPeople.faces' : 'partyFaces.title')}
        </Button>
      </DialogTrigger>
      <PartyDialogContent className="party-health party-face-review">
        <DialogHeader>
          <DialogTitle>
            {props.name ? `${t('partyFaces.title')} · ${props.name}` : t('partyFaces.title')}
          </DialogTitle>
          <DialogDescription className="sr-only">{t('partyFaces.description')}</DialogDescription>
        </DialogHeader>
        <FacesPanel
          {...props}
          onShowConfirmed={
            onShowConfirmed &&
            (() => {
              setOpen(false)
              onShowConfirmed()
            })
          }
        />
      </PartyDialogContent>
    </Dialog>
  )
}

interface Notice {
  text: string
  /**
   * `result` takes the focus, because the pressed button disappears. `request` ends with the scan,
   * and `limit` with the next change of the selection.
   */
  kind: 'result' | 'request' | 'limit'
  /** The person who got the faces. The notice links to them. */
  person?: Person
  /** The person of this page is confirmed in more files now. */
  confirmed?: boolean
}

/** One change at a time for the whole dialog, with one place for its outcome. */
function useFaceAction(settled: () => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ code: FailureCode; message?: string }>()
  const [notice, setNotice] = useState<Notice>()
  const clear = () => {
    setError(undefined)
    setNotice(undefined)
  }
  const run = async (
    task: () => Promise<Notice | undefined>,
    explain?: (code: FailureCode) => string | undefined
  ) => {
    if (busy) {
      return
    }
    setBusy(true)
    clear()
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
  return { busy, clear, error, notice, run, setNotice }
}

type FaceAction = ReturnType<typeof useFaceAction>

function FacesPanel(props: FacesProps) {
  const { name, onShowConfirmed, partyId } = props
  const { t } = useTranslation()
  const [deleting, setDeleting] = useState(false)
  const [view, setView] = useState<FaceView>(props.suggestions ? 'suggestions' : 'history')
  const [choosing, setChoosing] = useState(false)
  const status = usePartyQuery('status', 0, async () =>
    (await faceClient())['Parties.Faces']({ action: 'status' })
  )
  const action = useFaceAction(status.retry)
  const { busy, clear, error, notice, run, setNotice } = action
  const feedback = useRef<HTMLParagraphElement>(null)
  const report = status.data
  const scanning = report?.enabled === true && !report.paused && report.pending > 0
  const visible = usePageVisible(status.retry)
  usePartyPoll(status, report?.enabled && !report.paused && visible, scanning ? 2000 : 5000)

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

  const show = (next: FaceView, references: boolean) => {
    clear()
    setView(next)
    setChoosing(references)
  }
  const control = (request: FaceControl) =>
    run(async () => {
      try {
        const client = await faceClient()
        await client['Parties.Faces']({
          action: request,
          ...(request === 'delete' ? { confirmed: true } : {})
        })
      } finally {
        setDeleting(false)
      }
      return request === 'delete' || request === 'scan'
        ? {
            text: t(`partyFaces.done_${request}`),
            kind: request === 'delete' ? 'result' : 'request'
          }
        : undefined
    })

  return (
    <div className="party-face-workspace" data-off={report?.enabled === false}>
      {report?.enabled && (
        <div className="party-face-sidebar">
          <fieldset aria-label={t('partyFaces.title')} className="party-face-queues">
            {(partyId ? personViews : libraryViews).map((value) => {
              const Icon = viewIcons[value]
              const current = view === value && !choosing
              return (
                <Button
                  aria-pressed={current}
                  data-testid={`faces-queue-${value}`}
                  disabled={busy}
                  key={value}
                  onClick={() => {
                    if (!current) {
                      show(value, false)
                    }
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
        </div>
      )}
      <div className="party-health-panel party-face-results">
        <div className="party-face-feedback">
          <PartyError code={error?.code} message={error?.message} />
          {!report?.enabled && <PartyError code={status.error} retry={status.retry} />}
          {notice && (
            <div className="party-notice">
              <p data-testid="faces-notice" ref={feedback} role="status" tabIndex={-1}>
                {notice.text}
              </p>
              {notice.person && (
                <PartyFaces name={notice.person.name} partyId={notice.person.id} showName />
              )}
              {notice.confirmed && onShowConfirmed && (
                <Button
                  data-testid="faces-show-confirmed"
                  onClick={onShowConfirmed}
                  size="sm"
                  variant="outline"
                >
                  {t('partyPeople.showConfirmed')}
                </Button>
              )}
            </div>
          )}
        </div>
        {!report && status.loading && <p role="status">{t('parties.loading')}</p>}
        {report?.enabled && partyId && (
          <label className="party-check">
            <input
              checked={choosing}
              data-testid="faces-choose-references"
              disabled={busy}
              onChange={(event) => show(view, event.target.checked)}
              type="checkbox"
            />
            {t('partyFaces.chooseReferences', { name })}
          </label>
        )}
        {report?.enabled && (
          // Another view is another question, so it starts with an empty selection.
          <FaceReview
            action={action}
            choosing={choosing}
            key={choosing ? 'choosing' : view}
            latest={report.revision}
            name={name}
            onChosen={() => setChoosing(false)}
            partyId={partyId}
            scanning={scanning}
            status={status}
            view={view}
          />
        )}
      </div>
      {report && (
        <FaceControls
          busy={busy}
          onControl={(request) => void control(request)}
          onDelete={partyId ? undefined : () => setDeleting(true)}
          report={report}
        />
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

interface ViewProps {
  partyId?: string
  name?: string
  view: FaceView
  /** Unnamed faces of the whole library, to find examples of one person. */
  choosing: boolean
}

/** Read as many faces as are on screen, plus the names of the people in them. */
function useFaces({ choosing, name, partyId, view }: ViewProps) {
  const wanted = useRef(pageSize)
  // Only the next page reuses names. Every other read asks again, because a person can have a new name.
  const reused = useRef(HashMap.empty<string, string>())
  const query = usePartyQuery('faces', 0, async (active) => {
    let names = reused.current
    reused.current = HashMap.empty()
    const client = await faceClient()
    const read = (offset: number, limit: number) =>
      client['Parties.Faces']({
        action: 'list',
        ...(choosing ? { unnamedOnly: true } : view === 'history' ? {} : { queue: view }),
        ...(partyId ? { partyId } : {}),
        offset,
        limit
      })
    // A scan can add faces between two reads. The first revision then offers another update.
    const { revision, ...first } = await read(0, Math.min(faceLimit, wanted.current))
    const rows = [...first.rows]
    let { total, totalFiles } = first
    while (rows.length < Math.min(wanted.current, total)) {
      if (!active()) {
        throw PartyFailure.make({ code: 'cancelled' })
      }
      const next = await read(rows.length, Math.min(faceLimit, wanted.current - rows.length))
      if (next.rows.length === 0) {
        break
      }
      rows.push(...next.rows)
      total = next.total
      totalFiles = next.totalFiles
    }
    if (partyId && name) {
      names = HashMap.set(names, partyId, name)
    }
    const known = names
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
          names = HashMap.set(names, party.id, party.name)
        }
      }
    }
    const faces = Arr.dedupeWith(rows, (left, right) => left.id === right.id)
    return {
      faces,
      names,
      revision,
      total: Math.max(total, faces.length),
      totalFiles: Math.max(totalFiles, faceCounts(faces).files)
    }
  })
  const { data, retry } = query
  return {
    ...query,
    more: () => {
      wanted.current = (data?.faces.length ?? 0) + pageSize
      reused.current = data?.names ?? HashMap.empty()
      retry()
    }
  }
}

/** The faces change only on request, so that a running scan never moves what someone is judging. */
function FaceReview({
  action,
  latest,
  onChosen,
  scanning,
  status,
  ...shown
}: ViewProps & {
  action: FaceAction
  latest: number
  /** The faces became references, so the question is answered. */
  onChosen: () => void
  scanning: boolean
  /** The read behind the controls. It often fails together with the list, for the same reason. */
  status: { error?: FailureCode; retry: () => void }
}) {
  const { t } = useTranslation()
  const { choosing, partyId, view } = shown
  const list = useFaces(shown)
  const [checked, setChecked] = useState(HashSet.empty<string>())
  // Faces of the groups that someone trimmed. Such a group never goes back to all of its faces by itself.
  const [edited, setEdited] = useState(HashSet.empty<string>())
  const [naming, setNaming] = useState<Batch>()
  const [conflict, setConflict] = useState<{ batch: Batch; person?: Person }>()
  // The group instead of its title, so that the open viewer follows a change of the language.
  const [viewed, setViewed] = useState<{
    face: Face
    group: FaceGroup
    moments: readonly Face[]
    number: number
  }>()
  // The notice about a confirmation takes the focus instead of the photo that was just answered.
  const answered = useRef(false)
  // The outcome of a decision closes the open photo or shows up in it, so neither may change meanwhile.
  const deciding = useRef(false)
  const { data, error, loading, retry } = list
  // Rows that are being replaced can be outdated. They stay readable, but take no decisions.
  const busy = action.busy || loading
  const outdated = data !== undefined && latest > data.revision
  const failed = [list, status].filter((query) => query.error !== undefined)
  const empty = data?.faces.length === 0
  const rows = data?.faces ?? []
  const groups = groupFaces(rows)
  const selected = rows.filter((face) => HashSet.has(checked, face.id))
  // A refused answer reads the list again. By then the open face can have a name, or be gone.
  const asked = rows.some(
    (face) => face.id === viewed?.face.id && face.suggested && face.partyId === viewed.group.partyId
  )

  useEffect(() => {
    if (empty && outdated && !loading && !error) {
      retry()
    }
  }, [empty, outdated, loading, error, retry])

  const select = (next: HashSet.HashSet<string>, trimmed: readonly Face[] = []) => {
    if (HashSet.size(next) > faceLimit) {
      action.setNotice({ text: t('partyFaces.batchLimit'), kind: 'limit' })
      return
    }
    action.setNotice((notice) => (notice?.kind === 'limit' ? undefined : notice))
    setEdited((previous) =>
      HashSet.union(previous, HashSet.fromIterable(trimmed.map((face) => face.id)))
    )
    setChecked(next)
  }

  const apply = async (batch: Batch, person?: Person) => {
    deciding.current = true
    await action.run(
      async () => {
        try {
          await (await faceClient())['Parties.Faces'](batch)
        } catch (reason) {
          // Only the question about the last appearance names the answers that it is about.
          if (reason instanceof PartyFailure && reason.answers) {
            setConflict({ batch: { ...batch, answers: reason.answers }, person })
            return
          }
          setConflict(undefined)
          throw reason
        }
        setConflict(undefined)
        const applied = HashSet.fromIterable(batch.ids)
        const done = groups
          .filter((group) => group.faces.some((face) => HashSet.has(applied, face.id)))
          .flatMap((group) => group.faces.map((face) => face.id))
        // The other groups keep their selection and the faces that were left out.
        setChecked((previous) => HashSet.difference(previous, applied))
        setEdited((previous) => HashSet.difference(previous, HashSet.fromIterable(done)))
        if (batch.action === 'approve' && choosing) {
          onChosen()
        }
        answered.current = true
        setViewed(undefined)
        return {
          text: `${t(`partyFaces.done_${batch.action}`)} · ${batch.ids.length}`,
          kind: 'result',
          person,
          confirmed: batch.action === 'confirm' && batch.partyId === partyId
        }
      },
      (code) =>
        code === 'missing' || code === 'changed' || code === 'conflict'
          ? t(`partyFaces.error_${code}`)
          : undefined
    )
    deciding.current = false
    // A refused decision can mean that some faces are gone. The others keep their selection.
    retry()
  }

  const deepen = (itemId: string) =>
    action.run(async () => {
      await (await faceClient())['Parties.Faces']({ action: 'deep', itemId })
      return { text: t('partyFaces.done_deep'), kind: 'request' }
    })

  const unnamed = groups.filter((group) => group.kind === 'unnamed')
  /** One person can have a suggested and a named group, so the title tells them apart. */
  const titleOf = ({ kind, partyId: person }: FaceGroup, number: number) => {
    if (person === null) {
      return t('partyFaces.unnamed', { number })
    }
    const known = Option.getOrElse(HashMap.get(data?.names ?? HashMap.empty(), person), () =>
      t('partyFaces.unknownPerson')
    )
    return kind === 'suggested' ? t('partyFaces.suggestion', { name: known }) : known
  }
  const ignored = view === 'ignored' && !choosing
  const hide = ignored ? 'restore' : 'ignore'
  // The scan can still add to these views. The others change only with a decision.
  const growing =
    scanning &&
    (choosing || view === 'history' || (view !== 'ignored' && hidingViews.includes(view)))
  const nothing = view === 'history' && !choosing ? 'partyFaces.empty' : 'partyFaces.queueEmpty'
  /** Keep the focus on a button that has nothing to do right now. */
  const soft = (id: string, label: string, ready: boolean, run: () => void) => (
    <Button
      aria-disabled={busy || !ready}
      data-testid={`faces-${id}`}
      onClick={() => {
        if (!busy && ready) {
          run()
        }
      }}
      size="sm"
      variant={id === 'clear' ? 'ghost' : 'outline'}
    >
      {id === 'latest' && <RefreshCw aria-hidden="true" />}
      {label}
    </Button>
  )

  return (
    <>
      {data && (
        <div className="party-face-scope">
          <div className="party-row" data-testid="faces-counts" role="status">
            <span>
              {t('partyFaces.total')} ·{' '}
              {t('partyFaces.counts', { faces: data.total, files: data.totalFiles })}
            </span>
            <span>
              {t('partyFaces.loaded')} · {t('partyFaces.counts', faceCounts(rows))}
            </span>
            <strong>
              {t('partyFaces.selected')} · {t('partyFaces.counts', faceCounts(selected))}
            </strong>
          </div>
          <div className="party-row">
            {!empty && (
              <>
                {soft(
                  'select-loaded',
                  t('partyFaces.selectLoaded'),
                  selected.length < rows.length && rows.length <= faceLimit,
                  () => select(HashSet.fromIterable(rows.map((face) => face.id)))
                )}
                {soft('clear', t('partyFaces.clearSelection'), selected.length > 0, () =>
                  select(HashSet.empty(), rows)
                )}
                {hidingViews.includes(view) && !choosing && (
                  <Button
                    data-testid={`faces-${hide}`}
                    disabled={busy || selected.length === 0}
                    onClick={() =>
                      void apply({ action: hide, ids: selected.map((face) => face.id) })
                    }
                    size="sm"
                    variant="outline"
                  >
                    {t(`partyFaces.${hide}`)} · {selected.length}
                  </Button>
                )}
              </>
            )}
            {/* It stays in place and keeps the focus. Only its state follows the scan. */}
            {soft('latest', t('partyFaces.latest'), outdated, retry)}
          </div>
          {rows.length > faceLimit && <p className="party-muted">{t('partyFaces.batchLimit')}</p>}
        </div>
      )}
      {Arr.dedupe(failed.map((query) => query.error)).map((code) => (
        <PartyError
          code={code}
          key={code}
          retry={() => {
            for (const query of failed) {
              query.retry()
            }
          }}
        />
      ))}
      {!data && loading && <p role="status">{t('parties.loading')}</p>}
      {empty && <EmptyPartyView>{t(growing ? 'partyFaces.waiting' : nothing)}</EmptyPartyView>}
      {!ignored && groups.some((group) => choosing || group.kind !== 'unnamed') && (
        <p className="party-muted">{t('partyFaces.referenceHelp')}</p>
      )}
      {groups.map((group) => {
        const number = unnamed.indexOf(group) + 1
        return (
          <FaceGroupSection
            busy={busy}
            checked={checked}
            choosing={choosing}
            edited={group.faces.some((face) => HashSet.has(edited, face.id))}
            group={group}
            ignored={ignored}
            key={group.key}
            onApply={(decision, ids) => {
              const target = choosing ? partyId : group.partyId
              void apply({
                action: decision,
                ids,
                ...(target && (decision === 'correct' ? { from: target } : { partyId: target }))
              })
            }}
            onDeep={(itemId) => void deepen(itemId)}
            onName={(decision, ids) =>
              setNaming({
                action: decision,
                ids,
                ...(group.partyId ? { from: group.partyId } : {})
              })
            }
            onOpen={(face, moments) => {
              if (deciding.current) {
                return
              }
              action.clear()
              answered.current = false
              setViewed({ face, group, moments, number })
            }}
            onSelect={(ids) =>
              select(
                HashSet.union(
                  HashSet.difference(
                    checked,
                    HashSet.fromIterable(group.faces.map((face) => face.id))
                  ),
                  HashSet.fromIterable(ids)
                ),
                group.faces
              )
            }
            title={titleOf(group, number)}
          />
        )
      })}
      {data !== undefined && rows.length < data.total && (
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
          onChoose={({ id, name }) => {
            setNaming(undefined)
            void apply({ ...naming, partyId: id }, { id, name })
          }}
        />
      )}
      {conflict && (
        <FaceConflict
          busy={action.busy}
          close={() => setConflict(undefined)}
          count={conflict.batch.ids.length}
          decide={(decision) => void apply({ ...conflict.batch, decision }, conflict.person)}
        />
      )}
      {viewed && (
        <FaceViewer
          close={() => {
            if (!deciding.current) {
              setViewed(undefined)
            }
          }}
          face={viewed.face}
          finalFocus={() => !answered.current}
          moments={viewed.moments}
          question={
            // An ignored face has to be restored before anyone can say who it is.
            !ignored && viewed.group.kind === 'suggested' && viewed.face.kind === 'image'
              ? (ready) => (
                  <>
                    <p className="party-muted">{t('partyPeople.faceHelp')}</p>
                    <PartyError code={action.error?.code} message={action.error?.message} />
                    <div className="party-actions">
                      <Button
                        data-testid="faces-back"
                        disabled={action.busy}
                        onClick={() => setViewed(undefined)}
                        variant="outline"
                      >
                        {t('partyPeople.back')}
                      </Button>
                      <Button
                        data-testid="faces-confirm-one"
                        disabled={busy || !(ready && asked)}
                        onClick={() =>
                          void apply({
                            action: 'confirm',
                            ids: [viewed.face.id],
                            ...(viewed.group.partyId ? { partyId: viewed.group.partyId } : {})
                          })
                        }
                      >
                        {t('partyFaces.confirm')}
                      </Button>
                    </div>
                  </>
                )
              : undefined
          }
          title={titleOf(viewed.group, viewed.number)}
        />
      )}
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
  // Nothing happens until someone uses one of the controls, so they must be in view.
  const needed = !enabled || paused || total === 0
  const [open, setOpen] = useState(needed)
  useEffect(() => {
    if (needed) {
      setOpen(true)
    }
  }, [needed])
  return (
    <section
      aria-label={t('partyFaces.settings')}
      className="party-health-panel party-face-controls"
    >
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
      <details
        className="party-face-settings"
        data-testid="faces-settings"
        onToggle={(event) => setOpen(event.currentTarget.open)}
        open={open}
      >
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
      </details>
    </section>
  )
}

function FaceGroupSection({
  busy,
  checked,
  choosing,
  edited,
  group,
  ignored,
  onApply,
  onDeep,
  onName,
  onOpen,
  onSelect,
  title
}: {
  busy: boolean
  choosing: boolean
  checked: HashSet.HashSet<string>
  edited: boolean
  group: FaceGroup
  ignored: boolean
  onApply: (action: FaceDecision, ids: readonly string[]) => void
  onDeep: (itemId: string) => void
  onName: (action: FaceDecision, ids: readonly string[]) => void
  onOpen: (face: Face, moments: readonly Face[]) => void
  /** Replace the selection inside this group. */
  onSelect: (ids: readonly string[]) => void
  title: string
}) {
  const { t } = useTranslation()
  const { faces, images, kind, total, videos } = group
  const partial = faces.length < total
  const all = partial
    ? t('partyFaces.selectShown', { shown: faces.length })
    : t('partyFaces.selectAll')
  const selected = faces.filter((face) => HashSet.has(checked, face.id))
  const idsOf = (rows: readonly Face[]) => rows.map((face) => face.id)
  const unconfirmed = idsOf(selected.filter((face) => face.suggested || !face.confirmed))
  const candidates = idsOf(selected.filter((face) => !face.reference))
  // Naming a whole group is the usual case, so it needs no selection. Once someone changed what
  // belongs to it, only the selected faces count, even when none is left.
  const naming = kind === 'unnamed' && !choosing && !ignored
  const trimmed = edited || selected.length > 0
  const included = trimmed ? selected : faces
  const labels = faceLabels(faces, (face) =>
    [title, face.file, ...(face.kind === 'video' ? [formatClock(face.seconds)] : [])].join(' · ')
  )
  const action = (
    id: string,
    label: string,
    ids: readonly string[],
    run: (ids: readonly string[]) => void
  ) => (
    <Button
      aria-label={`${label} · ${ids.length} · ${title}`}
      data-testid={`faces-${id}`}
      disabled={busy || ids.length === 0 || ids.length > faceLimit}
      onClick={() => run(ids)}
      size="sm"
      variant={id === 'assign' || id === 'confirm' ? 'default' : 'outline'}
    >
      {label} · {ids.length}
    </Button>
  )
  const tiles = (rows: readonly Face[]) => (
    <ul className="party-gallery party-faces">
      {rows.map((face) => {
        const label = Option.getOrElse(HashMap.get(labels, face.id), () => title)
        const isChecked = HashSet.has(checked, face.id)
        const excluded = naming && trimmed && !isChecked
        const change = excluded ? 'include' : 'exclude'
        return (
          <li data-excluded={excluded || undefined} key={face.id}>
            <input
              aria-label={t('partyFaces.select', { name: label })}
              checked={isChecked}
              className="party-file-select"
              data-testid="faces-select"
              disabled={busy}
              onChange={(event) => {
                const rest = idsOf(selected).filter((id) => id !== face.id)
                onSelect(event.target.checked ? [...rest, face.id] : rest)
              }}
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
            <span className="party-tile-label">
              {face.kind === 'image' && (
                <strong title={face.file}>
                  <bdi>{face.file}</bdi>
                </strong>
              )}
              <small className="party-tile-status">
                {kind === 'named' && face.confirmed && (
                  <span className="party-confirmed">{t('partyFaces.confirmed')}</span>
                )}
                {face.reference && <span>{t('partyFaces.reference')}</span>}
              </small>
            </span>
            {naming && (
              <Button
                aria-label={`${t(`partyFaces.${change}`)} · ${label}`}
                data-testid={`faces-${change}`}
                disabled={busy}
                onClick={() => {
                  const others = idsOf(included).filter((id) => id !== face.id)
                  onSelect(excluded ? [...others, face.id] : others)
                }}
                size="sm"
                variant="ghost"
              >
                {t(`partyFaces.${change}`)}
              </Button>
            )}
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
          {kind === 'suggested' ? title : <bdi>{title}</bdi>}{' '}
          {(partial || !naming) && (
            <span className="party-count">
              {partial
                ? t('partyFaces.shown', { shown: faces.length, total })
                : t('partyFaces.counts', faceCounts(faces))}
            </span>
          )}
        </h3>
        <label className="party-check">
          <input
            aria-label={`${all} · ${title}`}
            checked={selected.length === faces.length}
            data-testid="faces-select-all"
            disabled={busy || faces.length > faceLimit}
            onChange={(event) => onSelect(event.target.checked ? idsOf(faces) : [])}
            type="checkbox"
          />
          {all}
        </label>
      </div>
      {naming && (
        <div className="party-row party-face-draft">
          <span data-testid="faces-included" role="status">
            {t('partyFaces.remaining')} · {t('partyFaces.counts', faceCounts(included))}
          </span>
          {edited && (
            <Button
              aria-label={`${t('partyFaces.reset')} · ${title}`}
              data-testid="faces-reset"
              disabled={busy || faces.length > faceLimit}
              onClick={() => onSelect(idsOf(faces))}
              size="sm"
              variant="ghost"
            >
              {t('partyFaces.reset')}
            </Button>
          )}
          {action('assign', t('partyFaces.assign'), idsOf(included), (ids) =>
            onName('assign', ids)
          )}
        </div>
      )}
      <div className="party-face-sources" data-paired={images.length === 1 && videos.length === 1}>
        {images.length > 0 && (
          <div className="party-face-video">
            <h4>{t('parties.kind_image')}</h4>
            {tiles(images)}
          </div>
        )}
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
                aria-label={`${t('partyFaces.deep')} · ${file} · ${title}`}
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
      </div>
      {!(ignored || naming) && (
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
          {action('approve', t('partyFaces.approve'), candidates, (ids) => onApply('approve', ids))}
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
