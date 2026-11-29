import { existsSync } from 'node:fs'
import path from 'node:path'
import * as Resources from './BundledResources.service'

const host: Resources.BundledResourcesHost = {
  cwd: () => process.cwd(),
  resourcesPath: () => process.resourcesPath,
  join: (...parts) => path.join(...parts),
  exists: (file) => existsSync(file)
}
export const resolveBundledResourcesPath = (required: string[]): string =>
  Resources.resolveBundledResourcesPath(required, host)
export const isVendoredYtDlpBuild = (
  resourcesPath = resolveBundledResourcesPath(['.ytdlp-vendored'])
): boolean => Resources.isVendoredYtDlpBuild(resourcesPath, host)
