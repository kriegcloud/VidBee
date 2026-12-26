import { type FocusEvent, useLayoutEffect, useRef } from 'react'

/**
 * Keeps the place of a keyboard user in a row whose buttons come and go.
 *
 * Retry, Pause and similar buttons disappear once they have done their work. The browser then drops
 * the focus, and the next Tab starts at the top of the page. A button of the same row that always
 * stays takes the focus over instead. With a mouse nothing changes, as the focus is not shown there.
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
    const page = staying.current?.ownerDocument
    if (page?.activeElement === page?.body) {
      staying.current?.focus({ preventScroll: true })
    }
  })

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
