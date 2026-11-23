import path from 'node:path'
import { runKernelSync } from './legacy/KernelRuntime.entry'
import * as Model from './ytdlp-kernel-model'
export const getYtDlpReleaseAssetName = (platform: string): string =>
  runKernelSync(Model.getYtDlpReleaseAssetName(platform))
export const compareYtDlpVersions = (left: string, right: string): number =>
  Model.compareYtDlpVersions(left, right)
export const getRetryDelayMs = (failureCount: number): number => Model.getRetryDelayMs(failureCount)
export const resolveKernelRelativePath = (root: string, relative: string): string =>
  runKernelSync(Model.resolveKernelRelativePath(root, relative, path))
