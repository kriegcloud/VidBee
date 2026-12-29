import type { TFunction } from 'i18next'
import { Scissors, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { type FailureCode, PartyFailure } from '../../../../shared/Parties.model'
import {
  type Crop,
  type CurationRequest,
  type Dashboard,
  type Edit,
  inspectCaption,
  textLimits,
  wholeImage
} from '../../../../shared/PartyCuration.model'
import {
  coverageAngles as angles,
  auditCaptions,
  coverageGaps,
  captionProfiles as profiles,
  qualityWarnings,
  trainingRows
} from '../../../../shared/PartyCurationRules.model'
import { Button } from '../../components/ui/button'
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import { partyClient } from '../../runtime/PartyClient.entry'
import { PartyQualityPreflight } from './PartyQualityPreflight'
import { failureCode, fileName, libraryChanged, usePartyQuery } from './PartyQueries'
import { PartyDialogContent, PartyError, TooLong } from './PartyUI'

export type Row = Dashboard['rows'][number]
export const version = ({ partyId, generation, revision, draftVersion }: Dashboard) => ({
  partyId,
  generation,
  revision,
  draftVersion
})
export const name = (row: Row) =>
  fileName(row.source.copies.find((c) => c.available)?.path ?? row.source.itemId)
const cropEdges = ['left', 'top', 'right', 'bottom'] as const
export const blankEdit = (itemId: string): Edit => ({
  itemId,
  crop: wholeImage,
  decision: 'review',
  session: '',
  framing: '',
  angle: '',
  outfit: '',
  notes: '',
  h3: '',
  krea: ''
})
const savedText = (data: Dashboard, row: Row) => ({
  draftVersion: data.draftVersion,
  trigger: data.trigger,
  use: data.use,
  edit: row.assessment?.edit ?? blankEdit(row.source.itemId)
})
const sameCrop = (a: Crop, b: Crop) =>
  a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom
/** Keep each field that was edited here. Take the others from the newer draft. */
const mergeEdit = (typed: Edit, before: Edit, now: Edit): Edit => {
  const pick = <T,>(mine: T, old: T, next: T) => (mine === old ? next : mine)
  return {
    itemId: now.itemId,
    decision: now.decision,
    crop: sameCrop(typed.crop, before.crop) ? now.crop : typed.crop,
    session: pick(typed.session, before.session, now.session),
    framing: pick(typed.framing, before.framing, now.framing),
    angle: pick(typed.angle, before.angle, now.angle),
    outfit: pick(typed.outfit, before.outfit, now.outfit),
    notes: pick(typed.notes, before.notes, now.notes),
    h3: pick(typed.h3, before.h3, now.h3),
    krea: pick(typed.krea, before.krea, now.krea)
  }
}
const cropLabel = (t: TFunction, crop: Crop) =>
  cropEdges.map((edge) => `${t(`curation.${edge}`)} ${crop[edge]}%`).join(' · ')
const decisionLabel = (decision?: Edit['decision']) =>
  decision ? `curation.decision.${decision}` : 'curation.pending'

export const resume = async (partyId: string) =>
  (await partyClient())['Parties.Curate']({ action: 'resume', partyId })
/** Here `staleCursor` stands for a changed library, and `changed` for a changed file. */
export const curationFailure = async (reason: unknown, data: Dashboard): Promise<FailureCode> => {
  const code = failureCode(reason)
  return code === 'changed' && (await libraryChanged(data)) ? 'staleCursor' : code
}

export function CurationError({ code, retry }: { code?: FailureCode; retry?: () => void }) {
  const { t } = useTranslation()
  return (
    <PartyError
      code={code}
      message={code === 'staleCursor' ? t('curation.libraryChanged') : undefined}
      retry={retry}
    />
  )
}

const cropPause = 200

/** Main draws each preview it is asked for, so a crop that is still changing waits for a pause. */
function useSettledCrop(itemId: string, crop: Crop) {
  const key = JSON.stringify(crop)
  const [settled, setSettled] = useState({ itemId, key })
  // Another image and the whole image start at once.
  const ready = settled.itemId !== itemId || settled.key === key || sameCrop(crop, wholeImage)
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled({ itemId, key }), ready ? 0 : cropPause)
    return () => window.clearTimeout(timer)
  }, [itemId, key, ready])
  return ready
}

export function usePreview(data: Dashboard, itemId: string, crop: Crop, enabled = true) {
  const settled = useSettledCrop(itemId, crop)
  const request = {
    partyId: data.partyId,
    generation: data.generation,
    revision: data.revision,
    itemId,
    crop
  }
  const preview = usePartyQuery(
    JSON.stringify(request),
    data.revision,
    async () => {
      try {
        return await (await partyClient())['Parties.PreviewCrop'](request)
      } catch (reason) {
        throw PartyFailure.make({ code: await curationFailure(reason, data) })
      }
    },
    enabled && settled
  )
  // A decision stores the digest of this image, so a failed read or an older crop shows and saves none.
  return {
    ...preview,
    loading: preview.loading || (enabled && !settled),
    data: preview.error ? undefined : preview.data
  }
}

const referenceLimit = 3

function Reference({ data, row, remove }: { data: Dashboard; row: Row; remove: () => void }) {
  const { t } = useTranslation()
  const preview = usePreview(data, row.source.itemId, wholeImage)
  return (
    <figure className="party-comparison-tile">
      <figcaption>
        <span title={name(row)}>{name(row)}</span>
        <Button
          aria-label={t('curation.removeReference', { file: name(row) })}
          onClick={remove}
          size="icon"
          variant="ghost"
        >
          <X aria-hidden="true" />
        </Button>
      </figcaption>
      {preview.loading && <span role="status">{t('parties.loading')}</span>}
      {preview.data && (
        <img alt={name(row)} className="party-review-reference" src={preview.data.image} />
      )}
      <CurationError
        code={preview.error}
        retry={preview.error === 'staleCursor' ? undefined : preview.retry}
      />
    </figure>
  )
}

interface SaveFailure {
  code: FailureCode
  /** Set when a save failed. Without it, loading the changed library again failed. */
  decision?: Edit['decision']
  /** The current draft without the edited image. It replaces the old one when the edit is dropped. */
  latest?: Dashboard
}

function Editor({
  failure,
  changed,
  data,
  row,
  submit,
  reload,
  dirty,
  onDirty
}: {
  failure?: SaveFailure
  changed: boolean
  data: Dashboard
  row: Row
  submit: (request: CurationRequest) => void
  reload: () => void
  dirty: boolean
  onDirty: (value: boolean) => void
}) {
  const { t } = useTranslation()
  const notice = useRef<HTMLDivElement>(null)
  const comparisons = useRef<HTMLDivElement>(null)
  const referencePicker = useRef<HTMLSelectElement>(null)
  const saved = savedText(data, row)
  const [base, setBase] = useState({ ...saved, conflict: false })
  const [edit, setEdit] = useState<Edit>(saved.edit)
  const [trigger, setTrigger] = useState(saved.trigger)
  const [use, setUse] = useState(saved.use)
  // After a conflict the newer draft arrives while this edit is still open.
  if (base.draftVersion !== saved.draftVersion) {
    setBase({ ...saved, conflict: dirty })
    setEdit(mergeEdit(edit, base.edit, saved.edit))
    setTrigger(trigger === base.trigger ? saved.trigger : trigger)
    setUse(use === base.use ? saved.use : use)
  }
  const limits = useId()
  const tooLong =
    trigger.length > textLimits.trigger ||
    [use, edit.session, edit.framing, edit.outfit, edit.notes].some(
      (text) => text.length > textLimits.label
    ) ||
    profiles.some((key) => edit[key].length > textLimits.caption)
  const savedNow = (value: string, id: string) => (
    <small className="block break-words" id={id}>
      {t('curation.savedNow', { value: value || '—' })}
    </small>
  )
  const { angle } = saved.edit
  const angleDiffers = base.conflict && edit.angle !== angle
  /** The text stays in the field. Name its limit and the other saved text there, also for assistive tools. */
  const limited = (key: string, value: string, limit: number, current: string) => {
    const id = `${limits}-${key}`
    const over = value.length > limit
    const differs = base.conflict && value !== current
    const notes = [...(over ? [id] : []), ...(differs ? [`${id}-saved`] : [])]
    return {
      field: { 'aria-describedby': notes.join(' ') || undefined, 'aria-invalid': over },
      error: (
        <>
          <TooLong id={id} limit={limit} value={value} />
          {differs && savedNow(current, `${id}-saved`)}
        </>
      )
    }
  }
  const triggerLimit = limited('trigger', trigger, textLimits.trigger, saved.trigger)
  const useLimit = limited('use', use, textLimits.label, saved.use)
  const notesLimit = limited('notes', edit.notes, textLimits.label, saved.edit.notes)
  const [referenceIds, setReferenceIds] = useState<string[]>([])
  const references = changed
    ? []
    : data.rows.filter(
        (r) => r.source.reference && !r.reserved && r.source.itemId !== row.source.itemId
      )
  const comparison = referenceIds.flatMap((id) => references.filter((r) => r.source.itemId === id))
  const available = references.filter((r) => !referenceIds.includes(r.source.itemId))
  const full = comparison.length >= referenceLimit
  const valid = edit.crop.left < edit.crop.right && edit.crop.top < edit.crop.bottom
  const preview = usePreview(data, edit.itemId, edit.crop, valid)
  // Nothing can be saved over a changed library, and only a reload helps.
  const reloadFailed = failure !== undefined && failure.decision === undefined
  const outdated =
    changed ||
    reloadFailed ||
    failure?.code === 'staleCursor' ||
    (valid && preview.error === 'staleCursor')
  const libraryNotice = outdated && (!reloadFailed || failure.code === 'staleCursor')
  useEffect(() => {
    if (failure || outdated) {
      notice.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [failure, outdated])
  const measures = preview.data?.rendered
  const warnings = measures ? qualityWarnings(measures) : []
  const update = (partial: Partial<Edit>) => {
    onDirty(true)
    setEdit({ ...edit, ...partial })
  }
  const approve = (decision: Edit['decision']) =>
    submit({
      action: 'save',
      ...version(data),
      trigger,
      use,
      edit: { ...edit, decision },
      previewDigest: measures?.sha256 ?? null
    })
  return (
    <div className="party-review-grid">
      <section className="party-social-panel">
        <div className={comparison.length ? 'party-comparison' : undefined} ref={comparisons}>
          <div className="party-review-image">
            {comparison.length > 0 && <strong>{t('curation.currentCrop')}</strong>}
            {preview.data && <img alt={name(row)} src={preview.data.image} />}
            {preview.loading && <span role="status">{t('parties.loading')}</span>}
            {!valid && <span role="alert">{t('parties.error_invalid')}</span>}
            {preview.error !== 'staleCursor' && (
              <PartyError code={preview.error} retry={preview.retry} />
            )}
          </div>
          {comparison.map((r, index) => (
            <Reference
              data={data}
              key={r.source.itemId}
              remove={() => {
                // The list of references can be disabled until this one has left.
                flushSync(() =>
                  setReferenceIds((ids) => ids.filter((id) => id !== r.source.itemId))
                )
                const removals =
                  comparisons.current?.querySelectorAll<HTMLButtonElement>('figcaption button')
                const next = removals?.[index] ?? referencePicker.current
                next?.focus()
              }}
              row={r}
            />
          ))}
        </div>
        {measures && (
          <small>
            {measures.width} × {measures.height} · {t('curation.light')} {measures.light}/255 ·{' '}
            {t('curation.detail')} {measures.detail}
            {warnings.length > 0 && (
              <strong className="block">
                {t('curation.quality')} · {warnings.map((key) => t(`curation.${key}`)).join(' · ')}
              </strong>
            )}
          </small>
        )}
        <h3>{t('curation.crop')}</h3>
        <div className="party-review-fields party-crop-fields">
          {cropEdges.map((edge) => (
            <label key={edge}>
              {t(`curation.${edge}`)} %
              <Input
                max={100}
                min={0}
                onChange={(e) =>
                  update({
                    crop: {
                      ...edit.crop,
                      [edge]: Math.min(100, Math.max(0, Math.round(Number(e.target.value))))
                    }
                  })
                }
                type="number"
                value={edit.crop[edge]}
              />
            </label>
          ))}
        </div>
        {base.conflict &&
          !sameCrop(edit.crop, saved.edit.crop) &&
          savedNow(cropLabel(t, saved.edit.crop), `${limits}-crop`)}
        <div className="party-row">
          <Button onClick={() => update({ crop: wholeImage })} size="sm" variant="outline">
            {t('curation.reset')}
          </Button>
          {references.length > 0 && (
            <select
              aria-label={t('parties.impact_references')}
              disabled={full || !available.length}
              onChange={(e) => {
                const id = e.target.value
                if (!full && available.some((r) => r.source.itemId === id)) {
                  setReferenceIds([...comparison.map((r) => r.source.itemId), id])
                }
              }}
              ref={referencePicker}
              value=""
            >
              <option value="">
                {t('curation.compare')} · {comparison.length}/
                {Math.min(referenceLimit, references.length)}
              </option>
              {available.map((r) => (
                <option key={r.source.itemId} value={r.source.itemId}>
                  {name(r)}
                </option>
              ))}
            </select>
          )}
        </div>
        {row.source.groupShot && <p className="party-notice">{t('curation.group')}</p>}
        {row.duplicate && (
          <p className="party-notice">
            {t('curation.duplicate')} ·{' '}
            {data.rows.filter((r) => r.source.itemId === row.duplicate).map(name)}
          </p>
        )}
        {row.source.copies.map((c) => (
          <small key={c.id}>{c.path}</small>
        ))}
      </section>
      <section className="party-social-panel party-edit">
        <fieldset aria-label={t('curation.settings')} className="party-review-fields">
          <label>
            {t('curation.trigger')}
            <Input
              {...triggerLimit.field}
              onChange={(e) => {
                onDirty(true)
                setTrigger(e.target.value)
              }}
              value={trigger}
            />
            {triggerLimit.error}
          </label>
          <label>
            {t('curation.intended')}
            <Input
              {...useLimit.field}
              onChange={(e) => {
                onDirty(true)
                setUse(e.target.value)
              }}
              value={use}
            />
            {useLimit.error}
          </label>
        </fieldset>
        <fieldset aria-label={t('curation.imageDetails')} className="party-review-fields">
          {(['session', 'framing', 'outfit'] as const).map((key) => {
            const { field, error } = limited(key, edit[key], textLimits.label, saved.edit[key])
            return (
              <label key={key}>
                {t(`curation.${key}`)}
                <Input
                  {...field}
                  onChange={(e) => update({ [key]: e.target.value })}
                  value={edit[key]}
                />
                {error}
              </label>
            )
          })}
          <label>
            {t('curation.angle')}
            <select
              aria-describedby={angleDiffers ? `${limits}-angle` : undefined}
              onChange={(e) => update({ angle: e.target.value })}
              value={edit.angle}
            >
              <option value="">—</option>
              {angles.map((key) => (
                <option key={key} value={key}>
                  {t(`curation.${key}`)}
                </option>
              ))}
            </select>
            {angleDiffers &&
              savedNow(
                angles.some((key) => key === angle) ? t(`curation.${angle}`) : angle,
                `${limits}-angle`
              )}
          </label>
        </fieldset>
        {profiles.map((key) => {
          const { bytes, limit, issue } = inspectCaption({ profile: key, text: edit[key], trigger })
          const { field, error } = limited(key, edit[key], textLimits.caption, saved.edit[key])
          return (
            <label key={key}>
              <span>
                {t('curation.captionFor', {
                  model: key === 'h3' ? 'MiniMax H3 Image' : 'Krea 2 Raw'
                })}
              </span>
              <textarea
                {...field}
                onChange={(e) => update({ [key]: e.target.value })}
                rows={3}
                value={edit[key]}
              />
              {error}
              <small>
                {bytes} / {limit} B
                {issue && (edit[key] || edit.decision === 'train') && (
                  <> · {t(`curation.${issue}`)}</>
                )}
              </small>
            </label>
          )
        })}
        <label>
          {t('curation.notes')}
          <Input
            {...notesLimit.field}
            onChange={(e) => update({ notes: e.target.value })}
            value={edit.notes}
          />
          {notesLimit.error}
        </label>
        <p className="party-muted">{t('curation.check')}</p>
        {(failure || outdated) && (
          <div className="party-notice" ref={notice} role="alert">
            <span>
              {t(
                libraryNotice
                  ? `curation.${dirty ? 'libraryChangedEdit' : 'libraryChanged'}`
                  : `parties.error_${failure?.code}`
              )}
            </span>
            {failure?.decision && (
              <strong>
                {t('curation.saveFailed', {
                  saved: t(decisionLabel(row.assessment?.edit.decision)),
                  attempted: t(decisionLabel(failure.decision))
                })}
              </strong>
            )}
            {outdated
              ? // A reload cannot bring back an image that left the review.
                !(reloadFailed && failure.code === 'missing') && (
                  <Button onClick={reload} size="sm" variant="outline">
                    {t('parties.retry')}
                  </Button>
                )
              : failure?.decision && (
                  <Button
                    disabled={tooLong || (failure.decision !== 'skip' && !measures)}
                    onClick={() => failure.decision && approve(failure.decision)}
                    size="sm"
                    variant="outline"
                  >
                    {t('parties.retry')}
                  </Button>
                )}
          </div>
        )}
        {tooLong && (
          <p className="party-field-error" id={`${limits}-save`}>
            {t('curation.shorten')}
          </p>
        )}
        <div className="party-row party-decisions">
          {(['review', 'skip', 'evaluate', 'train'] as const).map((key) => (
            <Button
              aria-describedby={tooLong ? `${limits}-save` : undefined}
              disabled={outdated || tooLong || (key !== 'skip' && !measures)}
              key={key}
              onClick={() => approve(key)}
              size="sm"
              variant={key === 'train' ? 'default' : 'outline'}
            >
              {t(`curation.${key}`)}
            </Button>
          ))}
          {dirty && (
            <Button onClick={() => onDirty(false)} size="sm" variant="ghost">
              {t('curation.discard')}
            </Button>
          )}
        </div>
      </section>
    </div>
  )
}

function CaptionAudit({
  rows,
  trigger,
  disabled,
  open
}: {
  rows: Dashboard['rows']
  trigger: string
  disabled: boolean
  open: (id: string) => void
}) {
  const { t } = useTranslation()
  const findings = auditCaptions({ rows, trigger })
  if (!findings.length) {
    return null
  }
  return (
    <section aria-label={t('curation.captionAudit')} className="party-social-panel">
      <strong>{t('curation.captionAudit')}</strong>
      <ul className="max-h-48 overflow-y-auto">
        {findings.map(({ row, profile, issue, bytes, limit, bare, repeated }) => (
          <li className="party-row" key={profile + row.source.itemId}>
            <Button
              disabled={disabled}
              onClick={() => open(row.source.itemId)}
              size="sm"
              variant="link"
            >
              {name(row)} · {profile === 'h3' ? 'MiniMax H3 Image' : 'Krea 2 Raw'}
            </Button>
            {issue && (
              <strong>
                {t(`curation.${issue}`)} · {bytes}/{limit} B
              </strong>
            )}
            {bare && <span>{t('curation.descriptionMissing')}</span>}
            {repeated && <span>{t('curation.captionRepeated', { file: name(repeated) })}</span>}
          </li>
        ))}
      </ul>
    </section>
  )
}

function CoverageGaps({
  rows,
  disabled,
  open
}: {
  rows: Dashboard['rows']
  disabled: boolean
  open: (id: string) => void
}) {
  const { t } = useTranslation()
  const gaps = coverageGaps(rows)
  if (!(gaps.angles.length || gaps.session)) {
    return null
  }
  const links = (matches: readonly Row[]) =>
    matches.length > 0 && (
      <div className="party-row max-h-32 overflow-y-auto">
        <small>{t('curation.drafts')}</small>
        {matches.map((r) => (
          <Button
            disabled={disabled}
            key={r.source.itemId}
            onClick={() => open(r.source.itemId)}
            size="sm"
            variant="link"
          >
            {name(r)}
          </Button>
        ))}
      </div>
    )
  return (
    <section aria-label={t('curation.gaps')} className="party-social-panel">
      <strong>{t('curation.gaps')}</strong>
      {gaps.angles.map(({ angle, drafts }) => (
        <div key={angle}>
          <div>
            {t('curation.missingView')} · {t(`curation.${angle}`)}
          </div>
          {links(drafts)}
        </div>
      ))}
      {gaps.session && (
        <div>
          <div>
            {t('curation.mainSession')} · {gaps.session.name} ({gaps.session.count}/
            {gaps.session.total})
          </div>
          {links(gaps.session.drafts)}
        </div>
      )}
    </section>
  )
}

function Workspace({
  busy,
  setBusy,
  partyId,
  revision,
  onControl,
  onDirty,
  dirty
}: {
  busy: boolean
  setBusy: (value: boolean) => void
  partyId: string
  revision: number
  dirty: boolean
  onControl: (control: HTMLElement) => void
  onDirty: (value: boolean) => void
}) {
  const { t, i18n } = useTranslation()
  const initial = usePartyQuery(partyId, 0, () => resume(partyId))
  const [saved, setSaved] = useState<Dashboard>()
  const [failure, setFailure] = useState<SaveFailure>()
  const [error, setError] = useState<FailureCode>()
  const picker = useRef<HTMLSelectElement>(null)
  const [current, setCurrent] = useState('')
  const [reset, setReset] = useState(0)
  const [confirm, setConfirm] = useState(false)
  const data = saved ?? initial.data
  if (!data) {
    return (
      <>
        {/* Reading the review compares library versions only, never the bytes of a file. */}
        <CurationError
          code={initial.error === 'changed' ? 'staleCursor' : initial.error}
          retry={initial.retry}
        />
        {initial.loading && <p>{t('parties.loading')}</p>}
      </>
    )
  }
  const row = data.rows.find((r) => r.source.itemId === current) ?? data.rows[0]
  const selected = trainingRows(data.rows)
  const open = (id: string) => {
    setCurrent(id)
    picker.current?.focus()
    picker.current?.scrollIntoView({ block: 'center' })
  }
  const coverage = (field: 'session' | 'framing' | 'outfit') => {
    const counts = Object.groupBy(
      selected,
      (r) => r.assessment?.edit[field].trim().toLowerCase() ?? ''
    )
    return Object.entries(counts)
      .map(([label, rows]) => `${label || t('curation.unspecified')} × ${rows?.length}`)
      .join(' · ')
  }
  const changed = revision > data.revision
  const latest = () => resume(partyId).catch(() => undefined)
  /** Load the changed library around the edit in progress. */
  const reload = async () => {
    if (busy || !row) {
      return
    }
    setBusy(true)
    try {
      const next = await resume(partyId)
      if (!dirty || next.rows.some((r) => r.source.itemId === row.source.itemId)) {
        setCurrent(row.source.itemId)
        setSaved(next)
        setFailure(undefined)
      } else {
        setFailure({ code: 'missing', latest: next })
      }
    } catch (reason) {
      const code = failureCode(reason)
      setFailure({ code: code === 'changed' ? 'staleCursor' : code })
    } finally {
      setBusy(false)
    }
  }
  const submit = async (request: CurationRequest) => {
    if (busy || (dirty && request.action !== 'save')) {
      return
    }
    if (request.action === 'save' && request.edit !== null) {
      onDirty(true)
      setConfirm(false)
    }
    setBusy(true)
    setError(undefined)
    try {
      const next = await (await partyClient())['Parties.Curate'](request)
      setSaved(next)
      setFailure(undefined)
      onDirty(false)
      setReset((n) => n + 1)
      setConfirm(false)
    } catch (reason) {
      if (request.action === 'save' && request.edit !== null) {
        const { itemId, decision } = request.edit
        const code = await curationFailure(reason, data)
        // Only a new choice saves over the other edit. Load that edit now, so the person can compare.
        const next = code === 'conflict' ? await latest() : undefined
        const present = next?.rows.some((r) => r.source.itemId === itemId)
        if (next && present) {
          setCurrent(itemId)
          setSaved(next)
        }
        setFailure({ code, decision, latest: present ? undefined : next })
        return
      }
      const code = await curationFailure(reason, data)
      setError(code)
      if (request.action === 'publish') {
        setConfirm(false)
        // A changed library keeps its message and closes the review until the person reloads it.
        const next = code === 'staleCursor' ? undefined : await latest()
        if (next) {
          setSaved(next)
        }
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <fieldset
      className="party-social-panel"
      disabled={busy}
      onFocus={(event) => onControl(event.target)}
    >
      <CurationError
        code={dirty ? undefined : (error ?? (changed ? 'staleCursor' : undefined))}
        retry={() => void submit({ action: 'resume', partyId })}
      />
      {busy && <span role="status">{t('parties.loading')}</span>}
      {!row && <p>{t('parties.noAppearances')}</p>}
      {row && (!changed || dirty) && (
        <>
          {!changed && (
            <PartyQualityPreflight
              data={data}
              disabled={dirty}
              key={`${data.partyId}:${data.generation}:${data.revision}`}
              name={name}
              onSelect={setCurrent}
            />
          )}
          <div className="party-row party-between">
            <select
              aria-label={t('parties.appearances')}
              disabled={dirty}
              onChange={(e) => setCurrent(e.target.value)}
              ref={picker}
              value={row.source.itemId}
            >
              {data.rows.map((r, i) => (
                <option key={r.source.itemId} value={r.source.itemId}>
                  {i + 1} / {data.rows.length} · {name(r)} ·{' '}
                  {t(decisionLabel(r.assessment?.edit.decision))}
                  {r.reserved && r.assessment?.edit.decision !== 'evaluate'
                    ? ` · ${t('curation.reserved')}`
                    : ''}
                </option>
              ))}
            </select>
            <strong>
              {t('curation.selection')} · {selected.length} / {data.rows.length}
            </strong>
          </div>
          <Editor
            changed={changed}
            data={data}
            dirty={dirty}
            failure={failure}
            key={`${row.source.itemId}:${reset}`}
            onDirty={(v) => {
              onDirty(v)
              setConfirm(false)
              if (!v) {
                if (failure?.latest) {
                  setSaved(failure.latest)
                }
                setFailure(undefined)
                setReset((n) => n + 1)
              }
            }}
            reload={() => void reload()}
            row={row}
            submit={(request) => void submit(request)}
          />
          <h3 className="party-selection-title">{t('curation.selection')}</h3>
          <div className="party-row">
            {angles.map((key) => (
              <span key={key}>
                {t(`curation.${key}`)} ·{' '}
                {selected.filter((r) => r.assessment?.edit.angle === key).length}
              </span>
            ))}
          </div>
          {selected.length > 0 &&
            (['framing', 'session', 'outfit'] as const).map((field) => (
              <small key={field}>
                {t(`curation.${field}`)} · {coverage(field)}
              </small>
            ))}
          {!changed && (
            <>
              <CoverageGaps disabled={dirty} open={open} rows={data.rows} />
              <CaptionAudit disabled={dirty} open={open} rows={data.rows} trigger={data.trigger} />
            </>
          )}
          {selected.map((r) => (
            <div className="party-row" key={r.source.itemId}>
              <Button
                disabled={dirty}
                onClick={() => setCurrent(r.source.itemId)}
                size="sm"
                variant="outline"
              >
                {name(r)}
              </Button>
              <small>
                {r.assessment?.rendered?.width} × {r.assessment?.rendered?.height} ·{' '}
                {r.assessment && cropLabel(t, r.assessment.edit.crop)}
              </small>
            </div>
          ))}
          {data.issues.map((key) => (
            <p className="party-notice" key={key}>
              {t(`curation.${key}`)}
            </p>
          ))}
          {data.warning && <p role="status">{t('curation.warning')}</p>}
          {!data.issues.length && (
            <fieldset className="party-social-panel party-training-export" disabled={dirty}>
              <strong>MiniMax H3 Image + Krea 2 Raw · {data.use}</strong>
              <label className="party-check">
                <input
                  checked={data.confirmed || confirm}
                  disabled={data.confirmed}
                  onChange={(e) => setConfirm(e.target.checked)}
                  type="checkbox"
                />
                {t('curation.confirm')}
              </label>
              <Button
                disabled={!(confirm || data.confirmed)}
                onClick={() =>
                  void submit({ action: 'publish', ...version(data), digest: data.digest, confirm })
                }
              >
                {t('curation.export')}
              </Button>
            </fieldset>
          )}
        </>
      )}
      {data.stale > 0 && (
        <p>
          {t('curation.stale')} · {data.stale}
        </p>
      )}
      {data.history.length > 0 && <h3>{t('curation.history')}</h3>}
      {data.history.map((h) => (
        <small key={h.at} role="status">
          {new Date(h.at).toLocaleString(i18n.language)} · {h.count} · {h.location}{' '}
          {h.warning && t('curation.warning')}
        </small>
      ))}
    </fieldset>
  )
}

export function PartyCuration({
  partyId,
  name,
  revision
}: {
  partyId: string
  name: string
  revision: number
}) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [dirty, setDirty] = useState(false)
  // Text fields keep their caret while another control has the focus.
  const edited = useRef<HTMLElement | null>(null)
  return (
    <Dialog
      onOpenChange={(value) => {
        if (busy) {
          return
        }
        if (!value && dirty) {
          setDiscard(true)
          return
        }
        setDiscard(false)
        setDirty(false)
        setOpen(value)
      }}
      open={open}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Scissors />
          {t('curation.title')}
        </Button>
      </DialogTrigger>
      <PartyDialogContent className="party-social-dialog party-curation">
        <DialogHeader>
          <DialogTitle>
            {t('curation.title')} · {name}
          </DialogTitle>
          <DialogDescription>{t('curation.intro')}</DialogDescription>
        </DialogHeader>
        {discard && dirty && !busy && (
          <div className="party-row party-discard" role="alert">
            <strong>{t('curation.leave')}</strong>
            <Button
              onClick={() => {
                setDirty(false)
                setDiscard(false)
                setOpen(false)
              }}
              variant="destructive"
            >
              {t('curation.discard')}
            </Button>
            <Button
              onClick={() => {
                setDiscard(false)
                edited.current?.focus()
              }}
              variant="outline"
            >
              {t('curation.keepEditing')}
            </Button>
          </div>
        )}
        {open && (
          <Workspace
            busy={busy}
            dirty={dirty}
            key={partyId}
            onControl={(control) => {
              edited.current = control
            }}
            onDirty={(value) => {
              setDiscard(false)
              setDirty(value)
            }}
            partyId={partyId}
            revision={revision}
            setBusy={setBusy}
          />
        )}
      </PartyDialogContent>
    </Dialog>
  )
}
