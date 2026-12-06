import { Button } from './button'
import { Progress } from './progress'

interface DownloadQueueStatusProps {
  active: number
  label: string
  onStopAll: () => void
  percent: number
  stopLabel: string
  stopping?: boolean
  /** Visible name of the bar; also its accessible label. */
  title?: string
}

export function DownloadQueueStatus({
  active,
  label,
  onStopAll,
  percent,
  stopLabel,
  stopping = false,
  title
}: DownloadQueueStatusProps) {
  if (active === 0) {
    return null
  }
  return (
    <div className="flex items-center gap-4 border-border border-t pt-3">
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="truncate text-muted-foreground text-xs">
          {title ? <span className="font-medium text-foreground">{title}</span> : null}
          {title ? ' · ' : null}
          {label}
        </p>
        <Progress
          aria-label={title ? `${title}: ${label}` : label}
          className="h-1.5"
          value={percent}
        />
      </div>
      <Button disabled={stopping} onClick={onStopAll} size="sm" variant="outline">
        {stopLabel}
      </Button>
    </div>
  )
}
