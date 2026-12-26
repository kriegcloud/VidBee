import { Button } from '@vidbee/ui/components/ui/button'
import * as A from 'effect/Array'
import { useAtomValue } from 'jotai'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StartFailureNotice } from '../../components/download/DownloadNotices'
import { mapPartyAccount, profileMapBusy, useProfileMapQueue } from '../../lib/map-queue-client'
import { startFailureProfile } from '../../lib/StartFailures.model'
import { partyClient } from '../../runtime/PartyClient.entry'
import { startFailureGroupsAtom } from '../../store/download-notices'
import { usePartyQuery } from './PartyQueries'

/** The most addresses that one request takes. */
const resolveLimit = 100

/** Say on the page of a party which of its accounts have new downloads that could not start. Home says it too. */
export function PartyStartFailures({ partyId, revision }: { partyId: string; revision: number }) {
  const { t } = useTranslation()
  const queue = useProfileMapQueue()
  const failures = useAtomValue(startFailureGroupsAtom).flatMap((failure) => {
    const url = startFailureProfile(failure)
    return url === null ? [] : [{ failure, url }]
  })
  const urls = A.dedupe(failures.map(({ url }) => url))
  const holders = usePartyQuery(
    JSON.stringify(urls),
    revision,
    async () => {
      const client = await partyClient()
      const parts = await Promise.all(
        A.chunksOf(urls, resolveLimit).map((part) =>
          client['Parties.ResolveAccounts']({ urls: part })
        )
      )
      // The answer keeps the order of the addresses.
      return A.zip(urls, parts.flat())
    },
    urls.length > 0
  )
  // Another list of addresses asks again. The notices that are left stay in the meantime.
  const [known, setKnown] = useState(holders.data)
  useEffect(() => {
    if (holders.data) {
      setKnown(holders.data)
    }
  }, [holders.data])
  const profiles = holders.data ?? known
  const own = failures.flatMap(({ failure, url }) => {
    const profile = profiles?.find(([address]) => address === url)?.[1]
    return profile?.owner?.id === partyId ? [{ failure, accountId: profile.accountId }] : []
  })
  if (own.length === 0) {
    return null
  }
  return (
    <div className="party-start-failures">
      {own.map(({ accountId, failure }) => (
        <StartFailureNotice failure={failure} key={failure.names[0]}>
          {accountId && (
            <Button
              className="h-7 px-2.5 text-xs"
              disabled={profileMapBusy(queue)}
              onClick={() => void mapPartyAccount(partyId, accountId)}
              size="sm"
              type="button"
              variant="outline"
            >
              {t('parties.gapCheckAgain')}
            </Button>
          )}
        </StartFailureNotice>
      ))}
    </div>
  )
}
