import { Badge } from '@renderer/components/ui/badge'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle
} from '@renderer/components/ui/item'
import type { YtDlpKernelStatus } from '@shared/types'
import { LoaderCircle } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

interface DownloadEngineRowProps {
  status: YtDlpKernelStatus
  actions?: ReactNode
}

/**
 * Display the active yt-dlp and Node bundle without exposing update controls.
 * @param props.status Current download-engine readiness and versions
 * @param props.actions Optional trailing actions, such as release notes
 */
export function DownloadEngineRow({ status, actions }: DownloadEngineRowProps) {
  const { t } = useTranslation()
  const isActive = status.state === 'checking' || status.state === 'installing'
  const statusClassName =
    status.state === 'unavailable'
      ? 'text-destructive'
      : status.state === 'bundled-fallback' || status.state === 'retry-scheduled'
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-muted-foreground'

  return (
    <Item variant="muted">
      <ItemContent className="min-w-0 basis-64">
        <ItemTitle>{t('about.downloadEngine.title')}</ItemTitle>
        <ItemDescription>
          {t('about.downloadEngine.versions', {
            nodeVersion: status.nodeVersion ?? '—',
            ytDlpVersion: status.ytDlpVersion ?? '—'
          })}
        </ItemDescription>
      </ItemContent>
      <ItemActions className="max-w-full flex-wrap">
        <Badge
          aria-live="polite"
          className={`gap-1.5 ${statusClassName}`}
          role={isActive ? 'status' : undefined}
          variant="outline"
        >
          {isActive ? (
            <LoaderCircle
              aria-hidden="true"
              className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
            />
          ) : null}
          {t(`about.downloadEngine.status.${status.state}`)}
        </Badge>
        {actions}
      </ItemActions>
    </Item>
  )
}
