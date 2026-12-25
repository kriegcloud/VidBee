import { type Ref, useCallback, useState } from 'react'

const OPENED_FROM_MENU = 'vidbee:opened-from-menu'
const OPEN_DIALOGS =
  '[data-slot="dialog-content"][data-open], [data-slot="sheet-content"][data-state="open"]'

/**
 * Leaves the focus in a dialog that a menu item opened.
 *
 * A menu gives the focus back to its button once it has closed. A dialog on top of that button
 * needs the focus itself, so it only learns which button to give it back to.
 *
 * @param event The `onCloseAutoFocus` event of the menu.
 */
export function keepFocusInDialog(event: Event): void {
  const menu = event.target
  if (event.defaultPrevented || !(menu instanceof HTMLElement)) {
    return
  }
  const page = menu.ownerDocument
  const dialog = [...page.querySelectorAll(OPEN_DIALOGS)].at(-1)
  // A context menu has no button. There the dialog must already have the focus.
  const button = page.getElementById(menu.getAttribute('aria-labelledby') ?? '')
  if (!dialog || (button ? dialog.contains(button) : !dialog.contains(page.activeElement))) {
    return
  }
  event.preventDefault()
  dialog.dispatchEvent(new CustomEvent(OPENED_FROM_MENU, { detail: button }))
}

/**
 * Remembers the menu button that opened a dialog, for the moment the dialog closes.
 *
 * @param ref The ref the caller wants on the dialog element.
 */
export function useMenuButton<T extends HTMLElement>(ref: Ref<T> | undefined) {
  const [menuButton, setMenuButton] = useState<HTMLElement | null>(null)
  const dialogRef = useCallback(
    (dialog: T | null) => {
      if (!dialog) {
        return
      }
      const remember = (event: Event) => {
        setMenuButton(
          event instanceof CustomEvent && event.detail instanceof HTMLElement ? event.detail : null
        )
      }
      setMenuButton(null)
      dialog.addEventListener(OPENED_FROM_MENU, remember)
      const release = typeof ref === 'function' ? ref(dialog) : undefined
      if (ref && typeof ref === 'object') {
        ref.current = dialog
      }
      return () => {
        dialog.removeEventListener(OPENED_FROM_MENU, remember)
        if (typeof release === 'function') {
          release()
        } else if (typeof ref === 'function') {
          ref(null)
        } else if (ref) {
          ref.current = null
        }
      }
    },
    [ref]
  )
  return { dialogRef, menuButton }
}
