import { clearVoiceChannel } from '@shared/ClearVoice.model'
import { isVideoWindowHash, videoWindowHash } from '@shared/VideoWindow.model'
import { createHost } from './bridge.mjs'
import { directory, makeSamples, scenarios } from './samples.mjs'
import './preview.css'

const requested = new URL(location.href).searchParams.get('scenario')
const options = document.querySelector('meta[name="vidbeep-live"]')
  ? { live: 'Live library (read-only)', ...scenarios }
  : scenarios
const scenario = Object.hasOwn(options, requested) ? requested : 'library'
const live = scenario === 'live'
document.title = `VidBeep · Preview · ${options[scenario]}`

const notice = document.createElement('div')
notice.id = 'preview-notice'
notice.setAttribute('role', 'status')
let timer
function notify(channel) {
  console.info('Desktop action unavailable in the UI preview', channel)
  notice.textContent = live
    ? 'Live preview is read-only. Use the desktop app for this action.'
    : 'This action needs the desktop app. You’re viewing sample data.'
  clearTimeout(timer)
  timer = setTimeout(() => {
    notice.textContent = ''
  }, 4000)
}

// The video window is a document of its own. The app reads its address once, at the start.
if (scenario === 'player' && !isVideoWindowHash(location.hash)) {
  const play = makeSamples(scenario, location.origin).downloads[0].filePath
  const source = { _tag: 'Folder', path: directory, recursive: false }
  history.replaceState(null, '', `#${videoWindowHash({ source, play })}`)
}

// Module scripts run in document order. Install the host before main.tsx imports the IPC facade.
async function readLive(tag, args) {
  const response = await fetch('/__vidbeep_live/read', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tag, args })
  })
  if (!response.ok) {
    if (response.status === 503 && (tag === 'history' || tag === 'Parties.Status')) {
      clearTimeout(timer)
      notice.textContent =
        'Live library unavailable. Check VidBeep Desktop and its MCP connection, then reload.'
    }
    throw new Error('Live read unavailable')
  }
  return response.json()
}
if (live) {
  document.documentElement.dataset.livePreview = 'true'
}
Object.assign(window, createHost(scenario, notify, location.origin, live ? readLive : undefined))

// Clear voice asks with a message, because a port cannot go through the preload. No model runs
// here: the download is pretended once, and every piece of sound comes back as it is.
let fetched = 0
window.addEventListener('message', ({ data, ports: [port], source }) => {
  if (source !== window || data !== clearVoiceChannel) {
    return
  }
  const total = 10_000_000
  const step = () => {
    if (fetched < total) {
      port.postMessage({ _tag: 'Fetching', received: fetched, total })
      fetched += total / 20
      setTimeout(step, 150)
      return
    }
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = ({ data: { at, samples } }) => port1.postMessage({ at, doubt: 0, samples })
    port.postMessage({ _tag: 'Connected' }, [port2])
  }
  step()
})

function keepLinksLocal(event) {
  const link = event.target.closest?.('a[href]')
  if (link && link.origin !== location.origin) {
    event.preventDefault()
    notify('external link')
  }
}
document.addEventListener('click', keepLinksLocal, true)
document.addEventListener('auxclick', keepLinksLocal, true)

const toggle = document.createElement('button')
toggle.id = 'preview-samples'
toggle.type = 'button'
toggle.textContent = live ? 'Live' : 'Sample'
toggle.title = live
  ? 'Live library · Read-only · Reload to refresh'
  : `Preview with sample data · ${scenarios[scenario]}`
toggle.setAttribute(
  'aria-label',
  live ? 'Live library, read-only. Preview options' : 'Sample data and preview options'
)

const menu = document.createElement('nav')
menu.id = 'preview-menu'
menu.popover = 'auto'
toggle.popoverTargetElement = menu
menu.setAttribute('aria-label', 'Preview scenarios')
menu.innerHTML = live
  ? '<p><strong>Live · Read-only</strong>Reload to refresh your library. Edits cannot be saved. Annotations may include private media.</p>'
  : `<p><strong>Sample data only</strong>
  This preview is separate from your desktop library. Clips are silent. Reload to reset sample changes.</p>`

for (const [key, label] of Object.entries(options)) {
  const link = document.createElement('a')
  link.textContent = label
  if (key === scenario) {
    link.setAttribute('aria-current', 'true')
  }
  // The app owns the hash. Download scenarios are visible on Home. Leave detail pages
  // when changing data sets so a bookmarked item cannot vanish under the user.
  const update = () => {
    const url = new URL(location.href)
    url.searchParams.set('scenario', key)
    if (
      key === 'live' ||
      live ||
      key === 'downloading' ||
      key === 'failed' ||
      isVideoWindowHash(url.hash)
    ) {
      url.hash = '/'
    } else if (url.hash.startsWith('#/parties/')) {
      url.hash = '/parties'
    } else if (url.hash.startsWith('#/downloads/')) {
      url.hash = '/'
    }
    link.href = url.href
  }
  update()
  menu.addEventListener('beforetoggle', update)
  menu.append(link)
}
document.body.prepend(toggle, menu, notice)
