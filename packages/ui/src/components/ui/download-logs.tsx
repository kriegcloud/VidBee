import { Copy } from 'lucide-react'
import type { ReactNode, Ref, UIEventHandler } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { failureSnapshot } from '../../lib/feedback-diagnostics'
import { Button } from './button'

interface DownloadLogsProps {
  isLive: boolean
  logAutoScroll: boolean
  logContainerRef: Ref<HTMLDivElement>
  logContent: string
  onLogScroll: UIEventHandler<HTMLDivElement>
  ytDlpCommand?: string
}

/** Show selectable download diagnostics with the same copy action on every platform. */
export function DownloadLogs({
  isLive,
  logAutoScroll,
  logContainerRef,
  logContent,
  onLogScroll,
  ytDlpCommand
}: DownloadLogsProps) {
  const { t } = useTranslation()
  const command = ytDlpCommand?.trim() ?? ''
  const hasLogContent = logContent.trim().length > 0
  const copyText = [command, hasLogContent ? logContent : ''].filter(Boolean).join('\n\n')

  /** Copy all loaded output locally and report success only after the clipboard accepts it. */
  const handleCopyLogs = async (): Promise<void> => {
    try {
      if (!navigator.clipboard?.writeText) {
        toast.error(t('notifications.copyFailed'))
        return
      }
      await navigator.clipboard.writeText(copyText)
      toast.success(t('download.logs.copied'))
    } catch {
      toast.error(t('notifications.copyFailed'))
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground text-xs">
        <span>{isLive ? t('download.logs.live') : t('download.logs.history')}</span>
        <div className="flex items-center gap-2">
          {logAutoScroll ? null : (
            <span className="text-muted-foreground/70">{t('download.logs.scrollPaused')}</span>
          )}
          <Button
            disabled={!copyText}
            onClick={() => {
              void handleCopyLogs()
            }}
            size="sm"
            type="button"
            variant="outline"
          >
            <Copy aria-hidden="true" />
            {t('download.logs.copy')}
          </Button>
        </div>
      </div>
      {command && (
        <div className="rounded-md border border-border/60 bg-muted/20 p-2">
          <div className="font-medium text-[11px] text-muted-foreground">
            {t('download.logs.command')}
          </div>
          <div
            className="mt-1 select-text whitespace-pre-wrap break-words font-mono text-xs"
            dir="ltr"
          >
            {command}
          </div>
        </div>
      )}
      <div className="min-h-0 flex-1 rounded-md border border-border/60 bg-muted/30">
        <div
          className="h-full select-text overflow-y-auto whitespace-pre-wrap break-words p-3 font-mono text-xs leading-relaxed"
          dir={hasLogContent ? 'ltr' : undefined}
          onScroll={onLogScroll}
          ref={logContainerRef}
        >
          {hasLogContent ? logContent : t('download.logs.empty')}
        </div>
      </div>
    </>
  )
}
interface DiagnosticPanelProps {
  snapshot: ReturnType<typeof failureSnapshot> | undefined
  guidance: string
  actions: ReactNode
  support: ReactNode
  allowExport: boolean
}

export function DiagnosticPanel({
  snapshot,
  guidance,
  actions,
  support,
  allowExport
}: DiagnosticPanelProps) {
  const { t } = useTranslation()
  if (!snapshot) {
    return <p role="status">{t('download.diagnostics.loading')}</p>
  }
  const { data, report, fullOutput } = snapshot
  const { details } = data
  const exportJson = () => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    )
    const anchor = document.createElement('a')
    anchor.download = 'vidbeep-diagnostics.json'
    anchor.href = url
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(report)
      toast.success(t('download.logs.copied'))
    } catch {
      toast.error(t('notifications.copyFailed'))
    }
  }
  const sections = [
    [
      t('download.diagnostics.technical'),
      Object.entries({ ...details, logState: data.logState, truncated: data.truncated })
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${k}: ${v}`)
        .join('\n')
    ],
    [t('download.diagnostics.timeline'), data.timeline.join('\n')],
    [t('download.diagnostics.previous'), data.previousAttempts],
    [
      t('download.diagnostics.mapping'),
      [
        details.mediaId && `mediaId: ${details.mediaId}`,
        details.batchId && `batchId: ${details.batchId}`,
        ...data.timeline.filter((line) => /map|profile/i.test(line))
      ]
        .filter(Boolean)
        .join('\n')
    ],
    [t('download.diagnostics.output'), fullOutput]
  ]
  return (
    <>
      <div className="min-h-0 flex-1 select-text overflow-y-auto text-sm">
        <p className="font-medium text-destructive">{guidance}</p>
        <pre
          className="my-3 whitespace-pre-wrap break-words rounded-md border bg-muted/30 p-3 text-xs"
          dir="ltr"
        >
          {data.error}
        </pre>
        <div className="mb-4 flex flex-wrap gap-2">{actions}</div>
        {data.logState === 'read-failed' && (
          <p className="mb-3 text-muted-foreground" role="status">
            {t('download.diagnostics.unavailable')}
          </p>
        )}
        <dl className="mb-4 grid grid-cols-[auto_1fr] gap-x-5 gap-y-1 text-xs">
          <dt>{t('download.metadata.platform')}</dt>
          <dd>{details.site ?? '—'}</dd>
          <dt>{t('download.metadata.completedAt')}</dt>
          <dd>{details.finished ? new Date(details.finished).toLocaleString() : '—'}</dd>
        </dl>
        {sections.map(([label, text]) =>
          text ? (
            <details className="border-t py-3" key={label}>
              <summary className="cursor-pointer font-medium">{label}</summary>
              <pre
                className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed"
                dir="ltr"
              >
                {text}
              </pre>
            </details>
          ) : null
        )}
        {support && (
          <details className="border-t py-3">
            <summary className="mb-2 cursor-pointer font-medium">
              {t('download.diagnostics.support')}
            </summary>
            {support}
          </details>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2 border-t pt-3">
        <Button onClick={() => void copy()} size="sm">
          <Copy className="size-4" />
          {t('download.diagnostics.copy')}
        </Button>
        {allowExport && (
          <Button onClick={exportJson} size="sm" variant="outline">
            {t('download.diagnostics.export')}
          </Button>
        )}
      </div>
    </>
  )
}
