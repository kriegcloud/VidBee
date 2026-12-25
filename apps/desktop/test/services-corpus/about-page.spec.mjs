// @vitest-environment happy-dom

/** The About page keeps all its actions in the rows of the settings pages. */
import { afterEach, expect, it } from '@effect/vitest'
import { createInstance } from 'i18next'
import { atom } from 'jotai'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('../../src/renderer/src/lib/logger.js', () => ({ logger: { error: vi.fn() } }))
vi.mock('../../src/renderer/src/components/feedback/FeedbackLinks.js', () => ({
  useAppInfo: () => ({ appVersion: '1.2.3', osVersion: 'Linux' })
}))
vi.mock('../../src/renderer/src/store/ytdlp-kernel.js', () => ({
  ytdlpKernelStatusAtom: atom({ state: 'bundled', nodeVersion: '22', ytDlpVersion: '2026.12.01' })
}))
const { About } = await import('../../src/renderer/src/pages/About.js')

const i18n = createInstance()
await i18n.init({ lng: 'en', resources: { en: { translation: en } } })
const button = (label) =>
  [...document.querySelectorAll('button')].find((node) => node.textContent === label)
let root
afterEach(() => {
  root.unmount()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

it('shows version, updates, sharing and links, and every action works', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  root.render(createElement(I18nextProvider, { i18n }, createElement(About)))
  await vi.waitFor(() => expect(host.querySelector('h2')?.textContent).toBe(en.about.appName))
  expect(host.textContent).toContain('1.2.3')
  expect(host.textContent).toContain('2026.12.01')

  const links = [...host.querySelectorAll('a')].map((link) => link.getAttribute('href'))
  for (const part of [
    'https://github.com/nexmoe/vidbee',
    '/changelog/',
    'https://lmspeed.net/',
    'https://clipii.com/',
    'mailto:team@vidbee.org'
  ]) {
    expect(
      links.some((href) => href.includes(part)),
      part
    ).toBe(true)
  }
  // The site address depends on the build, so take it from the changelog link.
  const site = new URL(links.find((href) => href.includes('/changelog/'))).origin
  expect(links.filter((href) => href.replace(/\?.*/, '') === `${site}/`)).toHaveLength(1)

  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  button(en.about.shareActions.twitter).click()
  button(en.about.shareActions.facebook).click()
  button(en.about.followAuthorActions.follow).click()
  expect(open.mock.calls.map(([url]) => new URL(url).hostname)).toEqual([
    'twitter.com',
    'www.facebook.com',
    'x.com'
  ])
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  button(en.about.shareActions.copy).click()
  await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith(en.notifications.urlCopied))
  expect(write).toHaveBeenCalledTimes(1)
})
