import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSeparator,
  ItemTitle
} from '@renderer/components/ui/item'
import { Switch } from '@renderer/components/ui/switch'
import { ipcServices } from '@renderer/lib/ipc'
import { logger } from '@renderer/lib/logger'
import type { DesktopMcpCapabilityGroup, DesktopMcpStatus } from '@shared/mcp'
import { Copy } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ConfirmDialog } from './ConfirmDialog'
import { LoadFailedRow } from './LoadFailedRow'
import { McpCapabilities } from './McpCapabilities'

/** Configure external access with the same settings rows and controls as the rest of Desktop. */
export function McpPanel() {
  const { t } = useTranslation()
  const [status, setStatus] = useState<DesktopMcpStatus | null>(null)
  const [capabilities, setCapabilities] = useState<DesktopMcpCapabilityGroup[]>([])
  const [configOpen, setConfigOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [rotateOpen, setRotateOpen] = useState(false)
  const [rotated, setRotated] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const latestLoad = useRef(0)

  /** Load access and capabilities together. Only the latest attempt may change the panel. */
  const load = useCallback(async (): Promise<void> => {
    const attempt = ++latestLoad.current
    try {
      const [next, groups] = await Promise.all([
        ipcServices.mcp.getStatus(),
        ipcServices.mcp.getCapabilities()
      ])
      if (attempt === latestLoad.current) {
        setStatus(next)
        setCapabilities(groups)
        setLoadFailed(false)
      }
    } catch (error) {
      logger.error('Failed to load MCP settings:', error)
      if (attempt === latestLoad.current) {
        setLoadFailed(true)
      }
    }
  }, [])

  useEffect(() => {
    void load()
    return () => {
      latestLoad.current++
    }
  }, [load])

  useEffect(() => {
    if (!loadFailed) {
      return
    }
    // A settings change shows that the main process answers again.
    const listener = window.api.on('settings:changed', () => void load())
    return () => window.api.removeListener('settings:changed', listener)
  }, [load, loadFailed])

  /** Revoke the current token. A failure is reported by the dialog that asked. */
  async function rotate() {
    setStatus(await ipcServices.mcp.rotateToken())
    setRotated(true)
  }

  /** Persist an explicit access change. */
  async function update(enabled: boolean) {
    setBusy(true)
    try {
      setStatus(await ipcServices.mcp.setEnabled(enabled))
    } catch (error) {
      logger.error('Failed to update MCP access:', error)
      toast.error(t('settings.mcp.error'))
    } finally {
      setBusy(false)
    }
  }

  const config = status?.httpConfig ?? ''

  /** Copy the HTTP connection configuration only after an explicit user action. */
  async function copy() {
    try {
      await navigator.clipboard.writeText(config)
      toast.success(t('settings.mcp.copied'))
    } catch (error) {
      logger.error('Failed to copy MCP configuration:', error)
      toast.error(t('settings.mcp.error'))
    }
  }

  return (
    <div className="space-y-6" data-testid="mcp-settings">
      {loadFailed ? (
        <LoadFailedRow
          message={t('settings.mcp.loadError')}
          onRetry={() => {
            setLoadFailed(false)
            void load()
          }}
        />
      ) : null}
      <ItemGroup>
        <Item variant="muted">
          <ItemContent className="min-w-0">
            <ItemTitle>
              {t('settings.mcp.enable')}
              {status && (
                <Badge aria-live="polite" data-testid="mcp-status" variant="secondary">
                  {status.running
                    ? t('settings.mcp.running', { count: status.toolCount })
                    : t('settings.mcp.stopped')}
                </Badge>
              )}
            </ItemTitle>
            <ItemDescription>{t('settings.mcp.description')}</ItemDescription>
          </ItemContent>
          <ItemActions>
            <Switch
              checked={status?.enabled ?? false}
              className="p-0 [&>span:last-child]:sr-only"
              disabled={!status || busy}
              label={t('settings.mcp.enable')}
              onToggle={() => void update(!status?.enabled)}
            />
          </ItemActions>
        </Item>
        <ItemSeparator />
        <Item variant="muted">
          <ItemContent>
            <ItemTitle>{t('settings.mcp.configuration')}</ItemTitle>
            <ItemDescription>{t('settings.mcp.httpDescription')}</ItemDescription>
            <div role="status">
              {rotated ? (
                <ItemDescription className="font-medium text-foreground">
                  {t('settings.mcp.rotated')}
                </ItemDescription>
              ) : null}
            </div>
          </ItemContent>
          <ItemActions>
            <Button
              disabled={!status || busy}
              onClick={() => setConfigOpen(true)}
              variant="outline"
            >
              {t('settings.mcp.viewConfig')}
            </Button>
            <Button
              aria-label={t('settings.mcp.copy', { transport: 'Streamable HTTP' })}
              disabled={!status?.running || busy}
              onClick={() => void copy()}
            >
              <Copy aria-hidden className="size-4" />
              {t('settings.mcp.copy', { transport: 'Streamable HTTP' })}
            </Button>
          </ItemActions>
        </Item>
        <ItemSeparator />
        <Item variant="muted">
          <ItemContent>
            <ItemTitle>{t('settings.mcp.accessToken')}</ItemTitle>
            <ItemDescription>{t('settings.mcp.rotateDescription')}</ItemDescription>
          </ItemContent>
          <ItemActions>
            <Button
              disabled={!status || busy}
              onClick={() => setRotateOpen(true)}
              variant="outline"
            >
              {t('settings.mcp.rotate')}
            </Button>
          </ItemActions>
        </Item>
      </ItemGroup>
      {loadFailed ? null : <McpCapabilities groups={capabilities} loading={!status} />}
      <ConfirmDialog
        actionLabel={t('settings.mcp.rotate')}
        description={t('settings.mcp.rotateWarning')}
        onConfirm={rotate}
        onOpenChange={setRotateOpen}
        open={rotateOpen}
        title={t('settings.mcp.rotateTitle')}
      />
      <Dialog onOpenChange={setConfigOpen} open={configOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t('settings.mcp.configuration')}</DialogTitle>
            <DialogDescription>{t('settings.mcp.configDescription')}</DialogDescription>
          </DialogHeader>
          <pre
            className="max-h-[50vh] overflow-auto rounded-md bg-muted/40 p-4 font-mono text-xs leading-relaxed"
            data-testid="mcp-http-config"
          >
            {config}
          </pre>
          <p className="text-muted-foreground text-sm">{t('settings.mcp.accessNote')}</p>
          <DialogFooter>
            <Button disabled={!status?.running || busy} onClick={() => void copy()}>
              <Copy aria-hidden className="size-4" />
              {t('settings.mcp.copy', { transport: 'Streamable HTTP' })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
