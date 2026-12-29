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
