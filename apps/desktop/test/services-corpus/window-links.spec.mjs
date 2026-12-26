/** Links that the page wants to open in a new window, for example after a middle click. */
import { beforeEach, expect, it } from '@effect/vitest'
import { vi } from 'vitest'

const host = vi.hoisted(() => ({ openExternal: vi.fn(), warn: vi.fn() }))
vi.mock('electron', () => ({ shell: { openExternal: host.openExternal } }))
vi.mock('../../src/main/logging/ElectronLog.driver', () => ({ electronLog: { warn: host.warn } }))

const { openWindowLink } = await import('../../src/main/lib/window-links.js')

beforeEach(() => {
  host.openExternal.mockReset().mockResolvedValue(undefined)
  host.warn.mockReset()
})

it('opens web pages and mail addresses', () => {
  const links = ['https://example.test/watch', 'http://example.test', 'MAILTO:help@example.test']
  links.forEach(openWindowLink)
  expect(host.openExternal.mock.calls).toEqual(links.map((link) => [link]))
  expect(host.warn).not.toHaveBeenCalled()
})

it('refuses every other address that a feed or a chat answer can hold', () => {
  const links = ['file:///etc/passwd', 'smb://host/share', 'fixture-app:run?x=1', 'about:blank', '']
  links.forEach(openWindowLink)
  expect(host.openExternal).not.toHaveBeenCalled()
  expect(host.warn.mock.calls.map(([, kind]) => kind)).toEqual([
    'file:',
    'smb:',
    'fixture-app:',
    'about:',
    'no scheme'
  ])
})

it('reports a link that the system could not open', async () => {
  const failure = new Error('no browser')
  host.openExternal.mockRejectedValue(failure)
  openWindowLink('https://example.test')
  await vi.waitFor(() => expect(host.warn).toHaveBeenCalledWith(expect.any(String), failure))
})
