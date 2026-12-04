import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import type { DownloadStatus } from "../../../shared/types/Desktop.model.js";
import type { makeCapabilityFacade } from "../runtime/RendererCapabilities.entry.js";

type VisibleCapabilities = ReturnType<typeof makeCapabilityFacade>;

interface SubscriptionCapabilities {
  readonly clipboard: () => Pick<Clipboard, "writeText"> | undefined;
  readonly historyStatus: (id: string) => Promise<DownloadStatus | null>;
  readonly openExternal: VisibleCapabilities["fs"]["openExternal"];
  readonly selectDirectory: VisibleCapabilities["fs"]["selectDirectory"];
}

const SubscriptionCapabilitiesContext = createContext<SubscriptionCapabilities | undefined>(undefined);

/** Give both subscription dialog entry points the same visible document capabilities.
 *
 * **Example** (Use the visible document's capability adapter)
 *
 * ```tsx
 * import { SubscriptionCapabilitiesProvider } from "./SubscriptionCapabilitiesProvider.js"
 * export const Provider = SubscriptionCapabilitiesProvider
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export function SubscriptionCapabilitiesProvider({
  capabilities,
  children,
}: {
  capabilities: SubscriptionCapabilities;
  children: ReactNode;
}) {
  return (
    <SubscriptionCapabilitiesContext.Provider value={capabilities}>{children}</SubscriptionCapabilitiesContext.Provider>
  );
}

/** Read the selected capabilities from the visible application shell.
 *
 * **Example** (Use the visible document's capability adapter)
 *
 * ```tsx
 * import { useSubscriptionCapabilities } from "./SubscriptionCapabilitiesProvider.js"
 * export const useSelected = useSubscriptionCapabilities
 * ```
 *
 * @category hooks
 * @since 0.0.0
 */
export function useSubscriptionCapabilities() {
  const capabilities = useContext(SubscriptionCapabilitiesContext);
  if (capabilities === undefined) {
    throw new Error("Subscription capabilities are not bound");
  }
  return capabilities;
}

/** Project the visible filesystem and history owners alongside the browser clipboard.
 *
 * **Example** (Use the visible document's capability adapter)
 *
 * ```tsx
 * import { selectSubscriptionCapabilities } from "./SubscriptionCapabilitiesProvider.js"
 * export const select = selectSubscriptionCapabilities
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export function selectSubscriptionCapabilities({
  files,
  getHistoryById,
}: {
  readonly files: VisibleCapabilities["fs"];
  readonly getHistoryById: VisibleCapabilities["history"]["getHistoryById"];
}): SubscriptionCapabilities {
  return {
    selectDirectory: files.selectDirectory,
    openExternal: files.openExternal,
    historyStatus: (id) => getHistoryById(id).then((row) => row?.status ?? null),
    clipboard: () => navigator.clipboard,
  };
}
