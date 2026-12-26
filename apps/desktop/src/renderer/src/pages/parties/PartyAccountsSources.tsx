import { Button } from '@vidbee/ui/components/ui/button'
import * as HashMap from 'effect/HashMap'
import * as Option from 'effect/Option'
import type { TFunction } from 'i18next'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  Association,
  Correction,
  CorrectionResult,
  FailureCode,
  Party,
  Request,
  SourceQuestion,
  Tile
} from '../../../../shared/Parties.model'
import { partyClient } from '../../runtime/PartyClient.entry'
import { partyAccountBatchLimit } from './PartyAccounts.model'
import { failureCode, fileName, usePartyPages, usePartyQuery } from './PartyQueries'
import { knownListing, knownPost, partySite, SourceReason, TilePreview } from './PartyUI'

type ReviewState = 'uncertain' | 'attached' | 'dismissed'
type ReviewAction = 'attach' | 'dismiss' | 'reopen'
type QuestionAnswer = NonNullable<Request<'ResolveSources'>['question']>
type QuestionAction = Exclude<Request<'ResolveSources'>['action'], 'reopen'>

interface PartyAccountSourcesProps {
  partyId: string
  accountId?: string
  revision: number
  busy: boolean
  /** The files that wait for a decision. Their matches come first, and the others stay within reach. */
  counts?: Pick<Party, 'waiting'>
  onSplit?: (observationIds: string[]) => void
  onResolve?: (action: ReviewAction, rows: Correction[]) => void
  /** The dialog stays open while an answer is saved, because the way back stands in it. */
  onSaving?: (saving: boolean) => void
  result?: CorrectionResult
}

const accountLabel = (t: TFunction, source: Pick<Association, 'site' | 'account'>) =>
  t('partyAccounts.accountLabel', { site: partySite(source.site), account: source.account })

const sourcePlace = (t: TFunction, { listing, post }: Pick<Association, 'listing' | 'post'>) => {
  const known = knownPost(post)
  return [knownListing(t, listing), known && t('partyAccounts.possiblePost', { post: known })]
    .filter(Boolean)
    .join(' · ')
}

function SourcePicture({ id, kind, path }: Pick<Tile, 'id' | 'kind' | 'path'>) {
  return (
    <TilePreview
      item={{
        id,
        kind,
        path,
        version: 0,
        savedAt: 0,
        verified: false,
        verdict: 'unjudged',
        excluded: false,
        reference: false,
        cover: false,
        sources: [],
        sourceCount: 0,
        copies: 0
      }}
    />
  )
}

/** The matches of a question, one entry per file. The last file can go on in the next page. */
const questionFiles = (rows: readonly Association[], more: boolean) => {
  const files: { id: string; matches: [Association, ...Association[]] }[] = []
  for (const row of rows) {
    const id = row.itemId ?? row.id
    const last = files.at(-1)
    if (last?.id === id) {
      last.matches.push(row)
    } else {
      files.push({ id, matches: [row] })
    }
  }
  return more ? files.slice(0, -1) : files
}

interface FileAnswer {
  match: string
  version: number
  none: boolean
}

interface QuestionProps {
  partyId: string
  revision: number
  question: SourceQuestion
  busy: boolean
  onAnswer: (
    action: QuestionAction,
    answer: Omit<QuestionAnswer, 'key' | 'version'>,
    files: number
  ) => Promise<boolean>
}

function Question({ partyId, revision, question, busy, onAnswer }: QuestionProps) {
  const { t } = useTranslation()
  const headingId = useId()
  const listId = useId()
  const each = question.cause !== 'account'
  const [open, setOpen] = useState(each)
  const [answers, setAnswers] = useState(HashMap.empty<string, FileAnswer>())
  const pages = usePartyPages(
    JSON.stringify([partyId, question.key]),
    revision,
    async (cursor) => {
      const client = await partyClient()
      return client['Parties.Sources']({
        partyId,
        question: question.key,
        limit: 60,
        ...(cursor ? { cursor } : {})
      })
    },
    open || HashMap.size(answers) > 0
  )
  const files = questionFiles(pages.data?.rows ?? [], Boolean(pages.data?.next))
  // An answer stays through a new read as long as its match is still the one the person saw. A new file can move it
  // behind the pages that are loaded, and there it stays too.
  const given = Array.from(answers).flatMap(([id, answer]) => {
    const file = files.find((row) => row.id === id)
    const holds = file
      ? file.matches.some((row) => row.id === answer.match && row.version === answer.version)
      : !pages.data || pages.data.next !== null
    return holds ? [{ id, answer }] : []
  })
  const answerFor = (id: string) => given.find((row) => row.id === id)?.answer
  const give = (id: string, row: Association, none: boolean) =>
    setAnswers((current) => HashMap.set(current, id, { match: row.id, version: row.version, none }))
  const names = { account: accountLabel(t, question) }
  const left = each ? 0 : given.length
  const added = question.files - left
  const place = sourcePlace(t, { listing: question.listing, post: '' })
  const send = async (...answer: Parameters<typeof onAnswer>) => {
    // The files that are left can come back as a new question under the same key.
    if (await onAnswer(...answer)) {
      setAnswers(HashMap.empty())
    }
  }
  const save = () =>
    send(
      'choose',
      {
        chosen: given.flatMap(({ answer }) => (answer.none ? [] : [answer.match])),
        none: given.flatMap(({ answer }) => (answer.none ? [answer.match] : []))
      },
      given.length
    )
  const answerAll = (action: 'attach' | 'dismiss') =>
    send(action, { except: given.map(({ answer }) => answer.match) }, added)
  return (
    <section aria-labelledby={headingId} className="party-question">
      <h4 id={headingId}>
        {t(
          question.cause === 'account'
            ? 'partyAccounts.questionAccount'
            : question.cause === 'post'
              ? 'partyAccounts.questionPost'
              : 'partyAccounts.questionHandle',
          { ...names, count: question.files }
        )}
      </h4>
      {/* The rows of a question for each file show their own picture. */}
      {!each && (
        <div className="party-question-pictures">
          {question.samples.map((sample) => (
            <SourcePicture key={sample.id} {...sample} />
          ))}
        </div>
      )}
      <p>
        {t(
          question.cause === 'account'
            ? 'partyAccounts.foundAccount'
            : question.cause === 'post'
              ? 'partyAccounts.foundPost'
              : 'partyAccounts.foundHandle',
          names
        )}{' '}
        <SourceReason reason={question.evidence} />
        {place && !each && ` · ${place}`}
      </p>
      {question.owner !== question.account && (
        <p>{t('partyAccounts.ownerNow', { owner: question.owner })}</p>
      )}
      <p className="party-muted">
        {t(each ? 'partyAccounts.answerEffectEach' : 'partyAccounts.answerEffect')}
      </p>
      {!each && (
        <Button
          aria-controls={listId}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          size="sm"
          variant="outline"
        >
          {t(open ? 'partyAccounts.hideQuestionFiles' : 'partyAccounts.showQuestionFiles')}
        </Button>
      )}
      <div className="party-question-files" hidden={!open} id={listId}>
        {pages.error && (
          <div className="party-notice" role="alert">
            {t('partyAccounts.readFailed')}
            <Button onClick={pages.retry} size="sm" variant="outline">
              {t('partyAccounts.retry')}
            </Button>
          </div>
        )}
        <ul className="party-account-list text-sm">
          {files.map((file) => {
            const { id, matches } = file
            const [first] = matches
            const name = fileName(first.path)
            const answer = answerFor(id)
            const picture = <SourcePicture id={id} kind={first.kind ?? 'image'} path={first.path} />
            if (!each) {
              return (
                <li className="party-question-file" key={id}>
                  {picture}
                  <span className="party-break">{name}</span>
                  <label className="party-check">
                    <input
                      aria-label={`${t('partyAccounts.leaveOut')}: ${name}`}
                      checked={answer !== undefined}
                      disabled={busy}
                      onChange={(event) =>
                        event.target.checked
                          ? give(id, first, false)
                          : setAnswers((current) => HashMap.remove(current, id))
                      }
                      type="checkbox"
                    />
                    {t('partyAccounts.leaveOut')}
                  </label>
                </li>
              )
            }
            const options =
              question.cause === 'post'
                ? matches.map((row) => ({
                    row,
                    none: false,
                    label: sourcePlace(t, row) || accountLabel(t, row)
                  }))
                : [{ row: first, none: false, label: t('partyAccounts.theirs') }]
            options.push({
              row: first,
              none: true,
              label: t(
                question.cause === 'post' ? 'partyAccounts.noneOfThese' : 'partyAccounts.notTheirs'
              )
            })
            return (
              <li className="party-question-file" key={id}>
                {picture}
                <fieldset disabled={busy}>
                  <legend className="party-break">{name}</legend>
                  {options.map(({ row, none, label }) => (
                    <label className="party-check" key={`${row.id}-${none}`}>
                      <input
                        checked={answer?.match === row.id && answer.none === none}
                        name={`${listId}-${id}`}
                        onChange={() => give(id, row, none)}
                        type="radio"
                      />
                      {label}
                    </label>
                  ))}
                </fieldset>
              </li>
            )
          })}
        </ul>
        {pages.loading && !pages.data && <p role="status">{t('partyAccounts.loading')}</p>}
        {pages.data?.next && (
          <Button aria-disabled={pages.loading} onClick={pages.more} size="sm" variant="outline">
            {t('parties.loadMore')}
          </Button>
        )}
      </div>
      {left > 0 && (
        <p className="party-muted" role="status">
          {t('partyAccounts.leftOut', { count: left })}
        </p>
      )}
      <div className="party-row">
        {each ? (
          <Button disabled={busy || given.length === 0} onClick={save} size="sm">
            {t('partyAccounts.saveAnswers', { count: given.length })}
          </Button>
        ) : (
          <>
            <Button disabled={busy || added === 0} onClick={() => answerAll('attach')} size="sm">
              {t('partyAccounts.addFiles', { count: added })}
            </Button>
            <Button
              disabled={busy || added === 0}
              onClick={() => answerAll('dismiss')}
              size="sm"
              variant="outline"
            >
              {t('partyAccounts.refuseFiles')}
            </Button>
          </>
        )}
      </div>
    </section>
  )
}

const answered = {
  attach: 'partyAccounts.answeredAttach',
  dismiss: 'partyAccounts.answeredDismiss',
  choose: 'partyAccounts.answeredChoose'
} as const

function SourceQuestions({
  partyId,
  revision,
  busy,
  onSaving
}: Pick<PartyAccountSourcesProps, 'partyId' | 'revision' | 'busy' | 'onSaving'>) {
  const { t, i18n } = useTranslation()
  const query = usePartyQuery(JSON.stringify([partyId, 'questions']), revision, async () => {
    const client = await partyClient()
    return client['Parties.Sources']({ partyId, questions: true })
  })
  const [notice, setNotice] = useState<{ text: string; undo: readonly Correction[] }>()
  const [error, setError] = useState<FailureCode>()
  // The read after an answer takes a moment. The answered question must not invite a second click.
  const [done, setDone] = useState<Pick<SourceQuestion, 'key' | 'version'>>()
  const running = useRef(false)
  const noticeText = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    // The question is gone. The guard would pick the next one, where a second Enter would answer it.
    if (notice) {
      noticeText.current?.focus()
    }
  }, [notice])
  const run = async (work: () => Promise<void>) => {
    if (running.current) {
      return false
    }
    running.current = true
    onSaving?.(true)
    setError(undefined)
    try {
      await work()
      return true
    } catch (reason) {
      setError(failureCode(reason))
      return false
    } finally {
      running.current = false
      onSaving?.(false)
      query.retry()
    }
  }
  const answer = (
    question: SourceQuestion,
    action: QuestionAction,
    choice: Omit<QuestionAnswer, 'key' | 'version'>,
    files: number
  ) =>
    run(async () => {
      const client = await partyClient()
      const { key, version } = question
      const result = await client['Parties.ResolveSources']({
        partyId,
        action,
        question: { key, version, ...choice }
      })
      setDone({ key, version })
      setNotice({ text: t(answered[action], { count: files }), undo: result.undo ?? [] })
    })
  const undo = (rows: readonly Correction[]) =>
    run(async () => {
      const client = await partyClient()
      let rest = rows
      let kept = 0
      while (rest.length > 0) {
        const result = await client['Parties.ResolveSources']({
          partyId,
          action: 'reopen',
          rows: rest.slice(0, partyAccountBatchLimit)
        })
        kept += result.skipped.length + result.conflicted.length
        rest = rest.slice(partyAccountBatchLimit)
        // After a failure the button takes back what is left.
        setNotice((current) => current && { ...current, undo: rest })
      }
      setDone(undefined)
      setNotice({
        text: t(kept > 0 ? 'partyAccounts.undoPartly' : 'partyAccounts.answerUndone'),
        undo: []
      })
    })
  const questions = (query.data?.questions ?? []).filter(
    ({ key, version }) => !(key === done?.key && version === done.version)
  )
  const files = questions.reduce((sum, question) => sum + question.files, 0)
  return (
    <>
      <p className="text-muted-foreground text-sm">{t('partyAccounts.questionsHelp')}</p>
      {notice && (
        <div className="party-notice">
          <p ref={noticeText} role="status" tabIndex={-1}>
            {notice.text}
          </p>
          {notice.undo.length > 0 && (
            <Button disabled={busy} onClick={() => undo(notice.undo)} size="sm" variant="outline">
              {t('partyMedia.undo')}
            </Button>
          )}
        </div>
      )}
      {error && (
        <p className="party-notice" role="alert">
          {t(
            error === 'conflict' || error === 'invalid'
              ? 'partyAccounts.questionChanged'
              : 'partyAccounts.writeFailed'
          )}
        </p>
      )}
      {query.error && (
        <div className="party-notice" role="alert">
          {t('partyAccounts.readFailed')}
          <Button onClick={query.retry} size="sm" variant="outline">
            {t('partyAccounts.retry')}
          </Button>
        </div>
      )}
      {query.loading && !query.data && <p role="status">{t('partyAccounts.loading')}</p>}
      {questions.length > 0 && (
        <strong>
          {new Intl.ListFormat(i18n.language, { style: 'short', type: 'unit' }).format([
            t('parties.itemCount', { count: files }),
            t('partyAccounts.questionCount', { count: questions.length })
          ])}
        </strong>
      )}
      {query.data && questions.length === 0 && !query.loading && (
        <p className="text-muted-foreground text-sm">{t('partyAccounts.noQuestions')}</p>
      )}
      {questions.map((question) => (
        <Question
          busy={busy}
          key={question.key}
          onAnswer={(action, choice, count) => answer(question, action, choice, count)}
          partyId={partyId}
          question={question}
          revision={revision}
        />
      ))}
    </>
  )
}

interface SourceMatchesProps extends Omit<PartyAccountSourcesProps, 'result'> {
  state: ReviewState | 'supported'
}

/** Every match on its own, for a correction that no question covers. */
function SourceMatches({
  partyId,
  accountId,
  revision,
  busy,
  counts,
  onSplit,
  onResolve,
  state
}: SourceMatchesProps) {
  const { t, i18n } = useTranslation()
  const [showAll, setShowAll] = useState(false)
  const [selection, setSelection] = useState(HashMap.empty<string, number>())
  const waiting = state === 'uncertain' ? (counts?.waiting ?? 0) : 0
  const waitingOnly = waiting > 0 && !showAll
  const request = { partyId, ...(accountId ? { accountId } : {}), state }
  const query = usePartyPages(
    JSON.stringify([partyId, accountId, state, waitingOnly]),
    revision,
    async (cursor) => {
      const client = await partyClient()
      return client['Parties.Sources']({
        ...request,
        ...(cursor ? { cursor } : {}),
        ...(waitingOnly ? { waiting: true } : {}),
        limit: 30
      })
    }
  )
  // The header names the waiting matches and the other matches in both views.
  const totals = usePartyQuery(
    JSON.stringify([partyId, accountId, state, 'totals']),
    revision,
    async () => {
      const client = await partyClient()
      const [all, own] = await Promise.all([
        client['Parties.Sources']({ ...request, limit: 1 }),
        client['Parties.Sources']({ ...request, waiting: true, limit: 1 })
      ])
      return { matches: own.total, others: all.total - own.total }
    },
    waiting > 0
  )
  const page = query.data
  const { matches, others } = totals.data ?? { matches: waiting, others: 0 }
  // A tick means the version that the person saw, so a changed match loses it and the others keep theirs.
  const isSelected = (row: Association) =>
    Option.getOrUndefined(HashMap.get(selection, row.id)) === row.version
  const chosen = (page?.rows ?? []).filter(isSelected).map(({ id, version }) => ({ id, version }))
  const full = chosen.length >= partyAccountBatchLimit
  const locked = busy || chosen.length === 0
  const renderRow = (row: Association) => {
    const checked = isSelected(row)
    return (
      <li key={row.id}>
        <label className="party-account-choice">
          <input
            checked={checked}
            className="mt-1 size-5 shrink-0 accent-current"
            disabled={busy || (full && !checked)}
            onChange={() =>
              setSelection((current) =>
                checked
                  ? HashMap.remove(current, row.id)
                  : HashMap.set(current, row.id, row.version)
              )
            }
            type="checkbox"
          />
          <span className="min-w-0 space-y-1">
            <span className="party-break block font-medium">{fileName(row.path)}</span>
            <span className="party-break party-muted block">{row.path}</span>
            <span className="party-break block">
              {[accountLabel(t, row), sourcePlace(t, row)].filter(Boolean).join(' · ')}
            </span>
            <span className="party-break party-muted block">
              <SourceReason reason={row.reason} />
            </span>
          </span>
        </label>
      </li>
    )
  }
  return (
    <>
      <p className="text-muted-foreground text-sm">
        {t(onSplit ? 'partyAccounts.splitHelp' : 'partyAccounts.reviewHelp')}
      </p>
      {waiting > 0 && (
        <div className="party-row party-between">
          <strong role="status">
            {/* One file can have several possible matches. */}
            {new Intl.ListFormat(i18n.language, { style: 'short', type: 'unit' }).format([
              t('parties.itemCount', { count: waiting }),
              ...(matches === waiting
                ? []
                : [t('partyAccounts.possibleMatches', { count: matches })])
            ])}
          </strong>
          {(showAll || others > 0) && (
            <label className="party-check">
              <input
                checked={showAll}
                disabled={busy}
                onChange={(event) => setShowAll(event.target.checked)}
                type="checkbox"
              />
              {t('partyAccounts.showOtherMatches', { count: others })}
            </label>
          )}
        </div>
      )}
      {query.loading && !page && <p role="status">{t('partyAccounts.loading')}</p>}
      {query.error && (
        <div className="party-notice" role="alert">
          {t('partyAccounts.readFailed')}
          <Button onClick={query.retry} size="sm" variant="outline">
            {t('partyAccounts.retry')}
          </Button>
        </div>
      )}
      {page && (
        <>
          {page.rows.length > 0 ? (
            <ul className="party-account-list text-sm">{page.rows.map(renderRow)}</ul>
          ) : (
            !(query.loading || query.error) && (
              <p className="text-muted-foreground text-sm">{t('partyAccounts.noSources')}</p>
            )
          )}
          <div className="party-row">
            {page.next && (
              <Button
                aria-disabled={query.loading}
                onClick={query.more}
                size="sm"
                variant="outline"
              >
                {t('parties.loadMore')}
              </Button>
            )}
            <p className="party-muted" role="status">
              {t('partyAccounts.selected', { selected: chosen.length })}
              {full && ` · ${t('partyAccounts.selectionLimit', { limit: partyAccountBatchLimit })}`}
            </p>
          </div>
          <div className="party-row">
            {onSplit ? (
              <Button
                disabled={locked}
                onClick={() => onSplit(chosen.map((row) => row.id))}
                size="sm"
              >
                {t('partyAccounts.previewSplit')}
              </Button>
            ) : state === 'uncertain' ? (
              <>
                <Button disabled={locked} onClick={() => onResolve?.('attach', chosen)} size="sm">
                  {t('partyAccounts.attach')}
                </Button>
                <Button
                  disabled={locked}
                  onClick={() => onResolve?.('dismiss', chosen)}
                  size="sm"
                  variant="outline"
                >
                  {t('partyAccounts.dismiss')}
                </Button>
              </>
            ) : (
              <Button disabled={locked} onClick={() => onResolve?.('reopen', chosen)} size="sm">
                {t('partyAccounts.reopen')}
              </Button>
            )}
          </div>
        </>
      )}
    </>
  )
}

export function PartyAccountsSources({ result, ...props }: PartyAccountSourcesProps) {
  const { t } = useTranslation()
  const { busy, counts, onSplit } = props
  // A result belongs to the list of matches, and the account screen mounts this view again to show it.
  const [view, setView] = useState<ReviewState | 'questions'>(
    result || counts?.waiting === 0 ? 'uncertain' : 'questions'
  )
  return (
    <section
      aria-label={t(onSplit ? 'partyAccounts.split' : 'partyAccounts.review')}
      className="party-account-blocks"
    >
      {!onSplit && (
        <label className="grid gap-2 font-medium text-sm">
          {t('partyAccounts.sourceStatus')}
          <select
            className="min-w-0 max-w-full"
            disabled={busy}
            onChange={(event) => {
              const next = event.target.value
              if (
                next === 'questions' ||
                next === 'uncertain' ||
                next === 'attached' ||
                next === 'dismissed'
              ) {
                setView(next)
              }
            }}
            value={view}
          >
            <option value="questions">{t('partyAccounts.questions')}</option>
            <option value="uncertain">{t('partyAccounts.uncertain')}</option>
            <option value="attached">{t('partyAccounts.attached')}</option>
            <option value="dismissed">{t('partyAccounts.dismissed')}</option>
          </select>
        </label>
      )}
      {result && (
        <p className="party-notice" role="status">
          {t('partyAccounts.reviewResult', {
            changed: result.changed.length,
            skipped: result.skipped.length,
            conflicted: result.conflicted.length
          })}
        </p>
      )}
      {!onSplit && view === 'questions' ? (
        <SourceQuestions {...props} />
      ) : (
        <SourceMatches
          {...props}
          key={view}
          state={onSplit || view === 'questions' ? 'supported' : view}
        />
      )}
    </section>
  )
}
