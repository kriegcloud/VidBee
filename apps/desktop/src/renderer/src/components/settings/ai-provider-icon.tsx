import {
  AiProviderIcon as UiAiProviderIcon,
  aiModelIconComponent as uiAiModelIconComponent,
  aiProviderIconComponent as uiAiProviderIconComponent,
} from "@vidbee/ui/components/ai-provider-icon";

/**
 * Provider icon for desktop settings surfaces.
 *
 * **Example** (Re-export the UI icon)
 *
 * ```ts
 * import { AiProviderIcon } from "./ai-provider-icon.js";
 * void AiProviderIcon;
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export const AiProviderIcon = UiAiProviderIcon;

/**
 * Resolve a model-specific icon component for settings lists.
 *
 * **Example** (Bind the UI resolver)
 *
 * ```ts
 * import { aiModelIconComponent } from "./ai-provider-icon.js";
 * void aiModelIconComponent;
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const aiModelIconComponent = uiAiModelIconComponent;

/**
 * Resolve a provider-specific icon component for settings lists.
 *
 * **Example** (Bind the UI resolver)
 *
 * ```ts
 * import { aiProviderIconComponent } from "./ai-provider-icon.js";
 * void aiProviderIconComponent;
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const aiProviderIconComponent = uiAiProviderIconComponent;
