// Verify representative deep links by matching the rendered locked card.
import { openBrowser } from './browser.mjs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { rank, summarize, sampleLinks, anchorPosition } from './inventory.mjs'

const [chat, account] = process.argv.slice(2)
if (!/^[1-9]\d*$/.test(chat)) throw Error('Supply a numeric chat ID and optional account alias')
const { context, page, root } = await openBrowser(account)
try {
  const source = JSON.parse(await readFile(join(root, chat + '-chat.json'), 'utf8'))
  const rows = rank(summarize(source.rows).offers.values())
  const gallery = JSON.parse(await readFile(join(root, chat + '-gallery.json'), 'utf8'))
  const inGallery = new Set(gallery.rows.map(row => row.id))
  const sample = sampleLinks(rows, inGallery)
  for (const row of sample) {
    const waitForPage = (key, order) => page.waitForResponse(response => {
      const url = new URL(response.url())
      return response.ok() && url.origin === 'https://onlyfans.com' &&
        url.pathname === '/api2/v2/chats/' + chat + '/messages' &&
        url.searchParams.get('order') === order && url.searchParams.get(key) === row.id
    })
    const [older, newer] = await Promise.all([
      waitForPage('firstId', 'desc'), waitForPage('lastId', 'asc'),
      page.goto('https://onlyfans.com/my/chats/chat/' + chat + '/?firstId=' + row.id,
        { waitUntil: 'domcontentloaded' })
    ])
    const position = anchorPosition(row.id, (await older.json()).list, (await newer.json()).list)
    await page.waitForFunction(({ cents, photos, index, total }) => {
      const messages = document.querySelectorAll('.b-chat__messages-wrapper .b-chat__message')
      if (messages.length !== total) return false
      const card = messages[index].querySelector('.m-purchase-chat')
      if (!card) return false
      const price = card.querySelector('.b-post__unknown__price, .m-price-lock')?.textContent
      const count = card.querySelector('[data-icon-name="icon-media"]')?.closest('li')?.textContent
      const rect = card.getBoundingClientRect()
      return Math.round(Number(price?.replace(/[$\s]/g, '')) * 100) === cents &&
        Number(count) === photos && rect.bottom > 0 && rect.top < innerHeight && rect.width > 0
    }, { ...row, ...position }, { timeout: 15000 })
    console.log('Matched locked card', row.id)
  }
} finally {
  await context.close()
}
