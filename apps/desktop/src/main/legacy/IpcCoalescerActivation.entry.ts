import { createKeyedCoalescer } from '../lib/legacy/IpcCoalescer.entry'
import { installIpcCoalescerFactory } from '../lib/legacy/IpcCoalescerActivationRegistry'

// Pure early installation: no application, queue, settings, database or logger imports.
installIpcCoalescerFactory(
  () => createKeyedCoalescer,
  () => {}
)
