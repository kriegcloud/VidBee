// @vitest-environment happy-dom
import { it } from '@effect/vitest'
import { TooltipProvider } from '@renderer/components/ui/tooltip'
import { createStore, Provider } from 'jotai'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, vi } from 'vitest'
import { ImageDetail } from '../src/renderer/src/pages/ImageDetail.js'
import { downloadRecordsAtom } from '../src/renderer/src/store/downloads.js'

const fixture = vi.hoisted(() => ({ fileExists: vi.fn(), navigate: vi.fn() }))
vi.mock('../src/renderer/src/lib/ipc.js', () => ({
  ipcServices: { fs: { fileExists: fixture.fileExists } }
}))
vi.mock('../src/renderer/src/lib/logger.js', () => ({ logger: { error: vi.fn(), warn: vi.fn() } }))
vi.mock('../src/renderer/src/store/downloads.js', async () => {
  const { atom } = await import('jotai')
  return { downloadRecordsAtom: atom(new Map()) }
})
vi.mock('../src/renderer/src/pages/parties/PartyLinkItem.js', async () => {
  const { atom } = await import('jotai')
  return { partyLinkRequestAtom: atom(null) }
})
vi.mock('../src/renderer/src/components/media/ImageEditorDialog.js', () => ({
  ImageEditorDialog: () => null
}))
vi.mock('../src/renderer/src/components/media/ZoomPanImage.js', () => ({
  ZoomPanImage: () => null
}))
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => fixture.navigate,
  useParams: () => ({ downloadId: 'a' })
}))
vi.mock('react-i18next', () => {
  const translation = { i18n: { language: 'en' }, t: (key) => key }
  return { useTranslation: () => translation }
})

vi.mock('../src/renderer/src/desktop-chrome.js', async () => {
  const { createContext } = await import('react')
  return { DesktopChromeContext: createContext(null), useTitleBar: () => undefined }
})

const image = (id, extra) => ({
  createdAt: 1,
  entryType: 'history',
  filePath: `/saved/${id}.jpg`,
  id,
  status: 'completed',
  title: id,
  type: 'video',
  url: `https://example.test/${id}`,
  ...extra
})

describe('ImageDetail', () => {
  let host
  let root
  const show = async (records) => {
    const store = createStore()
    store.set(downloadRecordsAtom, new Map(records.map((record) => [record.id, record])))
    await act(async () =>
      root.render(
        createElement(
          Provider,
          { store },
          createElement(TooltipProvider, null, createElement(ImageDetail))
        )
      )
    )
  }
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
  })

  it('says that a file is missing only after the check has answered', async () => {
    let answer
    fixture.fileExists.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      })
    )
    await show([image('a')])
    expect(host.textContent).not.toContain('imageDetail.fileMissing')
    await act(async () => answer(false))
    expect(host.textContent).toContain('imageDetail.fileMissing')
  })

  it('names the keys for one image and for a group', async () => {
    fixture.fileExists.mockResolvedValue(true)
    await show([image('a')])
    expect(host.textContent).toContain('imageDetail.shortcutsSingle')
    await show([image('a', { batchId: 'g' }), image('b', { batchId: 'g' })])
    expect(host.textContent).not.toContain('imageDetail.shortcutsSingle')
    expect(host.textContent).toContain('imageDetail.shortcuts')
  })

  it('explains a failed download and keeps the technical text', async () => {
    fixture.fileExists.mockResolvedValue(false)
    await show([
      image('a', { error: 'No space left on device', filePath: undefined, status: 'error' })
    ])
    expect(host.textContent).toContain('download.errorGuidance.diskFull')
    expect(host.querySelector('details').textContent).toContain('No space left on device')
  })
})
