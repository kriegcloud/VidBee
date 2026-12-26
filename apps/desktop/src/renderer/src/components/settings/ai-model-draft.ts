import type { AgentThinkingLevel } from '@shared/agent-chat'
import type { AiProviderConfig, AiProviderWriteInput } from '@shared/ai-types'

export const CONTEXT_WINDOW_MIN = 4096
export const CONTEXT_WINDOW_MAX = 2_000_000
export const MAX_TOKENS_MIN = 256

/** Editable settings of one model. Numbers stay text until they are saved. */
export interface ModelFields {
  allowDisableThinking: boolean
  contextWindow: string
  maxTokens: string
  reasoning: boolean
  thinkingLevels: AgentThinkingLevel[]
  thinkingOnly: boolean
  tools: boolean
  vision: boolean
}

export interface ModelDraft {
  catalogName: string | null
  catalogStatus: 'looking' | 'matched' | 'missing'
  /** The user changed a field. Untouched saved models are written back as they were. */
  edited: boolean
  fields: ModelFields
  /** Fields that a catalog answer must not replace. */
  locked: readonly (keyof ModelFields)[]
}

/** The catalog values used by the dialog. */
export interface CatalogCapabilities {
  allowDisableThinking: boolean
  contextWindow: number
  maxTokens?: number
  name: string
  reasoning: boolean
  thinkingLevels: AgentThinkingLevel[]
  thinkingOnly: boolean
  vision: boolean
}

const EMPTY_FIELDS: ModelFields = {
  allowDisableThinking: true,
  contextWindow: '',
  maxTokens: '',
  reasoning: false,
  thinkingLevels: [],
  thinkingOnly: false,
  tools: true,
  vision: true
}
const FIELD_NAMES = Object.keys(EMPTY_FIELDS) as (keyof ModelFields)[]

/** Start a model from its saved settings, or from defaults that the catalog may fill in. */
export const startModelDraft = (saved?: AiProviderConfig | null): ModelDraft => {
  const base = { catalogName: null, catalogStatus: 'looking', edited: false } as const
  if (!saved) {
    return { ...base, fields: EMPTY_FIELDS, locked: [] }
  }
  // Every save since these settings exist writes all three. What is still empty then was left empty.
  const complete =
    saved.tools !== undefined && saved.vision !== undefined && saved.reasoning !== undefined
  return {
    ...base,
    fields: {
      allowDisableThinking: saved.allowDisableThinking ?? true,
      contextWindow: saved.contextWindow ? String(saved.contextWindow) : '',
      maxTokens: saved.maxTokens ? String(saved.maxTokens) : '',
      reasoning: saved.reasoning ?? true,
      thinkingLevels: saved.thinkingLevels ?? [],
      thinkingOnly: saved.thinkingOnly ?? false,
      tools: saved.tools ?? true,
      vision: saved.vision ?? true
    },
    // The catalog may add what an older version did not save, but never replaces a saved setting.
    locked: FIELD_NAMES.filter((field) =>
      field === 'contextWindow' ? saved.contextWindow : complete || saved[field] !== undefined
    )
  }
}

/** Change fields on behalf of the user. */
export const editModelDraft = (draft: ModelDraft, change: Partial<ModelFields>): ModelDraft => ({
  ...draft,
  edited: true,
  fields: { ...draft.fields, ...change },
  locked: [...draft.locked, ...FIELD_NAMES.filter((field) => field in change)]
})

/** Take over a catalog answer without replacing saved fields or fields the user changed. */
export const applyCatalog = (draft: ModelDraft, found: CatalogCapabilities | null): ModelDraft => {
  const values: ModelFields = found
    ? {
        allowDisableThinking: found.allowDisableThinking,
        contextWindow: String(found.contextWindow),
        maxTokens: found.maxTokens ? String(found.maxTokens) : '',
        reasoning: found.reasoning,
        thinkingLevels: found.thinkingLevels,
        thinkingOnly: found.thinkingOnly,
        tools: draft.fields.tools,
        vision: found.vision
      }
    : EMPTY_FIELDS
  const kept = Object.fromEntries(draft.locked.map((field) => [field, draft.fields[field]]))
  const fields: ModelFields = { ...values, ...kept }
  // A limit from the catalog can be too large for a smaller context window that the user chose.
  if (!draft.locked.includes('maxTokens') && modelProblem(fields) === 'maxTokens') {
    fields.maxTokens = ''
  }
  return {
    ...draft,
    catalogName: found?.name ?? null,
    catalogStatus: found ? 'matched' : 'missing',
    fields
  }
}

/** Find the first field of a model that cannot be saved. */
export const modelProblem = (fields: ModelFields): 'contextWindow' | 'maxTokens' | null => {
  const contextWindow = Number(fields.contextWindow)
  if (
    !Number.isSafeInteger(contextWindow) ||
    contextWindow < CONTEXT_WINDOW_MIN ||
    contextWindow > CONTEXT_WINDOW_MAX
  ) {
    return 'contextWindow'
  }
  if (fields.maxTokens.trim() === '') {
    return null
  }
  const maxTokens = Number(fields.maxTokens)
  return Number.isSafeInteger(maxTokens) && maxTokens >= MAX_TOKENS_MIN && maxTokens < contextWindow
    ? null
    : 'maxTokens'
}

/** Build the saved settings of one valid model. */
export const modelSettings = (
  { edited, fields }: ModelDraft,
  saved?: AiProviderConfig | null
): Pick<AiProviderWriteInput, keyof ModelFields | 'defaultThinkingLevel'> => {
  const contextWindow = Number(fields.contextWindow)
  if (saved && !edited) {
    return {
      allowDisableThinking: saved.allowDisableThinking,
      contextWindow,
      defaultThinkingLevel: saved.defaultThinkingLevel,
      maxTokens: saved.maxTokens,
      reasoning: saved.reasoning,
      thinkingLevels: saved.thinkingLevels,
      thinkingOnly: saved.thinkingOnly,
      tools: saved.tools,
      vision: saved.vision
    }
  }
  const { reasoning, thinkingLevels } = fields
  return {
    allowDisableThinking: !reasoning || fields.allowDisableThinking,
    contextWindow,
    defaultThinkingLevel: reasoning ? 'auto' : undefined,
    maxTokens: fields.maxTokens.trim() === '' ? undefined : Number(fields.maxTokens),
    reasoning,
    thinkingLevels: reasoning && thinkingLevels.length > 0 ? thinkingLevels : undefined,
    thinkingOnly: reasoning && fields.thinkingOnly,
    tools: fields.tools,
    vision: fields.vision
  }
}
