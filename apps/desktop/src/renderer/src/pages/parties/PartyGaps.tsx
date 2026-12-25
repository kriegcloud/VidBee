import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AccountGap, Party } from '../../../../shared/Parties.model'
import { Button } from '../../components/ui/button'
import {
  profileMapBusy,
  profileMapQueue,
  useProfileMapQueue
} from '../../lib/batch-profile-mapping'
import { refreshAfterPostChecks } from '../../lib/party-check-refresh'
import { loadLinkedMapAccounts, PartyMapProgress } from './PartyMapAccounts'
import { partyListing, partySite } from './PartyUI'

// A handle keeps its own direction inside a sentence in any language.
const isolate = (text: string) => `\u2068${text}\u2069`

/** Name the accounts of a party that are not fully checked, with the action that can complete each. */
export function PartyGaps({
  party,
  onCheckFiles
}: {
  party: Pick<Party, 'id' | 'gaps'>
  onCheckFiles: (gap: AccountGap) => void
}) {
  const { t, i18n } = useTranslation()
  const queue = useProfileMapQueue()
  const listId = useId()
  const action = useRef<HTMLButtonElement>(null)
  const [expanded, setExpanded] = useState(false)
  const scope = `party:${party.id}`
  const [first, ...others] = party.gaps
  const incomplete = first !== undefined
  useEffect(() => {
    if (incomplete) {
      refreshAfterPostChecks()
    }
  }, [incomplete])
  if (!first) {
    return null
  }
  const checkPosts = (gap: AccountGap) =>
    profileMapQueue.start(scope, (signal) => loadLinkedMapAccounts(party.id, signal, gap.accountId))
  const describe = (gap: AccountGap) => {
    const names = { account: isolate(`@${gap.account}`), site: partySite(gap.site) }
    if (gap.cause === 'files') {
      return t('parties.gapFiles', { ...names, count: gap.count })
    }
    return gap.listings.length === 0
      ? t('parties.gapMap', names)
      : t('parties.gapMapLists', {
          ...names,
          lists: new Intl.ListFormat(i18n.language, { style: 'short', type: 'unit' }).format(
            gap.listings.map((listing) => partyListing(t, listing))
          )
        })
  }
  const line = (gap: AccountGap, index: number) => {
    const textId = `${listId}-${index}`
    return (
      <>
        <span id={textId}>{describe(gap)}</span>
        {gap.cause === 'map' ? (
          <Button
            aria-describedby={textId}
            disabled={profileMapBusy(queue)}
            onClick={() => checkPosts(gap)}
            ref={index === 0 ? action : undefined}
            size="sm"
            variant="outline"
          >
            {t('parties.gapCheckAgain')}
          </Button>
        ) : (
          <Button
            aria-describedby={textId}
            onClick={() => onCheckFiles(gap)}
            ref={index === 0 ? action : undefined}
            size="sm"
            variant="outline"
          >
            {t('partyHealth.title')}
          </Button>
        )}
      </>
    )
  }
  return (
    <div className="party-gaps">
      <PartyMapProgress returnTo={action} scope={scope}>
        <div className="party-gap">
          {line(first, 0)}
          {others.length > 0 && (
            <Button
              aria-controls={listId}
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
              size="sm"
              variant="ghost"
            >
              {t('parties.gapMore', { count: others.length })}
            </Button>
          )}
        </div>
        <ul hidden={!expanded} id={listId}>
          {others.map((gap, index) => (
            <li className="party-gap" key={`${gap.accountId}:${gap.cause}`}>
              {line(gap, index + 1)}
            </li>
          ))}
        </ul>
      </PartyMapProgress>
    </div>
  )
}
