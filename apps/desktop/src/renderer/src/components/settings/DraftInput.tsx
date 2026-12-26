import { Input } from '@renderer/components/ui/input'
import { beforeDocumentCloses } from '@renderer/legacy/document'
import { type ComponentProps, useCallback, useEffect, useId, useRef, useState } from 'react'

interface DraftInputProps
  extends Omit<ComponentProps<typeof Input>, 'defaultValue' | 'onBlur' | 'onChange' | 'onKeyDown'> {
  /** Complete the trimmed text before it is checked and saved. */
  complete?: (value: string) => string
  /** Save the trimmed text. Resolve to false when it was not saved, so the text stays in the field. */
  onCommit: (value: string) => Promise<boolean>
  /** Report the problem of text that is lost because the field went away while it was refused. */
  onRefused?: (problem: string) => void
  /** Return a translated problem to keep the text unsaved, or null to accept it. */
  validate?: (value: string) => string | null
  value: string
}

/**
 * Text setting that saves once the user is done typing, not on each keystroke.
 *
 * Settings reload while the user types, so the typed text must not depend on the saved value.
 */
export function DraftInput({
  complete,
  onCommit,
  onRefused,
  validate,
  value,
  ...props
}: DraftInputProps) {
  const errorId = useId()
  // Null means that nothing is being edited and the field shows the saved value.
  const [draft, setDraft] = useState<string | null>(null)
  // Text that could not be saved. It stays in the field until the saved value changes.
  const [failed, setFailed] = useState<{ saved: string; text: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Text typed since the last attempt to save. Events can arrive before React renders the state.
  const unsaved = useRef<string | null>(null)
  const edited = draft ?? (failed?.saved === value ? failed.text : null)

  const edit = (next: string | null): void => {
    unsaved.current = next
    setDraft(next)
    setFailed(null)
    setError(null)
  }

  /** Save the typed text. Returns the problem when the text was refused. */
  const commit = useCallback((): string | null => {
    if (unsaved.current === null) {
      return null
    }
    const typed = unsaved.current.trim()
    const next = complete?.(typed) ?? typed
    const problem = validate?.(next) ?? null
    if (problem !== null) {
      setError(problem)
      return problem
    }
    unsaved.current = null
    setDraft(null)
    setFailed(null)
    if (next !== value) {
      void onCommit(next).then((saved) => {
        if (!saved && unsaved.current === null) {
          setFailed({ saved: value, text: next })
        }
      })
    }
    return null
  }, [complete, onCommit, validate, value])

  // Leaving the section removes a focused field without a blur event.
  const leave = useRef<() => void>(commit)
  useEffect(() => {
    leave.current = () => {
      const problem = commit()
      if (problem !== null) {
        onRefused?.(problem)
      }
    }
  }, [commit, onRefused])
  useEffect(() => {
    // Neither a blur nor an unmount happens when the window itself closes.
    const stay = beforeDocumentCloses(() => leave.current())
    return () => {
      stay()
      leave.current()
    }
  }, [])

  const describedBy = [props['aria-describedby'], error === null ? undefined : errorId]
    .filter(Boolean)
    .join(' ')

  return (
    <>
      <Input
        {...props}
        aria-describedby={describedBy || undefined}
        aria-invalid={error === null ? props['aria-invalid'] : true}
        onBlur={commit}
        onChange={(event) => edit(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) {
            return
          }
          if (event.key === 'Enter') {
            unsaved.current ??= edited
            commit()
          } else if (event.key === 'Escape' && edited !== null) {
            // The field uses this Escape. A surrounding dialog must stay open.
            event.stopPropagation()
            edit(null)
          }
        }}
        value={edited ?? value}
      />
      {error === null ? null : (
        <p className="text-destructive text-sm" id={errorId} role="alert">
          {error}
        </p>
      )}
    </>
  )
}
