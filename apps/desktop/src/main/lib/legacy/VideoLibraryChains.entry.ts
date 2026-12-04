import { makeVideoChainRegistry } from '../VideoLibraryChains.program'

/**
 * Retains the historical Promise continuation/catch/finally boundaries around
 * supplied library actions. The application supplies actions from its warmed
 * runtime; this boundary allocates neither a runtime nor a second application
 * owner. The strict registry owns admission and identity-guarded retirement.
 */
export const makeLegacyVideoChains = (warn: (downloadId: string, error: unknown) => void) => {
  const pending = makeVideoChainRegistry<Promise<void>>()
  return (downloadId: string, action: () => Promise<void>): Promise<void> => {
    const work = (pending.get(downloadId) ?? Promise.resolve())
      .then(action)
      .catch((error: unknown) => warn(downloadId, error))
      .finally(() => pending.retire(downloadId, work))
    pending.set(downloadId, work)
    return work
  }
}
