import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemSeparator,
  ItemTitle
} from '@renderer/components/ui/item'
import { useCloudAccount } from '@renderer/hooks/use-cloud-account'
import { formatAiCredits } from '@renderer/lib/ai-credits'
import { errorDetail } from '@renderer/lib/error-detail'
import { ipcServices } from '@renderer/lib/ipc'
import { logger } from '@renderer/lib/logger'
import { type AiProviderGroup, groupAiProviders } from '@shared/ai-provider-groups'
import type {
  AiProviderPreset,
  AiProviderPresetId,
  AiProviderTestResult,
  AiProviderWriteInput,
  AiSettingsSnapshot,
  CloudModelOption
} from '@shared/ai-types'
import { Check, Plus, Trash2 } from 'lucide-react'
import { type KeyboardEvent, useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AI_PROVIDER_PRESETS } from '../../../../compatibility/shared/ai-presets'
import { AiProviderDialog } from './AiProviderDialog'
import { AiProviderIcon } from './ai-provider-icon'
import { ConfirmDialog } from './ConfirmDialog'
import { LoadFailedRow } from './LoadFailedRow'
import { SignInButton } from './SignInButton'

/**
 * Secondary text for a catalog provider: the public website, not a model id.
 *
 * @param preset Catalog entry.
 */
const catalogHint = (preset: AiProviderPreset): string => preset.website ?? ''

/**
 * Settings page for built-in LLM providers and the shared add/edit dialog.
 */
export function AiProvidersPanel() {
  const { t } = useTranslation()
  const [snapshot, setSnapshot] = useState<AiSettingsSnapshot | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [cloudModels, setCloudModels] = useState<CloudModelOption[]>([])
  const [defaultCloudModelId, setDefaultCloudModelId] = useState('default')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [dialogPresetId, setDialogPresetId] = useState<AiProviderPresetId | null>(null)
  const [editing, setEditing] = useState<AiProviderGroup | null>(null)
  const [saving, setSaving] = useState(false)
  const [removing, setRemoving] = useState<AiProviderGroup | null>(null)
  const [removeOpen, setRemoveOpen] = useState(false)
  const { credits, user } = useCloudAccount()

  /**
   * Load providers from the main process.
   */
  const refresh = useCallback(async (): Promise<void> => {
    try {
      const nextSnapshot = await ipcServices.ai.getSnapshot()
      setSnapshot(nextSnapshot)
      setLoadFailed(false)
    } catch (error) {
      logger.error('Failed to load AI providers', error)
      setLoadFailed(true)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const listener = window.api.on('settings:changed', () => {
      void refresh()
    })
    return () => window.api.removeListener('settings:changed', listener)
  }, [refresh])

  useEffect(() => {
    let disposed = false
    if (user) {
      void ipcServices.ai
        .getCloudModels()
        .then((catalog) => {
          if (!disposed) {
            setCloudModels(catalog.models)
            setDefaultCloudModelId(catalog.defaultModelId)
          }
        })
        .catch(() => {
          if (!disposed) {
            setCloudModels([])
          }
        })
    } else {
      setCloudModels([])
    }
    return () => {
      disposed = true
    }
  }, [user])

  const retry = (): void => {
    setLoadFailed(false)
    void refresh()
  }

  /** Persist the Cloud selection and show request failures in the existing settings feedback. */
  const selectCloudModel = async (id: string): Promise<void> => {
    try {
      setSnapshot(await ipcServices.ai.setCloudModel(id))
    } catch {
      toast.error(t('settings.ai.saveError'))
    }
  }

  useEffect(() => {
    if (typeof window.onAuthError !== 'function') {
      return
    }
    return window.onAuthError(() => {
      toast.error(t('settings.account.error'))
    })
  }, [t])

  /**
   * Open the unified dialog for a catalog provider.
   *
   * @param presetId Built-in provider id.
   */
  const openCreate = (presetId: AiProviderPresetId): void => {
    setEditing(null)
    setDialogPresetId(presetId)
    setDialogOpen(true)
  }

  /**
   * Open the unified dialog for an existing provider.
   *
   * @param group Saved provider and its configured models.
   */
  const openEdit = (group: AiProviderGroup): void => {
    setEditing(group)
    setDialogPresetId(group.providers[0].presetId)
    setDialogOpen(true)
  }

  /**
   * Ping the model with the dialog values without saving first.
   *
   * @param input Dialog payload.
   */
  const handleTest = (input: AiProviderWriteInput): Promise<AiProviderTestResult> =>
    ipcServices.ai.testProvider(input)

  /**
   * Persist dialog values and refresh the list.
   *
   * @param inputs Dialog payloads for the provider's selected models.
   */
  const handleSave = async (inputs: AiProviderWriteInput[]): Promise<void> => {
    setSaving(true)
    const known =
      snapshot?.providers.filter(
        (provider) =>
          provider.groupId === inputs[0]?.groupId ||
          editing?.providers.some((model) => model.id === provider.id)
      ) ?? []
    // An earlier attempt can have saved some models before it failed. They are not created again.
    const models = inputs.map((input) => ({
      ...input,
      id: input.id ?? known.find((provider) => provider.modelId === input.modelId)?.id
    }))
    try {
      let latest: AiSettingsSnapshot | null = null
      for (const model of models) {
        latest = await ipcServices.ai.upsertProvider(model)
        setSnapshot(latest)
      }
      const removed = known.filter((provider) => !models.some((model) => model.id === provider.id))
      const activeModelRemoved = removed.some(
        (provider) => provider.id === latest?.activeProviderId
      )
      for (const provider of removed) {
        latest = await ipcServices.ai.deleteProvider(provider.id)
      }
      if (latest && activeModelRemoved) {
        const remaining = latest.providers.find(
          (provider) => provider.groupId === inputs[0]?.groupId
        )
        latest = await ipcServices.ai.setActiveProvider(remaining?.id ?? null)
      }
      if (latest) {
        setSnapshot(latest)
      }
      setDialogOpen(false)
    } catch (error) {
      logger.error('Failed to save AI provider', error)
      toast.error(t('settings.ai.saveError'), { description: errorDetail(error) })
    } finally {
      setSaving(false)
    }
  }

  /**
   * Enable a provider for transcript prompts.
   *
   * @param id Provider model id.
   */
  const handleUse = async (id: string): Promise<void> => {
    try {
      setSnapshot(await ipcServices.ai.setActiveProvider(id))
    } catch (error) {
      logger.error('Failed to enable AI provider', error)
      toast.error(t('settings.ai.saveError'))
    }
  }

  /** Clear the local selection so signed-in prompts use VidBee Cloud. */
  const handleUseCloud = async (): Promise<void> => {
    try {
      setSnapshot(await ipcServices.ai.setActiveProvider(null))
    } catch (error) {
      logger.error('Failed to enable VidBee Cloud', error)
      toast.error(t('settings.ai.saveError'))
    }
  }

  /** Report that the GitHub flow for the managed cloud provider did not open. */
  const handleCloudSignInFailure = (error: unknown): void => {
    logger.error('Failed to start VidBee Cloud sign in', error)
    toast.error(t('settings.account.error'))
  }

  /**
   * Activate a catalog card with Enter or Space.
   *
   * @param event Keyboard event from the card.
   * @param presetId Built-in provider id.
   */
  const handleCatalogKeyDown = (
    event: KeyboardEvent<HTMLDivElement>,
    presetId: AiProviderPresetId
  ): void => {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return
    }
    event.preventDefault()
    openCreate(presetId)
  }

  /**
   * Remove a configured provider.
   *
   * @param group Provider and all of its configured models.
   */
  const handleDelete = async (group: AiProviderGroup): Promise<void> => {
    for (const provider of group.providers) {
      // Show each step. A failure may leave some of the models in place.
      setSnapshot(await ipcServices.ai.deleteProvider(provider.id))
    }
  }

  /** Name a provider as the list does, also in questions about it. */
  const groupName = (group: AiProviderGroup): string =>
    group.name || t(`settings.ai.presets.${group.providers[0].presetId}`)

  const providers = groupAiProviders(snapshot?.providers ?? [])
  const activeProviderId = snapshot?.activeProviderId ?? null
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <h3 className="px-1 font-medium text-muted-foreground text-sm">
          {t('settings.ai.vidbeeCloudSection')}
        </h3>
        <ItemGroup>
          <Item variant="muted">
            <ItemContent>
              <ItemTitle>
                {t('settings.ai.vidbeeCloud')}
                <Badge variant="outline">{t('settings.ai.recommended')}</Badge>
                {snapshot && activeProviderId === null && user ? (
                  <Badge variant="secondary">
                    <Check aria-hidden className="size-3" />
                    {t('settings.ai.inUse')}
                  </Badge>
                ) : null}
              </ItemTitle>
              <ItemDescription>{t('settings.ai.vidbeeCloudDescription')}</ItemDescription>
              <ItemDescription>{t('settings.ai.vidbeeCloudPrivacy')}</ItemDescription>
              {snapshot && user && cloudModels.length ? (
                <label className="flex flex-col gap-1 text-sm">
                  {t('agentChat.model')}
                  <select
                    className="rounded-md border bg-background px-2 py-1.5"
                    onChange={(event) => void selectCloudModel(event.target.value)}
                    value={snapshot.cloudModelId ?? defaultCloudModelId}
                  >
                    {snapshot.cloudModelId &&
                    !cloudModels.some((model) => model.id === snapshot.cloudModelId) ? (
                      <option disabled value={snapshot.cloudModelId}>
                        {snapshot.cloudModelId}
                      </option>
                    ) : null}
                    {cloudModels.map((model) => (
                      <option key={model.id} value={model.id}>
                        {model.name} · {model.multiplier}×
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {credits ? (
                <p className="font-medium text-foreground text-xs tabular-nums">
                  {t('settings.account.creditsRemaining', {
                    remaining: formatAiCredits(credits.remainingCredits)
                  })}
                </p>
              ) : null}
            </ItemContent>
            <ItemActions>
              {user ? (
                activeProviderId === null ? null : (
                  <Button onClick={() => void handleUseCloud()} size="sm" variant="outline">
                    {t('settings.ai.useVidbeeCloud')}
                  </Button>
                )
              ) : (
                <SignInButton onFailure={handleCloudSignInFailure} size="sm" />
              )}
            </ItemActions>
          </Item>
        </ItemGroup>
      </div>

      <div className="space-y-4" data-testid="ai-own-provider-section">
        {snapshot ? null : loadFailed ? (
          <LoadFailedRow message={t('settings.ai.loadError')} onRetry={retry} />
        ) : (
          <p className="px-1 text-muted-foreground text-sm" role="status">
            {t('transcript.promptLoading')}
          </p>
        )}
        {providers.length > 0 ? (
          <div className="space-y-2">
            <h3 className="px-1 font-medium text-muted-foreground text-sm">
              {t('settings.ai.configured')}
            </h3>
            <ItemGroup>
              {providers.map((group, index) => {
                const provider = group.providers[0]
                const inUse = group.providers.some((model) => model.id === activeProviderId)
                return (
                  <div key={group.id}>
                    {index > 0 ? <ItemSeparator /> : null}
                    <Item data-testid={`ai-configured-provider-${group.id}`} variant="muted">
                      <ItemMedia className="border-border bg-background" variant="icon">
                        <AiProviderIcon presetId={provider.presetId} />
                      </ItemMedia>
                      <ItemContent>
                        <ItemTitle>
                          {groupName(group)}
                          {inUse ? (
                            <Badge variant="secondary">
                              <Check aria-hidden className="size-3" />
                              {t('settings.ai.inUse')}
                            </Badge>
                          ) : null}
                        </ItemTitle>
                        <ItemDescription>
                          {group.providers.map((model) => model.modelId).join(', ')}
                        </ItemDescription>
                      </ItemContent>
                      <ItemActions>
                        {inUse ? null : (
                          <Button
                            onClick={() => void handleUse(provider.id)}
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            {t('settings.ai.useProvider')}
                          </Button>
                        )}
                        <Button
                          onClick={() => openEdit(group)}
                          size="sm"
                          type="button"
                          variant="outline"
                        >
                          {t('settings.ai.edit')}
                        </Button>
                        <Button
                          aria-label={t('settings.ai.deleteProvider')}
                          className="size-8"
                          onClick={() => {
                            setRemoving(group)
                            setRemoveOpen(true)
                          }}
                          size="icon"
                          title={t('settings.ai.deleteProvider')}
                          type="button"
                          variant="ghost"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </ItemActions>
                    </Item>
                  </div>
                )
              })}
            </ItemGroup>
          </div>
        ) : null}

        <div className="space-y-2">
          <h3 className="px-1 font-medium text-muted-foreground text-sm">
            {t('settings.ai.allServices')}
          </h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {AI_PROVIDER_PRESETS.map((preset) => {
              const name = t(`settings.ai.presets.${preset.id}`)
              const hint = catalogHint(preset)
              return (
                <Item
                  aria-label={t('settings.ai.addProvider', { name })}
                  className="cursor-pointer flex-nowrap hover:bg-accent/50"
                  data-testid={`ai-provider-preset-${preset.id}`}
                  key={preset.id}
                  onClick={() => openCreate(preset.id)}
                  onKeyDown={(event) => handleCatalogKeyDown(event, preset.id)}
                  role="button"
                  rounded="both"
                  size="sm"
                  tabIndex={0}
                  variant="muted"
                >
                  <ItemMedia className="border-border bg-background" variant="icon">
                    <AiProviderIcon presetId={preset.id} />
                  </ItemMedia>
                  <ItemContent className="min-w-0">
                    <ItemTitle>{name}</ItemTitle>
                    {hint ? (
                      <ItemDescription className="w-fit max-w-full truncate" dir="auto">
                        {hint}
                      </ItemDescription>
                    ) : null}
                  </ItemContent>
                  <ItemActions>
                    <Plus aria-hidden className="size-4 text-muted-foreground" />
                  </ItemActions>
                </Item>
              )
            })}
          </div>
        </div>
      </div>

      <AiProviderDialog
        onOpenChange={setDialogOpen}
        onSave={handleSave}
        onTest={handleTest}
        open={dialogOpen}
        presetId={dialogPresetId}
        provider={editing?.providers.at(-1)}
        providers={editing?.providers}
        saving={saving}
      />
      {removing ? (
        <ConfirmDialog
          actionLabel={t('settings.ai.deleteProvider')}
          description={t(
            removing.providers.some((provider) => provider.hasApiKey)
              ? 'settings.ai.removeProviderWithKey'
              : 'settings.ai.removeProvider',
            { count: removing.providers.length, name: groupName(removing) }
          )}
          onConfirm={() => handleDelete(removing)}
          onOpenChange={setRemoveOpen}
          open={removeOpen}
          title={t('settings.ai.removeProviderTitle', { name: groupName(removing) })}
        />
      ) : null}
    </div>
  )
}
