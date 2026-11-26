import { UnifiedDownloadHistory } from '../components/download/UnifiedDownloadHistory'
import { homeDownloadHistoryProps } from './HomePresentation.model'

interface HomeProps {
  onOpenSupportedSites?: () => void
  onOpenSettings?: () => void
  onOpenCookiesSettings?: () => void
}

export function Home({ onOpenSupportedSites, onOpenSettings, onOpenCookiesSettings }: HomeProps) {
  const historyProps = homeDownloadHistoryProps({
    onOpenCookiesSettings,
    onOpenSettings,
    onOpenSupportedSites
  })
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">
        <UnifiedDownloadHistory
          onOpenCookiesSettings={historyProps.onOpenCookiesSettings}
          onOpenSettings={historyProps.onOpenSettings}
          onOpenSupportedSites={historyProps.onOpenSupportedSites}
        />
      </div>
    </div>
  )
}
