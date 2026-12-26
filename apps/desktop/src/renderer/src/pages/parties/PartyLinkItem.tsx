import { ContextMenuItem } from '@vidbee/ui/components/ui/context-menu'
import { atom, useSetAtom } from 'jotai'
import { UsersRound } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

/** Download IDs waiting for a party choice. Every screen opens the same dialog through this value. */
export const partyLinkRequestAtom = atom<readonly string[] | null>(null)

export function PartyLinkItem({ taskIds }: { taskIds: readonly string[] }) {
  const { t } = useTranslation()
  const request = useSetAtom(partyLinkRequestAtom)
  const picked = useRef<readonly string[]>(undefined)
  // A closing menu gives the focus back to its row. The dialog opens after that, so it can take the
  // focus and return it to the row later.
  useEffect(
    () => () => {
      const ids = picked.current
      if (ids) {
        setTimeout(() => request(ids))
      }
    },
    [request]
  )
  return (
    <ContextMenuItem
      disabled={taskIds.length === 0}
      onSelect={() => {
        picked.current = taskIds
      }}
    >
      <UsersRound aria-hidden="true" className="size-4" />
      {t('partyMedia.link')}
    </ContextMenuItem>
  )
}
