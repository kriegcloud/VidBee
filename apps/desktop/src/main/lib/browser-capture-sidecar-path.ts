import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { resolveBrowserCaptureSidecarScript as resolve } from './BrowserCaptureSidecar.service'
import { runKernelSync } from './legacy/KernelRuntime.entry'
export const resolveBrowserCaptureSidecarScript = (moduleDir: string): string =>
  runKernelSync(
    resolve(moduleDir, { exists: (file) => existsSync(file), join: (...parts) => join(...parts) })
  )
