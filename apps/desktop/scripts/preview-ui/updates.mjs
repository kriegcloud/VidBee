// Commit a cursor only after the renderer has received the matching snapshot.
export function liveUpdates(read, refresh, apply) {
  let cursor
  let recovering = true
  let initial = true
  let previousQueue
  let running
  async function update(force) {
    try {
      const changes = await read('changes', { after: cursor })
      const full = force || recovering || changes.gap
      const history =
        full || changes.kinds.some((kind) => kind === 'taskChanged' || kind === 'taskRemoved')
      const subscriptions = full || changes.kinds.includes('subscriptionsChanged')
      const tags = ['active']
      if (history) {
        tags.push('history')
      }
      if (subscriptions) {
        tags.push('subscriptions', 'entries')
      }
      const queue = JSON.stringify(await refresh(tags, initial))
      if (history || subscriptions || previousQueue !== queue) {
        await apply({ history, subscriptions, active: previousQueue !== queue || full })
      }
      previousQueue = queue
      cursor = changes.next
      recovering = false
      return changes
    } catch (error) {
      recovering = true
      throw error
    } finally {
      initial = false
    }
  }
  return (force = false) => {
    running ??= update(force).finally(() => {
      running = undefined
    })
    return running
  }
}

export function controls(menu, toggle, read, refresh) {
  const panel = document.createElement('section')
  panel.innerHTML = `
    <output aria-live="polite">Connecting…</output>
    <button type="button" disabled>Refresh now</button>
    <label><input type="checkbox"> Hide private content</label>
    <details><summary>Recent chats and transcripts</summary></details>`
  menu.append(panel)
  const status = panel.querySelector('output')
  const button = panel.querySelector('button')
  const privacy = panel.querySelector('input')
  const activity = panel.querySelector('details')
  const mask = (hide) => {
    privacy.checked = hide
    document.documentElement.toggleAttribute('data-private-preview', hide)
    if (hide) {
      activity.open = false
    }
    activity.hidden = hide
    sessionStorage.setItem('vidbeep-mask', hide ? 'on' : 'off')
  }
  mask(sessionStorage.getItem('vidbeep-mask') === 'on')
  privacy.onchange = () => mask(privacy.checked)

  let request = 0
  async function summaries() {
    const id = ++request
    const rows = document.createElement('div')
    activity.querySelector('div')?.remove()
    activity.append(rows)
    rows.textContent = 'Loading…'
    try {
      const groups = await Promise.all(
        ['conversations', 'transcripts'].map((tag) => read(tag, { offset: 0 }))
      )
      if (id !== request) {
        return
      }
      rows.replaceChildren()
      for (const [index, group] of groups.entries()) {
        const label = document.createElement('strong')
        label.textContent = index === 0 ? 'Chats' : 'Transcripts'
        rows.append(label)
        if (!group.items.length) {
          rows.append('None')
        }
        for (const item of group.items.slice(0, 10)) {
          const line = document.createElement('p')
          line.textContent = [item.title || 'Untitled', item.status].filter(Boolean).join(' · ')
          rows.append(line)
        }
      }
    } catch {
      rows.textContent = 'Activity unavailable'
    }
  }
  activity.ontoggle = () => {
    if (activity.open) {
      void summaries()
    } else {
      activity.querySelector('div')?.remove()
    }
  }
  // Capture the cursor before the renderer starts its initial page reads.
  const first = read('changes', {}).catch(() => null)
  let bootstrap = true
  async function poll(tag, args) {
    if (bootstrap) {
      bootstrap = false
      const start = await first
      if (!start) {
        throw new Error('Desktop unavailable')
      }
      return start
    }
    return read(tag, args)
  }
  let timer
  let failures = 0
  let last = ''
  let update
  async function tick(force = false) {
    clearTimeout(timer)
    if (!update || document.hidden || button.disabled) {
      return
    }
    button.disabled = true
    let delay = 5000
    try {
      const changes = await update(force)
      if (
        activity.open &&
        (force ||
          failures ||
          changes.gap ||
          changes.kinds.some((kind) => kind === 'agentChanged' || kind === 'transcriptChanged'))
      ) {
        void summaries()
      }
      failures = 0
      last = new Date().toLocaleTimeString()
      toggle.dataset.connection = 'online'
      status.textContent = `Connected · Checked ${last}`
      if (changes.more) {
        delay = 250
      }
    } catch {
      delay = Math.min(30_000, 2000 * 2 ** failures++)
      toggle.dataset.connection = 'offline'
      status.textContent = `Offline · Retrying in ${delay / 1000}s${last ? ` · Last sync ${last}` : ''}`
    } finally {
      toggle.title = `Read-only Live library · ${status.textContent}`
      toggle.setAttribute('aria-label', `${toggle.title}. Preview options`)
      button.disabled = false
      if (!document.hidden) {
        timer = setTimeout(tick, delay)
      }
    }
  }
  button.onclick = () => void tick(true)
  document.addEventListener('visibilitychange', () => void tick())
  window.addEventListener('online', () => void tick(true))
  window.addEventListener('vidbeep:preview-ready', (event) => {
    update = liveUpdates(poll, refresh, event.detail)
    button.disabled = false
    void tick()
  })
}
