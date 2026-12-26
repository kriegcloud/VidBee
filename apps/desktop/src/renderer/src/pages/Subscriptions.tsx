import {
  type SubscriptionFormData,
  SubscriptionFormDialog
} from '@renderer/components/subscription/SubscriptionFormDialog'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@renderer/components/ui/card'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@renderer/components/ui/context-menu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@renderer/components/ui/hover-card'
import { RemoteImage } from '@renderer/components/ui/remote-image'
import { ScrollArea } from '@renderer/components/ui/scroll-area'

import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { useSubscriptionCapabilities } from '@renderer/composition/SubscriptionCapabilitiesProvider'
import { withDesktopUtm } from '@renderer/lib/url'
import { cn } from '@renderer/lib/utils'
import type { SubscriptionView } from '@renderer/runtime/SubscriptionClient.service'
import {
  createSubscriptionAtom,
  loadSubscriptionsAtom,
  queueSubscriptionItemAtom,
  refreshSubscriptionAtom,
  removeSubscriptionAtom,
  resolveFeedAtom,
  subscriptionLoadAtom,
  subscriptionsAtom,
  updateSubscriptionAtom
} from '@renderer/runtime/SubscriptionProjection.atoms'
import { type DownloadRecord, downloadsArrayAtom } from '@renderer/store/downloads'
import type { Profile } from '@shared/Parties.model'
import { UpdateSubscription } from '@shared/subscriptions/Subscription.model'
import type { DownloadStatus, SubscriptionFeedItem } from '@shared/types'
import { SUBSCRIPTION_DUPLICATE_FEED_ERROR } from '@shared/types'
import {
  getSubscriptionFeedEntries,
  type SubscriptionFeedEntry
} from '@vidbee/subscriptions-core/feed-items'
import {
  getSubscriptionStatusMeta,
  resolveSubscriptionItemStatus
} from '@vidbee/subscriptions-core/status'
import { isProfilePlatform } from '@vidbee/subscriptions-core/types'
import { PROFILE_PLATFORM_LABELS } from '@vidbee/ui/components/subscription/subscription-form-dialog'
import { SubscriptionAllTab } from '@vidbee/ui/components/ui/subscription-all-tab'
import { SubscriptionVirtualGrid } from '@vidbee/ui/components/ui/subscription-virtual-grid'
import { formatDateTime } from '@vidbee/ui/lib/format-date-time'
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai'
import {
  Check,
  CircleAlert,
  Clock,
  Copy,
  Download,
  Edit,
  Ellipsis,
  ExternalLink,
  type LucideIcon,
  Plus,
  Power,
  RefreshCw,
  Trash2
} from 'lucide-react'
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { logger } from '../lib/logger'
import { retainSelectedId } from '../runtime/SubscriptionList.model'
import { PartyShortcutButton, PartyShortcutItem, usePartyShortcuts } from './parties/PartyShortcuts'
import { subscriptionPartyProfile } from './parties/PartyShortcuts.model'

type SubscriptionItemStatus = DownloadStatus | 'queued' | 'notQueued'

const POLL_INTERVAL_MS = 5000

const subscriptionItemStatusLabels: Record<SubscriptionItemStatus, string> = {
  notQueued: 'subscriptions.items.status.notQueued',
  queued: 'subscriptions.items.status.queued',
  pending: 'subscriptions.items.status.pending',
  downloading: 'subscriptions.items.status.downloading',
  processing: 'subscriptions.items.status.processing',
  completed: 'subscriptions.items.status.completed',
  error: 'subscriptions.items.status.error',
  cancelled: 'subscriptions.items.status.cancelled'
}

const getErrorMessage = (error: unknown): string | undefined => {
  if (!error) {
    return undefined
  }
  if (typeof error === 'string') {
    return error
  }
  if (typeof error === 'object') {
    if ('message' in error && typeof error.message === 'string') {
      return error.message
    }
    if ('code' in error && typeof error.code === 'string') {
      return error.code
    }
    if ('error' in error) {
      const nested = (error as { error?: unknown }).error
      if (typeof nested === 'string') {
        return nested
      }
      if (nested && typeof nested === 'object' && 'message' in nested) {
        const nestedMessage = (nested as { message?: unknown }).message
        if (typeof nestedMessage === 'string') {
          return nestedMessage
        }
      }
    }
  }
  return undefined
}

/** Statuses whose stored error text explains more than the status label. */
const PROBLEM_STATUSES: ReadonlySet<string> = new Set(['failed', 'rate-limited', 'auth-required'])

/** White text keeps at least 4.5:1 on each of these colors, in both themes. */
const itemBadgeClass = (status: SubscriptionItemStatus): string => {
  if (status === 'error') {
    return 'bg-red-700'
  }
  return status === 'notQueued' || status === 'cancelled' ? 'bg-black/70' : 'bg-emerald-700'
}

/** The Download button names the state it cannot act on. */
const downloadButtonContent = (status: SubscriptionItemStatus): [LucideIcon, string] => {
  if (status === 'notQueued') {
    return [Download, 'subscriptions.items.actions.download']
  }
  if (status === 'completed') {
    return [Check, 'subscriptions.items.actions.inLibrary']
  }
  return [
    status === 'error' || status === 'cancelled' ? CircleAlert : Clock,
    subscriptionItemStatusLabels[status]
  ]
}

const isDuplicateFeedError = (error: unknown) => {
  const message = getErrorMessage(error)
  return Boolean(message?.includes(SUBSCRIPTION_DUPLICATE_FEED_ERROR))
}

/** Render one subscription's selector and management actions. */
function SubscriptionTab({
  subscription,
  partyProfile,
  onRefresh,
  onRemove,
  onSelect,
  onUpdate,
  isActive
}: SubscriptionTabProps) {
  const { t, i18n } = useTranslation()
  const [editOpen, setEditOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const statusMeta = getSubscriptionStatusMeta(subscription.status, subscription.enabled)
  const statusDescription =
    PROBLEM_STATUSES.has(subscription.status) && subscription.lastError
      ? subscription.lastError
      : t(statusMeta.label)
  const isProfile = subscription.sourceKind === 'profile'
  const lastUpdatedTimestamp =
    subscription.lastCheckedAt ?? subscription.updatedAt ?? subscription.createdAt ?? null
  const lastUpdatedLabel = lastUpdatedTimestamp
    ? formatDateTime(lastUpdatedTimestamp, i18n.language)
    : t('subscriptions.never')

  const handleToggleEnabled = async (checked: boolean) => {
    await onUpdate({ enabled: checked })
  }

  const handleEdit = () => setEditOpen(true)

  const closeEdit = () => {
    setEditOpen(false)
    buttonRef.current?.focus()
  }

  return (
    <>
      <ContextMenu>
        <HoverCard closeDelay={0} openDelay={0}>
          <ContextMenuTrigger asChild>
            <HoverCardTrigger asChild>
              <button
                aria-pressed={isActive}
                className={cn(
                  'flex h-auto w-20 shrink-0 grow-0 flex-col items-center gap-1 rounded-2xl px-2 py-2 transition-all hover:opacity-80',
                  isActive && 'bg-muted/45'
                )}
                data-subscription-id={subscription.id}
                onClick={onSelect}
                ref={buttonRef}
                type="button"
              >
                <div className="relative h-12 w-12 shrink-0 transition-colors">
                  <RemoteImage
                    alt=""
                    className="h-full w-full overflow-hidden rounded-full object-cover"
                    src={subscription.coverUrl}
                  />
                  <span
                    className={cn(
                      'absolute -right-0.5 -bottom-0.5 h-3.5 w-3.5 rounded-full border-2 border-background transition-colors',
                      statusMeta.dotClass
                    )}
                  />
                </div>
                <div className="flex w-full flex-col items-center text-center">
                  <span className="w-full truncate font-medium text-xs" dir="auto">
                    {subscription.title || t('subscriptions.labels.unknown')}
                  </span>
                  <span className="sr-only">{t(statusMeta.label)}</span>
                </div>
              </button>
            </HoverCardTrigger>
          </ContextMenuTrigger>
          <HoverCardContent className="max-w-xs space-y-1">
            <p className="font-semibold text-sm" dir="auto">
              {subscription.title || t('subscriptions.labels.unknown')}
            </p>
            {isProfile && isProfilePlatform(subscription.platform) && (
              <p className="text-muted-foreground text-xs">
                {PROFILE_PLATFORM_LABELS[subscription.platform]} ·{' '}
                {subscription.categories
                  .map((category) => t(`subscriptions.profile.categories.${category}`))
                  .join(', ')}
              </p>
            )}
            <p className="text-xs" dir="auto">
              {statusDescription}
            </p>
            <p className="text-xs">
              {t('subscriptions.status.tooltip.updatedAt', { time: lastUpdatedLabel })}
            </p>
            {subscription.enabled && subscription.nextCheckAt ? (
              <p className="text-xs">
                {t('subscriptions.profile.nextCheck', {
                  time: formatDateTime(subscription.nextCheckAt, i18n.language)
                })}
              </p>
            ) : null}
          </HoverCardContent>
        </HoverCard>
        <ContextMenuContent>
          {partyProfile && <PartyShortcutItem profile={partyProfile} />}
          <ContextMenuItem onClick={() => void onRefresh()}>
            <RefreshCw className="h-4 w-4" />
            {t('subscriptions.actions.refresh')}
          </ContextMenuItem>
          <ContextMenuItem onClick={handleEdit}>
            <Edit className="h-4 w-4" />
            {t('subscriptions.actions.edit')}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => void handleToggleEnabled(!subscription.enabled)}>
            <Power className="h-4 w-4" />
            {subscription.enabled
              ? t('subscriptions.actions.disable')
              : t('subscriptions.actions.enable')}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={onRemove} variant="destructive">
            <Trash2 className="h-4 w-4" />
            {t('subscriptions.actions.remove')}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      <SubscriptionFormDialog
        mode="edit"
        onClose={closeEdit}
        onSave={async (data) => {
          if (await onUpdate(data)) {
            toast.success(t('subscriptions.notifications.updated'))
            closeEdit()
          }
        }}
        open={editOpen}
        subscription={subscription}
      />
    </>
  )
}

/** Render all RSS items or the selected subscription's items. */
export function Subscriptions() {
  const { t } = useTranslation()
  const [subscriptions] = useAtom(subscriptionsAtom)
  const loadState = useAtomValue(subscriptionLoadAtom)
  const store = useStore()
  const loadSubscriptions = useSetAtom(loadSubscriptionsAtom)
  const { openExternal } = useSubscriptionCapabilities()
  const updateSubscription = useSetAtom(updateSubscriptionAtom)
  const removeSubscription = useSetAtom(removeSubscriptionAtom)
  const refreshSubscription = useSetAtom(refreshSubscriptionAtom)

  const [addDialogOpen, setAddDialogOpen] = useState(false)
  const [selectedTab, setSelectedTab] = useState<string | null>(null)
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null)
  const [retrying, setRetrying] = useState(false)
  const [removal, setRemoval] = useState<{ open: boolean; subscription: SubscriptionView }>()
  const tabsRef = useRef<HTMLDivElement>(null)
  const addButtonRef = useRef<HTMLButtonElement>(null)

  const retryLoad = async () => {
    setRetrying(true)
    try {
      await loadSubscriptions()
    } catch (error) {
      logger.error('Failed to load subscriptions:', error)
    }
    setRetrying(false)
  }

  useEffect(() => {
    // Another host can update the shared database without a local IPC event.
    void loadSubscriptions()
    const loadVisible = () => {
      if (!document.hidden) {
        void loadSubscriptions()
      }
    }
    const timer = window.setInterval(loadVisible, POLL_INTERVAL_MS)
    document.addEventListener('visibilitychange', loadVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', loadVisible)
    }
  }, [loadSubscriptions])

  const sortedSubscriptions = useMemo(
    () =>
      [...subscriptions].sort(
        (a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0)
      ),
    [subscriptions]
  )

  const resolveFeed = useSetAtom(resolveFeedAtom)
  /** Persist preferences before refreshing the feed in the background. */
  const handleUpdateSubscription = useCallback(
    async (id: string, data: SubscriptionRuleUpdateForm) => {
      const updatePayload = {
        keywords: data.keywords,
        tags: data.tags,
        onlyDownloadLatest: data.onlyDownloadLatest,
        autoDownload: data.autoDownload,
        downloadType: data.downloadType,
        downloadQuality: data.downloadQuality,
        downloadContainer: data.downloadContainer,
        downloadDirectory: data.downloadDirectory,
        namingTemplate: data.namingTemplate,
        enabled: data.enabled,
        categories: data.categories,
        checkIntervalMs: data.checkIntervalMs
      }
      let source: Pick<UpdateSubscription, 'sourceUrl' | 'feedUrl' | 'platform'> = {}

      // If feed URL is provided, resolve it and include sourceUrl, feedUrl, and platform
      if (data.url) {
        try {
          const resolved = await resolveFeed(data.url)
          source = {
            sourceUrl: resolved.sourceUrl,
            feedUrl: resolved.feedUrl,
            platform: resolved.platform
          }
        } catch (error) {
          logger.error('Failed to resolve feed URL:', error)
          toast.error(t('subscriptions.notifications.resolveError'))
          return false
        }
      }

      try {
        await updateSubscription({
          id,
          data: UpdateSubscription.make({ ...updatePayload, ...source })
        })
      } catch (error) {
        logger.error('Failed to update subscription:', error)
        toast.error(
          isDuplicateFeedError(error)
            ? t('subscriptions.notifications.duplicateUrl')
            : t('subscriptions.notifications.updateError')
        )
        return false
      }

      // Feed fetching must not delay dismissal after the preferences are persisted.
      void refreshSubscription(id).catch((error) => {
        logger.error('Failed to refresh saved subscription:', error)
      })
      return true
    },
    [refreshSubscription, updateSubscription, resolveFeed, t]
  )

  /** Check one subscription now, then report the result that the check stored. */
  const handleRefreshSubscription = async (id: string, title: string) => {
    const name = title || t('subscriptions.labels.unknown')
    const started = t('subscriptions.notifications.refreshing', { name })
    const row = () => store.get(subscriptionsAtom).find((subscription) => subscription.id === id)
    // The check of a profile goes on for minutes after the request is answered. The row shows its result.
    const goesOn = row()?.sourceKind === 'profile'
    const lastCheckedAt = row()?.lastCheckedAt
    const toastId = goesOn ? toast.info(started) : toast.loading(started)
    let problem: string | undefined
    let failed = false
    try {
      await refreshSubscription(id)
      if (goesOn) {
        return
      }
      const checked = row()
      if (checked?.status === 'checking') {
        toast.info(started, { id: toastId })
        return
      }
      // A second request within half a minute starts no check, so the row still has the result of the first.
      if (checked !== undefined && checked.lastCheckedAt === lastCheckedAt) {
        toast.info(t('subscriptions.notifications.alreadyChecked', { name }), { id: toastId })
        return
      }
      failed = checked !== undefined && PROBLEM_STATUSES.has(checked.status)
      problem = checked?.lastError
    } catch (error) {
      logger.error('Failed to refresh subscription:', error)
      failed = true
    }
    if (failed) {
      toast.error(t('subscriptions.notifications.refreshFailed', { name }), {
        description: problem,
        id: toastId
      })
      return
    }
    toast.success(t('subscriptions.notifications.refreshed', { name }), { id: toastId })
  }

  const createSubscription = useSetAtom(createSubscriptionAtom)

  const handleCreateSubscription = useCallback(
    async (data: SubscriptionFormData) => {
      if (!data.url) {
        toast.error(t('subscriptions.notifications.missingUrl'))
        return
      }

      try {
        await createSubscription({
          url: data.url,
          keywords: data.keywords?.join(', '),
          tags: data.tags?.join(', '),
          onlyDownloadLatest: data.onlyDownloadLatest,
          autoDownload: data.autoDownload,
          downloadType: data.downloadType,
          downloadQuality: data.downloadQuality,
          downloadContainer: data.downloadContainer,
          downloadDirectory: data.downloadDirectory,
          namingTemplate: data.namingTemplate,
          enabled: data.enabled,
          categories: data.categories,
          checkIntervalMs: data.checkIntervalMs ?? undefined
        })
        toast.success(t('subscriptions.notifications.created'))
        setAddDialogOpen(false)
      } catch (error) {
        logger.error('Failed to create subscription:', error)
        toast.error(
          isDuplicateFeedError(error)
            ? t('subscriptions.notifications.duplicateUrl')
            : t('subscriptions.notifications.createError')
        )
      }
    },
    [createSubscription, t]
  )

  const handleOpenRSSHubDocs = useCallback(async () => {
    try {
      await openExternal(withDesktopUtm('https://vidbee.org/docs/rss/'))
    } catch (error) {
      logger.error('Failed to open RSS documentation:', error)
      toast.error(t('subscriptions.notifications.openLinkError'))
    }
  }, [openExternal, t])

  const displayedItems = useMemo(() => {
    const sources =
      selectedTab === null
        ? sortedSubscriptions
        : sortedSubscriptions.filter((subscription) => subscription.id === selectedTab)
    return getSubscriptionFeedEntries(sources)
  }, [selectedTab, sortedSubscriptions])

  // Return to all items when the selected subscription is removed.
  useEffect(() => {
    const next = retainSelectedId({
      selected: selectedTab,
      ids: sortedSubscriptions.map((subscription) => subscription.id)
    })
    if (next !== selectedTab) {
      setSelectedTab(next)
    }
  }, [selectedTab, sortedSubscriptions])

  const profileUrls = sortedSubscriptions.map((subscription) =>
    subscriptionPartyProfile(subscription.sourceKind, subscription.sourceUrl)
  )
  const shortcuts = usePartyShortcuts(profileUrls)
  const selectedIndex = sortedSubscriptions.findIndex(
    (subscription) => subscription.id === selectedTab
  )
  const selectedUrl = profileUrls[selectedIndex]

  /** Focus a channel's button, or the add button when that channel is gone. */
  const focusChannel = (id: string | undefined) => {
    const tabs = tabsRef.current?.querySelectorAll<HTMLElement>('[data-subscription-id]') ?? []
    const tab = [...tabs].find((node) => node.dataset.subscriptionId === id)
    const target = tab ?? addButtonRef.current
    target?.focus()
  }

  /** The channel that takes the focus once this one is gone. */
  const neighborId = (id: string) => {
    const index = sortedSubscriptions.findIndex((subscription) => subscription.id === id)
    return (sortedSubscriptions[index + 1] ?? sortedSubscriptions[index - 1])?.id
  }
  const selectedProfile = selectedUrl ? shortcuts?.get(selectedUrl) : undefined

  return (
    <div className="relative flex h-full min-h-0 w-full flex-col">
      {/* Channel Tabs Header */}
      <div className="flex shrink-0 flex-row px-6 pb-6">
        <ScrollArea className="min-w-0 flex-1" orientation="horizontal" viewportClassName="h-auto">
          <div className="flex h-auto w-auto justify-start" ref={tabsRef}>
            <SubscriptionAllTab
              isActive={selectedTab === null}
              onSelect={() => setSelectedTab(null)}
            />
            {sortedSubscriptions.map((subscription, index) => (
              <SubscriptionTab
                isActive={subscription.id === selectedTab}
                key={subscription.id}
                onRefresh={() => handleRefreshSubscription(subscription.id, subscription.title)}
                onRemove={() => setRemoval({ open: true, subscription })}
                onSelect={() => setSelectedTab(subscription.id)}
                onUpdate={(data) => handleUpdateSubscription(subscription.id, data)}
                partyProfile={shortcuts?.get(profileUrls[index] ?? '')}
                subscription={subscription}
              />
            ))}
          </div>
        </ScrollArea>

        {selectedProfile && (
          <div className="self-center">
            <PartyShortcutButton profile={selectedProfile} />
          </div>
        )}
        {/* Add subscription button */}
        <Button
          className="flex h-auto min-w-20 shrink-0 grow-0 flex-col items-center gap-1 rounded-2xl bg-transparent px-2 py-2 transition-all"
          onClick={() => setAddDialogOpen(true)}
          ref={addButtonRef}
          variant="ghost"
        >
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 border-muted-foreground/40 border-dashed transition-colors">
            <Plus className="h-5 w-5 text-muted-foreground" />
          </div>
          <span className="font-medium text-xs">{t('subscriptions.add.title')}</span>
        </Button>
      </div>

      <ScrollArea className="min-h-0 flex-1" viewportRef={setViewport}>
        {/* Content Area */}
        <div className="relative space-y-8 p-6 pt-0">
          <section className="space-y-4">
            {sortedSubscriptions.length === 0 ? (
              <SubscriptionListNotice
                loadState={loadState}
                onRetry={() => void retryLoad()}
                retrying={retrying}
              />
            ) : (
              <SubscriptionItems
                entries={displayedItems}
                key={selectedTab ?? 'all'}
                viewport={viewport}
              />
            )}
          </section>

          {/* RSSHub Info Card */}
          <Card className="border-primary/20 bg-primary/5">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {t('subscriptions.rssHub.title')}
              </CardTitle>
              <CardDescription>{t('subscriptions.rssHub.description')}</CardDescription>
            </CardHeader>
            <CardContent>
              <Button
                className="gap-2"
                onClick={() => void handleOpenRSSHubDocs()}
                size="sm"
                variant="secondary"
              >
                {t('subscriptions.rssHub.openDocs')}
              </Button>
            </CardContent>
          </Card>
        </div>
      </ScrollArea>

      <SubscriptionFormDialog
        mode="add"
        onClose={() => setAddDialogOpen(false)}
        onSave={handleCreateSubscription}
        open={addDialogOpen}
      />
      {removal && (
        <RemoveSubscriptionDialog
          key={removal.subscription.id}
          neighborId={neighborId}
          onClose={() => setRemoval({ ...removal, open: false })}
          onFocusChannel={focusChannel}
          onRemove={removeSubscription}
          open={removal.open}
          subscription={removal.subscription}
        />
      )}
    </div>
  )
}

/** Say why no subscription is listed: still loading, failed, or none added yet. */
function SubscriptionListNotice({
  loadState,
  onRetry,
  retrying
}: {
  loadState: 'loading' | 'ready' | 'failed'
  onRetry: () => void
  retrying: boolean
}) {
  const { t } = useTranslation()
  const failed = loadState === 'failed'
  return (
    <div
      className="flex flex-col items-center gap-3 py-12 text-center text-muted-foreground text-sm"
      role={failed ? 'alert' : 'status'}
    >
      {failed
        ? t('subscriptions.loadFailed')
        : loadState === 'loading'
          ? t('subscriptions.loading')
          : t('subscriptions.empty')}
      {failed && (
        <Button
          aria-disabled={retrying}
          onClick={retrying ? undefined : onRetry}
          size="sm"
          variant="outline"
        >
          {t('subscriptions.actions.retry')}
        </Button>
      )}
    </div>
  )
}

/** Ask before a subscription and its list of found items are deleted. */
function RemoveSubscriptionDialog({
  neighborId,
  onClose,
  onFocusChannel,
  onRemove,
  open,
  subscription
}: {
  neighborId: (id: string) => string | undefined
  onClose: () => void
  onFocusChannel: (id: string | undefined) => void
  onRemove: (id: string) => Promise<void>
  open: boolean
  subscription: SubscriptionView
}) {
  const { t } = useTranslation()
  const [removing, setRemoving] = useState(false)
  const [failed, setFailed] = useState(false)
  const started = useRef(false)
  const focusId = useRef<string | undefined>(subscription.id)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const removeRef = useRef<HTMLButtonElement>(null)
  const name = subscription.title || t('subscriptions.labels.unknown')

  useEffect(() => {
    // The buttons were disabled, which dropped the focus.
    if (failed) {
      removeRef.current?.focus()
    }
  }, [failed])

  const close = () => {
    setFailed(false)
    onClose()
  }

  const remove = async () => {
    // A second click can arrive before the buttons are disabled.
    if (started.current) {
      return
    }
    started.current = true
    setRemoving(true)
    setFailed(false)
    const next = neighborId(subscription.id)
    try {
      await onRemove(subscription.id)
      focusId.current = next
      toast.success(t('subscriptions.notifications.removed'))
      close()
    } catch (error) {
      logger.error('Failed to remove subscription:', error)
      setFailed(true)
    }
    started.current = false
    setRemoving(false)
  }

  return (
    <Dialog
      onOpenChange={(isOpen) => {
        if (!(isOpen || started.current)) {
          close()
        }
      }}
      open={open}
    >
      <DialogContent
        initialFocus={cancelRef}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onFocusChannel(focusId.current)
        }}
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle className="break-words leading-snug">
            {t('subscriptions.removeTitle', { name })}
          </DialogTitle>
          <DialogDescription>{t('subscriptions.removeDescription')}</DialogDescription>
        </DialogHeader>
        {failed && (
          <p className="text-destructive text-sm" role="alert">
            {t('subscriptions.notifications.removeError')}
          </p>
        )}
        <DialogFooter>
          <Button
            disabled={removing}
            onClick={close}
            ref={cancelRef}
            type="button"
            variant="outline"
          >
            {t('download.cancel')}
          </Button>
          <Button
            disabled={removing}
            onClick={() => void remove()}
            ref={removeRef}
            type="button"
            variant="destructive"
          >
            {t('subscriptions.removeConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

interface SubscriptionTabProps {
  partyProfile?: Profile
  subscription: SubscriptionView
  isActive: boolean
  onRefresh: () => Promise<void>
  onRemove: () => void
  onSelect: () => void
  onUpdate: (data: SubscriptionRuleUpdateForm) => Promise<boolean>
}

type SubscriptionRuleUpdateForm = SubscriptionFormData

/** Render a mixed feed while resolving download status and actions per source. */
function SubscriptionItems({
  entries,
  viewport
}: {
  entries: SubscriptionFeedEntry<SubscriptionView>[]
  viewport: HTMLDivElement | null
}) {
  const { t } = useTranslation()
  const { clipboard, historyStatus, openExternal } = useSubscriptionCapabilities()
  const queueItem = useSetAtom(queueSubscriptionItemAtom)
  const [visibleRange, setVisibleRange] = useState({ startIndex: 0, endIndex: 0 })
  const feedItems = useMemo(
    () => entries.slice(visibleRange.startIndex, visibleRange.endIndex).map((entry) => entry.item),
    [entries, visibleRange]
  )
  const downloads = useAtomValue(downloadsArrayAtom)
  const [historyStatusMap, setHistoryStatusMap] = useState<Record<string, DownloadStatus | null>>(
    {}
  )
  const historyRequests = useRef(
    new Map<string, Promise<{ downloadId: string; status: DownloadStatus | null }>>()
  )
  const heldFocus = useRef<HeldFocus | null>(null)
  const downloadLookup = useMemo(() => {
    const map = new Map<string, DownloadRecord>()
    downloads.forEach((record) => {
      map.set(record.id, record)
    })
    return map
  }, [downloads])

  useEffect(() => {
    const queuedDownloadIds = Array.from(
      new Set(
        feedItems
          .filter((item) => item.addedToQueue && item.downloadId)
          .map((item) => item.downloadId as string)
      )
    )

    const missingIds = queuedDownloadIds.filter(
      (downloadId) => !downloadLookup.has(downloadId) && historyStatusMap[downloadId] === undefined
    )

    if (missingIds.length === 0) {
      return
    }

    let cancelled = false

    const fetchHistoryStatuses = async () => {
      try {
        const results = await Promise.all(
          missingIds.map((downloadId) => {
            let request = historyRequests.current.get(downloadId)
            if (!request) {
              /** Share lookups when scrolling or a download update replaces the visible window. */
              const fetchStatus = async () => {
                try {
                  return { downloadId, status: await historyStatus(downloadId) }
                } catch (error) {
                  logger.error('Failed to fetch download history entry:', error)
                  return { downloadId, status: null }
                }
              }
              request = fetchStatus()
              historyRequests.current.set(downloadId, request)
            }
            return request
          })
        )

        if (cancelled) {
          return
        }

        setHistoryStatusMap((prev) => {
          let changed = false
          const next = { ...prev }

          for (const { downloadId, status } of results) {
            if (next[downloadId] === status) {
              continue
            }
            next[downloadId] = status
            changed = true
          }

          return changed ? next : prev
        })
      } catch (error) {
        logger.error('Failed to resolve download history statuses:', error)
      }
    }

    void fetchHistoryStatuses()

    return () => {
      cancelled = true
    }
  }, [feedItems, downloadLookup, historyStatus, historyStatusMap])

  const itemStatusLookup = useMemo(() => {
    const combined = new Map<string, { status: string }>()
    for (const [id, download] of downloadLookup) {
      combined.set(id, { status: download.status })
    }
    for (const [id, status] of Object.entries(historyStatusMap)) {
      if (status && !combined.has(id)) {
        combined.set(id, { status })
      }
    }
    return combined
  }, [downloadLookup, historyStatusMap])

  const handleOpenItem = async (url: string) => {
    try {
      await openExternal(url)
    } catch (error) {
      logger.error('Failed to open subscription item link:', error)
      toast.error(t('subscriptions.notifications.openLinkError'))
    }
  }

  const handleCopyItemUrl = async (url: string) => {
    const target = clipboard()
    if (!(url && target?.writeText)) {
      toast.error(t('notifications.copyFailed'))
      return
    }
    try {
      await target.writeText(url)
      toast.success(t('notifications.urlCopied'))
    } catch (error) {
      logger.error('Failed to copy subscription item link:', error)
      toast.error(t('notifications.copyFailed'))
    }
  }

  /** Queue an item against its original subscription, including in the all view. */
  const handleQueueItem = useCallback(
    async (subscriptionId: string, item: SubscriptionFeedItem) => {
      try {
        const queued = await queueItem({ id: subscriptionId, itemId: item.id })
        if (queued) {
          toast.success(t('subscriptions.notifications.itemQueued'))
          return
        }
        toast.info(t('subscriptions.notifications.itemAlreadyQueued'))
      } catch (error) {
        logger.error('Failed to queue subscription item:', error)
        toast.error(t('subscriptions.notifications.queueError'))
      }
    },
    [queueItem, t]
  )

  if (entries.length === 0) {
    return (
      <div className="py-12 text-center text-muted-foreground text-sm">
        {t('subscriptions.items.empty')}
      </div>
    )
  }

  return (
    <SubscriptionVirtualGrid
      entries={entries}
      onVisibleRangeChange={setVisibleRange}
      renderEntry={({ subscription, item }) => {
        const resolvedStatus = resolveSubscriptionItemStatus(item, itemStatusLookup)
        // The download's record may still be on its way, so the stored link counts until it is.
        const isPending =
          item.addedToQueue &&
          resolvedStatus === 'notQueued' &&
          !(item.downloadId && historyStatusMap[item.downloadId] === null)
        const itemStatus = isPending ? 'queued' : resolvedStatus
        const badgeLabel = t(subscriptionItemStatusLabels[itemStatus])
        const tooltipLabel = isPending
          ? t('subscriptions.items.tooltip.downloadPending')
          : itemStatus === 'notQueued'
            ? t('subscriptions.items.tooltip.notQueued')
            : t('subscriptions.items.tooltip.downloadStatus', { status: badgeLabel })
        return (
          <FeedCard
            badgeLabel={badgeLabel}
            heldFocus={heldFocus}
            item={item}
            itemStatus={itemStatus}
            key={`${subscription.id}-${item.id}`}
            onCopy={() => handleCopyItemUrl(item.url)}
            onOpen={() => handleOpenItem(item.url)}
            onQueue={() => handleQueueItem(subscription.id, item)}
            subscription={subscription}
            tooltipLabel={tooltipLabel}
            viewport={viewport}
          />
        )
      }}
      viewport={viewport}
    />
  )
}

/** The focused control of a card that left the virtual grid, kept until the card is back. */
interface HeldFocus {
  control: string
  key: string
}

/** Show one found video. The button row and the right-click menu offer the same actions. */
function FeedCard({
  badgeLabel,
  heldFocus,
  item,
  itemStatus,
  onCopy,
  onOpen,
  onQueue,
  subscription,
  tooltipLabel,
  viewport
}: {
  badgeLabel: string
  heldFocus: RefObject<HeldFocus | null>
  item: SubscriptionFeedItem
  itemStatus: SubscriptionItemStatus
  onCopy: () => Promise<void>
  onOpen: () => Promise<void>
  onQueue: () => Promise<void>
  subscription: SubscriptionView
  tooltipLabel: string
  viewport: HTMLDivElement | null
}) {
  const { t, i18n } = useTranslation()
  const cardRef = useRef<HTMLElement>(null)
  const queueStarted = useRef(false)
  const [queueing, setQueueing] = useState(false)
  const cardKey = `${subscription.id}-${item.id}`
  const canQueue = itemStatus === 'notQueued' && !queueing

  useLayoutEffect(() => {
    const card = cardRef.current
    if (heldFocus.current?.key === cardKey && document.activeElement === viewport) {
      card
        ?.querySelector<HTMLElement>(`[data-card-control="${heldFocus.current.control}"]`)
        ?.focus({ preventScroll: true })
      heldFocus.current = null
    }
    return () => {
      // The grid unmounts cards far from the view. The focus would fall to the document body.
      const control = card?.querySelector<HTMLElement>('[data-card-control]:focus')?.dataset
        .cardControl
      if (control && viewport) {
        heldFocus.current = { control, key: cardKey }
        viewport.focus({ preventScroll: true })
      }
    }
  }, [cardKey, heldFocus, viewport])

  const queue = async () => {
    // A second click can arrive before the card shows the first one.
    if (queueStarted.current) {
      return
    }
    queueStarted.current = true
    setQueueing(true)
    await onQueue()
    queueStarted.current = false
    setQueueing(false)
  }

  const actions = [
    {
      disabled: !canQueue,
      icon: Download,
      label: t('subscriptions.items.actions.queue'),
      run: queue
    },
    {
      disabled: !item.url,
      icon: ExternalLink,
      label: t('subscriptions.items.actions.open'),
      run: onOpen
    },
    {
      disabled: !item.url,
      icon: Copy,
      label: t('subscriptions.items.actions.copyUrl'),
      run: onCopy
    }
  ]
  const renderActions = (Item: typeof ContextMenuItem | typeof DropdownMenuItem) =>
    actions.map(({ disabled, icon: Icon, label, run }) => (
      <Item disabled={disabled} key={label} onClick={() => void run()}>
        <Icon className="h-4 w-4" />
        {label}
      </Item>
    ))

  const [DownloadIcon, downloadLabel] = downloadButtonContent(itemStatus)
  const downloadText = t(downloadLabel)

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <article className="group flex h-full flex-col transition-all" ref={cardRef}>
          <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-muted">
            {item.thumbnail ? (
              <RemoteImage
                alt={item.title}
                className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                src={item.thumbnail}
              />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center text-muted-foreground text-sm">
                {t('subscriptions.labels.noThumbnail')}
              </div>
            )}
            <div className="pointer-events-none absolute inset-0 bg-linear-to-t from-black/70 via-black/5 to-transparent" />
            <div className="absolute start-3 top-3 flex items-center gap-2 rounded-full bg-black/60 py-1 ps-1 pe-3 font-medium text-white text-xs backdrop-blur">
              {subscription.coverUrl ? (
                <div className="h-6 w-6 overflow-hidden rounded-full border border-white/40">
                  <RemoteImage
                    alt={subscription.title || t('subscriptions.labels.unknown')}
                    className="h-full w-full object-cover"
                    src={subscription.coverUrl}
                  />
                </div>
              ) : (
                <div className="flex h-6 w-6 items-center justify-center rounded-full border border-white/40 bg-white/10 font-semibold text-[10px] text-white uppercase">
                  {(subscription.title || t('subscriptions.labels.unknown')).slice(0, 1)}
                </div>
              )}
              <span className="max-w-40 truncate text-xs" dir="auto">
                {subscription.title || t('subscriptions.labels.unknown')}
              </span>
            </div>
            {/* One row, so that a long status moves above the date instead of covering it. */}
            <div className="absolute inset-x-3 bottom-3 flex flex-wrap-reverse items-center justify-between gap-x-2 gap-y-1">
              <span className="font-medium text-white text-xs">
                {formatDateTime(item.publishedAt, i18n.language)}
              </span>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Badge
                    className={cn(
                      'ms-auto rounded-full text-white text-xs backdrop-blur',
                      itemBadgeClass(itemStatus)
                    )}
                    variant="secondary"
                  >
                    {badgeLabel}
                  </Badge>
                </TooltipTrigger>
                <TooltipContent>{tooltipLabel}</TooltipContent>
              </Tooltip>
            </div>
          </div>
          <div className="flex flex-1 flex-col gap-2 px-3 py-2">
            {item.url ? (
              <a
                className="break-words rounded-sm py-0.5 font-semibold text-base text-card-foreground leading-snug hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                data-card-control="title"
                dir="auto"
                href={item.url}
                onClick={(event) => {
                  event.preventDefault()
                  void onOpen()
                }}
                title={item.title}
              >
                {item.title}
              </a>
            ) : (
              <p
                className="break-words font-semibold text-base text-card-foreground leading-snug"
                dir="auto"
                title={item.title}
              >
                {item.title}
              </p>
            )}
            <div className="mt-auto flex items-center justify-between gap-2">
              {/* It stays focusable in every state, so queueing does not drop the focus. */}
              <Button
                aria-disabled={!canQueue}
                aria-label={`${downloadText}: ${item.title}`}
                className="min-w-0 aria-disabled:cursor-default aria-disabled:opacity-60"
                data-card-control="download"
                onClick={() => {
                  if (canQueue) {
                    void queue()
                  }
                }}
                size="sm"
                variant="secondary"
              >
                <DownloadIcon aria-hidden="true" />
                <span className="truncate">{downloadText}</span>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    aria-label={`${t('history.moreActions')}: ${item.title}`}
                    className="size-8 shrink-0"
                    data-card-control="more"
                    size="icon"
                    variant="ghost"
                  >
                    <Ellipsis aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" onContextMenu={(event) => event.stopPropagation()}>
                  {renderActions(DropdownMenuItem)}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </article>
      </ContextMenuTrigger>
      <ContextMenuContent>{renderActions(ContextMenuItem)}</ContextMenuContent>
    </ContextMenu>
  )
}
