import { type Ref, useCallback, useRef, useState } from 'react'

const OPENED_FROM_MENU = 'vidbee:opened-from-menu'
const OPEN_DIALOGS =
  '[data-slot="dialog-content"][data-open], [data-slot="sheet-content"][data-state="open"]'

function topDialog(page: Document) {
  return [...page.querySelectorAll(OPEN_DIALOGS)].at(-1)
}

/** Runs `attach` when the element appears, and also fills the ref the caller wants on it. */
function useAttach<T extends HTMLElement>(
  ref: Ref<T> | undefined,
  attach: (element: T) => (() => void) | undefined
) {
  return useCallback(
    (element: T | null) => {
      if (!element) {
        return
      }
      const detach = attach(element)
      const release = typeof ref === 'function' ? ref(element) : undefined
      if (ref && typeof ref === 'object') {
        ref.current = element
      }
      return () => {
        detach?.()
        if (typeof release === 'function') {
          release()
        } else if (typeof ref === 'function') {
          ref(null)
        } else if (ref) {
          ref.current = null
        }
      }
    },
    [attach, ref]
  )
}

/**
 * Leaves the focus in a dialog that a menu item, or a button in a popover, opened.
 *
 * A closing menu gives the focus back to where it was before. A dialog on top of that place needs
 * the focus itself, so it only learns where to give it back to.
 *
 * @param ref The ref the caller wants on the menu or popover element.
 * @param onCloseAutoFocus The handler the caller wants for the same event.
 */
export function useMenuFocus<T extends HTMLElement>(
  ref: Ref<T> | undefined,
  onCloseAutoFocus: ((event: Event) => void) | undefined
) {
  const openedFrom = useRef<HTMLElement | null>(null)
  const dialogBefore = useRef<Element | undefined>(undefined)
  const pressOutside = useRef<Event | null>(null)
  const remember = useCallback((menu: T) => {
    const page = menu.ownerDocument
    // A button does not always get the focus when it opens its menu, but it names the menu.
    const button = page.querySelector(`[aria-controls="${menu.id}"]`) ?? page.activeElement
    if (!menu.contains(button)) {
      openedFrom.current = button instanceof HTMLElement && button !== page.body ? button : null
    }
    dialogBefore.current = topDialog(page)
    pressOutside.current = null
    return undefined
  }, [])
  const menuRef = useAttach(ref, remember)
  const handleClose = (event: Event) => {
    onCloseAutoFocus?.(event)
    const menu = event.target
    if (event.defaultPrevented || !(menu instanceof HTMLElement)) {
      return
    }
    // The press that closed the menu can have opened a dialog of its own, with its own opener.
    if (pressOutside.current && !pressOutside.current.defaultPrevented) {
      return
    }
    const dialog = topDialog(menu.ownerDocument)
    if (!dialog || dialog === dialogBefore.current) {
      return
    }
    event.preventDefault()
    dialog.dispatchEvent(new CustomEvent(OPENED_FROM_MENU, { detail: openedFrom.current }))
  }
  const handlePressOutside = (event: Event) => {
    pressOutside.current = event
  }
  return { menuRef, onCloseAutoFocus: handleClose, onPressOutside: handlePressOutside }
}

/**
 * Remembers where the focus was before the menu or popover that opened a dialog, for the moment the
 * dialog closes.
 *
 * `focusMovedOn` tells whether something else already has the focus by then, such as the next dialog
 * or a field the closing dialog opened. That place keeps it.
 *
 * @param ref The ref the caller wants on the dialog element.
 */
export function useMenuOpener<T extends HTMLElement>(ref: Ref<T> | undefined) {
  const [menuOpener, setMenuOpener] = useState<HTMLElement | null>(null)
  const element = useRef<T | null>(null)
  const listen = useCallback((dialog: T) => {
    element.current = dialog
    const remember = (event: Event) => {
      setMenuOpener(
        event instanceof CustomEvent && event.detail instanceof HTMLElement ? event.detail : null
      )
    }
    setMenuOpener(null)
    dialog.addEventListener(OPENED_FROM_MENU, remember)
    return () => dialog.removeEventListener(OPENED_FROM_MENU, remember)
  }, [])
  const focusMovedOn = useCallback(() => {
    const page = element.current?.ownerDocument
    const focused = page?.activeElement
    return Boolean(focused && focused !== page?.body && !element.current?.contains(focused))
  }, [])
  return { dialogRef: useAttach(ref, listen), focusMovedOn, menuOpener }
}
