import fs from 'node:fs'
import { retained, sourceLoader } from './harness.mjs'
import { kernelHost } from './kernel-harness.mjs'
export async function observe() {
  const load = sourceLoader(),
    root = 'apps/desktop/src/'
  const current = load(`${root}shared/Desktop.rpc.ts`).DesktopRpcs
  const census = load(`${root}renderer/src/transport/census/Subscription.rpc.ts`).SubscriptionRpcs
  const { host } = kernelHost(),
    h = host()
  const proposed = [
    'main/lib/DesktopSubscriptions.service.ts',
    'main/lib/DesktopSubscriptions.layer.ts',
    'main/lib/SubscriptionHosts.service.ts',
    'main/ipc/SubscriptionDelivery.layer.ts',
    'shared/subscriptions/Subscription.rpc.ts',
    'renderer/src/store/Subscription.atoms.ts',
    'renderer/src/composition/SubscriptionCapabilitiesProvider.tsx'
  ]
  return retained({
    mounted: Array.from(current.requests.keys()),
    census: Array.from(census.requests.keys()),
    subscriptionMounts: Array.from(census.requests.keys()).filter((name) =>
      current.requests.has(name)
    ),
    paths: proposed.map((path) => ({ path: root + path, exists: fs.existsSync(root + path) })),
    packageOwnerEntry: fs.existsSync(
      'packages/subscriptions-core-legacy/src/SubscriptionOwner.entry.ts'
    ),
    publicApi: Object.getOwnPropertyNames(Object.getPrototypeOf(h.api)),
    dispose: typeof h.api.dispose,
    surface: {
      rpcBridgeDeclared: fs.readFileSync(`${root}preload/index.ts`, 'utf8').includes('vidbeeRpc'),
      legacySevenChannelsRemain: fs
        .readFileSync(`${root}main/ipc/services/subscription-service.ts`, 'utf8')
        .includes("groupName = 'subscriptions'")
    }
  })
}
