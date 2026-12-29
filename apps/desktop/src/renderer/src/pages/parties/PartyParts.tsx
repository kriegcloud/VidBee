import { Link } from '@tanstack/react-router'
import { Fragment, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Summary } from '../../../../shared/Parties.model'

/** The files that a count opens. */
export type PartyFiles = 'library' | 'waiting' | 'unavailable'
type Counts = Pick<Summary, 'items' | 'waiting' | 'unavailable'> & { withheld?: number }

const parts = [
  { files: 'library', count: 'items', text: 'inLibrary', open: 'filesShow' },
  { files: 'waiting', count: 'waiting', text: 'waitingForYou', open: 'filesReview' },
  { files: 'unavailable', count: 'unavailable', text: 'notOnDisk', open: 'filesShow' }
] as const

/** Name every group of files. Each count opens exactly its files, and an empty group is left out. */
export function PartyParts({
  counts,
  library = true,
  partyId,
  link,
  directoryEntry,
  onFollow,
  onOpen
}: {
  counts: Counts
  library?: boolean
  /** Without a handler each count links to the party and opens its files there. */
  partyId?: string
  link?: string
  directoryEntry?: string
  onFollow?: () => void
  onOpen?: (files: PartyFiles) => void
}) {
  const { t } = useTranslation()
  const shown: { key: string; content: ReactNode }[] = parts
    .filter((part) => (part.files === 'library' ? library : counts[part.count] > 0))
    .map((part) => {
      const count = counts[part.count]
      const text = t(`parties.${part.text}`, { count })
      // The name starts with the visible words, so that voice control finds it by them.
      const label = t(`parties.${part.open}`, { files: text })
      return {
        key: part.files,
        content:
          partyId === undefined ? (
            <button aria-label={label} onClick={() => onOpen?.(part.files)} type="button">
              {text}
            </button>
          ) : (
            <Link
              aria-label={label}
              onClick={onFollow}
              params={{ partyId }}
              search={link ? { link } : {}}
              state={(previous) => ({
                ...previous,
                partyFiles: part.files,
                partyDirectory: directoryEntry
              })}
              to="/parties/$partyId"
            >
              {text}
            </Link>
          )
      }
    })
  if (counts.withheld) {
    // These files stay hidden until they are verified, so there is no list to open.
    shown.push({
      key: 'withheld',
      content: <span>{t('parties.beingChecked', { count: counts.withheld })}</span>
    })
  }
  return (
    <span className="party-parts">
      {shown.map(({ key, content }, index) => (
        <Fragment key={key}>
          {index > 0 && <span aria-hidden="true">·</span>}
          {content}
        </Fragment>
      ))}
    </span>
  )
}

/** Read the files that a directory count asked for from the history entry it created. */
export const requestedFiles = (state: object): PartyFiles | undefined => {
  const value = 'partyFiles' in state ? state.partyFiles : undefined
  return parts.find((part) => part.files === value)?.files
}
