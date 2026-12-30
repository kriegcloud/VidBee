import { ImagePlus } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FailureCode } from '../../../../shared/Parties.model'
import { type Dashboard, wholeImage } from '../../../../shared/PartyCuration.model'
import { trainingRows } from '../../../../shared/PartyCurationRules.model'
import { Button } from '../../components/ui/button'
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '../../components/ui/dialog'
import { partyClient } from '../../runtime/PartyClient.entry'
import {
  blankEdit,
  CurationError,
  curationFailure,
  name as nameOf,
  type Row,
  resume,
  usePreview,
  version
} from './PartyCuration'
import { PartyPicture } from './PartyPicture'
import { usePartyQuery } from './PartyQueries'
import { PartyDialogContent, PartyError } from './PartyUI'

const pageSize = 48

/** A read can end after a save. The answer that describes the later state counts. */
const newer = (saved: Dashboard, read: Dashboard): Dashboard => {
  if (saved.generation !== read.generation) {
    return read
  }
  if (saved.revision !== read.revision) {
    return saved.revision > read.revision ? saved : read
  }
  return saved.draftVersion > read.draftVersion ? saved : read
}

function Thumbnails({
  current,
  label,
  onOpen,
  rows
}: {
  current?: string
  label: string
  onOpen: (itemId: string) => void
  rows: readonly Row[]
}) {
  const { t } = useTranslation()
  const [limit, setLimit] = useState(pageSize)
  const [failed, setFailed] = useState<readonly string[]>([])
  return (
    <>
      <ul aria-label={label} className="party-gallery party-training-photos">
        {rows.slice(0, limit).map((row) => {
          const { copies, itemId } = row.source
          const path = copies.find((copy) => copy.available)?.path
          return (
            <li key={itemId}>
              <button
                aria-pressed={itemId === current}
                className="party-tile"
                onClick={() => onOpen(itemId)}
                type="button"
              >
                <span aria-hidden="true" className="party-tile-media">
                  {path && !failed.includes(path) && (
                    <PartyPicture
                      key={path}
                      onError={() => setFailed((paths) => [...paths, path])}
                      path={path}
                    />
                  )}
                </span>
                <span className="party-tile-label">
                  <strong title={nameOf(row)}>{nameOf(row)}</strong>
                  {row.reserved && <small>{t('curation.reserved')}</small>}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {rows.length > limit && (
        <Button onClick={() => setLimit(limit + pageSize)} size="sm" variant="outline">
          {t('parties.loadMore')}
        </Button>
      )}
    </>
  )
}

function Choice({
  busy,
  data,
  onSave,
  reload,
  row
}: {
  busy: boolean
  data: Dashboard
  reload: () => void
  onSave: (row: Row, decision: 'train' | 'review', digest: string) => void
  row: Row
}) {
  const { t } = useTranslation()
  const chosen = row.assessment?.edit.decision === 'train'
  const preview = usePreview(data, row.source.itemId, row.assessment?.edit.crop ?? wholeImage)
  const digest = preview.data?.rendered.sha256
  return (
    <div className="party-training-choice">
      <div className="party-review-image">
        {preview.data && <img alt={nameOf(row)} src={preview.data.image} />}
        {preview.loading && <span role="status">{t('parties.loading')}</span>}
        {/* The same preview of a changed library is refused each time. Load the current photos. */}
        <CurationError
          code={preview.error}
          retry={preview.error === 'staleCursor' ? reload : preview.retry}
        />
      </div>
      <strong className="party-break">
        <bdi>{nameOf(row)}</bdi>
      </strong>
      {row.source.groupShot && <p className="party-muted">{t('curation.group')}</p>}
      {row.reserved && !chosen ? (
        <p className="party-notice">{t('partyPeople.reserved', { tool: t('curation.title') })}</p>
      ) : (
        <Button
          disabled={busy || preview.loading || digest === undefined}
          onClick={() => digest && onSave(row, chosen ? 'review' : 'train', digest)}
          size="sm"
          variant={chosen ? 'outline' : 'default'}
        >
          {t(chosen ? 'partyPeople.unselect' : 'partyPeople.select')}
        </Button>
      )}
    </div>
  )
}

function TrainingPanel({
  busy,
  itemId,
  name,
  partyId,
  revision,
  setBusy
}: TrainingProps & { busy: boolean; setBusy: (busy: boolean) => void }) {
  const { t } = useTranslation()
  const read = usePartyQuery(partyId, revision, () => resume(partyId))
  const [saved, setSaved] = useState<Dashboard>()
  const [current, setCurrent] = useState(itemId)
  const [failure, setFailure] = useState<FailureCode>()
  const [notice, setNotice] = useState<'selected' | 'unselected'>()
  const heading = useRef<HTMLHeadingElement>(null)
  const data = saved && read.data ? newer(saved, read.data) : (saved ?? read.data)
  // Reading the draft compares library versions only, never the bytes of a file.
  const problem = (
    <CurationError
      code={read.error === 'changed' ? 'staleCursor' : read.error}
      retry={read.retry}
    />
  )
  if (!data) {
    return (
      <>
        {problem}
        {read.loading && <p role="status">{t('parties.loading')}</p>}
      </>
    )
  }
  const chosen = trainingRows(data.rows)
  const others = data.rows.filter((row) => !chosen.includes(row))
  const row = data.rows.find(({ source }) => source.itemId === current)
  const open = (id: string) => {
    // The outcome of a running save belongs to the photo that is shown.
    if (busy) {
      return
    }
    setCurrent(id)
    setFailure(undefined)
    setNotice(undefined)
    heading.current?.focus()
    heading.current?.scrollIntoView({ block: 'nearest' })
  }
  const save = async (picked: Row, decision: 'train' | 'review', digest: string) => {
    if (busy) {
      return
    }
    setBusy(true)
    setFailure(undefined)
    setNotice(undefined)
    try {
      // Everything else in the saved draft stays as it is, including crop, captions and labels.
      const next = await (await partyClient())['Parties.Curate']({
        action: 'save',
        ...version(data),
        trigger: data.trigger,
        use: data.use,
        edit: { ...(picked.assessment?.edit ?? blankEdit(picked.source.itemId)), decision },
        previewDigest: digest
      })
      setSaved(next)
      setNotice(decision === 'train' ? 'selected' : 'unselected')
    } catch (reason) {
      setFailure(await curationFailure(reason, data))
      // Show what is saved now. Saving again needs another press.
      read.retry()
    } finally {
      setBusy(false)
      heading.current?.focus()
    }
  }
  return (
    <>
      {problem}
      <h3 ref={heading} tabIndex={-1}>
        {t('partyPeople.savedCount', { count: chosen.length })}
      </h3>
      {notice && (
        <p className="party-notice" role="status">
          {t(`partyPeople.${notice}`)}
        </p>
      )}
      {failure && (
        <div>
          <strong>{t('partyPeople.saveFailed')}</strong>
          <PartyError
            code={failure}
            message={failure === 'staleCursor' ? t('curation.libraryChanged') : undefined}
          />
        </div>
      )}
      {row && (
        <Choice
          busy={busy || read.loading}
          data={data}
          key={row.source.itemId}
          onSave={(picked, decision, digest) => void save(picked, decision, digest)}
          reload={read.retry}
          row={row}
        />
      )}
      {current && !row && !read.loading && (
        <p className="party-notice">{t('partyPeople.notEligible')}</p>
      )}
      {chosen.length > 0 ? (
        <Thumbnails
          current={current}
          label={t('partyPeople.savedCount', { count: chosen.length })}
          onOpen={open}
          rows={chosen}
        />
      ) : (
        <p className="party-muted">{t('partyPeople.noneSaved')}</p>
      )}
      <h3>{t('partyPeople.eligible')}</h3>
      {others.length > 0 ? (
        <Thumbnails
          current={current}
          label={t('partyPeople.eligible')}
          onOpen={open}
          rows={others}
        />
      ) : (
        <p className="party-muted">{t('partyPeople.noneEligible', { name })}</p>
      )}
    </>
  )
}

interface TrainingProps {
  disabled?: boolean
  partyId: string
  name: string
  revision: number
  /** The photo that was open. It is shown first, but selecting it takes another press. */
  itemId?: string
}

/** Choose confirmed photos for the saved training draft. The full review keeps crops, captions and exports. */
export function PartyTraining(props: TrainingProps) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  return (
    <Dialog
      onOpenChange={(value) => {
        // Closing during a save would hide that it failed.
        if (!busy) {
          setOpen(value)
        }
      }}
      open={open}
    >
      <DialogTrigger asChild>
        <Button data-testid="training-open" disabled={props.disabled} size="sm" variant="outline">
          <ImagePlus aria-hidden="true" />
          {t('partyPeople.training')}
        </Button>
      </DialogTrigger>
      <PartyDialogContent className="party-training">
        <DialogHeader>
          <DialogTitle>
            {t('partyPeople.training')} · <bdi>{props.name}</bdi>
          </DialogTitle>
          <DialogDescription>
            {t('partyPeople.trainingHelp', { tool: t('curation.title') })}
          </DialogDescription>
        </DialogHeader>
        <TrainingPanel {...props} busy={busy} setBusy={setBusy} />
      </PartyDialogContent>
    </Dialog>
  )
}
