import assert from 'node:assert/strict'
import { loader } from './continuation-harness.mjs'
export const baselineOnly = ['B/current-mounted-capability-evidence']
export function validateMounts(load, requireDownloads = false) {
  const mounted = load('apps/desktop/src/shared/Desktop.rpc.ts').DesktopRpcs
  const foundation = ['Settings', 'App', 'Window'].flatMap((group) => [
    ...load(`apps/desktop/src/shared/${group}.rpc.ts`)[`${group}Rpcs`].requests.keys()
  ])
  for (const name of foundation) {
    assert(mounted.requests.has(name), `Required foundation RPC removed: ${name}`)
  }
  if (requireDownloads) {
    const census = load('apps/desktop/src/renderer/src/transport/census/Downloads.rpc.ts')
    for (const group of Object.values(census).filter((value) => value?.requests)) {
      for (const name of group.requests.keys()) {
        assert(mounted.requests.has(name), `Required candidate Downloads mount absent: ${name}`)
      }
    }
  }
  return { foundationPreserved: true }
}
export function mountAcceptanceWitness() {
  const load = loader({}, undefined, (source, file) =>
    file === 'apps/desktop/src/shared/Desktop.rpc.ts'
      ? `import * as Census from '../renderer/src/transport/census/Downloads.rpc';\n${source.replace('SettingsRpcs.merge(AppRpcs, WindowRpcs)', 'SettingsRpcs.merge(AppRpcs, WindowRpcs, ...Object.values(Census).filter(value=>value?.requests))')}`
      : source
  )
  validateMounts(load, true)
  return true
}
