import type { SubscriptionDownloadPreferences } from "@vidbee/subscriptions-core/types";

/** Existing create declaration, including explicit undefined and writable arrays.
 * Compatibility callers bypass authored RPC validation; this declaration does not restrict successful legacy runtime values.
 * @category type-level
 * @since 0.0.0
 */
export interface CreateSubscriptionOptions extends SubscriptionDownloadPreferences {
  autoDownload?: boolean | undefined;
  categories?: string[] | undefined;
  checkIntervalMs?: number | undefined;
  downloadDirectory?: string | undefined;
  enabled?: boolean | undefined;
  keywords?: string[] | undefined;
  namingTemplate?: string | undefined;
  onlyDownloadLatest?: boolean | undefined;
  tags?: string[] | undefined;
  url: string;
}

// Existing structural declarations remain owned by Desktop.model; no new runtime decoder intervenes.
export type {
  SubscriptionFeedItem,
  SubscriptionResolvedFeed,
  SubscriptionRule,
  SubscriptionUpdatePayload,
} from "../types/Desktop.model.js";
