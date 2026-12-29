import { useTranslation } from 'react-i18next'
import { MapAutoDownloadToggle } from '../../components/download/MapAutoDownloadToggle'
import { mapAllPartyAccounts } from '../../lib/map-queue-client'
import { PartyCheckStart } from './PartyGaps'

export function PartyMapAccounts({ partyId, disabled }: { partyId: string; disabled: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="party-row party-between">
      <PartyCheckStart
        disabled={disabled}
        onStart={(runId) => void mapAllPartyAccounts(partyId, runId)}
        size="default"
      >
        {t('profileMapBatch.mapLinked')}
      </PartyCheckStart>
      <MapAutoDownloadToggle />
    </div>
  )
}
