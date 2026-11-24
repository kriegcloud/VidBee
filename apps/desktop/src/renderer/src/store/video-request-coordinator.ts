import {
  createVideoRequestCoordinator,
  type VideoRequestCoordinator
} from './VideoRequestCoordinator.atoms'

export type VideoInfoRequestCoordinator = VideoRequestCoordinator

/** Preserve the single-video store's request API for #354 and #379. */
export const createVideoInfoRequestCoordinator = (): VideoInfoRequestCoordinator =>
  createVideoRequestCoordinator()
