import { TaskQueueAPI } from '@vidbee/task-queue-legacy'
import { hCases, hostHarness } from './desktop-downloads-characterization/continuation-h.mjs'
import { outcome } from './desktop-downloads-characterization/continuation-harness.mjs'

const rows = await hCases['H/lazy-singleton-start-retry-stop-borrowed'](undefined)
const cap = hostHarness(undefined, 'persistent', (key) =>
  key === 'downloadPath' ? ' /fixture/downloads ' : key === 'maxConcurrentDownloads' ? 0 : 2
)
cap.api.getDesktopTaskQueue()
const constructed = cap.trace.find((event) => event[0] === 'queue-construct')
const spaced = hostHarness(undefined, 'persistent')
const blank = hostHarness(undefined, 'persistent', (key) =>
  key === 'downloadPath' ? '' : key === 'maxConcurrentDownloads' ? 3 : 2
)
const profiles = hostHarness(undefined, 'persistent')
profiles.api.getDesktopTaskQueue()
profiles.api.getDesktopInstagramProfileInspector()
await profiles.api.stopDesktopInstagramProfileMappings()
const aborted = new AbortController()
aborted.abort()
const immediate = await outcome(
  hostHarness(undefined, 'persistent').api.waitForDesktopTaskQueueReady(aborted.signal)
)
const waitingHost = hostHarness(undefined, 'persistent')
const waitingSignal = new AbortController()
const pending = waitingHost.api.waitForDesktopTaskQueueReady(waitingSignal.signal)
waitingSignal.abort(new Error('waiting sentinel'))
const waiting = await outcome(pending)
const restarted = hostHarness(undefined, 'persistent')
restarted.gate.resolve()
await restarted.api.startDesktopTaskQueue()
await restarted.api.stopDesktopTaskQueue()
await restarted.api.startDesktopTaskQueue()
process.stdout.write(
  JSON.stringify({
    rows,
    cap: constructed?.[1] ?? null,
    spacedDir: spaced.api.resolveDesktopDownloadDir(),
    blankDir: blank.api.resolveDesktopDownloadDir(),
    stops: profiles.trace.filter(
      (event) => event[0] === 'instagram-stop' || event[0] === 'profile-stop'
    ),
    immediate,
    waiting,
    starts: restarted.trace.filter((event) => event[0] === 'start'),
    constructor: typeof TaskQueueAPI
  })
)
