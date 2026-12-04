import type { createKeyedCoalescer } from '../ipc-coalescer'

/** Callable factory only; retained independently of IPC service reloads. */
export let ipcCoalescerFactory: typeof createKeyedCoalescer | undefined
let warned = false
let preparing = false

/** First installation wins, without evaluating a later factory proposal. */
export const installIpcCoalescerFactory = (
  prepare: () => typeof createKeyedCoalescer,
  diagnostic: () => void
): typeof createKeyedCoalescer => {
  if (ipcCoalescerFactory !== undefined) {
    if (!warned) {
      warned = true
      try {
        diagnostic()
      } catch {
        /* Diagnostics cannot replace a selected factory. */
      }
    }
    return ipcCoalescerFactory
  }
  if (preparing) {
    throw new Error('Coalescer activation is already being prepared')
  }
  preparing = true
  try {
    const proposed = prepare()
    if (typeof proposed !== 'function') {
      throw new Error('Incomplete coalescer activation')
    }
    ipcCoalescerFactory = proposed
    return proposed
  } finally {
    preparing = false
  }
}
