import path from 'node:path'
import { SUBSCRIPTION_DUPLICATE_FEED_ERROR } from '@vidbee/subscriptions-core'
import type { SubscriptionDownloadPreferences } from '@vidbee/subscriptions-core/types'
import { type IpcContext, IpcMethod, IpcService } from 'electron-ipc-decorator'
import { isDesktopLegacyMutation } from '../../../shared/subscriptions/Subscription.model'
import type {
  SubscriptionResolvedFeed,
  SubscriptionRule,
  SubscriptionUpdatePayload
} from '../../../shared/types'
import { DEFAULT_SUBSCRIPTION_FILENAME_TEMPLATE } from '../../../shared/types'
import { sanitizeFilenameTemplate } from '../../download-engine/args-builder'
import { registerLegacy } from '../../legacy/registrar'
import {
  desktopSubscriptionBinding,
  getDesktopSubscriptions,
  listDesktopSubscriptionsSnapshot,
  projectSubscriptionForRenderer,
  removeDesktopSubscription
} from '../../lib/subscriptions-host'
import { settingsManager } from '../../settings.compatibility'

interface CreateSubscriptionOptions extends SubscriptionDownloadPreferences {
  url: string
  keywords?: string[]
  tags?: string[]
  onlyDownloadLatest?: boolean
  autoDownload?: boolean
  downloadDirectory?: string
  namingTemplate?: string
  enabled?: boolean
  /** Profile subscriptions only: followed categories and check interval. */
  categories?: string[]
  checkIntervalMs?: number
}

class SubscriptionService extends IpcService {
  static readonly groupName = 'subscriptions'

  static registerForwarders() {
    return registerSubscriptionForwarders()
  }

  @IpcMethod()
  async list(_context: IpcContext): Promise<SubscriptionRule[]> {
    return listDesktopSubscriptionsSnapshot()
  }

  @IpcMethod()
  resolve(_context: IpcContext, url: string): SubscriptionResolvedFeed {
    return getDesktopSubscriptions().resolve({ rawUrl: url })
  }

  @IpcMethod()
  async create(
    _context: IpcContext,
    options: CreateSubscriptionOptions
  ): Promise<SubscriptionRule> {
    const resolved = getDesktopSubscriptions().resolve({ rawUrl: options.url })
    const settings = settingsManager.getAll()
    const defaultDownloadDirectory = path.join(settings.downloadPath, 'Subscriptions')
    try {
      const created = await getDesktopSubscriptions().add({
        sourceUrl: resolved.sourceUrl,
        feedUrl: resolved.feedUrl,
        platform: resolved.platform,
        sourceKind: resolved.sourceKind,
        profileOwner: resolved.profileOwner,
        categories: options.categories,
        checkIntervalMs: options.checkIntervalMs,
        keywords: options.keywords,
        tags: options.tags,
        onlyDownloadLatest:
          options.onlyDownloadLatest ?? settings.subscriptionOnlyLatestDefault ?? true,
        autoDownload: options.autoDownload ?? true,
        downloadType: options.downloadType,
        downloadQuality: options.downloadQuality,
        downloadContainer: options.downloadContainer,
        downloadDirectory: options.downloadDirectory || defaultDownloadDirectory,
        namingTemplate: sanitizeFilenameTemplate(
          options.namingTemplate || DEFAULT_SUBSCRIPTION_FILENAME_TEMPLATE
        ),
        enabled: options.enabled ?? true
      })
      // Kick off an initial refresh so users see the first batch of items
      // without waiting for the next periodic tick.
      void getDesktopSubscriptions()
        .refresh({ id: created.id })
        .catch(() => undefined)
      return projectSubscriptionForRenderer(created)
    } catch (error) {
      if (error instanceof Error && error.message === SUBSCRIPTION_DUPLICATE_FEED_ERROR) {
        throw new Error(SUBSCRIPTION_DUPLICATE_FEED_ERROR)
      }
      throw error
    }
  }

  @IpcMethod()
  async update(
    _context: IpcContext,
    id: string,
    updates: SubscriptionUpdatePayload
  ): Promise<SubscriptionRule | undefined> {
    const normalized: SubscriptionUpdatePayload = { ...updates }
    if (typeof normalized.namingTemplate === 'string') {
      normalized.namingTemplate = sanitizeFilenameTemplate(normalized.namingTemplate)
    }
    try {
      const updated = await getDesktopSubscriptions().update({ id, ...normalized })
      return projectSubscriptionForRenderer(updated)
    } catch (error) {
      if (error instanceof Error && error.message === SUBSCRIPTION_DUPLICATE_FEED_ERROR) {
        throw new Error(SUBSCRIPTION_DUPLICATE_FEED_ERROR)
      }
      if (error instanceof Error && error.message.startsWith('Subscription not found')) {
        return undefined
      }
      throw error
    }
  }

  @IpcMethod()
  async remove(_context: IpcContext, id: string): Promise<boolean> {
    await removeDesktopSubscription(id)
    return true
  }

  @IpcMethod()
  async refresh(_context: IpcContext, id?: string): Promise<void> {
    const subscriptions = getDesktopSubscriptions()
    if (!id) {
      // A manual "refresh all" checks every subscription, due or not. Profile
      // checks can take minutes, so the renderer follows progress by status.
      void subscriptions.refreshAll({ force: true }).catch(() => undefined)
      return
    }
    const subscription = await subscriptions.get({ id })
    if (subscription.sourceKind === 'profile') {
      void subscriptions.refresh({ id }).catch(() => undefined)
      return
    }
    await subscriptions.refresh({ id })
  }

  @IpcMethod()
  async queueItem(_context: IpcContext, id: string, itemId: string): Promise<boolean> {
    const result = await getDesktopSubscriptions().itemsQueue({
      subscriptionId: id,
      itemId
    })
    return result.queued
  }
}

export { SubscriptionService }

const validateMutation = (projection: unknown) => {
  if (projection !== undefined && !isDesktopLegacyMutation(projection)) {
    throw new Error('Subscription result is not a desktop projection')
  }
}

/** Install the retained positional channels through the shared compatibility registrar. */
export const registerSubscriptionForwarders = () => {
  const fallback = SubscriptionService.prototype
  // The old channel's declaration predates the broad SQLite projection.
  // Keep that declaration for existing callers and validate the runtime value in the registrar.
  function resolve(context: IpcContext, url: string): SubscriptionResolvedFeed
  function resolve(context: IpcContext, url: string) {
    const owner = desktopSubscriptionBinding?.()
    return owner === undefined ? fallback.resolve(context, url) : owner.positional.resolve(url)
  }
  function create(
    context: IpcContext,
    options: CreateSubscriptionOptions
  ): Promise<SubscriptionRule>
  function create(context: IpcContext, options: CreateSubscriptionOptions) {
    const owner = desktopSubscriptionBinding?.()
    return owner === undefined
      ? fallback.create(context, options)
      : owner.positional.run((service) => service.createCompatibility(options))
  }
  function update(
    context: IpcContext,
    id: string,
    updates: SubscriptionUpdatePayload
  ): Promise<SubscriptionRule | undefined>
  function update(context: IpcContext, id: string, updates: SubscriptionUpdatePayload) {
    const owner = desktopSubscriptionBinding?.()
    return owner === undefined
      ? fallback.update(context, id, updates)
      : owner.positional.run((service) => service.updateCompatibility(id, updates))
  }
  const subscriptions = {
    list: fallback.list.bind(fallback),
    resolve,
    create,
    update,
    remove: (context: IpcContext, id: string) => {
      const owner = desktopSubscriptionBinding?.()
      return owner === undefined
        ? fallback.remove(context, id)
        : owner.positional.run((service) => service.remove(id))
    },
    refresh: (context: IpcContext, id?: string) => {
      const owner = desktopSubscriptionBinding?.()
      return owner === undefined
        ? fallback.refresh(context, id)
        : owner.positional.run((service) => service.refresh(id || undefined))
    },
    queueItem: (context: IpcContext, id: string, itemId: string) => {
      const owner = desktopSubscriptionBinding?.()
      return owner === undefined
        ? fallback.queueItem(context, id, itemId)
        : owner.positional.queueItem(id, itemId)
    }
  }
  registerLegacy('subscriptions.list', subscriptions.list)
  registerLegacy('subscriptions.resolve', subscriptions.resolve)
  registerLegacy('subscriptions.create', subscriptions.create, validateMutation)
  registerLegacy('subscriptions.update', subscriptions.update, validateMutation)
  registerLegacy('subscriptions.remove', subscriptions.remove)
  registerLegacy('subscriptions.refresh', subscriptions.refresh)
  registerLegacy('subscriptions.queueItem', subscriptions.queueItem)
  return subscriptions
}
