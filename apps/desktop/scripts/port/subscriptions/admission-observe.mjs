import { desktopHost, retained, rule, turns } from './harness.mjs'
export async function observe(mutation) {
  const rows = []
  for (const failure of ['none', 'settings', 'mkdir']) {
    const h = desktopHost(mutation, {
      settingsFailure: failure === 'settings' ? new Error('settings') : undefined,
      mkdirFailure: failure === 'mkdir'
    })
    h.host.getDesktopSubscriptions()
    const p = h.captured
      .enqueueItem({
        subscription: rule(),
        item: { id: 'item', url: 'url', title: 'Title' },
        trigger: 'manual',
        creation: { origin: 'agent' }
      })
      .then(
        (value) => ({ value }),
        (error) => ({ error: error.message })
      )
    await turns()
    const before = retained(h.trace)
    h.settings.downloadPath = '/changed-while-held'
    h.hydration.resolve({ id: 'item', url: 'hydrated', title: 'Hydrated' })
    rows.push({ failure, before, result: await p, after: retained(h.trace) })
  }
  const h = desktopHost(mutation)
  h.host.getDesktopSubscriptions()
  rows.push({
    profile: await h.captured.enqueueItem({
      subscription: rule({ sourceKind: 'profile', downloadDirectory: '/profile' }),
      item: {},
      trigger: 'auto'
    }),
    trace: retained(h.trace)
  })
  return rows
}
