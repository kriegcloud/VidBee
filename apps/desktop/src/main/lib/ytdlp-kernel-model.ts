import path from 'node:path'
import * as Model from './KernelRelease.model'
import { runKernelSync } from './legacy/KernelRuntime.entry'
export const getYtDlpReleaseAssetName = (platform: string): string =>
  runKernelSync(Model.getYtDlpReleaseAssetName(platform))
export const compareYtDlpVersions = (left: string, right: string): number =>
  Model.compareYtDlpVersions(left, right)
export const getRetryDelayMs = (failureCount: number): number => Model.getRetryDelayMs(failureCount)
export const resolveKernelRelativePath = (root: string, relative: string): string =>
  runKernelSync(Model.resolveKernelRelativePath(root, relative, path))
