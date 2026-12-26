import { z } from 'zod'
import { agentAiSettingsSchema } from '../../compatibility/shared/agent-settings'

const base = agentAiSettingsSchema.shape

/** The optional model values that can go back to the default of the model. */
const CLEARABLE_FIELDS = [
  'contextWindow',
  'maxTokens',
  'vision',
  'tools',
  'reasoning',
  'thinkingOnly',
  'allowDisableThinking',
  'thinkingLevels',
  'defaultThinkingLevel'
] as const
export type ClearableField = (typeof CLEARABLE_FIELDS)[number]

/** The AI settings input of agents. It extends the frozen shared contract, so old calls stay valid. */
export const agentAiInputSchema = agentAiSettingsSchema.extend({
  action: z.enum([
    ...base.action.options,
    'add_model',
    'list_catalog_models',
    'get_model_capabilities',
    'list_remote_models',
    'tubealfred_status',
    'remove_tubealfred_key'
  ]),
  id: base.id.describe(
    'Id of one saved model, from providers in get_ai_settings. Models of one entry share groupId.'
  ),
  presetId: base.presetId.describe('Id of a provider preset, from action catalog.'),
  copyApiKeyFromId: base.copyApiKeyFromId.describe(
    'Id of a saved model whose key to use. Works only for an address on the same server.'
  ),
  baseUrl: base.baseUrl.describe(
    'Address of the API, only used by the preset custom. Other presets always use their own address.'
  ),
  maxTokens: z
    .number()
    .int()
    .min(256)
    .max(2_000_000)
    .optional()
    .describe('Largest answer in tokens. Must be below contextWindow.'),
  clear: z
    .array(z.enum(CLEARABLE_FIELDS))
    .max(CLEARABLE_FIELDS.length)
    .optional()
    .describe('Saved values to empty, so that the model default applies again.'),
  allModels: z
    .boolean()
    .optional()
    .describe('With delete_provider: delete the whole entry with all its models.'),
  confirm: z
    .literal(true)
    .optional()
    .describe(
      'Required for delete_provider, delete_prompt and remove_tubealfred_key, and for update_provider when presetId cliproxy deletes a saved key.'
    )
})

export type AgentAiInput = z.infer<typeof agentAiInputSchema>

/** Everything an agent can do with skills besides writing their text. */
export const agentSkillsInputSchema = z.strictObject({
  action: z.enum([
    'list',
    'install_file',
    'find_github',
    'install_github',
    'customize',
    'set_auto_run',
    'set_sidebar',
    'folder'
  ]),
  name: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe('Name of an installed skill, from action list.'),
  enabled: z.boolean().optional().describe('With set_auto_run and set_sidebar: on or off.'),
  path: z
    .string()
    .min(1)
    .max(4096)
    .optional()
    .describe(
      'With install_file: absolute path of a .md or .zip file on this computer. With install_github: one of the SKILL.md paths from find_github.'
    ),
  url: z
    .string()
    .min(1)
    .max(4096)
    .optional()
    .describe(
      'With find_github: https://github.com address of a repository, a folder in it or a SKILL.md.'
    ),
  repository: z
    .string()
    .min(1)
    .max(300)
    .optional()
    .describe('With install_github: repository from find_github.'),
  revision: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe('With install_github: revision from find_github.')
})
