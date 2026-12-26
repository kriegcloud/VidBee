import { createRequire } from 'node:module'
// Portable paths decide where the lock lives, so they come first.
import './portable'
import { app } from 'electron'

// The same calls as in index.ts: the lock belongs to the pinned profile folder.
app.setPath('userData', app.getPath('userData'))
app.setName('VidBeep')

// A second launch only hands its arguments to the running app, so it must not
// load the whole app first. index.ts asks again and gets the same answer.
if (process.env.VIDBEE_ALLOW_MULTIPLE_INSTANCES === '1' || app.requestSingleInstanceLock()) {
  // Load in the same turn: `second-instance` listeners and privileged schemes cannot wait.
  createRequire(import.meta.url)('./main.js')
} else {
  app.exit(0)
}
