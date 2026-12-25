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
 * Leaves the focus in a dialog that a menu item opened.
 *
 * A closing menu gives the focus back to where it was before. A dialog on top of that place needs
 * the focus itself, so it only learns where to give it back to.
 *
 * @param ref The ref the caller wants on the menu element.
 * @param onCloseAutoFocus The handler the caller wants for the same event.
 */
export function useMenuFocus<T extends HTMLElement>(
  ref: Ref<T> | undefined,
  onCloseAutoFocus: ((event: Event) => void) | undefined
) {
  const openedFrom = useRef<HTMLElement | null>(null)
  const dialogBefore = useRef<Element | undefined>(undefined)
  const remember = useCallback((menu: T) => {
    const focused = menu.ownerDocument.activeElement
    if (!menu.contains(focused)) {
      openedFrom.current = focused instanceof HTMLElement ? focused : null
    }
    dialogBefore.current = topDialog(menu.ownerDocument)
    return undefined
  }, [])
  const menuRef = useAttach(ref, remember)
  const handleClose = (event: Event) => {
    onCloseAutoFocus?.(event)
    const menu = event.target
    if (event.defaultPrevented || !(menu instanceof HTMLElement)) {
      return
    }
    const dialog = topDialog(menu.ownerDocument)
    if (!dialog || dialog === dialogBefore.current) {
      return
    }
    // A button does not always get the focus when it opens its menu, but the menu is named after it.
    const button = menu.ownerDocument.getElementById(menu.getAttribute('aria-labelledby') ?? '')
    event.preventDefault()
    dialog.dispatchEvent(
      new CustomEvent(OPENED_FROM_MENU, { detail: button ?? openedFrom.current })
    )
  }
  return { menuRef, onCloseAutoFocus: handleClose }
}

/**
 * Remembers where the focus was before the menu that opened a dialog, for the moment the dialog
 * closes.
 *
 * @param ref The ref the caller wants on the dialog element.
 */
export function useMenuOpener<T extends HTMLElement>(ref: Ref<T> | undefined) {
  const [menuOpener, setMenuOpener] = useState<HTMLElement | null>(null)
  const listen = useCallback((dialog: T) => {
    const remember = (event: Event) => {
      setMenuOpener(
        event instanceof CustomEvent && event.detail instanceof HTMLElement ? event.detail : null
      )
    }
    setMenuOpener(null)
    dialog.addEventListener(OPENED_FROM_MENU, remember)
    return () => dialog.removeEventListener(OPENED_FROM_MENU, remember)
  }, [])
  return { dialogRef: useAttach(ref, listen), menuOpener }
}
