import { Input } from '@renderer/components/ui/input'
import { type ComponentProps, useCallback, useEffect, useId, useRef, useState } from 'react'

interface DraftInputProps
  extends Omit<ComponentProps<typeof Input>, 'defaultValue' | 'onBlur' | 'onChange' | 'onKeyDown'> {
  /** Save the trimmed text. Resolve to false when it was not saved, so the text stays in the field. */
  onCommit: (value: string) => Promise<boolean>
  /** Return a translated problem to keep the text unsaved, or null to accept it. */
  validate?: (value: string) => string | null
  value: string
}

/**
 * Text setting that saves once the user is done typing, not on each keystroke.
 *
 * Settings reload while the user types, so the typed text must not depend on the saved value.
 */
export function DraftInput({ onCommit, validate, value, ...props }: DraftInputProps) {
  const errorId = useId()
  // Null means that nothing is being edited and the field shows the saved value.
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Text typed since the last attempt to save. Events can arrive before React renders the state.
  const unsaved = useRef<string | null>(null)

  const edit = (next: string | null): void => {
    unsaved.current = next
    setDraft(next)
    setError(null)
  }

  const commit = useCallback((): void => {
    if (unsaved.current === null) {
      return
    }
    const next = unsaved.current.trim()
    const problem = validate?.(next) ?? null
    if (problem !== null) {
      setError(problem)
      return
    }
    unsaved.current = null
    setDraft(null)
    if (next === value) {
      return
    }
    void onCommit(next).then((saved) => {
      if (!saved && unsaved.current === null) {
        setDraft(next)
      }
    })
  }, [onCommit, validate, value])

  // Leaving the section removes a focused field without a blur event.
  const latestCommit = useRef(commit)
  useEffect(() => {
    latestCommit.current = commit
  }, [commit])
  useEffect(() => () => latestCommit.current(), [])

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
            unsaved.current ??= draft
            commit()
          } else if (event.key === 'Escape' && draft !== null) {
            // The field uses this Escape. A surrounding dialog must stay open.
            event.stopPropagation()
            edit(null)
          }
        }}
        value={draft ?? value}
      />
      {error === null ? null : (
        <p className="text-destructive text-sm" id={errorId} role="alert">
          {error}
        </p>
      )}
    </>
  )
}
