import { Button } from '@renderer/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@renderer/components/ui/card'
import { ScrollArea } from '@renderer/components/ui/scroll-area'
import { Textarea } from '@renderer/components/ui/textarea'
import { logger } from '@renderer/lib/logger'
import { AlertTriangle, Copy, Home, RefreshCw, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

export interface ErrorInfo {
  error: Error
  errorInfo?: {
    componentStack?: string
  }
  timestamp: number
  context?: {
    url?: string
    userAgent?: string
    platform?: string
    version?: string
  }
}

interface ErrorPageProps {
  errorInfo: ErrorInfo
  onReload?: () => void
  onGoHome?: () => void
  /** Render the failed page again without reloading the app. */
  onRetry?: () => void
}

/** Fill the parent with the error report; the parent sets the height. */
export function ErrorPage({ errorInfo, onReload, onGoHome, onRetry }: ErrorPageProps) {
  const { t } = useTranslation()
  const [showDetails, setShowDetails] = useState(false)
  const [copyResult, setCopyResult] = useState<'copied' | 'failed'>()

  const errorReport = generateErrorReport(errorInfo)

  const handleCopy = async () => {
    // Clear the old result, so a repeated one is announced again.
    setCopyResult(undefined)
    try {
      await navigator.clipboard.writeText(errorReport)
      setCopyResult('copied')
    } catch (error) {
      logger.error('Failed to copy error report:', error)
      setCopyResult('failed')
    }
  }

  const handleReload = () => {
    if (onReload) {
      onReload()
    } else {
      window.location.reload()
    }
  }

  return (
    <div className="h-full overflow-y-auto bg-background">
      <div className="flex min-h-full items-center justify-center p-4">
        <Card className="w-full max-w-3xl">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex-shrink-0">
                <AlertTriangle className="h-8 w-8 text-destructive" />
              </div>
              <div className="flex-1">
                <CardTitle className="text-2xl">{t('error.title')}</CardTitle>
                <CardDescription className="mt-2">{t('error.description')}</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Error Message */}
            <div className="rounded-md border border-destructive/20 bg-destructive/10 p-4">
              <p className="mb-1 font-medium text-destructive text-sm">{t('error.message')}</p>
              <p className="break-words text-foreground text-sm">
                {errorInfo.error.message || t('error.unknownError')}
              </p>
            </div>

            {/* Actions */}
            <div className="flex flex-wrap gap-2">
              {onGoHome && (
                <Button onClick={onGoHome} variant="outline">
                  <Home className="me-2 h-4 w-4" />
                  {t('error.goHome')}
                </Button>
              )}
              {onRetry && (
                <Button onClick={onRetry}>
                  <RotateCcw className="me-2 h-4 w-4" />
                  {t('kernelPreparation.retry')}
                </Button>
              )}
              <Button onClick={handleReload} variant="outline">
                <RefreshCw className="me-2 h-4 w-4" />
                {t('error.reload')}
              </Button>
              <Button onClick={handleCopy} variant="outline">
                <Copy className="me-2 h-4 w-4" />
                {t('error.copyReport')}
              </Button>
              <Button onClick={() => setShowDetails(!showDetails)} variant="ghost">
                {showDetails ? t('error.hideDetails') : t('error.showDetails')}
              </Button>
              {/* The toaster lives in the app layout, which may be the part that failed. */}
              <output className="self-center text-muted-foreground text-sm">
                {copyResult === 'copied' ? t('error.copySuccess') : null}
              </output>
              {copyResult === 'failed' ? (
                <p className="self-center text-destructive text-sm" role="alert">
                  {t('error.copyFailed')}
                </p>
              ) : null}
            </div>

            {/* Error Details */}
            {showDetails && (
              <div className="space-y-4">
                <div>
                  <p className="mb-2 font-medium text-sm">{t('error.stackTrace')}</p>
                  <ScrollArea className="h-48 rounded-md border bg-muted/50 p-4">
                    <pre className="whitespace-pre-wrap break-words font-mono text-xs">
                      {errorInfo.error.stack || t('error.noStackTrace')}
                    </pre>
                  </ScrollArea>
                </div>

                {errorInfo.errorInfo?.componentStack && (
                  <div>
                    <p className="mb-2 font-medium text-sm">{t('error.componentStack')}</p>
                    <ScrollArea className="h-32 rounded-md border bg-muted/50 p-4">
                      <pre className="whitespace-pre-wrap break-words font-mono text-xs">
                        {errorInfo.errorInfo.componentStack}
                      </pre>
                    </ScrollArea>
                  </div>
                )}

                <div>
                  <p className="mb-2 font-medium text-sm">{t('error.fullReport')}</p>
                  <Textarea
                    className="min-h-48 font-mono text-xs"
                    dir="ltr"
                    onClick={(e) => {
                      const target = e.target as HTMLTextAreaElement
                      target.select()
                    }}
                    readOnly
                    value={errorReport}
                  />
                </div>
              </div>
            )}

            {/* Help Text */}
            <div className="rounded-md border bg-muted/50 p-4">
              <p className="text-muted-foreground text-sm">{t('error.helpText')}</p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function generateErrorReport(errorInfo: ErrorInfo): string {
  const lines: string[] = []

  lines.push('=== VidBeep Error Report ===')
  lines.push(`Timestamp: ${new Date(errorInfo.timestamp).toISOString()}`)
  lines.push('')

  if (errorInfo.context) {
    lines.push('--- Context ---')
    if (errorInfo.context.version) {
      lines.push(`App Version: ${errorInfo.context.version}`)
    }
    if (errorInfo.context.platform) {
      lines.push(`Platform: ${errorInfo.context.platform}`)
    }
    if (errorInfo.context.url) {
      lines.push(`URL: ${errorInfo.context.url}`)
    }
    if (errorInfo.context.userAgent) {
      lines.push(`User Agent: ${errorInfo.context.userAgent}`)
    }
    lines.push('')
  }

  lines.push('--- Error ---')
  lines.push(`Name: ${errorInfo.error.name}`)
  lines.push(`Message: ${errorInfo.error.message}`)
  lines.push('')

  if (errorInfo.error.stack) {
    lines.push('--- Stack Trace ---')
    lines.push(errorInfo.error.stack)
    lines.push('')
  }

  if (errorInfo.errorInfo?.componentStack) {
    lines.push('--- Component Stack ---')
    lines.push(errorInfo.errorInfo.componentStack)
    lines.push('')
  }

  lines.push('=== End of Report ===')

  return lines.join('\n')
}
