import { useNavigate } from '@tanstack/react-router'
import { classifyDataTransfer } from '@vidbee/ui/lib/ingest'
import { shouldIgnoreAddUrlShortcutTarget } from '@vidbee/ui/lib/use-add-url-shortcut'
import * as MutableHashSet from 'effect/MutableHashSet'
import { useStore } from 'jotai'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { type ExternalToast, toast } from 'sonner'
import { ipcServices } from '../../lib/ipc'
import { logger } from '../../lib/logger'
import { downloadRecordsAtom } from '../../store/downloads'
import {
  addMediaLinks,
  countPaste,
  hasNewLinks,
  type LinkOutcome,
  UNDO_DURATION,
  undoLink
} from './PartyMediaLinks.model'
import { failureCode } from './PartyQueries'

/** A focused checkbox or button takes no text, so a paste there still belongs to the page. */
const takesText = (target: EventTarget | null): boolean =>
  shouldIgnoreAddUrlShortcutTarget(target) &&
  !(target instanceof HTMLInputElement && ['checkbox', 'radio', 'button'].includes(target.type))

/** Addresses that a paste is still handling, each with its party. */
const inFlight = MutableHashSet.empty<string>()
const flightKey = (partyId: string, url: string) => JSON.stringify([partyId, url])

/** Show the first links of a list, each on its own line. A signed address can fill the screen. */
const firstLinks = (urls: readonly string[]): string =>
  [
    ...urls.slice(0, 3).map((url) => (url.length > 100 ? `${url.slice(0, 100)}…` : url)),
    ...(urls.length > 3 ? ['…'] : [])
  ].join('\n')
const linkList: ExternalToast = {
  duration: UNDO_DURATION,
  descriptionClassName: 'whitespace-pre-line [overflow-wrap:anywhere]'
}

/** Download pasted media links with the one-click settings and link them to the open party. */
export function usePartyPaste(party: { readonly id: string; readonly name: string } | undefined) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const store = useStore()

  const cancelStarted = async (started: readonly string[]) => {
    // Cancelling a finished download has no effect. Its file stays in the history.
    const finished = [...store.get(downloadRecordsAtom).values()]
      .filter((record) => record.status === 'completed')
      .map((record) => record.id)
    await Promise.all(
      started
        .filter((id) => !finished.includes(id))
        .map((id) => ipcServices.download.cancelDownload(id))
    )
  }

  const cancel = async (started: readonly string[]) => {
    try {
      await cancelStarted(started)
      toast.success(t('download.cancelled'))
    } catch (error) {
      logger.error('Failed to cancel pasted downloads:', error)
      toast.error(t(`parties.error_${failureCode(error)}`))
    }
  }

  const undo = async (partyId: string, started: readonly string[], outcome: LinkOutcome) => {
    try {
      await undoLink([partyId], outcome)
      await cancelStarted(started)
      toast.success(t('partyMedia.undone'))
    } catch (error) {
      logger.error('Failed to undo pasted party media:', error)
      toast.error(t(`parties.error_${failureCode(error)}`))
    }
  }

  const ingest = async (urls: string[], target: { readonly id: string; readonly name: string }) => {
    // Reading a link can take several network requests, so show at once that the paste arrived.
    const progress = toast.loading(t('partyMedia.checking', { name: target.name }))
    let shown = false
    /** The last message takes the place of the progress toast. */
    const finish = (kind: 'success' | 'error', message: string, options?: ExternalToast) => {
      toast[kind](message, shown ? options : { ...options, id: progress })
      shown = true
    }
    const outcome = await addMediaLinks(target.id, urls)
    const { started, unlinked, link, skipped, unconfirmed } = outcome
    const skippedAs = (reason: (typeof skipped)[number]['reason']) =>
      skipped.filter((row) => row.reason === reason).map(({ url }) => url)
    for (const reason of ['failed', 'collection'] as const) {
      const links = skippedAs(reason)
      if (links.length > 1) {
        toast.error(t(`partyMedia.${reason}Many`, { count: links.length }), {
          ...linkList,
          description: firstLinks(links)
        })
      } else if (links.length === 1) {
        const message = t(`partyMedia.${reason}`)
        if (urls.length === 1) {
          finish('error', message, { description: links[0] })
        } else {
          toast.error(message, { description: links[0] })
        }
      }
    }
    const { total, fresh, queued, finished } = countPaste(outcome)
    if (total > 0) {
      const name = target.name
      const known = [
        ...(queued > 0 ? [t('partyMedia.queuedCount', { count: queued })] : []),
        ...(finished > 0 ? [t('partyMedia.existingCount', { count: finished })] : [])
      ]
      let message = t('partyMedia.linked', { names: name, count: total })
      let description = known.join(' ')
      if (fresh > 0) {
        message = t('partyMedia.started', { count: fresh, name })
      } else if (known.length === 1) {
        message = t(queued > 0 ? 'partyMedia.queued' : 'partyMedia.existing', { name })
        description = ''
      }
      finish('success', message, {
        duration: UNDO_DURATION,
        description: description || undefined,
        action: hasNewLinks([target.id], link)
          ? {
              label: t('partyMedia.undo'),
              onClick: () => void undo(target.id, started, link)
            }
          : undefined
      })
    } else if (link.taskIds.length > 0) {
      finish('error', t('partyMedia.noFiles'))
    }
    if (link.failure) {
      const { reason } = link.failure
      logger.error('Failed to add pasted links to a party:', reason)
      const message = t(`parties.error_${failureCode(reason)}`)
      if (unlinked.length > 0) {
        finish('error', message, {
          duration: UNDO_DURATION,
          description: t('partyMedia.notLinked', { name: target.name }),
          action: { label: t('download.cancel'), onClick: () => void cancel(unlinked) }
        })
      } else if (unconfirmed.length > 0) {
        const hint = t('partyMedia.unconfirmed', { count: unconfirmed.length })
        finish('error', message, {
          ...linkList,
          description: `${hint}\n${firstLinks(unconfirmed)}`
        })
      } else {
        finish('error', message)
      }
    }
    if (!shown) {
      toast.dismiss(progress)
    }
    const profiles = skippedAs('profile')
    // Reading the links can take a while. Do not call the user back to a page they have left.
    if (profiles.length > 0 && mounted.current) {
      void navigate({
        to: '/parties/$partyId',
        params: { partyId: target.id },
        search: { link: profiles.join('\n') }
      })
    }
  }

  const latest = useRef({ ingest, party })
  latest.current = { ingest, party }
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    const handlePaste = (event: ClipboardEvent) => {
      const { ingest: run, party: target } = latest.current
      if (
        !(target && event.clipboardData) ||
        event.defaultPrevented ||
        takesText(event.target) ||
        document.querySelector('[role="dialog"], [role="menu"]')
      ) {
        return
      }
      const { urls } = classifyDataTransfer(event.clipboardData)
      if (urls.length > 0) {
        event.preventDefault()
        const fresh = urls.filter((url) => !MutableHashSet.has(inFlight, flightKey(target.id, url)))
        if (fresh.length === 0) {
          return
        }
        for (const url of fresh) {
          MutableHashSet.add(inFlight, flightKey(target.id, url))
        }
        void run(fresh, target).finally(() => {
          for (const url of fresh) {
            MutableHashSet.remove(inFlight, flightKey(target.id, url))
          }
        })
      }
    }
    window.addEventListener('paste', handlePaste)
    return () => {
      mounted.current = false
      window.removeEventListener('paste', handlePaste)
    }
  }, [])
}
