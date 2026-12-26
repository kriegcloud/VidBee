import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Checkbox } from '@renderer/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { errorDetail } from '@renderer/lib/error-detail'
import { ipcServices } from '@renderer/lib/ipc'
import { cn } from '@renderer/lib/utils'
import { PROVIDER_THINKING_EFFORT_LEVELS } from '@shared/agent-chat'
import { aiProviderName } from '@shared/ai-provider-groups'
import type {
  AiProviderConfig,
  AiProviderPresetId,
  AiProviderTestResult,
  AiProviderWriteInput
} from '@shared/ai-types'
import {
  Combobox,
  ComboboxChips,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList
} from '@vidbee/ui/components/ui/combobox'
import { Check, Loader2 } from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  aiProviderNeedsApiKey,
  aiProviderRequiresBaseUrl,
  getAiProviderPreset
} from '../../../../compatibility/shared/ai-presets'
import {
  applyCatalog,
  CONTEXT_WINDOW_MAX,
  CONTEXT_WINDOW_MIN,
  editModelDraft,
  MAX_TOKENS_MIN,
  type ModelDraft,
  type ModelFields,
  modelProblem,
  modelSettings,
  startModelDraft
} from './ai-model-draft'
import { AiProviderIcon } from './ai-provider-icon'

/** Match Input / Test connection: same height, radius, border, and fill. */
const MODEL_COMBO_FIELD_CLASS =
  '!items-center min-h-9 w-full rounded-md border bg-background px-3 py-0 shadow-none !ring-0 !ring-transparent hover:!bg-background hover:!ring-transparent focus-within:!bg-background focus-within:!ring-1 focus-within:!ring-ring'

const REPLY_PREVIEW_MAX = 80
const INPUT_TOKEN_PRESETS = [
  { label: '32K', value: 32_000 },
  { label: '64K', value: 64_000 },
  { label: '128K', value: 128_000 },
  { label: '256K', value: 256_000 }
] as const
const OUTPUT_TOKEN_PRESETS = [
  { label: '8K', value: 8000 },
  { label: '16K', value: 16_000 },
  { label: '32K', value: 32_000 },
  { label: '64K', value: 64_000 }
] as const

interface CatalogModelItem {
  label: string
  value: string
}

/** A rule that keeps the provider from being saved. */
interface Problem {
  field: 'apiKey' | 'baseUrl' | 'contextWindow' | 'maxTokens' | 'models'
  /** Set for a rule about one model. */
  model?: string
  text: string
}

interface AiProviderDialogProps {
  onOpenChange: (open: boolean) => void
  onSave: (inputs: AiProviderWriteInput[]) => Promise<void>
  onTest: (input: AiProviderWriteInput) => Promise<AiProviderTestResult>
  open: boolean
  presetId: AiProviderPresetId | null
  provider?: AiProviderConfig | null
  providers?: AiProviderConfig[]
  saving?: boolean
}

/**
 * Shared dialog for adding or editing an LLM provider.
 *
 * Preset providers hide the base URL. Custom keeps it so any OpenAI-compatible
 * endpoint can be wired in.
 */
export function AiProviderDialog({
  onOpenChange,
  onSave,
  onTest,
  open,
  presetId,
  provider,
  providers,
  saving = false
}: AiProviderDialogProps) {
  const { t, i18n } = useTranslation()
  const nameId = useId()
  const baseUrlId = useId()
  const apiKeyId = useId()
  const modelId = useId()
  const editedModelId = useId()
  const saveProblemId = useId()
  const contextWindowId = useId()
  const maxTokensId = useId()
  const thinkingLevelIdPrefix = useId()
  const toolsId = useId()
  const visionId = useId()
  const reasoningId = useId()
  const thinkingOnlyId = useId()
  const allowDisableThinkingId = useId()
  const openRef = useRef(open)
  const resolvedPresetId = provider?.presetId ?? presetId ?? 'custom'
  const preset = getAiProviderPreset(resolvedPresetId)
  const showBaseUrl = aiProviderRequiresBaseUrl(resolvedPresetId)
  const needsKey = aiProviderNeedsApiKey(resolvedPresetId)
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [catalogItems, setCatalogItems] = useState<CatalogModelItem[]>([])
  const [remoteItems, setRemoteItems] = useState<CatalogModelItem[]>([])
  const [remoteStatus, setRemoteStatus] = useState<'idle' | 'looking' | 'ready' | 'empty'>('idle')
  const [createdItems, setCreatedItems] = useState<CatalogModelItem[]>([])
  const [drafts, setDrafts] = useState<Record<string, ModelDraft>>({})
  const [chosenModel, setChosenModel] = useState('')
  const [filledModel, setFilledModel] = useState<string | null>(null)
  const [touched, setTouched] = useState<readonly Problem['field'][]>([])
  // Answers from a dialog that was closed or opened again must not change this one.
  const session = useRef(0)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<AiProviderTestResult | null>(null)
  const [testedModel, setTestedModel] = useState('')
  // A new provider keeps its group when a partly failed save is tried again.
  const newGroupId = useRef('')

  /** Ask the catalog about each newly added model. */
  const lookUpModels = useCallback(
    (ids: string[]): void => {
      const current = session.current
      for (const id of ids) {
        void ipcServices.ai
          .lookupCatalogModel({ modelId: id, presetId: resolvedPresetId })
          .catch(() => null)
          .then((found) => {
            if (current !== session.current) {
              return
            }
            setDrafts((all) => (all[id] ? { ...all, [id]: applyCatalog(all[id], found) } : all))
            if (found) {
              setFilledModel(id)
            }
          })
      }
    },
    [resolvedPresetId]
  )

  openRef.current = open
  useEffect(() => {
    if (!open) {
      return
    }
    setName(provider ? aiProviderName(provider) : '')
    setBaseUrl(provider?.baseUrl ?? '')
    setApiKey('')
    const saved = providers ?? (provider ? [provider] : [])
    const ids = (
      providers?.map((entry) => entry.modelId) ?? [provider?.modelId ?? preset?.defaultModel ?? '']
    )
      .map((id) => id.trim())
      .filter(Boolean)
    setModels(ids)
    setDrafts(
      Object.fromEntries(
        ids.map((id) => [id, startModelDraft(saved.find((entry) => entry.modelId === id))])
      )
    )
    setChosenModel('')
    setFilledModel(null)
    setTouched([])
    lookUpModels(ids)
    setCreatedItems([])
    setCatalogItems([])
    setRemoteItems([])
    setRemoteStatus('idle')
    setTesting(false)
    setTestResult(null)
    newGroupId.current = crypto.randomUUID()
    return () => {
      session.current++
    }
  }, [lookUpModels, open, preset?.defaultModel, provider, providers])

  useEffect(() => {
    if (!open) {
      return
    }
    let cancelled = false
    void ipcServices.ai
      .listCatalogModels(resolvedPresetId)
      .then((options) => {
        if (!cancelled && openRef.current) {
          setCatalogItems(options)
        }
      })
      .catch(() => {
        if (!cancelled && openRef.current) {
          setCatalogItems([])
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, resolvedPresetId])

  useEffect(() => {
    if (!open) {
      return
    }
    const canFetch =
      (!showBaseUrl || baseUrl.trim().length > 0) &&
      (!needsKey || apiKey.trim().length > 0 || Boolean(provider?.hasApiKey))
    if (!canFetch) {
      setRemoteItems([])
      setRemoteStatus('idle')
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      setRemoteStatus('looking')
      void ipcServices.ai
        .listRemoteModels({
          apiKey: apiKey.trim() || undefined,
          baseUrl: showBaseUrl ? baseUrl.trim() : undefined,
          id: provider?.id,
          presetId: resolvedPresetId
        })
        .then((options) => {
          if (cancelled || !openRef.current) {
            return
          }
          setRemoteItems(options)
          setRemoteStatus(options.length > 0 ? 'ready' : 'empty')
        })
        .catch(() => {
          if (cancelled || !openRef.current) {
            return
          }
          setRemoteItems([])
          setRemoteStatus('empty')
        })
    }, 400)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [
    apiKey,
    baseUrl,
    needsKey,
    open,
    provider?.hasApiKey,
    provider?.id,
    resolvedPresetId,
    showBaseUrl
  ])

  const editedModel = models.includes(chosenModel) ? chosenModel : (models.at(-1) ?? '')
  const draft = drafts[editedModel] ?? null
  // The answer of a test belongs to the model that was asked.
  const shownTest = testedModel === editedModel && (testing || testResult !== null)
  const justFilled = filledModel === editedModel && draft?.edited === false
  // Live GET /models is this provider's list; the local catalog is only a fallback.
  const modelItems = useMemo(
    () =>
      mergeModelItems(
        remoteItems.length > 0 ? [remoteItems, createdItems] : [catalogItems, createdItems],
        models
      ),
    [catalogItems, createdItems, models, remoteItems]
  )

  useEffect(() => {
    if (filledModel === null) {
      return
    }
    const timer = window.setTimeout(() => {
      setFilledModel(null)
    }, 1600)
    return () => {
      window.clearTimeout(timer)
    }
  }, [filledModel])

  const title = provider
    ? t('settings.ai.editProvider')
    : t('settings.ai.addProvider', { name: t(`settings.ai.presets.${resolvedPresetId}`) })
  const number = new Intl.NumberFormat(i18n.language)
  const problems: Problem[] = []
  if (showBaseUrl && !baseUrl.trim()) {
    problems.push({ field: 'baseUrl', text: t('settings.ai.rules.baseUrl') })
  }
  if (needsKey && !(apiKey.trim() || provider?.hasApiKey)) {
    problems.push({ field: 'apiKey', text: t('settings.ai.rules.apiKey') })
  }
  if (models.length === 0) {
    problems.push({ field: 'models', text: t('settings.ai.rules.models') })
  }
  for (const model of models) {
    const field = drafts[model] ? modelProblem(drafts[model].fields) : 'contextWindow'
    if (field) {
      const text =
        field === 'contextWindow'
          ? t('settings.ai.rules.contextWindow', {
              max: number.format(CONTEXT_WINDOW_MAX),
              min: number.format(CONTEXT_WINDOW_MIN)
            })
          : t('settings.ai.rules.maxTokens', { min: number.format(MAX_TOKENS_MIN) })
      problems.push({ field, model, text })
    }
  }
  const canSave = problems.length === 0
  // A test needs only the provider and the model that is shown.
  const canTest = problems.every((problem) => problem.model && problem.model !== editedModel)

  /** Whether a broken rule is shown under its own field. */
  const isShown = (problem: Problem): boolean =>
    touched.includes(problem.field) && (!problem.model || problem.model === editedModel)
  const fieldProblem = (field: Problem['field']): string | null =>
    problems.find((problem) => problem.field === field && isShown(problem))?.text ?? null
  // Explain a disabled Save button when no field does it. A running lookup may still solve it.
  const hiddenProblem = problems.find(
    (problem) =>
      !(isShown(problem) || (problem.model && drafts[problem.model]?.catalogStatus === 'looking'))
  )
  const touch = (field: Problem['field']): void =>
    setTouched((current) => (current.includes(field) ? current : [...current, field]))

  /** Change the settings of the model that is shown. */
  const change = (fields: Partial<ModelFields>): void =>
    setDrafts((all) =>
      all[editedModel] ? { ...all, [editedModel]: editModelDraft(all[editedModel], fields) } : all
    )

  /** Build one saved entry per model. Name, address and key are shared, capabilities are not. */
  const writeInputs = (): AiProviderWriteInput[] => {
    const groupId = provider?.groupId ?? providers?.[0]?.id ?? provider?.id ?? newGroupId.current
    return models.map((model, index) => {
      const existing = providers
        ? providers.find((entry) => entry.modelId === model)
        : index === 0
          ? provider
          : undefined
      return {
        id: existing?.id,
        groupId,
        presetId: resolvedPresetId,
        name: name.trim() || t(`settings.ai.presets.${resolvedPresetId}`),
        baseUrl: showBaseUrl ? baseUrl.trim() : undefined,
        modelId: model,
        ...modelSettings(
          drafts[model] ?? startModelDraft(),
          existing?.modelId === model ? existing : null
        ),
        apiKey: apiKey.trim() || undefined,
        copyApiKeyFromId: !existing && provider?.id && !apiKey.trim() ? provider.id : undefined
      }
    })
  }

  /**
   * Persist every selected model through the parent.
   */
  const handleSave = async (): Promise<void> => {
    if (!canSave || saving || testing) {
      return
    }
    await onSave(writeInputs())
  }

  /**
   * Keep created ids in the list so chips stay labeled after onCreate.
   *
   * @param query Trimmed model id the user typed.
   */
  const handleCreateModel = (query: string): CatalogModelItem => {
    const item = { label: query, value: query }
    setCreatedItems((current) =>
      current.some((entry) => entry.value === query) ? current : [...current, item]
    )
    return item
  }

  /**
   * Accept the Combobox pick list, including a single string from the typed API.
   *
   * @param value Selected model ids.
   */
  const handleModelsChange = (value: string | string[]): void => {
    const next = (Array.isArray(value) ? value : [value]).map((id) => id.trim()).filter(Boolean)
    const added = next.filter((id) => !models.includes(id))
    const unknown = added.filter((id) => !drafts[id])
    setModels(next)
    if (added.length > 0) {
      setChosenModel(added.at(-1) ?? '')
      setTestResult(null)
    }
    if (unknown.length > 0) {
      const saved = providers ?? (provider ? [provider] : [])
      setDrafts((all) => ({
        ...all,
        ...Object.fromEntries(
          unknown.map((id) => [id, startModelDraft(saved.find((entry) => entry.modelId === id))])
        )
      }))
      lookUpModels(unknown)
    }
  }

  /**
   * Send a short prompt with the current fields to check that the model works.
   */
  const handleTest = async (): Promise<void> => {
    if (!canTest || saving || testing) {
      return
    }
    setTesting(true)
    setTestedModel(editedModel)
    setTestResult(null)
    try {
      const input = writeInputs().find((entry) => entry.modelId === editedModel)
      if (!input) {
        return
      }
      const result = await onTest({ ...input, id: input.id ?? provider?.id })
      if (openRef.current) {
        setTestResult(result)
      }
    } catch (error) {
      if (openRef.current) {
        setTestResult({
          ok: false,
          text: '',
          error: errorDetail(error),
          errorCode: 'unknown'
        })
      }
    } finally {
      if (openRef.current) {
        setTesting(false)
      }
    }
  }

  const invalid = (field: Problem['field'], id: string) =>
    fieldProblem(field) === null
      ? {}
      : { 'aria-describedby': `${id}-problem`, 'aria-invalid': true as const }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-h-[min(90vh,44rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AiProviderIcon presetId={resolvedPresetId} />
            {title}
          </DialogTitle>
          <DialogDescription>{t('settings.ai.providerDialogDescription')}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor={nameId}>{t('settings.ai.name')}</Label>
            <Input
              id={nameId}
              onChange={(event) => setName(event.currentTarget.value)}
              placeholder={t(`settings.ai.presets.${resolvedPresetId}`)}
              value={name}
            />
          </div>
          {showBaseUrl ? (
            <div className="grid gap-2">
              <Label htmlFor={baseUrlId}>{t('settings.ai.baseUrl')}</Label>
              <Input
                {...invalid('baseUrl', baseUrlId)}
                dir="ltr"
                id={baseUrlId}
                onBlur={() => touch('baseUrl')}
                onChange={(event) => setBaseUrl(event.currentTarget.value)}
                placeholder="https://api.example.com/v1"
                value={baseUrl}
              />
              <FieldProblem id={baseUrlId}>{fieldProblem('baseUrl')}</FieldProblem>
            </div>
          ) : null}
          {needsKey ? (
            <div className="grid gap-2">
              <Label htmlFor={apiKeyId}>{t('settings.ai.apiKey')}</Label>
              <Input
                {...invalid('apiKey', apiKeyId)}
                autoComplete="off"
                id={apiKeyId}
                onBlur={() => touch('apiKey')}
                onChange={(event) => setApiKey(event.currentTarget.value)}
                placeholder={provider?.hasApiKey ? t('settings.ai.apiKeyKept') : 'sk-...'}
                type="password"
                value={apiKey}
              />
              <FieldProblem id={apiKeyId}>{fieldProblem('apiKey')}</FieldProblem>
            </div>
          ) : null}
          <div className="grid gap-2">
            <Label htmlFor={modelId}>{t('settings.ai.modelId')}</Label>
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <Combobox
                  createLabel={(query) => t('settings.ai.createModel', { query })}
                  filter={matchModelItem}
                  hideSelected
                  items={modelItems}
                  multiple
                  onCreate={handleCreateModel}
                  onValueChange={handleModelsChange}
                  value={models}
                >
                  <ComboboxChips
                    {...invalid('models', modelId)}
                    className={MODEL_COMBO_FIELD_CLASS}
                    id={modelId}
                    onBlur={() => touch('models')}
                    placeholder={preset?.defaultModel || t('settings.ai.modelIdPlaceholder')}
                  />
                  <ComboboxContent>
                    <ComboboxEmpty allSelected={t('settings.ai.allModelsSelected')}>
                      {t('settings.ai.noModelFound')}
                    </ComboboxEmpty>
                    <ComboboxList>
                      {(item) => (
                        <ComboboxItem key={itemValue(item)} value={itemValue(item)}>
                          {itemLabel(item)}
                        </ComboboxItem>
                      )}
                    </ComboboxList>
                  </ComboboxContent>
                </Combobox>
              </div>
              <Button
                className="h-9 shrink-0 rounded-md border bg-background"
                data-testid="ai-provider-test"
                disabled={!canTest || saving || testing}
                onClick={() => void handleTest()}
                type="button"
                variant="outline"
              >
                {testing ? <Loader2 className="size-4 animate-spin" /> : null}
                {t('settings.ai.testConnection')}
              </Button>
            </div>
            <FieldProblem id={modelId}>{fieldProblem('models')}</FieldProblem>
            {remoteStatus === 'looking' ? (
              <p
                aria-live="polite"
                className="flex items-center gap-2 text-muted-foreground text-xs"
                data-testid="ai-provider-remote-models-hint"
              >
                <Loader2 className="size-3.5 animate-spin" />
                {t('settings.ai.loadingModels')}
              </p>
            ) : null}
            {draft?.catalogStatus === 'looking' ? (
              <p
                aria-live="polite"
                className="flex items-center gap-2 text-muted-foreground text-xs"
                data-testid="ai-provider-catalog-hint"
              >
                <Loader2 className="size-3.5 animate-spin" />
                {t('agentChat.catalogLooking')}
              </p>
            ) : null}
            {shownTest ? (
              <div aria-live="polite" data-testid="ai-provider-test-result">
                {testing ? (
                  <p className="flex items-center gap-2 text-muted-foreground text-sm">
                    <Loader2 className="size-3.5 animate-spin" />
                    {t('settings.ai.testingConnection')}
                  </p>
                ) : null}
                {testResult?.ok ? (
                  <p className="text-emerald-700 text-sm dark:text-emerald-400">
                    {t('settings.ai.testSuccess', {
                      reply: testResult.text.trim().slice(0, REPLY_PREVIEW_MAX)
                    })}
                  </p>
                ) : null}
                {testResult && !testResult.ok ? (
                  <div className="grid gap-1">
                    <p className="text-destructive text-sm">{t('settings.ai.testFailed')}</p>
                    {testResult.error ? (
                      <p className="break-all text-muted-foreground text-xs" dir="auto">
                        {testResult.error}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
          {draft ? (
            <div
              className={cn(
                'grid gap-2 rounded-md border p-3',
                draft.catalogStatus === 'matched' && justFilled
                  ? 'border-primary/40 bg-primary/5'
                  : draft.catalogStatus === 'matched'
                    ? 'border-border bg-muted/40'
                    : 'border-transparent p-0'
              )}
            >
              {draft.catalogStatus === 'matched' ? (
                <div className="flex items-start gap-2">
                  <Check className="mt-0.5 size-3.5 shrink-0 text-primary" />
                  <p aria-live="polite" className="text-sm" data-testid="ai-provider-catalog-hint">
                    {t('agentChat.catalogMatched', { name: draft.catalogName ?? editedModel })}
                  </p>
                  <Badge className="ms-auto shrink-0" variant="secondary">
                    {t('agentChat.catalogBadge')}
                  </Badge>
                </div>
              ) : null}
              {models.length > 1 ? (
                <div className="grid gap-2">
                  <Label htmlFor={editedModelId}>{t('settings.ai.editedModel')}</Label>
                  <select
                    className="h-9 w-full min-w-0 rounded-md border bg-background px-3 text-sm"
                    data-testid="ai-provider-edited-model"
                    id={editedModelId}
                    onChange={(event) => {
                      setChosenModel(event.currentTarget.value)
                      setTestResult(null)
                    }}
                    value={editedModel}
                  >
                    {models.map((model) => (
                      <option key={model} value={model}>
                        {model}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <p className="break-all text-sm" data-testid="ai-provider-edited-model">
                  {editedModel}
                </p>
              )}
              <p className="font-medium text-sm">{t('agentChat.modelCapabilities')}</p>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                <CapabilityCheckbox
                  checked={draft.fields.tools}
                  id={toolsId}
                  label={t('agentChat.toolCalling')}
                  onCheckedChange={(checked) => change({ tools: checked })}
                  testId="ai-provider-tools"
                />
                <CapabilityCheckbox
                  checked={draft.fields.vision}
                  id={visionId}
                  label={t('agentChat.vision')}
                  onCheckedChange={(checked) => change({ vision: checked })}
                  testId="ai-provider-vision"
                />
                <CapabilityCheckbox
                  checked={draft.fields.reasoning}
                  id={reasoningId}
                  label={t('agentChat.reasoning')}
                  onCheckedChange={(checked) => change({ reasoning: checked })}
                  testId="ai-provider-reasoning"
                />
                {draft.fields.reasoning ? (
                  <>
                    <CapabilityCheckbox
                      checked={draft.fields.thinkingOnly}
                      id={thinkingOnlyId}
                      label={t('agentChat.thinkingOnly')}
                      onCheckedChange={(checked) => change({ thinkingOnly: checked })}
                      testId="ai-provider-thinking-only"
                    />
                    <CapabilityCheckbox
                      checked={draft.fields.allowDisableThinking}
                      id={allowDisableThinkingId}
                      label={t('agentChat.allowDisableThinking')}
                      onCheckedChange={(checked) => change({ allowDisableThinking: checked })}
                      testId="ai-provider-allow-disable-thinking"
                    />
                  </>
                ) : null}
              </div>
              {draft.fields.reasoning ? (
                <>
                  <p className="text-muted-foreground text-xs">
                    {t('agentChat.thinkingCapabilitiesHint')}
                  </p>
                  <p className="text-sm">{t('agentChat.supportedThinkingLevels')}</p>
                  <div className="grid grid-cols-3 gap-x-4 gap-y-2">
                    {PROVIDER_THINKING_EFFORT_LEVELS.map((level) => (
                      <CapabilityCheckbox
                        checked={draft.fields.thinkingLevels.includes(level)}
                        id={`${thinkingLevelIdPrefix}-${level}`}
                        key={level}
                        label={t(`agentChat.thinking.${level}`)}
                        onCheckedChange={(checked) =>
                          change({
                            thinkingLevels: PROVIDER_THINKING_EFFORT_LEVELS.filter((item) =>
                              item === level ? checked : draft.fields.thinkingLevels.includes(item)
                            )
                          })
                        }
                        testId={`ai-provider-thinking-level-${level}`}
                      />
                    ))}
                  </div>
                </>
              ) : null}
              <div className="mt-2 grid grid-cols-2 gap-3">
                <div className="grid gap-2">
                  <Label htmlFor={contextWindowId}>{t('agentChat.inputTokens')}</Label>
                  <Input
                    className={justFilled ? 'border-primary/50' : undefined}
                    {...invalid('contextWindow', contextWindowId)}
                    data-testid="ai-provider-context-window"
                    id={contextWindowId}
                    max={CONTEXT_WINDOW_MAX}
                    min={CONTEXT_WINDOW_MIN}
                    onBlur={() => touch('contextWindow')}
                    onChange={(event) => change({ contextWindow: event.target.value })}
                    placeholder={t('settings.ai.required')}
                    type="number"
                    value={draft.fields.contextWindow}
                  />
                  <FieldProblem id={contextWindowId}>{fieldProblem('contextWindow')}</FieldProblem>
                  <TokenPresetRow
                    onSelect={(value) => change({ contextWindow: String(value) })}
                    presets={INPUT_TOKEN_PRESETS}
                    value={Number(draft.fields.contextWindow)}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor={maxTokensId}>{t('agentChat.outputTokens')}</Label>
                  <Input
                    className={justFilled ? 'border-primary/50' : undefined}
                    {...invalid('maxTokens', maxTokensId)}
                    data-testid="ai-provider-max-tokens"
                    id={maxTokensId}
                    max={CONTEXT_WINDOW_MAX}
                    min={MAX_TOKENS_MIN}
                    onBlur={() => touch('maxTokens')}
                    onChange={(event) => change({ maxTokens: event.target.value })}
                    placeholder={t('agentChat.providerDefault')}
                    type="number"
                    value={draft.fields.maxTokens}
                  />
                  <FieldProblem id={maxTokensId}>{fieldProblem('maxTokens')}</FieldProblem>
                  <TokenPresetRow
                    onSelect={(value) => change({ maxTokens: String(value) })}
                    presets={OUTPUT_TOKEN_PRESETS}
                    value={Number(draft.fields.maxTokens)}
                  />
                </div>
              </div>
              {draft.catalogStatus === 'matched' ? (
                <p className="text-muted-foreground text-xs">{t('agentChat.catalogFilled')}</p>
              ) : (
                <p
                  className="text-muted-foreground text-xs"
                  data-testid={
                    draft.catalogStatus === 'looking' ? undefined : 'ai-provider-catalog-hint'
                  }
                >
                  {draft.catalogStatus === 'missing'
                    ? t('agentChat.catalogMissing')
                    : t('agentChat.contextWindowHint')}
                </p>
              )}
            </div>
          ) : null}
        </div>
        {hiddenProblem ? (
          <p
            className="break-words text-muted-foreground text-sm"
            data-testid="ai-provider-save-problem"
            id={saveProblemId}
          >
            {hiddenProblem.model
              ? t('settings.ai.rules.forModel', {
                  model: hiddenProblem.model,
                  rule: hiddenProblem.text
                })
              : hiddenProblem.text}
          </p>
        ) : null}
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)} type="button" variant="outline">
            {t('settings.ai.cancel')}
          </Button>
          <Button
            aria-describedby={hiddenProblem ? saveProblemId : undefined}
            disabled={!canSave || saving || testing}
            onClick={() => void handleSave()}
            type="button"
          >
            {t('settings.ai.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Merge remote, catalog, and created rows. Earlier groups win on id clashes.
 *
 * @param groups Model lists in display order.
 * @param selected Currently selected model ids.
 */
function mergeModelItems(groups: CatalogModelItem[][], selected: string[]): CatalogModelItem[] {
  const seen = new Set<string>()
  const items: CatalogModelItem[] = []
  for (const group of groups) {
    for (const item of group) {
      if (seen.has(item.value)) {
        continue
      }
      seen.add(item.value)
      items.push(item)
    }
  }
  for (const value of selected) {
    if (seen.has(value)) {
      continue
    }
    seen.add(value)
    items.push({ label: value, value })
  }
  return items
}

/**
 * Read a Combobox item's value whether it is a string or `{ value, label }`.
 *
 * @param item Combobox row data.
 */
function itemValue(item: string | { value: string }): string {
  return typeof item === 'string' ? item : item.value
}

/**
 * Read a Combobox item's visible label.
 *
 * @param item Combobox row data.
 */
function itemLabel(item: string | { label: string; value: string }): string {
  return typeof item === 'string' ? item : item.label
}

/**
 * Match a catalog or created model against the typed query on id or label.
 *
 * @param item Combobox row data.
 * @param query Text in the chips field.
 */
function matchModelItem(item: string | { label: string; value: string }, query: string): boolean {
  const needle = query.toLocaleLowerCase()
  return (
    itemLabel(item).toLocaleLowerCase().includes(needle) ||
    itemValue(item).toLocaleLowerCase().includes(needle)
  )
}

/** Show a broken rule under its field. The field refers to it by `${id}-problem`. */
function FieldProblem({ children, id }: { children: ReactNode; id: string }) {
  return children ? (
    <p className="text-destructive text-xs" id={`${id}-problem`} role="alert">
      {children}
    </p>
  ) : null
}

/**
 * One labeled capability switch in the provider dialog.
 *
 * @param props.checked Whether the capability is enabled.
 * @param props.id Input id paired with the visible label.
 * @param props.label Visible capability name.
 * @param props.testId Stable test id for the checkbox.
 * @param props.onCheckedChange Persist the next boolean value.
 */
function CapabilityCheckbox({
  checked,
  id,
  label,
  testId,
  onCheckedChange
}: {
  checked: boolean
  id: string
  label: string
  testId: string
  onCheckedChange: (checked: boolean) => void
}) {
  return (
    <div className="flex items-center gap-2">
      <Checkbox
        checked={checked}
        data-testid={testId}
        id={id}
        onCheckedChange={(value) => onCheckedChange(value === true)}
      />
      <Label className="cursor-pointer font-normal" htmlFor={id}>
        {label}
      </Label>
    </div>
  )
}

/**
 * Clickable token shortcuts under an input or output field.
 *
 * @param props.presets Labelled token sizes.
 * @param props.value Current numeric value, if any.
 * @param props.onSelect Apply a preset.
 */
function TokenPresetRow({
  presets,
  value,
  onSelect
}: {
  presets: readonly { label: string; value: number }[]
  value: number | undefined
  onSelect: (value: number) => void
}) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1">
      {presets.map((preset) => (
        <button
          className={cn(
            'text-xs',
            value === preset.value
              ? 'font-medium text-foreground'
              : 'text-muted-foreground hover:text-foreground'
          )}
          key={preset.label}
          onClick={() => onSelect(preset.value)}
          type="button"
        >
          {preset.label}
        </button>
      ))}
    </div>
  )
}
