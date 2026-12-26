import { randomUUID } from 'node:crypto'
import { sanitizeOutput } from '@vidbee/task-queue-legacy'
import {
  aiProviderNeedsApiKey,
  CLIPROXY_BLOCKED_MODEL_ERROR,
  getAiProviderPreset,
  isAiProviderModelBlocked,
  resolveAiProviderBaseUrl
} from '../../compatibility/shared/ai-presets'
import { type AiProviderGroup, groupAiProviders } from '../../shared/ai-provider-groups'
import type {
  AiProviderConfig,
  AiProviderPreset,
  AiProviderWriteInput,
  AiSettingsSnapshot
} from '../../shared/ai-types'
import type { AgentAiInput, ClearableField } from './agent-ai-schema'
import { lookupCatalogModelCapabilities } from './ai-model'
import { aiStore, PRESET_NAMES } from './ai-store'
import { mayReuseSavedKey } from './SavedKeyOrigin.model'

/** Find a saved model or say where its id comes from. */
function savedProvider(snapshot: AiSettingsSnapshot, id: string | null | undefined) {
  const provider = snapshot.providers.find((item) => item.id === id)
  if (!provider) {
    throw new Error('Provider not found. Take an id from providers in get_ai_settings.')
  }
  return provider
}

/** The settings entry that holds a saved model, exactly as the window shows it. */
function providerEntry(snapshot: AiSettingsSnapshot, id: string): AiProviderGroup {
  const group = groupAiProviders(snapshot.providers).find((entry) =>
    entry.providers.some((provider) => provider.id === id)
  )
  if (!group) {
    throw new Error('Provider not found. Take an id from providers in get_ai_settings.')
  }
  return group
}

/** Read a preset id that an agent supplied. */
export function requirePreset(presetId: string | undefined): AiProviderPreset {
  const preset = getAiProviderPreset(presetId ?? '')
  if (!preset) {
    throw new Error('Unknown or missing presetId. Take one from presets in action=catalog.')
  }
  return preset
}

/**
 * Refuse to send a saved key to another server than the one a person saved it for.
 *
 * CLIProxyAPI has no saved key, but its local token would travel the same way.
 */
function requireSameServer(source: AiProviderConfig, next: string): void {
  if (!source.hasApiKey && source.presetId !== 'cliproxy') {
    return
  }
  if (
    !mayReuseSavedKey({ savedFor: resolveAiProviderBaseUrl(source.presetId, source.baseUrl), next })
  ) {
    throw new Error(
      'The saved key belongs to another server and is not sent to this address. Nothing was changed or sent. The user must add this provider and enter its key in Desktop Settings.'
    )
  }
}

/** Reject addresses that carry a sign-in, before they are saved or used. */
function checkBaseUrl(value: string | undefined): void {
  if (!value) {
    return
  }
  const url = URL.parse(value)
  if (
    !(url && ['http:', 'https:'].includes(url.protocol)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error('Use an HTTP(S) provider URL without embedded credentials or query parameters')
  }
}

/**
 * Merge the values of a call with the saved model, and decide which saved key may be used.
 *
 * `keyId` is the saved model whose key fits the resulting address, or undefined without any.
 */
function providerDraft(input: AgentAiInput, snapshot: AiSettingsSnapshot) {
  const existing = input.id ? savedProvider(snapshot, input.id) : undefined
  const preset = requirePreset(input.presetId ?? existing?.presetId)
  checkBaseUrl(input.baseUrl)
  const baseUrl = resolveAiProviderBaseUrl(preset.id, input.baseUrl ?? existing?.baseUrl)
  const sources = existing ? [existing] : []
  if (existing && input.copyApiKeyFromId) {
    throw new Error('A saved model keeps its own key. Use copyApiKeyFromId only without an id.')
  }
  if (input.copyApiKeyFromId) {
    const source = snapshot.providers.find((item) => item.id === input.copyApiKeyFromId)
    if (!source) {
      throw new Error('Credential source provider not found. Take an id from get_ai_settings.')
    }
    sources.push(source)
  }
  for (const source of sources) {
    requireSameServer(source, baseUrl)
  }
  const cleared = input.clear ?? []
  const both = cleared.find((field) => input[field] !== undefined)
  if (both) {
    throw new Error(`Either set or clear ${both}, not both.`)
  }
  // The saved values describe the saved model. Another model starts with what the catalog knows of it, as in the
  // provider dialog.
  const modelId = input.modelId?.trim()
  const sameModel = !modelId || modelId === existing?.modelId
  const model: Partial<Pick<AiProviderWriteInput, ClearableField>> | null | undefined = sameModel
    ? existing
    : lookupCatalogModelCapabilities({ presetId: preset.id, modelId })
  const values = {
    contextWindow: input.contextWindow ?? model?.contextWindow,
    maxTokens: input.maxTokens ?? model?.maxTokens,
    vision: input.vision ?? model?.vision,
    tools: input.tools ?? model?.tools,
    reasoning: input.reasoning ?? model?.reasoning,
    thinkingOnly: input.thinkingOnly ?? model?.thinkingOnly,
    allowDisableThinking: input.allowDisableThinking ?? model?.allowDisableThinking,
    thinkingLevels: input.thinkingLevels ?? model?.thinkingLevels,
    defaultThinkingLevel: input.defaultThinkingLevel ?? model?.defaultThinkingLevel
  }
  for (const field of cleared) {
    values[field] = undefined
  }
  // The caller never sent this value, so a smaller window drops it instead of failing. A request then derives one.
  if (
    !sameModel &&
    input.maxTokens === undefined &&
    values.maxTokens !== undefined &&
    values.contextWindow !== undefined &&
    values.maxTokens >= values.contextWindow
  ) {
    values.maxTokens = undefined
  }
  return {
    existing,
    keyId: sources[0]?.id,
    values: {
      ...values,
      presetId: preset.id,
      baseUrl,
      name: input.name ?? existing?.name,
      modelId: input.modelId ?? existing?.modelId
    }
  }
}

/** Save the shared values of an entry on its other models, as the provider dialog does. */
function shareEntryValues(
  entry: AiProviderGroup,
  except: string | undefined,
  shared: Pick<AiProviderWriteInput, 'baseUrl' | 'name' | 'presetId'>
): void {
  for (const provider of entry.providers) {
    if (provider.id !== except) {
      aiStore.upsertProvider({ ...provider, ...shared, groupId: entry.id })
    }
  }
}

/** Create a new entry with one model, or change one saved model and what its entry shares. */
export function saveAgentProvider(input: AgentAiInput): string {
  if (input.action === 'update_provider' && !input.id) {
    throw new Error('id is required. Take one from providers in get_ai_settings.')
  }
  const snapshot = aiStore.getSnapshot()
  const { existing, values } = providerDraft(input, snapshot)
  const { modelId } = values
  if (!modelId) {
    throw new Error('presetId and modelId are required for a new provider')
  }
  if (!existing) {
    return aiStore.upsertProvider({
      ...values,
      modelId,
      groupId: randomUUID(),
      copyApiKeyFromId: input.copyApiKeyFromId
    }).id
  }
  const entry = providerEntry(snapshot, existing.id)
  const shares = [input.name, input.baseUrl, input.presetId].some((value) => value !== undefined)
  if (shares) {
    for (const provider of entry.providers) {
      requireSameServer(provider, values.baseUrl)
    }
  }
  // Models from before groupId are held together by their names, so a change of one stamps them all.
  const spread = entry.providers.length > 1 && (shares || !existing.groupId)
  const name = input.name?.trim() || entry.name || PRESET_NAMES[values.presetId]
  if (spread) {
    // Each model is saved on its own, so find a refusal before the first one is changed.
    for (const provider of entry.providers) {
      if (
        provider.id !== existing.id &&
        isAiProviderModelBlocked(values.presetId, provider.modelId)
      ) {
        throw new Error(CLIPROXY_BLOCKED_MODEL_ERROR)
      }
      if (aiProviderNeedsApiKey(values.presetId) && !provider.hasApiKey) {
        throw new Error('A model of this entry has no saved key, and this preset needs one.')
      }
    }
  }
  // The store empties the key of every model it saves with this preset, and only a person can enter it again.
  const changed = spread ? entry.providers : [existing]
  if (
    values.presetId === 'cliproxy' &&
    !input.confirm &&
    changed.some((provider) => provider.hasApiKey)
  ) {
    throw new Error(
      'Changing a provider to the preset cliproxy also deletes its saved key for good, on every model of its entry. Nothing was changed. Ask the user, then repeat with confirm=true.'
    )
  }
  const { id } = aiStore.upsertProvider({
    ...values,
    name,
    modelId,
    id: existing.id,
    groupId: entry.id
  })
  if (spread) {
    shareEntryValues(entry, id, {
      baseUrl: values.baseUrl,
      name,
      presetId: values.presetId
    })
  }
  return id
}

/** Add one more model to a saved entry. It uses the address and the key of the entry. */
export function addAgentProviderModel(input: AgentAiInput): string {
  if (input.presetId || input.baseUrl !== undefined || input.name || input.copyApiKeyFromId) {
    throw new Error(
      'add_model takes the provider, address, name and key from the entry. Send only id, modelId and the values of the model.'
    )
  }
  if (!input.modelId) {
    throw new Error('modelId is required. Take one from list_catalog_models or list_remote_models.')
  }
  const snapshot = aiStore.getSnapshot()
  const source = savedProvider(snapshot, input.id)
  const entry = providerEntry(snapshot, source.id)
  if (entry.providers.some((provider) => provider.modelId === input.modelId?.trim())) {
    throw new Error('This entry already has that model. Change it with update_provider.')
  }
  const { values } = providerDraft({ ...input, id: undefined, presetId: source.presetId }, snapshot)
  const shared = {
    presetId: source.presetId,
    baseUrl: source.baseUrl,
    name: entry.name || PRESET_NAMES[source.presetId]
  }
  const { id } = aiStore.upsertProvider({
    ...values,
    ...shared,
    modelId: input.modelId,
    groupId: entry.id,
    copyApiKeyFromId: source.id
  })
  if (entry.providers.some((provider) => provider.groupId !== entry.id)) {
    shareEntryValues(entry, undefined, shared)
  }
  return id
}

/** Delete one model or its whole entry, and keep the entry in use when a model of it is left. */
export function deleteAgentProvider(input: AgentAiInput): string[] {
  const snapshot = aiStore.getSnapshot()
  const provider = savedProvider(snapshot, input.id)
  if (!input.confirm) {
    throw new Error(
      'Deleting a provider model also deletes its saved key for good. Ask the user, then repeat with confirm=true.'
    )
  }
  const entry = providerEntry(snapshot, provider.id)
  const removed = (input.allModels ? entry.providers : [provider]).map(({ id }) => id)
  for (const id of removed) {
    aiStore.deleteProvider(id)
  }
  const remaining = entry.providers.find(({ id }) => !removed.includes(id))
  if (remaining && removed.includes(snapshot.activeProviderId ?? '')) {
    aiStore.setActiveProvider(remaining.id)
  }
  return removed
}

/** Test saved or unsaved values with one short request to the provider. */
export async function testAgentProvider(input: AgentAiInput) {
  const { testProviderConnection } = await import('./ai-provider-test')
  const { existing, keyId, values } = providerDraft(input, aiStore.getSnapshot())
  const { modelId } = values
  if (!modelId) {
    throw new Error('Give the id of a saved model, or presetId and modelId.')
  }
  const test = await testProviderConnection({ ...values, modelId, id: keyId })
  return {
    providerId: existing?.id ?? null,
    presetId: values.presetId,
    modelId,
    test: { ...test, error: test.error ? sanitizeOutput(test.error) : test.error }
  }
}

/** Ask the server of a provider which models the saved key can use. */
export async function listAgentRemoteModels(input: AgentAiInput) {
  const { fetchRemoteProviderModels } = await import('./ai-remote-models')
  const { keyId, values } = providerDraft(input, aiStore.getSnapshot())
  const { error, models } = await fetchRemoteProviderModels({
    baseUrl: values.baseUrl,
    id: keyId,
    presetId: values.presetId
  })
  if (error) {
    throw new Error(`The model list could not be read: ${sanitizeOutput(error)}`)
  }
  return { presetId: values.presetId, models }
}
