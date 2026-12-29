import { openBrowser } from './browser.mjs'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { csv, report, observeRow } from './inventory.mjs'

const origin = 'https://onlyfans.com'
const [chat, account] = process.argv.slice(2).filter(arg => arg !== '--resume')
const resume = process.argv.includes('--resume')
if (!/^[1-9]\d*$/.test(chat)) throw Error('Supply a numeric chat ID and optional account alias')
const base = origin + '/my/chats/chat/' + chat

function advance(gallery) {
  const panes = Array.from(document.querySelectorAll('main,section,div')).filter(el => {
    const box = el.getBoundingClientRect()
    return box.width > 300 && box.height > 200 && box.right > innerWidth * .65 &&
      box.top < innerHeight && box.bottom > 0 && el.scrollHeight > el.clientHeight &&
      /auto|scroll/.test(getComputedStyle(el).overflowY)
  })
  const pane = panes.sort((a,b) => b.getBoundingClientRect().left - a.getBoundingClientRect().left)[0]
    ?? document.scrollingElement
  const before = pane.scrollTop
  const step = (gallery ? 1 : -1) * pane.scrollHeight
  pane.scrollTop += step
  if (before === pane.scrollTop) pane.scrollTop -= Math.sign(step) * pane.clientHeight / 2
}

async function collect(page, gallery, path) {
  const route = gallery ? 'media' : 'messages'
  const url = base + (gallery ? '/gallery' : '')
  const previous = resume && !gallery ? JSON.parse(await readFile(path, 'utf8')) : { pages: 0, rows: [] }
  if (previous.ended) return previous
  const rows = new Map(previous.rows.map(row => [row.id, row]))
  let pages = previous.pages, ended = false, failure, last = Date.now()
  let anchor
  const navigate = async () => {
    anchor = gallery ? undefined : Array.from(rows.keys()).at(-1)
    await page.goto(anchor ? base + '/?firstId=' + anchor : url, { waitUntil: 'domcontentloaded' })
    last = Date.now()
  }
  let queue = Promise.resolve()
  const observe = response => {
    const u = new URL(response.url())
    if (u.origin !== origin || u.pathname.replace(/\/$/, '') !== '/api2/v2/chats/' + chat + '/' + route ||
        response.request().method() !== 'GET' || u.searchParams.get('order') === 'asc') return
    queue = queue.then(async () => {
      if (failure) return
      if (!response.ok()) throw Error('HTTP ' + response.status())
      const data = await response.json()
      if (!Array.isArray(data.list)) throw Error('Unexpected list format')
      if (anchor && !data.list.some(m => String(m.id) === anchor)) return
      anchor = undefined
      const before = rows.size
      for (const m of data.list) {
        if (!/^\d+$/.test(m.id)) throw Error('Missing ID')
        const id = String(m.id)
        observeRow(rows, {
          id, date: m.createdAt, cents: Math.round(Number(m.price || 0) * 100),
          opened: m.isOpened, view: m.canViewMedia, purchase: m.canPurchase,
          count: m.mediaCount, messageId: m.messageId, type: m.type,
          media: m.media?.map(x => ({ type: x.type, view: x.canView, id: x.id })),
          previews: m.previews?.map(x => x.id ?? x)
        })
      }
      pages++
      if (rows.size > before) last = Date.now()
      ended = data.hasMore === false
      await writeFile(path + '.tmp', JSON.stringify({ pages, ended, rows: Array.from(rows.values()) }), { mode: 0o600 })
      await rename(path + '.tmp', path)
      console.log(route, pages, rows.size, ended)
    }).catch(e => { failure = e.message })
  }
  page.on('response', observe)
  try {
    await navigate()
    let boundary = rows.size + 180
    for (let i = 0; !ended && !failure && Date.now() - last < 45000 && i < 10000; i++) {
      await page.waitForTimeout(650)
      await queue
      if (new URL(page.url()).pathname.replace(/\/$/, '') !== new URL(url).pathname) throw Error('Check sign-in and route')
      if (!gallery && !ended && !failure && rows.size >= boundary) {
        boundary = rows.size + 180
        await navigate()
        continue
      }
      if (!anchor && !ended && !failure) await page.evaluate(advance, gallery)
    }
  } finally {
    page.off('response', observe)
    await queue
  }
  return { pages, ended, failure, rows: Array.from(rows.values()) }
}

const { context, page, root } = await openBrowser(account)
try {
  const scans = []
  for (const gallery of [false, true]) {
    const result = await collect(page, gallery, join(root, chat + (gallery ? '-gallery' : '-chat') + '.json'))
    if (result.pages === 0) throw Error('No ' + (gallery ? 'gallery' : 'chat') + ' pages received')
    scans.push(result)
    if (result.failure) throw Error(result.failure)
  }
  const path = join(root, chat + '-ranked.md')
  await writeFile(path, report(scans[0], scans[1], base), { mode: 0o600 })
  await writeFile(join(root, chat + '-ranked.csv'), csv(scans[0], base), { mode: 0o600 })
  console.log(path)
} finally {
  await context.close()
}
