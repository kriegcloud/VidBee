import { useNavigate } from '@tanstack/react-router'
import { failureCause, failureLine } from '@vidbee/downloader-core/DownloadFailure.model'
import { resolveDownloadPlatform } from '@vidbee/ui/lib/download-platform'
import { classifyDataTransfer } from '@vidbee/ui/lib/ingest'
import { shouldIgnoreAddUrlShortcutTarget } from '@vidbee/ui/lib/use-add-url-shortcut'
import * as A from 'effect/Array'
import * as HashSet from 'effect/HashSet'
import * as MutableHashSet from 'effect/MutableHashSet'
import * as Option from 'effect/Option'
import { useStore } from 'jotai'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { type ExternalToast, toast } from 'sonner'
import { ipcServices } from '../../lib/ipc'
import { logger } from '../../lib/logger'
import { type DownloadRecord, downloadRecordsAtom } from '../../store/downloads'
import {
  addMediaLinks,
  countPaste,
  hasNewLinks,
  type LinkOutcome,
  type PasteOutcome,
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

/** Messages about links that could not be added, with those that no later paste has settled. */
let warnings: readonly {
  readonly id: number | string
  readonly partyId: string
  readonly urls: readonly string[]
}[] = []

/** A new answer for a link replaces the earlier one. A message goes with the last of its links. */
const settleWarnings = (partyId: string, urls: readonly string[]) => {
  const answered = warnings.map((warning) =>
    warning.partyId === partyId
      ? { ...warning, urls: warning.urls.filter((url) => !urls.includes(url)) }
      : warning
  )
  warnings = answered.filter((warning) => warning.urls.length > 0)
  for (const { id } of answered.filter((warning) => warning.urls.length === 0)) {
    toast.dismiss(id)
  }
}

/** A signed address or the output of a tool can fill the screen. */
const shorten = (text: string): string => (text.length > 100 ? `${text.slice(0, 100)}…` : text)

/** Show the first links of a list, each on its own line. */
const firstLinks = (urls: readonly string[]): string =>
  [...urls.slice(0, 3).map(shorten), ...(urls.length > 3 ? ['…'] : [])].join('\n')
const toastAs = (kind: 'success' | 'error', message: string, options?: ExternalToast) =>
  toast[kind](message, options)
const linkList: ExternalToast = {
  duration: UNDO_DURATION,
  descriptionClassName: 'whitespace-pre-line [overflow-wrap:anywhere]'
}

/** Download pasted media links with the one-click settings and link them to the open party. */
export function usePartyPaste(party: { readonly id: string; readonly name: string } | undefined) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const store = useStore()

  const downloadsWith = (status: DownloadRecord['status']) =>
    HashSet.fromIterable(
      [...store.get(downloadRecordsAtom).values()]
        .filter((record) => record.status === status)
        .map((record) => record.id)
    )

  const cancelStarted = async (started: readonly string[]) => {
    // Cancelling a finished download has no effect. Its file stays in the history.
    const finished = downloadsWith('completed')
    await Promise.all(
      started
        .filter((id) => !HashSet.has(finished, id))
        .map((id) => ipcServices.download.cancelDownload(id))
    )
  }

  /** Report which of these downloads have failed, now and whenever another one does. */
  const followFailures = (
    started: readonly string[],
    report: (failed: readonly DownloadRecord[]) => void
  ) => {
    let reported = 0
    const check = () => {
      const failed = [...store.get(downloadRecordsAtom).values()].filter(
        ({ id, status }) => status === 'error' && started.includes(id)
      )
      if (failed.length > reported) {
        reported = failed.length
        report(failed)
      }
    }
    const stop = store.sub(downloadRecordsAtom, check)
    check()
    return stop
  }

  /** Why these downloads failed, in the words of Home. */
  const failedReason = (failed: readonly DownloadRecord[]): string => {
    const reasons = A.dedupe(
      failed.map(({ error, url }) => {
        const kind = Option.getOrNull(failureCause(error))?.kind
        return kind && kind !== 'other'
          ? t(`downloadNotice.reason.${kind}`, { site: resolveDownloadPlatform(url).label })
          : shorten(failureLine(error ?? ''))
      })
    )
    return reasons.length > 1 ? t('downloadNotice.different') : (reasons[0] ?? '')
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

  /** Unlink what a paste added. Its downloads stop also when that fails. */
  const reverse = async (partyId: string, started: readonly string[], link: LinkOutcome) => {
    try {
      if (hasNewLinks([partyId], link)) {
        await undoLink([partyId], link)
      }
    } finally {
      await cancelStarted(started)
    }
  }

  const undo = async (partyId: string, started: readonly string[], outcome: LinkOutcome) => {
    try {
      await reverse(partyId, started, outcome)
      toast.success(t('partyMedia.undone'))
    } catch (error) {
      logger.error('Failed to undo pasted party media:', error)
      toast.error(t(`parties.error_${failureCode(error)}`))
    }
  }

  const unconfirmedLinks = (name: string, urls: readonly string[]): ExternalToast => ({
    ...linkList,
    description: [name, t('partyMedia.unconfirmed', { count: urls.length }), firstLinks(urls)].join(
      '\n'
    )
  })

  /** Remove everything that a cancelled paste did before it stopped. */
  const takeBack = async (
    { id: partyId, name }: { readonly id: string; readonly name: string },
    { started, unlinked, link, unconfirmed }: PasteOutcome,
    finish: (kind: 'success' | 'error', message: string, options?: ExternalToast) => void
  ) => {
    try {
      await reverse(partyId, [...started, ...unlinked], link)
    } catch (error) {
      logger.error('Failed to take back a cancelled paste:', error)
      finish('error', t(`parties.error_${failureCode(error)}`))
      return
    }
    if (link.failure && unconfirmed.length > 0) {
      // Some of these may still run, so "Cancelled" would be wrong.
      const code = failureCode(link.failure.reason)
      finish('error', t(`parties.error_${code}`), unconfirmedLinks(name, unconfirmed))
    } else {
      finish('success', t('download.cancelled'))
    }
  }

  const ingest = async (urls: string[], target: { readonly id: string; readonly name: string }) => {
    const stopper = new AbortController()
    // Reading a link can take several network requests, so show at once that the paste arrived.
    const progress = toast.loading(t('partyMedia.checking', { name: target.name }), {
      action: {
        label: t('download.cancel'),
        onClick: (event) => {
          // The click would close the toast, but the request under way has to answer first.
          event.preventDefault()
          stopper.abort()
          toast.loading(t('partyMedia.cancelling'), { id: progress, action: undefined })
        }
      }
    })
    let shown = false
    /** The last message takes the place of the progress toast and of its Cancel button. */
    const finish = (kind: 'success' | 'error', message: string, options?: ExternalToast) => {
      const place = shown ? {} : { id: progress, action: undefined }
      shown = true
      return toast[kind](message, { ...place, ...options })
    }
    /** Say that these links were not added, until a later paste adds them. */
    const warn = (links: readonly string[], id: number | string) => {
      warnings = [...warnings, { id, partyId: target.id, urls: links }]
    }
    const outcome = await addMediaLinks(target.id, urls, stopper.signal)
    if (stopper.signal.aborted) {
      await takeBack(target, outcome, finish)
      return
    }
    settleWarnings(target.id, urls)
    const { started, unlinked, link, skipped, unconfirmed } = outcome
    const skippedAs = (reason: (typeof skipped)[number]['reason']) =>
      skipped.filter((row) => row.reason === reason).map(({ url }) => url)
    for (const reason of ['failed', 'collection'] as const) {
      const links = skippedAs(reason)
      if (links.length > 1) {
        warn(
          links,
          toast.error(t(`partyMedia.${reason}Many`, { count: links.length }), {
            ...linkList,
            description: firstLinks(links)
          })
        )
      } else if (links.length === 1) {
        const message = t(`partyMedia.${reason}`)
        const show = urls.length === 1 ? finish : toastAs
        warn(links, show('error', message, { description: links[0] }))
      }
    }
    const homeless = skippedAs('folder')
    if (homeless.length > 0) {
      const message = t('partyMedia.folder', { name: target.name })
      const options = { ...linkList, description: firstLinks(homeless) }
      const show = homeless.length === urls.length ? finish : toastAs
      warn(homeless, show('error', message, options))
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
      let unfollow: () => void = () => undefined
      const options: ExternalToast = {
        duration: UNDO_DURATION,
        description: description || undefined,
        action: hasNewLinks([target.id], link)
          ? {
              label: t('partyMedia.undo'),
              onClick: () => {
                unfollow()
                void undo(target.id, started, link)
              }
            }
          : undefined,
        onAutoClose: () => unfollow(),
        onDismiss: () => unfollow()
      }
      const id = finish('success', message, options)
      if (fresh > 0) {
        // "Downloading" is wrong as soon as one fails, so the failure takes its place.
        unfollow = followFailures(started, (failed) =>
          toast.error(t('partyMedia.startedFailed', { name, count: failed.length }), {
            ...options,
            description:
              [failedReason(failed), description].filter(Boolean).join('\n') || undefined,
            descriptionClassName: linkList.descriptionClassName,
            id
          })
        )
      }
    } else if (link.taskIds.length > 0) {
      finish('error', t('partyMedia.noFiles'))
    }
    if (link.failure) {
      const { reason } = link.failure
      logger.error('Failed to add pasted links to a party:', reason)
      const message = t(`parties.error_${failureCode(reason)}`)
      if (unlinked.length > 0) {
        const id = finish('error', message, {
          duration: UNDO_DURATION,
          description: t('partyMedia.notLinked', { name: target.name }),
          action: { label: t('download.cancel'), onClick: () => void cancel(unlinked) }
        })
        warn(urls, id)
      } else if (unconfirmed.length > 0) {
        warn(unconfirmed, finish('error', message, unconfirmedLinks(target.name, unconfirmed)))
      } else {
        warn(urls, finish('error', message, { description: target.name }))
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
        search: { link: profiles.join('\n') },
        resetScroll: false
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
