// Draws the real image editor in the Sample preview and compares its pixels with the theme.
// The expected colors come from the page's own tokens, so there are no baseline pictures that
// change with fonts or machines. Needs Google Chrome, which the CI image includes.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { afterAll, assert, beforeAll, describe, it, onTestFailed } from '@effect/vitest'
import { chromium } from 'playwright-core'
import { pinnedNode } from '../../../../scripts/cli/characterization/pinned-node.mjs'

const READABLE = 4.5
// Icons, and the white label on the lighter red that the dark theme uses for Discard.
const VISIBLE = 3
const cache = join(import.meta.dirname, '../../../../.cache/preview-ui')
// The samples hold no still image. This one takes the place of the first clip, in the browser only.
const picture = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">
  <rect width="640" height="360" fill="#c04070"/></svg>`

let server
let browser
let reader
const pages = {}
const updateLoops = new Set()

async function startPreview() {
  const { PORTLESS_URL: _portlessUrl, ...env } = process.env
  server = spawn(pinnedNode(), [join(import.meta.dirname, 'server.mjs')], {
    env: { ...env, NODE_ENV: 'development' },
    stdio: ['ignore', 'pipe', 'inherit']
  })
  // Keep reading afterwards: a full pipe would stop the server.
  return new Promise((resolve, reject) => {
    server.once('exit', () => reject(new Error('The preview stopped before it was ready.')))
    createInterface({ input: server.stdout }).on('line', (line) => {
      if (line.trim().startsWith('http://127.0.0.1:')) {
        resolve(line.trim())
      }
    })
  })
}

async function openEditor(address, colorScheme) {
  const context = await browser.newContext({
    colorScheme,
    reducedMotion: 'reduce',
    viewport: { width: 1000, height: 720 }
  })
  const page = await context.newPage()
  pages[colorScheme] = page
  page.on('console', (message) => {
    if (message.text().includes('Maximum update depth')) {
      updateLoops.add(colorScheme)
    }
  })
  page.setDefaultTimeout(10_000)
  await page.route(
    (url) => url.protocol.startsWith('http') && url.origin !== new URL(address).origin,
    (route) => route.abort()
  )
  await page.route('**/Preview/Downloads/*.webm', (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: picture })
  )
  // Vite prepares the modules on the first visit and may reload the page meanwhile.
  await page.goto(`${address}?scenario=library#/downloads/sample-0/image`, { timeout: 120_000 })
  await page.getByRole('button', { name: 'Edit Image' }).click({ timeout: 60_000 })
  await page.locator('.FIE_tab').first().waitFor({ timeout: 60_000 })
}

/** The pixels on screen inside an element, as rows of [red, green, blue]. */
async function pixels(page, locator) {
  const box = await locator.boundingBox()
  const x = Math.ceil(box.x)
  const y = Math.ceil(box.y)
  const clip = {
    x,
    y,
    width: Math.floor(box.x + box.width) - x,
    height: Math.floor(box.y + box.height) - y
  }
  const png = await page.screenshot({ animations: 'disabled', clip })
  return reader.evaluate(async (data) => {
    const image = new Image()
    image.src = `data:image/png;base64,${data}`
    await image.decode()
    const { width, height } = image
    const canvas = new OffscreenCanvas(width, height).getContext('2d')
    canvas.drawImage(image, 0, 0)
    const bytes = canvas.getImageData(0, 0, width, height).data
    return Array.from({ length: height }, (_row, row) =>
      Array.from({ length: width }, (_column, column) => {
        const start = (row * width + column) * 4
        return [...bytes.slice(start, start + 3)]
      })
    )
  }, png.toString('base64'))
}

/** The color that theme colors give on this page when they are painted over each other. */
const paint = (page, ...layers) =>
  page.evaluate((colors) => {
    const canvas = new OffscreenCanvas(1, 1).getContext('2d')
    const probe = document.body.appendChild(document.createElement('i'))
    for (const color of colors) {
      probe.style.color = color
      canvas.fillStyle = getComputedStyle(probe).color
      canvas.fillRect(0, 0, 1, 1)
    }
    probe.remove()
    return [...canvas.getImageData(0, 0, 1, 1).data.slice(0, 3)]
  }, layers)

const luminance = (color) => {
  const [red, green, blue] = color.map((value) => {
    const part = value / 255
    return part <= 0.040_45 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}
const contrast = (one, other) => {
  const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b)
  return (light + 0.05) / (dark + 0.05)
}
const distance = (one, other) => Math.max(...one.map((value, i) => Math.abs(value - other[i])))

/** The most common color of an element, and the strongest contrast that anything on it has. */
async function look(page, locator) {
  const all = (await pixels(page, locator)).flat()
  const counts = new Map()
  for (const color of all) {
    const key = color.join()
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const [[common]] = [...counts].sort((a, b) => b[1] - a[1])
  const background = common.split(',').map(Number)
  return { background, contrast: Math.max(...all.map((color) => contrast(background, color))) }
}

function assertColor(actual, expected, name) {
  assert.isAtMost(distance(actual, expected), 2, `${name}: rgb(${actual}), theme rgb(${expected})`)
}

async function assertLook(page, locator, name, layers, least = READABLE) {
  await locator.waitFor()
  const seen = await look(page, locator)
  assertColor(seen.background, await paint(page, ...layers), name)
  assert.isAtLeast(seen.contrast, least, `${name} is hard to see on rgb(${seen.background})`)
}

async function openTab(page, name) {
  await page.locator('.FIE_tab', { hasText: name }).click()
  await page.locator('.FIE_tab[aria-selected="true"]', { hasText: name }).waitFor()
  // Keep hover styles out of the pictures.
  await page.mouse.move(500, 300)
}

const card = 'var(--card)'
const primaryTint = 'color-mix(in oklab, var(--primary) 18%, transparent)'

beforeAll(async () => {
  const address = await startPreview()
  browser = await chromium.launch(
    existsSync('/usr/bin/chromium')
      ? { executablePath: '/usr/bin/chromium' }
      : { channel: 'chrome' }
  )
  reader = await browser.newPage()
  await Promise.all(['light', 'dark'].map((theme) => openEditor(address, theme)))
}, 180_000)

afterAll(async () => {
  await browser?.close()
  if (server && server.exitCode === null) {
    const exited = once(server, 'exit')
    server.kill()
    await exited
  }
})

describe.each(['light', 'dark'])('image editor in the %s theme', (theme) => {
  const themed = (name, run) =>
    it(name, async () => {
      const page = pages[theme]
      onTestFailed(() => page.screenshot({ path: join(cache, `theme-${theme}-failed.png`) }))
      await run(page)
      assert.isFalse(updateLoops.has(theme), 'Image detail triggered a React update loop')
    })

  themed('follows the color scheme of the system', async (page) => {
    const background = luminance(await paint(page, 'var(--background)'))
    const text = luminance(await paint(page, 'var(--foreground)'))
    assert.equal(background > text, theme === 'light')
  })

  themed('draws the width and height fields', async (page) => {
    await openTab(page, 'Resize')
    for (const name of ['width', 'height']) {
      const field = page.locator(`.FIE_resize-${name}-option`)
      await assertLook(page, field.locator('input'), name, ['var(--background)'])
      await assertLook(page, field.locator('.SfxInput-Icon'), `${name} unit`, ['var(--background)'])
      const border = await field.evaluate((node) => getComputedStyle(node).borderTopColor)
      assertColor(await paint(page, border), await paint(page, 'var(--input)'), `${name} border`)

      await field.locator('input').focus()
      const focused = await look(page, field.locator('input'))
      assert.isAtLeast(focused.contrast, READABLE, `${name} with focus`)
      assert.equal(luminance(focused.background) > 0.5, theme === 'light', `${name} with focus`)
      await field.locator('input').blur()
    }
  })

  themed('fades both ends of the filter strip into the panel', async (page) => {
    await openTab(page, 'Filters')
    // The strip shows its previous button after it has moved.
    await page.locator('.FIE_carousel-next-button').click()
    await page.locator('.FIE_carousel-prev-button').waitFor()
    await page.mouse.move(500, 300)
    const panel = await paint(page, card)
    for (const side of ['prev', 'next']) {
      const button = page.locator(`.FIE_carousel-${side}-button`)
      // Compare with the pictures below the fade. Repeat until the strip stands still.
      const measure = async () => {
        const faded = await pixels(page, button)
        await button.evaluate((node) => {
          node.style.opacity = '0'
        })
        const bare = await pixels(page, button)
        await button.evaluate((node) => {
          node.style.opacity = ''
        })
        const row = Math.floor(faded.length / 4)
        // The screenshot clips inward. Chromium paints the gradient across the
        // full pixel-snapped button, including any omitted edge pixel.
        const box = await button.boundingBox()
        const offset = Math.ceil(box.x) - Math.round(box.x)
        const width = Math.round(box.x + box.width) - Math.round(box.x)
        const errors = faded[row].map((color, column) => {
          const along = (offset + column + 0.5) / width
          const position = side === 'prev' ? along : 1 - along
          const clear = Math.max(0, (position - 0.2) / 0.8)
          const below = bare[row][column]
          return distance(
            color,
            panel.map((value, i) => value * (1 - clear) + below[i] * clear)
          )
        })
        const covers = Math.max(...bare[row].map((color) => distance(color, panel)))
        return { error: Math.max(...errors), covers }
      }
      let result = await measure()
      for (let attempt = 0; attempt < 10 && result.error > 4; attempt += 1) {
        await page.waitForTimeout(200)
        result = await measure()
      }
      assert.isAbove(result.covers, 40, `${side}: a filter picture lies below the fade`)
      assert.isAtMost(result.error, 4, `${side}: the fade differs from the panel color`)
    }
  })

  themed('draws the zoom menu', async (page) => {
    await openTab(page, 'Resize')
    await page.locator('.FIE_topbar-zoom-label').click()
    const items = page.locator('.FIE_topbar-zoom-menu .SfxMenuItem-root')
    await items.first().waitFor()
    assert.isAbove(await items.count(), 2)
    for (const item of await items.all()) {
      await assertLook(page, item, await item.innerText(), [card])
    }
    await items.nth(1).hover()
    assert.isAtLeast((await look(page, items.nth(1))).contrast, READABLE, 'item under the pointer')
    await items.first().click()
    await items.first().waitFor({ state: 'hidden' })
  })

  themed('draws the tabs, tools and toolbar buttons', async (page) => {
    await openTab(page, 'Finetune')
    const tab = (name) => page.locator('.FIE_tab', { hasText: name })
    await assertLook(page, tab('Finetune'), 'selected tab', [card, primaryTint])
    await assertLook(page, tab('Resize'), 'tab', [card])
    const tool = (name) => page.locator(`.FIE_${name}-tool-button`)
    await assertLook(page, tool('brightness'), 'selected tool', [card, primaryTint])
    await assertLook(page, tool('contrast'), 'tool', [card])
    await assertLook(page, page.locator('.FIE_topbar-zoom-label'), 'zoom level', [card])
    for (const name of ['zoom-in-btn', 'zoom-out-btn', 'close-button']) {
      await assertLook(page, page.locator(`.FIE_topbar-${name}`), name, [card], VISIBLE)
    }
  })

  themed('draws the value field of a finetune slider', async (page) => {
    await openTab(page, 'Finetune')
    const field = page.locator('.FIE_brightness-option-wrapper .SfxInput-Base')
    await assertLook(page, field, 'brightness', ['var(--background)'])
  })

  themed('draws the discard question and the enabled save button', async (page) => {
    await openTab(page, 'Resize')
    await page.locator('.FIE_resize-width-option input').fill('320')
    const save = page.locator('.FIE_topbar-save-button')
    await page.locator('.FIE_topbar-save-button:not([disabled])').waitFor()
    await assertLook(page, save, 'Save', ['var(--primary)'])
    await page.locator('.FIE_topbar-close-button').click()
    const dialog = page.locator('[data-slot="dialog-content"]')
    const surface = ['var(--background)']
    await assertLook(page, dialog, 'dialog', surface)
    await assertLook(page, dialog.getByRole('heading'), 'title', surface)
    await assertLook(page, dialog.getByText('Your edits'), 'description', surface)
    const keep = dialog.getByRole('button', { name: 'Keep editing' })
    await assertLook(page, keep, 'Keep editing', surface)
    const discard = dialog.getByRole('button', { name: 'Discard', exact: true })
    await assertLook(page, discard, 'Discard', ['var(--destructive)'], VISIBLE)
    await keep.click()
    await dialog.waitFor({ state: 'hidden' })
  })
})
