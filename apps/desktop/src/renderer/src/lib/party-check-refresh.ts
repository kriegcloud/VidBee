import { partyClient } from '../runtime/PartyClient.entry'
import { profileMapQueue } from './batch-profile-mapping'

let watching = false

const partyCheckRuns = () => {
  const state = profileMapQueue.snapshot()
  return (
    state?.scope.startsWith('party:') === true &&
    (state.phase === 'loading' || state.phase === 'mapping' || state.phase === 'downloading')
  )
}

/**
 * Read the saved maps again when a check of a party's accounts ends, also after its page was left.
 * Only the next scan can tell whether the accounts are complete.
 */
export function refreshAfterPostChecks() {
  if (watching) {
    return
  }
  watching = true
  let active = partyCheckRuns()
  profileMapQueue.subscribe(() => {
    const running = partyCheckRuns()
    if (active && !running) {
      // The library reports its own failures through its status.
      partyClient()
        .then((api) => api['Parties.Refresh']({}))
        .catch(() => undefined)
    }
    active = running
  })
}
