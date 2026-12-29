// Verify representative deep links by matching the rendered locked card.
import { openBrowser } from './browser.mjs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { rank, summarize } from './inventory.mjs'

const [chat, account] = process.argv.slice(2)
if (!/^[1-9]\d*$/.test(chat)) throw Error('Supply a numeric chat ID and optional account alias')
const { context, page, root } = await openBrowser(account)
try {
  const source = JSON.parse(await readFile(join(root, chat + '-chat.json'), 'utf8'))
  const rows = rank(summarize(source.rows).offers.values())
  const gallery = JSON.parse(await readFile(join(root, chat + '-gallery.json'), 'utf8'))
  const inGallery = new Set(gallery.rows.map(row => row.id))
  const sample = new Set([...rows.slice(0, 3), rows.at(-1), rows.find(row => !inGallery.has(row.id))])
  for (const row of sample) {
    if (!row) continue
    const anchored = page.waitForResponse(response => {
      const url = new URL(response.url())
      return response.ok() && url.origin === 'https://onlyfans.com' &&
        url.pathname === '/api2/v2/chats/' + chat + '/messages' &&
        url.searchParams.get('firstId') === row.id
    })
    const [response] = await Promise.all([anchored, page.goto('https://onlyfans.com/my/chats/chat/' + chat + '/?firstId=' + row.id,
      { waitUntil: 'domcontentloaded' })])
    const payload = await response.json()
    if (String(payload.list[0]?.id) !== row.id) throw Error('Wrong anchor')
    await page.waitForFunction(({ cents, photos }) => {
      for (const card of document.querySelectorAll('.m-purchase-chat')) {
        const price = card.querySelector('.b-post__unknown__price, .m-price-lock')?.textContent
        const count = card.querySelector('[data-icon-name="icon-media"]')?.closest('li')?.textContent
        if (Math.round(Number(price?.replace(/[$\s]/g, '')) * 100) !== cents || Number(count) !== photos) continue
        const rect = card.getBoundingClientRect()
        if (rect.bottom <= 0 || rect.top >= innerHeight) continue
        return true
      }
      return false
    }, row, { timeout: 15000 })
    console.log('Matched locked card', row.id)
  }
} finally {
  await context.close()
}
