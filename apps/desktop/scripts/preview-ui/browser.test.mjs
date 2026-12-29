// @vitest-environment happy-dom
import { assert, it } from '@effect/vitest'

it('identifies the data source and keeps scenarios separate from desktop hash routes', async () => {
  history.replaceState({}, '', '/?scenario=empty#/parties')
  await import('./browser.mjs')
  const menu = document.querySelector('#preview-menu')
  const toggle = document.querySelector('button#preview-samples')
  const href = (label) =>
    Array.from(menu.querySelectorAll('a')).find((link) => link.textContent === label).href
  assert.equal(toggle.textContent, 'Sample')
  assert.include(menu.textContent, 'Sample data only')
  assert.equal(menu.querySelector('[aria-current]').textContent, 'Empty library')
  assert.equal(new URL(href('Sample library')).hash, '#/parties')
  assert.equal(new URL(href('Failed download')).search, '?scenario=failed')
  assert.equal(new URL(href('Download in progress')).hash, '#/')
  assert.isEmpty(await window.api.invoke('history.getHistory'))
  history.replaceState({}, '', '/?scenario=empty#/downloads/sample-0/transcript')
  menu.dispatchEvent(new Event('beforetoggle'))
  assert.equal(new URL(href('Sample library')).hash, '#/')
})

it('keeps Live privacy enabled on reload and hides activity before a capture', async () => {
  const { controls } = await import('./updates.mjs')
  const create = () => {
    const menu = document.createElement('nav')
    document.body.append(menu)
    controls(
      menu,
      document.createElement('button'),
      async () => ({ kinds: [] }),
      async () => []
    )
    return menu
  }
  const menu = create()
  const box = menu.querySelector('input')
  assert.isFalse(box.checked)
  menu.querySelector('details').open = true
  box.click()
  assert.isTrue(document.documentElement.hasAttribute('data-private-preview'))
  assert.isTrue(menu.querySelector('details').hidden)
  assert.isFalse(menu.querySelector('details').open)
  const again = create()
  assert.isTrue(again.querySelector('input').checked)
  again.querySelector('input').click()
  assert.isFalse(document.documentElement.hasAttribute('data-private-preview'))
  menu.remove()
  again.remove()
  sessionStorage.removeItem('vidbeep-mask')
})
