import { createHost } from './bridge.mjs'
import { scenarios } from './samples.mjs'
import './preview.css'

const requested = new URL(location.href).searchParams.get('scenario')
const scenario = Object.hasOwn(scenarios, requested) ? requested : 'library'
document.title = `VidBeep · Preview · ${scenarios[scenario]}`

const notice = document.createElement('div')
notice.id = 'preview-notice'
notice.setAttribute('role', 'status')
let timer
function notify(channel) {
  console.info('Desktop action unavailable in the UI preview', channel)
  notice.textContent = 'This action needs the desktop app. You’re viewing sample data.'
  clearTimeout(timer)
  timer = setTimeout(() => {
    notice.textContent = ''
  }, 4000)
}

// Module scripts run in document order. Install the host before main.tsx imports the IPC facade.
Object.assign(window, createHost(scenario, notify, location.origin))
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
toggle.textContent = 'Sample'
toggle.title = `Preview with sample data · ${scenarios[scenario]}`
toggle.setAttribute('aria-label', 'Sample data and preview options')

const menu = document.createElement('nav')
menu.id = 'preview-menu'
menu.popover = 'auto'
toggle.popoverTargetElement = menu
menu.setAttribute('aria-label', 'Preview scenarios')
menu.innerHTML = `<p><strong>Sample data only</strong>
  This preview is separate from your desktop library. Clips are silent. Reload to reset sample changes.</p>`

for (const [key, label] of Object.entries(scenarios)) {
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
    if (key === 'downloading' || key === 'failed') {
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
