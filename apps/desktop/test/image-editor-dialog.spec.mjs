// @vitest-environment happy-dom
import { it } from '@effect/vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, vi } from 'vitest'
import { ImageEditorDialog } from '../src/renderer/src/components/media/ImageEditorDialog.js'

const editor = vi.hoisted(() => ({ props: undefined }))
vi.mock('react-filerobot-image-editor', () => ({
  default: (props) => {
    editor.props = props
    return createElement(
      'div',
      null,
      createElement('button', { className: 'FIE_topbar-close-button', type: 'button' }, 'close'),
      createElement('button', { className: 'FIE_tabs_toggle_btn', type: 'button' }),
      createElement('input', { 'data-field': 'width' })
    )
  }
}))
vi.mock('../src/renderer/src/lib/ipc.js', () => ({ ipcServices: { fs: {} } }))
vi.mock('../src/renderer/src/lib/logger.js', () => ({ logger: { error: vi.fn() } }))
vi.mock('react-i18next', () => {
  const t = (key) => key
  return { useTranslation: () => ({ t }) }
})

describe('ImageEditorDialog', () => {
  let app
  let onClose
  let root
  const pressEscape = (target = document.activeElement ?? document.body) =>
    act(async () => {
      target.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
      )
    })
  const click = (node) => act(async () => node.click())
  const question = () => document.querySelector('[data-slot="dialog-content"]')
  const button = (label) =>
    [...document.querySelectorAll('button')].find((node) => node.textContent === label)
  const modify = (haveNotSavedChanges) =>
    act(async () => editor.props.onModify({ haveNotSavedChanges }))

  beforeEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    document.body.className = ''
    app = document.createElement('div')
    app.id = 'root'
    document.body.append(app)
    onClose = vi.fn()
    root = createRoot(document.createElement('div'))
    await act(async () =>
      root.render(
        createElement(ImageEditorDialog, {
          filePath: '/saved/a.jpg',
          onClose,
          src: 'vidbee://media/a.jpg',
          title: 'A'
        })
      )
    )
    await vi.waitFor(() => expect(document.querySelector('[data-field="width"]')).toBeTruthy())
  })
  afterEach(async () => {
    await act(async () => root.unmount())
    app.remove()
  })

  it('keeps the window from being dragged and blocks the app behind it', () => {
    const dialog = document.querySelector('[role="dialog"]')
    expect(dialog.classList.contains('no-drag')).toBe(true)
    expect(app.inert).toBe(true)
  })

  it('lets the window reload or quit while edits are unsaved', () => {
    expect(editor.props.avoidChangesNotSavedAlertOnLeave).toBe(true)
  })

  it('names the buttons the editor draws without a text', async () => {
    const name = (selector) => document.querySelector(selector).getAttribute('aria-label')
    await vi.waitFor(() => {
      expect(name('.FIE_topbar-close-button')).toBe('transcript.export.close')
      expect(name('.FIE_tabs_toggle_btn')).toBe('imageDetail.editor.menu')
    })
  })

  it('gives the editor translated text', () => {
    expect(editor.props.translations.cropTool).toBe('imageDetail.editor.crop')
    expect(editor.props.useBackendTranslations).toBe(false)
  })

  it('closes at once without changes, from Escape and from the close button', async () => {
    await pressEscape()
    expect(onClose).toHaveBeenCalledTimes(1)
    await click(document.querySelector('.FIE_topbar-close-button'))
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(question()).toBeNull()
  })

  it('leaves Escape to a text field and to an open editor menu', async () => {
    await pressEscape(document.querySelector('[data-field="width"]'))
    document.body.classList.add('Menu-open')
    await pressEscape()
    expect(onClose).not.toHaveBeenCalled()
    expect(question()).toBeNull()
  })

  it('asks before it drops changes, and Keep editing keeps the editor', async () => {
    await modify(true)
    await pressEscape()
    expect(onClose).not.toHaveBeenCalled()
    expect(question()).toBeTruthy()
    expect(app.contains(question())).toBe(false)
    expect(document.activeElement).toBe(button('imageDetail.keepEditing'))
    await click(button('imageDetail.keepEditing'))
    expect(question()).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('keeps the Escape that asks away from the question itself', async () => {
    const later = vi.fn()
    document.addEventListener('keydown', later)
    await modify(true)
    await pressEscape()
    expect(question()).toBeTruthy()
    expect(later).not.toHaveBeenCalled()
    document.removeEventListener('keydown', later)
    await pressEscape()
    expect(question()).toBeNull()
  })

  it('answers the question from the keyboard and discards on request', async () => {
    await modify(true)
    await click(document.querySelector('.FIE_topbar-close-button'))
    await pressEscape()
    expect(question()).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    await pressEscape()
    await click(button('imageDetail.discard'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes without a question once the changes are undone', async () => {
    await modify(true)
    await modify(false)
    await pressEscape()
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
