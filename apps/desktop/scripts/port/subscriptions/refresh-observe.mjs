import { clock, invokeHarness, retained, turns } from './harness.mjs'
export async function observe(mutation) {
  const rows = []
  for (const kind of ['feed', 'profile']) {
    for (const id of [undefined, null, false, 0, '', 'sub']) {
      for (const rejection of [false, true]) {
        const h = invokeHarness(mutation, { kind })
        // Observe the injected host promise independently so a detached-feed mutant
        // is killed by acknowledgement assertions without a later process crash.
        h.pending.promise.catch(() => {})
        let settled = false
        const p = h.instance.refresh({}, id).then(
          (v) => {
            settled = true
            return ['ok', v]
          },
          (e) => {
            settled = true
            return ['error', e.message]
          }
        )
        await turns()
        const before = { settled, trace: retained(h.trace) }
        if (rejection) {
          h.pending.reject(new Error('refresh failed'))
        } else {
          h.pending.resolve()
        }
        const result = await p
        await turns()
        rows.push({
          kind,
          id: retained(id),
          rejection,
          before,
          result: retained(result),
          after: retained(h.trace)
        })
      }
    }
  }
  const h = invokeHarness(mutation)
  const result = await clock(
    () => h.instance.create({}, { url: 'fixture', enabled: false }),
    () => h.pending.resolve()
  )
  rows.push({ case: 'disabled-create', clock: result.trace, trace: retained(h.trace) })
  return rows
}
