/**
 * One stale-request counter for a video-info dialog. A newer begin or invalidate retires the previous id.
 *
 * **Example** (Retire the first request)
 *
 * ```ts
 * import { createVideoRequestCoordinator } from "./VideoRequestCoordinator.atoms.js"
 * export const requests = createVideoRequestCoordinator();
 * export const first = requests.beginRequest();
 * requests.beginRequest();
 * requests.isCurrentRequest(first) // => false
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const createVideoRequestCoordinator = () => {
  let currentRequestId = 0;
  return {
    beginRequest: (): number => {
      currentRequestId += 1;
      return currentRequestId;
    },
    invalidate: (): void => {
      currentRequestId += 1;
    },
    isCurrentRequest: (requestId: number): boolean => requestId === currentRequestId,
  };
};

/**
 * The counter a metadata session and the unbound video store share.
 *
 * @category models
 * @since 0.0.0
 */
export type VideoRequestCoordinator = ReturnType<typeof createVideoRequestCoordinator>;
