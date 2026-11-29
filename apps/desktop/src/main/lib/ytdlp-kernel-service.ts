export type {
  KernelCommandOptions,
  KernelCommandResult,
  KernelCommandRunner,
  KernelPersistentState,
  YtDlpKernelServiceOptions
} from './legacy/Kernel.entry'

import { YtDlpKernelService as legacyYtDlpKernelService } from './legacy/Kernel.entry'
export const YtDlpKernelService = legacyYtDlpKernelService
export type YtDlpKernelService = InstanceType<typeof YtDlpKernelService>
