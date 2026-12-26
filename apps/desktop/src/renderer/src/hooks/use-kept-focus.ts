import { type FocusEvent, type RefObject, useLayoutEffect, useRef } from 'react'

/** The button that stays, of each row on the page, in no particular order. */
const rows: RefObject<HTMLButtonElement | null>[] = []

/** The staying buttons of the rows after this one, then of the rows before it, nearest first. */
function neighbours(own: HTMLButtonElement) {
  const staying = rows.map((row) => row.current)
  const inPageOrder = [...own.ownerDocument.querySelectorAll('button')].filter((button) =>
    staying.includes(button)
  )
  const place = inPageOrder.indexOf(own)
  return [...inPageOrder.slice(place + 1), ...inPageOrder.slice(0, place).reverse()]
}

/** Gives the focus to the first button that is still there, unless something else has it. */
function takeOver(page: Document, buttons: (HTMLButtonElement | null)[]) {
  if (page.activeElement === page.body) {
    buttons.find((button) => button?.isConnected)?.focus({ preventScroll: true })
  }
}

/**
 * Keeps the place of a keyboard user in a row whose buttons come and go.
 *
 * Retry, Pause and similar buttons disappear once they have done their work. The browser then drops
 * the focus, and the next Tab starts at the top of the page. A button of the same row that always
 * stays takes the focus over instead. When the whole row goes, as after Cancel, the next row takes
 * it, or the one before. With a mouse nothing changes, as the focus is not shown there.
 *
 * @returns Handlers for the element around the buttons, and the ref of the button that stays.
 */
export function useKeptFocus() {
  const staying = useRef<HTMLButtonElement>(null)
  const focused = useRef<Element | null>(null)

  useLayoutEffect(() => {
    if (!focused.current || focused.current.isConnected) {
      return
    }
    focused.current = null
    if (staying.current) {
      takeOver(staying.current.ownerDocument, [staying.current])
    }
  })

  useLayoutEffect(() => {
    rows.push(staying)
    return () => {
      // The row is still on the page here, so its neighbours can be found.
      const own = staying.current
      if (own && focused.current) {
        const next = neighbours(own)
        queueMicrotask(() => takeOver(own.ownerDocument, next))
      }
      rows.splice(rows.indexOf(staying), 1)
    }
  }, [])

  return {
    staying,
    watch: {
      onBlur: () => {
        focused.current = null
      },
      onFocus: (event: FocusEvent) => {
        focused.current = event.target.matches(':focus-visible') ? event.target : null
      }
    }
  }
}
