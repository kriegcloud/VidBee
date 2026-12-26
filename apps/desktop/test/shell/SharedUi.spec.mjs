// @vitest-environment happy-dom
// Direction, translated names and inline status text of the shell and the shared overlays.
import { afterEach, expect, it } from '@effect/vitest'
import { createInstance } from 'i18next'
import { act, createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { vi } from 'vitest'
import ar from '../../../../packages/i18n/src/locales/ar.json' with { type: 'json' }
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import { Button } from '../../../../packages/ui/src/components/ui/button.tsx'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from '../../../../packages/ui/src/components/ui/context-menu.tsx'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '../../../../packages/ui/src/components/ui/dialog.tsx'
import { DirectionProvider } from '../../../../packages/ui/src/components/ui/direction.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from '../../../../packages/ui/src/components/ui/dropdown-menu.tsx'
import { FeedbackLinkButtons } from '../../../../packages/ui/src/components/ui/feedback-link-buttons.tsx'
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from '../../../../packages/ui/src/components/ui/popover.tsx'
import {
  Sheet,
  SheetContent,
  SheetTitle
} from '../../../../packages/ui/src/components/ui/sheet.tsx'
import { Slider } from '../../../../packages/ui/src/components/ui/slider.tsx'
import { TabItem, Tabs, TabsList } from '../../../../packages/ui/src/components/ui/tabs.tsx'
import { TitleBar } from '../../../../packages/ui/src/components/ui/title-bar.tsx'
import { ErrorPage } from '../../src/renderer/src/components/error/ErrorPage.tsx'
import { KernelPreparationScreen } from '../../src/renderer/src/components/kernel/KernelPreparationScreen.tsx'

vi.mock('../../src/renderer/src/components/feedback/FeedbackLinks', () => ({
  useAppInfo: () => ({ appVersion: '1.0', osVersion: 'Linux' })
}))
vi.mock('../../src/renderer/src/lib/logger', () => ({ logger: { error: () => {} } }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
// Unlike browsers, happy-dom rejects a cancelled animation as an unhandled error.
Reflect.deleteProperty(Element.prototype, 'animate')
let root

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

const render = async (element, language = 'en') => {
  const i18n = createInstance().use(initReactI18next)
  await i18n.init({
    lng: language,
    resources: { ar: { translation: ar }, en: { translation: en } }
  })
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () =>
    root.render(
      h(I18nextProvider, { i18n }, h(DirectionProvider, { direction: i18n.dir(language) }, element))
    )
  )
  return host
}
const slot = (name) => document.querySelector(`[data-slot="${name}"]`)
const classes = (element) => element.getAttribute('class').split(/\s+/)
const button = (text) =>
  [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === text)
const press = (element, key) =>
  act(async () =>
    element.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key }))
  )

const dialog = h(
  Dialog,
  { open: true },
  h(DialogContent, null, h(DialogHeader, null, h(DialogTitle, null, 'Title')))
)
const sheet = h(Sheet, { open: true }, h(SheetContent, null, h(SheetTitle, null, 'Title')))

for (const [language, words] of [
  ['en', en],
  ['ar', ar]
]) {
  it(`names the close buttons in ${language}`, async () => {
    await render(h('div', null, dialog, sheet), language)
    const names = [...document.querySelectorAll('.sr-only')].map((item) => item.textContent)
    expect(names).toEqual([words.transcript.export.close, words.transcript.export.close])
  })

  it(`names the window buttons in ${language}`, async () => {
    const names = (host) =>
      [...host.querySelectorAll('button')].map((item) => item.getAttribute('aria-label'))
    const { maximize, minimize, restore } = words.controls
    const { close } = words.transcript.export
    expect(names(await render(h(TitleBar, { platform: 'linux' }), language))).toEqual([
      minimize,
      maximize,
      close
    ])
    expect(
      names(await render(h(TitleBar, { isMaximized: true, platform: 'linux' }), language))
    ).toEqual([minimize, restore, close])
  })
}

it('keeps sign-ins out of the public issue and the mail that report an error', async () => {
  const host = await render(
    h(FeedbackLinkButtons, {
      error: 'Unable to connect to http://anna:pa"ss4242@proxy.test:8080',
      includeAppInfo: true,
      issueTitle: 'Report',
      sourceUrl: 'https://anna:ss4242@media.test/clip.mp4?token=ss4242',
      ytDlpCommand:
        'yt-dlp --proxy "http://anna:pa\\"ss4242@proxy.test:8080" https://media.test/clip.mp4'
    })
  )
  const links = [...host.querySelectorAll('a')].map((link) =>
    decodeURIComponent(link.href.replaceAll('+', ' '))
  )
  const [issue, mail] = ['https://github.com/', 'mailto:'].map((start) =>
    links.find((link) => link.startsWith(start))
  )
  for (const link of [issue, mail]) {
    expect(link).toContain('proxy.test:8080')
    expect(link).toContain('media.test/clip.mp4')
    expect(link).not.toMatch(/anna|ss4242/)
  }
})

it('places overlay parts by the reading direction and contains their scrolling', async () => {
  await render(h('div', null, dialog, sheet))
  expect(classes(slot('dialog-close'))).toContain('end-4')
  expect(classes(slot('dialog-header'))).toContain('sm:text-start')
  expect(classes(slot('dialog-content'))).toContain('overscroll-contain')
  expect(classes(slot('sheet-content'))).toEqual(
    expect.arrayContaining(['end-0', 'overscroll-contain'])
  )
})

const menu = h(
  DropdownMenu,
  { open: true },
  h(
    DropdownMenuContent,
    null,
    h(DropdownMenuItem, null, 'Item'),
    h(DropdownMenuSub, null, h(DropdownMenuSubTrigger, null, 'More'))
  )
)
it.each([
  ['en', 'ltr'],
  ['ar', 'rtl']
])('gives menus the direction of %s', async (language, direction) => {
  await render(menu, language)
  expect(slot('dropdown-menu-content').getAttribute('dir')).toBe(direction)
  expect(classes(slot('dropdown-menu-content'))).toContain('overscroll-contain')
  expect(classes(slot('dropdown-menu-sub-trigger').querySelector('svg'))).toContain(
    'rtl:rotate-180'
  )
})

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 60)))
const click = async (element) => {
  await act(async () => element.click())
  await settle()
}
const overlays = {
  dialog: ({ children, onOpenChange, open }) =>
    h(
      Dialog,
      { onOpenChange, open },
      h(DialogContent, null, h(DialogTitle, null, 'Title'), children)
    ),
  sheet: ({ children, onOpenChange, open }) =>
    h(Sheet, { onOpenChange, open }, h(SheetContent, null, h(SheetTitle, null, 'Title'), children))
}
const MenuPage = ({ kind }) => {
  const [open, setOpen] = useState(false)
  return h(
    'div',
    null,
    h(
      DropdownMenu,
      null,
      h(DropdownMenuTrigger, null, 'Actions'),
      h(
        DropdownMenuContent,
        null,
        h(DropdownMenuItem, { onSelect: () => setOpen(true) }, 'Ask'),
        h(DropdownMenuItem, null, 'Copy')
      )
    ),
    h(
      ContextMenu,
      null,
      h(ContextMenuTrigger, null, 'Area'),
      h(ContextMenuContent, null, h(ContextMenuItem, { onSelect: () => setOpen(true) }, 'Ask'))
    ),
    h('button', { onClick: () => setOpen(true), type: 'button' }, 'Open'),
    h(overlays[kind], { onOpenChange: setOpen, open })
  )
}
const menuItem = (text) =>
  [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === text)
const openMenu = async () => {
  await act(async () => button('Actions').focus())
  await press(button('Actions'), 'Enter')
  await settle()
}

it.each(['dialog', 'sheet'])('keeps the focus in a %s that a menu item opened', async (kind) => {
  await render(h(MenuPage, { kind }))
  await openMenu()
  await click(menuItem('Ask'))
  expect(slot(`${kind}-content`).contains(document.activeElement)).toBe(true)
  await click(slot(`${kind}-content`).querySelector('button'))
  expect(slot(`${kind}-content`)).toBe(null)
  expect(document.activeElement).toBe(button('Actions'))

  await act(async () => button('Open').focus())
  await click(button('Open'))
  await click(slot(`${kind}-content`).querySelector('button'))
  expect(document.activeElement).toBe(button('Open'))
})

it.each(['dialog', 'sheet'])('keeps the focus in a %s that a context menu opened', async (kind) => {
  await render(h(MenuPage, { kind }))
  // The menu of a row opens this way from its own button.
  await act(async () => button('Open').focus())
  await act(async () =>
    slot('context-menu-trigger').dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    )
  )
  await settle()
  await click(menuItem('Ask'))
  expect(slot(`${kind}-content`).contains(document.activeElement)).toBe(true)
  await click(slot(`${kind}-content`).querySelector('button'))
  expect(slot(`${kind}-content`)).toBe(null)
  expect(document.activeElement).toBe(button('Open'))
})

const PopoverPage = ({ kind }) => {
  const [asked, setAsked] = useState(false)
  const [open, setOpen] = useState(false)
  const fetch = () => {
    setAsked(false)
    setOpen(true)
  }
  return h(
    'div',
    null,
    h(
      Popover,
      { onOpenChange: setAsked, open: asked },
      h(PopoverTrigger, null, 'Add'),
      h(
        PopoverContent,
        null,
        h('button', { onClick: fetch, type: 'button' }, 'Fetch'),
        h('button', { onClick: () => setAsked(false), type: 'button' }, 'Cancel')
      )
    ),
    h(overlays[kind], { onOpenChange: setOpen, open })
  )
}
it.each(['dialog', 'sheet'])('keeps the focus in a %s that a popover opened', async (kind) => {
  await render(h(PopoverPage, { kind }))
  // A click alone does not move the focus to the button.
  await click(button('Add'))
  await act(async () => button('Fetch').focus())
  await click(button('Fetch'))
  expect(slot('popover-content')).toBe(null)
  expect(slot(`${kind}-content`).contains(document.activeElement)).toBe(true)
  await click(slot(`${kind}-content`).querySelector('button'))
  expect(slot(`${kind}-content`)).toBe(null)
  expect(document.activeElement).toBe(button('Add'))

  await click(button('Add'))
  await click(button('Cancel'))
  expect(document.activeElement).toBe(button('Add'))
})

const EditPage = ({ kind }) => {
  const [asked, setAsked] = useState(false)
  const [open, setOpen] = useState(false)
  const swap = (toDialog) => {
    setAsked(!toDialog)
    setOpen(toDialog)
  }
  const Overlay = overlays[kind]
  return h(
    'div',
    null,
    h(
      Popover,
      { onOpenChange: setAsked, open: asked },
      h(PopoverTrigger, null, 'Add'),
      h(
        PopoverContent,
        null,
        h('textarea', { autoFocus: true, id: 'link' }),
        h('button', { onClick: () => swap(true), type: 'button' }, 'Fetch')
      )
    ),
    h(
      Overlay,
      { onOpenChange: setOpen, open },
      h(Button, { onClick: () => swap(false) }, 'Edit link')
    )
  )
}
it.each(['dialog', 'sheet'])(
  'leaves the focus in the popover that a closing %s opened again',
  async (kind) => {
    await render(h(EditPage, { kind }))
    await click(button('Add'))
    await act(async () => button('Fetch').focus())
    await click(button('Fetch'))
    await act(async () => button('Edit link').focus())
    await click(button('Edit link'))
    expect(slot(`${kind}-content`)).toBe(null)
    expect(document.activeElement.id).toBe('link')
  }
)

const TwoButtonsPage = () => {
  const [open, setOpen] = useState(false)
  return h(
    'div',
    null,
    h(Popover, null, h(PopoverTrigger, null, 'Saved'), h(PopoverContent, null, 'List')),
    h('button', { onClick: () => setOpen(true), type: 'button' }, 'Other'),
    h(overlays.dialog, { onOpenChange: setOpen, open })
  )
}
it('gives the focus back to the button whose press closed a popover', async () => {
  await render(h(TwoButtonsPage))
  await click(button('Saved'))
  const other = button('Other')
  // The popover is still fading out when the click opens the dialog.
  await act(async () => {
    other.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))
    other.focus()
    other.click()
  })
  await settle()
  expect(slot('popover-content')).toBe(null)
  await click(slot('dialog-content').querySelector('button'))
  expect(document.activeElement).toBe(other)
})

it('leaves the focus alone when a context menu was opened while nothing had it', async () => {
  await render(h(MenuPage, { kind: 'dialog' }))
  expect(document.activeElement).toBe(document.body)
  await act(async () =>
    slot('context-menu-trigger').dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    )
  )
  await settle()
  await click(menuItem('Ask'))
  await click(slot('dialog-content').querySelector('button'))
  expect(slot('dialog-content')).toBe(null)
  expect(document.activeElement).toBe(document.body)
})

it('chooses no entry with the release of the press that opened a context menu', async () => {
  // Linux and macOS open it while the button is down, and it can lie under the pointer.
  const onSelect = vi.fn()
  await render(
    h(
      ContextMenu,
      { modal: false },
      h(ContextMenuTrigger, null, 'Row'),
      h(ContextMenuContent, null, h(ContextMenuItem, { onSelect }, 'Move'))
    )
  )
  const pointer = async (type, clientX, clientY) => {
    await act(async () =>
      menuItem('Move').dispatchEvent(
        new PointerEvent(type, { bubbles: true, button: 2, cancelable: true, clientX, clientY })
      )
    )
    await settle()
  }
  const open = async () => {
    await act(async () =>
      slot('context-menu-trigger').dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      )
    )
    await settle()
  }
  await open()
  await pointer('pointerup', 100, 100)
  expect(menuItem('Move')).toBeTruthy()
  // A hand is not quite still during a click.
  await pointer('pointermove', 101, 100)
  await pointer('pointermove', 104, 103)
  await pointer('pointerup', 104, 103)
  expect(onSelect).not.toHaveBeenCalled()
  await click(menuItem('Move'))
  expect(onSelect).toHaveBeenCalledTimes(1)

  // Held and drawn onto an entry, the release chooses it. What the last menu saw does not count.
  await open()
  await pointer('pointerup', 140, 130)
  expect(onSelect).toHaveBeenCalledTimes(1)
  await pointer('pointermove', 100, 100)
  await pointer('pointermove', 112, 109)
  await pointer('pointerup', 112, 109)
  expect(onSelect).toHaveBeenCalledTimes(2)
})

it('gives the focus back to the button of a menu that opened nothing', async () => {
  await render(h(MenuPage, { kind: 'dialog' }))
  await openMenu()
  await click(menuItem('Copy'))
  expect(document.activeElement).toBe(button('Actions'))
})

it.each([
  ['en', 'ArrowRight', 'ArrowLeft'],
  ['ar', 'ArrowLeft', 'ArrowRight']
])(
  'moves tabs and sliders forward with the matching arrow in %s',
  async (language, forward, back) => {
    const onTab = vi.fn()
    const onSlide = vi.fn()
    const host = await render(
      h(
        'div',
        null,
        h(
          Tabs,
          { onValueChange: onTab, value: 'b' },
          h(
            TabsList,
            null,
            ...['a', 'b', 'c'].map((id) => h(TabItem, { key: id, label: id, value: id }))
          )
        ),
        h(Slider, { label: 'Volume', max: 10, min: 0, onChange: onSlide, value: 5 })
      ),
      language
    )
    const tab = host.querySelectorAll('[role="tab"]')[1]
    await act(async () => tab.focus())
    await press(tab, forward)
    expect(onTab).toHaveBeenLastCalledWith('c')
    const input = host.querySelector('input[type="range"]')
    await act(async () => input.focus())
    await press(input, forward)
    expect(onSlide).toHaveBeenLastCalledWith(6)
    await press(input, back)
    expect(onSlide).toHaveBeenLastCalledWith(4)
  }
)

it.each([
  ['en', 40, 2],
  ['ar', 40, 8]
])(
  'follows the pointer from the start edge of a slider in %s',
  async (language, clientX, value) => {
    const onSlide = vi.fn()
    const host = await render(
      h(Slider, { max: 10, min: 0, onChange: onSlide, value: 5, variant: 'scrubber' }),
      language
    )
    const track = host.querySelector('.cursor-ew-resize.border')
    track.getBoundingClientRect = () => ({ left: 0, right: 200, width: 200 })
    track.setPointerCapture = () => {}
    await act(async () =>
      track.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX }))
    )
    expect(onSlide).toHaveBeenLastCalledWith(value)
  }
)

const clipboard = (writeText) =>
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
const errorPage = h(ErrorPage, { errorInfo: { error: new Error('broken'), timestamp: 0 } })
const status = (host) => host.querySelector('output').textContent
const alerts = (host) =>
  [...host.querySelectorAll('[role="alert"]')].map((item) => item.textContent)

it('reports the copy result on the error page itself', async () => {
  const writeText = vi.fn(async () => {})
  clipboard(writeText)
  const host = await render(errorPage)
  await act(async () => button(en.error.copyReport).click())
  expect(status(host)).toBe(en.error.copySuccess)
  writeText.mockRejectedValueOnce(new Error('denied'))
  await act(async () => button(en.error.copyReport).click())
  expect(status(host)).toBe('')
  expect(alerts(host)).toEqual([en.error.copyFailed])
})

it('reports copy and retry failures on the preparation screen', async () => {
  clipboard(async () => {
    throw new Error('denied')
  })
  const onRetry = vi.fn(async () => {
    throw new Error('offline')
  })
  const host = await render(
    h(KernelPreparationScreen, {
      onRetry,
      status: {
        error: 'missing',
        nodeVersion: null,
        preparationStep: null,
        progress: null,
        ready: false,
        source: null,
        state: 'unavailable',
        ytDlpVersion: null
      }
    })
  )
  await act(async () => button(en.kernelPreparation.retry).click())
  expect(alerts(host).at(-1)).toBe(en.kernelPreparation.retryFailed)
  await act(async () => button(en.kernelPreparation.copyLog).click())
  expect(alerts(host).at(-1)).toBe(en.error.copyFailed)
  expect(alerts(host)).toHaveLength(2)
})

it('keeps the focus on a button that its own action switches off', async () => {
  const calls = []
  let finish
  const Save = () => {
    const [busy, setBusy] = useState(false)
    return h(
      'form',
      {
        onKeyDown: (event) => calls.push(`key ${event.key}`),
        onSubmit: (event) => {
          event.preventDefault()
          calls.push('submit')
        }
      },
      h(
        Button,
        {
          disabled: busy,
          id: 'save',
          onClick: () => {
            calls.push('save')
            setBusy(true)
            finish = () => setBusy(false)
          }
        },
        'Save'
      ),
      h(Button, { id: 'next' }, 'Next')
    )
  }
  await render(h(Save))
  const save = document.querySelector('#save')
  const press = (key) =>
    act(async () => {
      save.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key }))
    })
  await act(async () => save.focus())
  await act(async () => save.click())
  expect(calls).toEqual(['save', 'submit'])
  // It looks and acts disabled, but a disabled element would lose the focus in a browser.
  expect(save.disabled).toBe(false)
  expect(save.getAttribute('aria-disabled')).toBe('true')
  expect(document.activeElement).toBe(save)
  await act(async () => save.click())
  await press('Enter')
  await press('Tab')
  expect(calls).toEqual(['save', 'submit', 'key Tab'])

  await act(async () => finish())
  expect(save.hasAttribute('aria-disabled')).toBe(false)
  expect(document.activeElement).toBe(save)

  await act(async () => save.click())
  await act(async () => document.querySelector('#next').focus())
  expect(save.disabled).toBe(true)
  expect(save.hasAttribute('aria-disabled')).toBe(false)
})

it('switches a button off as usual while the focus is elsewhere', async () => {
  const view = (disabled) =>
    h('div', null, h(Button, { disabled, id: 'save' }, 'Save'), h(Button, { id: 'next' }, 'Next'))
  await render(view(true))
  const save = document.querySelector('#save')
  expect(save.disabled).toBe(true)
  expect(save.hasAttribute('aria-disabled')).toBe(false)
})
