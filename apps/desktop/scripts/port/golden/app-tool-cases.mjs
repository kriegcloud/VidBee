import { FIXTURE_IDS as ids } from './build-fixture.mjs'

// Reads of the account, the event log, download groups, pictures and the composer of a conversation.
export const APP_READ_TOOLS = [
  'get_account',
  'get_ai_credits',
  'list_ai_credit_history',
  'get_invitations',
  'get_desktop_events',
  'list_download_groups',
  'get_download_picture',
  'get_subtitled_video_export',
  'get_agent_options',
  'get_onlyfans_files'
]

/** The fixture is signed out and offline, so account calls record the refusal an agent gets. */
export async function runAppToolCases(call) {
  const unknown = 'golden-unknown'
  const thread = { threadId: ids.thread }
  await call('signed-out', 'get_account')
  await call('signed-out', 'get_ai_credits')
  await call('signed-out', 'list_ai_credit_history')
  await call('signed-out', 'get_invitations')
  await call('signed-out', 'cancel_ai_credit_reservation', { requestId: unknown, confirm: true })
  await call('unconfirmed', 'cancel_ai_credit_reservation', { requestId: unknown })

  // Nothing changes credits here, so the page stays empty whatever the start of the app recorded.
  const kinds = ['creditsChanged']
  const events = await call('quiet-kind', 'get_desktop_events', { kinds })
  if (typeof events?.next !== 'string') {
    throw new Error('get_desktop_events did not return a cursor')
  }
  await call('following', 'get_desktop_events', { kinds, after: events.next })
  await call('unknown-cursor', 'get_desktop_events', { after: unknown })
  await call('invalid-kind', 'get_desktop_events', { kinds: ['unknown'] })

  await call('default', 'list_download_groups')
  await call('missing', 'list_download_groups', { groupId: unknown })
  await call('missing', 'get_download_picture', { downloadId: unknown })
  await call('idle', 'get_subtitled_video_export')

  await call('offline', 'get_agent_options')
  await call('relative-path', 'attach_agent_images', { ...thread, paths: ['image.png'] })
  await call('missing-reply', 'dislike_agent_reply', { ...thread, messageId: unknown })
  await call('missing-file', 'save_agent_file', { ...thread, fileId: unknown })
  await call('list', 'manage_ai_skills', { action: 'list' })
  await call('unknown', 'manage_ai_skills', { action: 'unknown' })

  // The fixture has a map of one creator. Nothing may be queued here: later cases count the tasks.
  const url = 'https://onlyfans.com/synthetic_creator'
  const unmapped = 'https://onlyfans.com/synthetic_unmapped'
  await call('mapped', 'get_onlyfans_files', { url })
  await call('not-mapped', 'get_onlyfans_files', { url: unmapped })
  await call('missing-request', 'get_onlyfans_files', { url, requestId: unknown })
  await call('other-site', 'get_onlyfans_files', { url: 'https://example.com/creator' })
  await call('nothing-missing', 'manage_onlyfans_files', { url, action: 'restore', all: true })
  await call('not-mapped', 'manage_onlyfans_files', {
    url: unmapped,
    action: 'download',
    all: true
  })
  await call('nothing-chosen', 'manage_onlyfans_files', { url, action: 'download' })
}
