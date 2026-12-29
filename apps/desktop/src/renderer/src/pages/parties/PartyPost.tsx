import { ChevronLeft } from 'lucide-react'
import { type KeyboardEvent, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Post, PostDetail, PostStatus } from '../../../../shared/Parties.model'
import { Button } from '../../components/ui/button'
import { partyClient } from '../../runtime/PartyClient.entry'
import { usePartyQuery } from './PartyQueries'
import { OriginLabel, PartyError } from './PartyUI'
import './party-posts.css'

const statusText = {
  saved: 'parties.coverage_saved',
  partial: 'parties.coverage_partial',
  missing: 'parties.coverage_missing',
  unavailable: 'parties.unavailableCopy',
  unverified: 'partyPostDetail.unverified',
  uncounted: 'partyPostDetail.uncounted'
} as const satisfies Record<PostStatus, string>

/** Every save status with its text, in the order in which the filter lists them. */
export const postStatuses = [
  'missing',
  'partial',
  'unavailable',
  'unverified',
  'uncounted',
  'saved'
] as const satisfies readonly PostStatus[]

const postStatus = ({ coverage, saved }: Post): PostStatus => {
  if (coverage === 'unknown') {
    return saved > 0 ? 'uncounted' : 'unverified'
  }
  return coverage
}

export const usePostStatusText = () => {
  const { t } = useTranslation()
  return (status: PostStatus) => t(statusText[status])
}

/** The save status of a post. A zero that no finished check supports is not called "Not saved". */
export function PartyPostStatus({ post }: { post: Post }) {
  const text = usePostStatusText()
  return (
    <span className={post.coverage === 'saved' ? 'party-confirmed' : 'party-muted'}>
      {text(postStatus(post))}
    </span>
  )
}

/** How many files of a post are saved, as far as that is known. */
export function PartyPostCount({ post }: { post: Post }) {
  const { t } = useTranslation()
  if (postStatus(post) === 'unverified') {
    return t('partyPostDetail.countUnknown')
  }
  return post.expected === null || post.saved > post.expected
    ? t('parties.savedFiles', { count: post.saved })
    : t('parties.postFiles', { saved: post.saved, expected: post.expected })
}

/** Say what the counts of a post do and do not prove. */
function PostEvidence({ detail }: { detail: PostDetail }) {
  const { t } = useTranslation()
  const { checked, files, post, recorded, total, transfer, waiting } = detail
  const unlisted = files.length > 0 && post.expected !== null ? post.expected - total : 0
  return (
    <div className="party-post-evidence">
      {checked
        ? post.coverage === 'missing' && <p>{t('partyPostDetail.checkedZero')}</p>
        : waiting === 0 && (
            <p>{t(post.saved > 0 ? 'partyPostDetail.openMore' : 'partyPostDetail.openZero')}</p>
          )}
      {waiting > 0 && <p>{t('partyPostDetail.waiting', { count: waiting })}</p>}
      {!recorded && <p>{t('partyPostDetail.noRecord')}</p>}
      {unlisted > 0 && <p>{t('partyPostDetail.unlisted', { count: unlisted })}</p>}
      {transfer !== null && <p>{t('partyPostDetail.transfer', { count: transfer })}</p>}
    </div>
  )
}

/** The local record of one post. It only reads: no check, download or recovery starts here. */
export function PartyPost({
  accountId,
  mappedId,
  onBack,
  onLibrary,
  partyId,
  revision
}: {
  accountId: string
  mappedId: string
  onBack: () => void
  /** Open the Library of the account that holds the post. */
  onLibrary?: (accountId: string) => void
  partyId: string
  revision: number
}) {
  const { t } = useTranslation()
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => back.current?.focus(), [])
  const query = usePartyQuery(
    JSON.stringify([partyId, accountId, mappedId]),
    revision,
    async () => {
      const client = await partyClient()
      return client['Parties.Post']({ partyId, mappedId, ...(accountId ? { accountId } : {}) })
    }
  )
  const detail = query.data
  const account = detail?.account
  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.defaultPrevented && !event.repeat) {
      event.preventDefault()
      onBack()
    }
  }
  return (
    <section
      aria-label={t('partyPostDetail.title')}
      className="party-post-detail"
      onKeyDown={closeOnEscape}
    >
      <Button onClick={onBack} ref={back} size="sm" variant="outline">
        <ChevronLeft aria-hidden="true" />
        {t('partyPostDetail.backToPosts')}
      </Button>
      <PartyError code={query.error} retry={query.retry} />
      {!detail && query.loading && <p role="status">{t('parties.loading')}</p>}
      {detail && (
        <>
          <header>
            <h2 className="party-break">{detail.post.post || t('parties.untitledPost')}</h2>
            <p className="party-muted">
              <OriginLabel origin={detail.post} />
              {detail.post.author && (
                <>
                  {' · '}
                  <bdi>{detail.post.author}</bdi>
                </>
              )}
            </p>
            <p className="party-row">
              <PartyPostStatus post={detail.post} />
              <strong>
                <PartyPostCount post={detail.post} />
              </strong>
            </p>
          </header>
          <PostEvidence detail={detail} />
          {detail.files.length > 0 && (
            <>
              <h3>{t('partyPostDetail.files')}</h3>
              <ul className="party-post-members">
                {detail.files.map((file) => (
                  <li key={file.itemId}>
                    <bdi className="party-break">{file.name}</bdi>
                    <span className={file.state === 'present' ? 'party-confirmed' : 'party-muted'}>
                      {t(`partyPostDetail.file_${file.state}`)}
                      {file.excluded && <> · {t('partyPostDetail.excluded')}</>}
                    </span>
                  </li>
                ))}
              </ul>
              {detail.total > detail.files.length && (
                <p className="party-muted">
                  {t('partyPostDetail.moreFiles', { count: detail.total - detail.files.length })}
                </p>
              )}
            </>
          )}
          {account && onLibrary && (
            <p className="party-row">
              <Button onClick={() => onLibrary(account.id)} size="sm" variant="outline">
                {t('partyPostDetail.showLibrary')}
              </Button>
              <span className="party-muted">
                {t('parties.savedFiles', { count: account.files })}
                {' · '}
                {t('partyPostDetail.knownPosts', { count: account.posts })}
              </span>
            </p>
          )}
          <p className="party-muted">{t('partyPostDetail.readOnly')}</p>
        </>
      )}
    </section>
  )
}
