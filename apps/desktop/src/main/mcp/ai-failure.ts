import { sanitizeOutput } from '@vidbee/task-queue-legacy'
import { type AiFailureCause, aiFailureCause } from '../../compatibility/shared/ai-run'
import type { AiPromptErrorCode } from '../../shared/ai-types'

const PROVIDER_CHECK =
  'Check the provider with get_ai_settings, and test it with manage_ai_settings action=test_provider.'
const ACCOUNT_CHECK =
  'The user must check the VidBee Cloud sign-in on the Account page of the Desktop settings.'

/** One next step for each cause. The window shows the same advice as a list of steps. */
const NEXT_STEP: Record<AiFailureCause, string> = {
  'cloud-service':
    'VidBee Cloud refused the request. A retry does not help; choose another model with manage_ai_settings.',
  interrupted: 'The answer stopped too early. Run it again.',
  'sign-in-required':
    'The user must sign in to VidBee Cloud in the Desktop settings, or choose an own provider with manage_ai_settings action=select_provider.',
  'credits-exhausted':
    'The account has no AI credits left. Choose an own provider with manage_ai_settings action=select_provider, or run it again after credits were added.',
  'no-provider':
    'No provider is active. Choose one with manage_ai_settings: action=select_provider or action=select_cloud_model.',
  'missing-api-key':
    'The provider has no API key. The user must add it on the Providers page of the Desktop settings.',
  'missing-model':
    'The provider has no model. Set modelId with manage_ai_settings action=update_provider.',
  'unknown-prompt':
    'The skill does not exist any more. Read the current skills with get_ai_settings, or bring the built-in ones back with manage_ai_settings action=restore_prompts.',
  'empty-transcript':
    'The skill needs a finished transcript. Poll get_transcript, then run it again.',
  auth: 'The provider refused the API key or the account. The user must replace the key on the Providers page of the Desktop settings.',
  network: `The provider was not reached. Check the network, then run it again. ${PROVIDER_CHECK}`,
  'empty-output': `The model answered without text. Run it again. ${PROVIDER_CHECK}`,
  unknown: `Read the error text, then run it again. ${PROVIDER_CHECK}`
}

/** VidBee Cloud has no API key and no address to check, so these causes need other advice. */
const CLOUD_NEXT_STEP: Partial<Record<AiFailureCause, string>> = {
  auth: `VidBee Cloud refused the request. ${ACCOUNT_CHECK}`,
  network: `VidBee Cloud was not reached. Run it again in a moment. ${ACCOUNT_CHECK}`,
  'empty-output': `VidBee Cloud answered without text. Run it again. ${ACCOUNT_CHECK}`,
  unknown: `Read the error text, then run it again. ${ACCOUNT_CHECK}`
}

/** Tell an agent why an AI run failed and what to do next, with the cause that the window shows. */
export function mcpAiFailure(failure: {
  error?: string | null
  errorCode?: AiPromptErrorCode | null
  usingCloud: boolean
}) {
  const cause = aiFailureCause(failure)
  return {
    cause,
    nextStep: (failure.usingCloud ? CLOUD_NEXT_STEP[cause] : undefined) ?? NEXT_STEP[cause]
  }
}

/** A provider can repeat a key in its error text. */
export const mcpAiError = (error: string | null): string | null => error && sanitizeOutput(error)
