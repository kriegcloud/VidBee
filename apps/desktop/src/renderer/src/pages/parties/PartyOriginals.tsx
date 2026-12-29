import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import { Download, FileDown, ImageUpscale, ScanSearch, Undo2, Wrench } from 'lucide-react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FailureCode, OriginalCommand, OriginalReport } from '../../../../shared/Parties.model'
import { Button } from '../../components/ui/button'
import { partyClient } from '../../runtime/PartyClient.entry'
import { PartyDialog } from './PartyMaintenance'
import { failureCode, usePartyQuery } from './PartyQueries'
import { PartyError, partySize } from './PartyUI'

type Action = OriginalCommand['action']
type Row = OriginalReport['rows'][number]
interface Confirmation {
  action: 'repair' | 'restore'
  token?: string
  report?: OriginalReport
}

const kinds = ['duplicate', 'derivative', 'match', 'review'] as const
const pageSize = 50

/**
 * The token that undoes the last repair of each party. It outlives the dialog, because closing the dialog must not take
 * away the way back.
 */
const repairs = MutableHashMap.empty<string, string>()

/** A preview or a comparison answers one question only, so the rows of the others stay. */
const mergeReport = (
  previous: OriginalReport | undefined,
  next: OriginalReport,
  action: Action
): OriginalReport => {
  const partial = action === 'preview' || action === 'derivatives' || action === 'export'
  if (previous === undefined || !partial) {
    return next
  }
  const answered = action === 'preview' ? 'match' : action === 'derivatives' ? 'derivative' : ''
  const kept = previous.rows.filter(
    ({ kind }) => kind !== answered && !next.rows.some((row) => row.kind === kind)
  )
  return {
    ...next,
    rows: [...kept, ...next.rows],
    truncated: next.truncated || (kept.length > 0 && previous.truncated)
  }
}

/** The rows of one kind. Two saved posts can name the same file and source, which reads as one row. */
const rowsOf = (report: OriginalReport, kind: Row['kind']): [string, Row][] => [
  ...MutableHashMap.fromIterable(
    report.rows
      .filter((row) => row.kind === kind)
      .map((row): [string, Row] => [JSON.stringify([row.path, row.other, row.source]), row])
  )
]

function Rows({ rows }: { rows: readonly [string, Row][] }) {
  const { t } = useTranslation()
  const [shown, setShown] = useState(pageSize)
  return (
    <>
      <ul className="party-health-sources">
        {rows.slice(0, shown).map(([key, row]) => (
          <li key={key}>
            <p>
              <bdi>{row.path}</bdi>
            </p>
            {row.other && (
              <p className="party-muted">
                {t(row.kind === 'duplicate' ? 'partyOriginals.sameAs' : 'partyOriginals.compareTo')}{' '}
                <bdi>{row.other}</bdi>
              </p>
            )}
            {row.source && (
              <p className="party-muted">
                {t('partyOriginals.source')} <bdi>{row.source}</bdi>
              </p>
            )}
          </li>
        ))}
      </ul>
      {rows.length > shown && (
        <Button onClick={() => setShown(shown + pageSize)} size="sm" variant="outline">
          {t('partyOriginals.more')}
        </Button>
      )}
    </>
  )
}

/** The saved files of one party: what they take up, where they came from and what a repair would add. */
export function PartyOriginals({
  partyId,
  name,
  onMissing
}: {
  partyId: string
  name: string
  /** Open the download planner for missing files. It starts nothing without its own preview. */
  onMissing?: () => void
}) {
  const { t, i18n } = useTranslation()
  const heading = useId()
  const [latest, setLatest] = useState<OriginalReport>()
  const [currentUndo, setCurrentUndo] = useState<string | null>()
  const [compared, setCompared] = useState(false)
  const [running, setRunning] = useState<Action>()
  const [error, setError] = useState<FailureCode>()
  const [message, setMessage] = useState<string>()
  const [confirmation, setConfirmation] = useState<Confirmation>()
  const send = async (action: Action, token?: string) =>
    (await partyClient())['Parties.Originals']({ partyId, action, ...(token ? { token } : {}) })
  const query = usePartyQuery(partyId, 0, () => send('status'))
  const report = latest ?? query.data
  const busy = running !== undefined
  const undo =
    currentUndo === undefined
      ? (query.data?.token ?? Option.getOrUndefined(MutableHashMap.get(repairs, partyId)))
      : currentUndo
  const readable = report?.state === 'complete' || report?.state === 'partial'
  const number = (value: number) => value.toLocaleString(i18n.language)

  const finish = (action: Action, next: OriginalReport) => {
    if (action === 'preview') {
      setConfirmation({ action: 'repair', token: next.token, report: next })
    } else if (action === 'repair') {
      if (next.token) {
        setCurrentUndo(next.token)
        MutableHashMap.set(repairs, partyId, next.token)
      }
      setMessage(t('partyOriginals.repaired', { total: number(next.repaired ?? 0) }))
    } else if (action === 'restore') {
      setCurrentUndo(null)
      MutableHashMap.remove(repairs, partyId)
      setMessage(t('partyOriginals.restored', { total: number(next.restored ?? 0) }))
    } else if (action === 'export') {
      setMessage(
        next.exported
          ? t('partyOriginals.exported', { path: next.exported })
          : t('partyOriginals.notExported')
      )
    }
  }

  const run = async (action: Action, token?: string) => {
    if (busy) {
      return
    }
    setRunning(action)
    setError(undefined)
    setMessage(undefined)
    try {
      const next = await send(action, token)
      setLatest(mergeReport(report, next, action))
      if (action === 'derivatives') {
        setCompared(true)
      } else if (action === 'scan') {
        setCompared(false)
      }
      finish(action, next)
    } catch (reason) {
      setError(failureCode(reason))
    } finally {
      // A used token cannot confirm again, so a failed step needs a new preview.
      if (action === 'repair' || action === 'restore') {
        setConfirmation(undefined)
      }
      setRunning(undefined)
    }
  }

  const matches = confirmation?.report ? rowsOf(confirmation.report, 'match') : []
  const confirmed = confirmation?.token
  const confirmable =
    confirmed !== undefined && (confirmation?.action === 'restore' || matches.length > 0)

  return (
    <section aria-labelledby={heading} className="party-health-panel" data-testid="originals">
      <div>
        <h4 id={heading}>{t('partyOriginals.title')}</h4>
        <p className="party-muted">{t('partyOriginals.description')}</p>
      </div>
      <PartyError code={query.error} retry={query.retry} />
      <PartyError code={error} />
      {!report && query.loading && <p role="status">{t('parties.loading')}</p>}
      <div className="party-row">
        <Button
          data-testid="originals-scan"
          disabled={busy || !report}
          onClick={() => void run('scan')}
          size="sm"
          variant="outline"
        >
          <ScanSearch aria-hidden="true" />
          {t('partyOriginals.scan')}
        </Button>
        <Button
          data-testid="originals-derivatives"
          disabled={busy || !readable}
          onClick={() => void run('derivatives')}
          size="sm"
          variant="outline"
        >
          <ImageUpscale aria-hidden="true" />
          {t('partyOriginals.compare')}
        </Button>
        <Button
          data-testid="originals-preview"
          disabled={busy || report?.state !== 'complete'}
          onClick={() => void run('preview')}
          size="sm"
          variant="outline"
        >
          <Wrench aria-hidden="true" />
          {t('partyOriginals.preview')}
        </Button>
        <Button
          data-testid="originals-export"
          disabled={busy || !readable}
          onClick={() => void run('export')}
          size="sm"
          variant="outline"
        >
          <FileDown aria-hidden="true" />
          {t('partyOriginals.export')}
        </Button>
        {onMissing && (
          <Button
            data-testid="originals-missing"
            disabled={busy}
            onClick={onMissing}
            size="sm"
            variant="outline"
          >
            <Download aria-hidden="true" />
            {t('partyOriginals.downloadMissing')}
          </Button>
        )}
      </div>
      {running && <p role="status">{t(`partyOriginals.running_${running}`)}</p>}
      {(message || undo) && (
        <div className="party-notice">
          {message && (
            <span className="party-break" data-testid="originals-result" role="status">
              {message}
            </span>
          )}
          {undo && (
            <Button
              data-testid="originals-restore"
              disabled={busy}
              onClick={() => setConfirmation({ action: 'restore', token: undo })}
              size="sm"
              variant="outline"
            >
              <Undo2 aria-hidden="true" />
              {t('partyOriginals.restore')}
            </Button>
          )}
        </div>
      )}
      {report && (
        <p data-testid="originals-state" role="status">
          {t(`partyOriginals.state_${report.state}`)}
        </p>
      )}
      {report && readable && (
        <>
          <dl className="party-recovery-stats">
            {(
              [
                ['files', number(report.files)],
                ['storage', partySize(report.bytes, i18n.language)],
                [
                  'coverage',
                  t('partyOriginals.ofFiles', {
                    linked: number(report.linked),
                    files: number(report.files)
                  })
                ],
                ['unknown', number(report.unknown)],
                ['metadataGaps', number(report.metadataGaps)],
                ['multiSource', number(report.multiSource)],
                ['duplicateGroups', number(report.duplicateGroups)],
                [
                  'derivativePairs',
                  // Zero would claim that nothing looks alike before anything was compared.
                  compared || report.derivativePairs > 0
                    ? number(report.derivativePairs)
                    : t('partyOriginals.notCompared')
                ],
                ['needsReview', number(report.review)]
              ] as const
            ).map(([key, value]) => (
              <div className="party-row party-between" key={key}>
                <dt>{t(`partyOriginals.${key}`)}</dt>
                <dd data-testid={`originals-${key}`}>{value}</dd>
              </div>
            ))}
          </dl>
          {report.rows.length > 0 && (
            <p className="party-muted">{t('partyOriginals.reviewHelp')}</p>
          )}
          {kinds.map((kind) => {
            const rows = rowsOf(report, kind)
            return (
              rows.length > 0 && (
                <details key={kind}>
                  <summary data-testid={`originals-rows-${kind}`}>
                    {t(`partyOriginals.rows_${kind}`)} · {number(rows.length)}
                  </summary>
                  <Rows rows={rows} />
                </details>
              )
            )
          })}
          {report.truncated && <p className="party-muted">{t('partyOriginals.truncated')}</p>}
        </>
      )}
      {confirmation && (
        <PartyDialog
          close={() => {
            if (!busy) {
              setConfirmation(undefined)
            }
          }}
          description={t(`partyOriginals.${confirmation.action}Help`)}
          title={t(`partyOriginals.${confirmation.action}Title`)}
        >
          <strong className="party-break">{name}</strong>
          {confirmation.action === 'repair' && matches.length === 0 && (
            <p>{t('partyOriginals.nothingToRepair')}</p>
          )}
          {matches.length > 0 && (
            <section aria-label={t('partyOriginals.rows_match')}>
              <Rows rows={matches} />
              {confirmation.report?.truncated && (
                <p className="party-muted">{t('partyOriginals.truncated')}</p>
              )}
            </section>
          )}
          {confirmable && (
            <div className="party-impact">
              <section>
                <h4>{t('parties.whatChanges')}</h4>
                <p>{t(`partyOriginals.${confirmation.action}Changes`)}</p>
              </section>
              <section>
                <h4>{t('parties.whatStays')}</h4>
                <p>{t(`partyOriginals.${confirmation.action}Stays`)}</p>
              </section>
            </div>
          )}
          {running && <p role="status">{t(`partyOriginals.running_${running}`)}</p>}
          <div className="party-actions">
            <Button disabled={busy} onClick={() => setConfirmation(undefined)} variant="outline">
              {t('parties.cancel')}
            </Button>
            <Button
              data-testid="originals-confirm"
              disabled={busy || !confirmable}
              onClick={() => void run(confirmation.action, confirmed)}
            >
              {t(`partyOriginals.${confirmation.action}`)}
            </Button>
          </div>
        </PartyDialog>
      )}
    </section>
  )
}
