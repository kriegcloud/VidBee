import { resolveMappedProfileSource } from '@vidbee/downloader-core/mapped-profile-source'
import { resolveSocialSource } from '@vidbee/downloader-core/social-media'
import { isTikTokShortLink } from '@vidbee/downloader-core/tiktok-short-link'
import { useCallback, useRef, useState } from 'react'
import { resolveDownloadWorkflow } from './download-workflow'
import { classifyIngestText } from './ingest'
import {
  isFacebookGalleryUrl,
  isPinterestUrl,
  isThreadsUrl,
  isTikTokPhotoUrl,
  isVscoGalleryUrl,
  resolveCollectionProfile
} from './url-kind'

const isLikelyUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/** Expand share-sheet links so photo posts route like their canonical URL. */
const resolveSubmittedUrl = async (
  url: string,
  onResolveUrl: ((url: string) => Promise<string>) | undefined
): Promise<string> => {
  if (!(onResolveUrl && isTikTokShortLink(url))) {
    return url
  }
  try {
    return (await onResolveUrl(url)).trim() || url
  } catch {
    return url
  }
}

type AddUrlTab = 'single' | 'playlist' | 'profile'

interface UseAddUrlInteractionOptions {
  activeTab: AddUrlTab
  sourceUrl: string
  isOneClickDownloadEnabled: boolean
  isPlaylistBusy: boolean
  isProfileBusy: boolean
  onActiveTabChange: (tab: AddUrlTab) => void
  onEmptyUrl: () => void
  onInvalidUrl: () => void
  onOneClickDownload: (url: string) => Promise<boolean | undefined> | Promise<void> | boolean | void
  onParseSocial?: (url: string) => Promise<void> | void
  onParseCollection?: (url: string) => Promise<void> | void
  onParseProfile: (url: string) => Promise<void> | void
  onParsePlaylist: (url: string) => Promise<void> | void
  onParseSingle: (url: string) => Promise<void> | void
  /** Expands short links (for example `vm.tiktok.com`) before routing. */
  onResolveUrl?: (url: string) => Promise<string>
}

interface UseAddUrlInteractionResult {
  isSubmitting: boolean
  addUrlPopoverOpen: boolean
  addUrlValue: string
  batchRequiresOneClick: boolean
  canConfirmAddUrl: boolean
  hasAddUrlValue: boolean
  handleActiveTabChange: (tab: AddUrlTab) => Promise<void>
  handleConfirmAddUrl: () => Promise<void>
  handleOpenAddUrlPopover: () => Promise<void>
  setAddUrlPopoverOpen: (open: boolean) => void
  setAddUrlValue: (value: string) => void
  submitUrl: (rawUrl: string) => Promise<void>
}

export const useAddUrlInteraction = ({
  activeTab,
  sourceUrl,
  isOneClickDownloadEnabled,
  isPlaylistBusy,
  isProfileBusy,
  onActiveTabChange,
  onEmptyUrl,
  onInvalidUrl,
  onOneClickDownload,
  onParseSocial,
  onParseCollection,
  onParseProfile,
  onParsePlaylist,
  onParseSingle,
  onResolveUrl
}: UseAddUrlInteractionOptions): UseAddUrlInteractionResult => {
  const [addUrlPopoverOpen, setAddUrlPopoverOpen] = useState(false)
  const [addUrlValue, setAddUrlValue] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  /** The links of the running submission, or null while none runs. */
  const submittingRef = useRef<string[] | null>(null)

  const trimmedAddUrlValue = addUrlValue.trim()
  const hasAddUrlValue = trimmedAddUrlValue.length > 0
  const addUrlValues = classifyIngestText(trimmedAddUrlValue).urls
  const batchRequiresOneClick = addUrlValues.length > 1 && !isOneClickDownloadEnabled
  const canConfirmAddUrl = addUrlValues.length > 0 && !batchRequiresOneClick

  /** Fetch the current source in the selected mode instead of exposing an empty tab. */
  const handleActiveTabChange = useCallback(
    async (tab: AddUrlTab) => {
      if (tab === activeTab || isPlaylistBusy || isProfileBusy) {
        return
      }
      onActiveTabChange(tab)
      if (tab === 'profile') {
        // The profile tab keeps its own URL field and explicit inspect action.
        return
      }
      const trimmedUrl = sourceUrl.trim()
      if (!trimmedUrl) {
        return
      }
      if (tab === 'playlist') {
        await onParsePlaylist(trimmedUrl)
        return
      }
      await onParseSingle(trimmedUrl)
    },
    [
      activeTab,
      sourceUrl,
      isPlaylistBusy,
      isProfileBusy,
      onActiveTabChange,
      onParsePlaylist,
      onParseSingle
    ]
  )

  /**
   * Submit the links one by one. Accepted tasks fly from the open popover, which stays open with
   * the links that did not start. Links that arrive meanwhile, as from a paste, wait their turn.
   */
  const submitOneClickUrls = useCallback(
    async (urls: string[]) => {
      const running = submittingRef.current
      if (running) {
        running.push(...urls.filter((nextUrl) => !running.includes(nextUrl)))
        return
      }
      const links = [...urls]
      submittingRef.current = links
      setIsSubmitting(true)
      const notStarted: string[] = []
      try {
        // The loop also reaches the links that are added while it runs.
        for (const nextUrl of links) {
          if ((await onOneClickDownload(nextUrl)) === false) {
            notStarted.push(nextUrl)
          }
        }
        if (links.length > 1 || notStarted.length > 0) {
          setAddUrlValue(notStarted.join('\n'))
        }
      } finally {
        if (notStarted.length === 0) {
          setAddUrlPopoverOpen(false)
        }
        submittingRef.current = null
        setIsSubmitting(false)
      }
    },
    [onOneClickDownload]
  )

  const handleOpenAddUrlPopover = useCallback(async () => {
    setAddUrlPopoverOpen(true)
    if (!navigator.clipboard?.readText) {
      setAddUrlValue('')
      return
    }

    try {
      const text = await navigator.clipboard.readText()
      const trimmedText = text.trim()
      setAddUrlValue(classifyIngestText(trimmedText).urls.length > 0 ? trimmedText : '')
    } catch {
      setAddUrlValue('')
    }
  }, [])

  /**
   * Route a confirmed URL into one-click download or the parse dialog.
   */
  const submitUrl = useCallback(
    async (rawUrl: string) => {
      const inputUrl = rawUrl.trim()
      if (!inputUrl) {
        onEmptyUrl()
        return
      }
      if (!isLikelyUrl(inputUrl)) {
        onInvalidUrl()
        return
      }

      const trimmedUrl = await resolveSubmittedUrl(inputUrl, onResolveUrl)
      const mappedSource = resolveMappedProfileSource(trimmedUrl)

      if (mappedSource && mappedSource.platform !== 'facebook') {
        setAddUrlPopoverOpen(false)
        await onParseProfile(trimmedUrl)
        return
      }

      if (resolveCollectionProfile(trimmedUrl) && onParseCollection) {
        setAddUrlPopoverOpen(false)
        await onParseCollection(trimmedUrl)
        return
      }

      if (resolveSocialSource(trimmedUrl) && onParseSocial) {
        setAddUrlPopoverOpen(false)
        await onParseSocial(trimmedUrl)
        return
      }

      if (
        isVscoGalleryUrl(trimmedUrl) ||
        isFacebookGalleryUrl(trimmedUrl) ||
        isTikTokPhotoUrl(trimmedUrl) ||
        isThreadsUrl(trimmedUrl) ||
        isPinterestUrl(trimmedUrl)
      ) {
        await submitOneClickUrls([trimmedUrl])
        return
      }

      const workflow = resolveDownloadWorkflow(trimmedUrl)
      if (workflow.surface === 'browser-profile' || workflow.surface === 'native-profile') {
        setAddUrlPopoverOpen(false)
        await onParseProfile(trimmedUrl)
        return
      }

      if (workflow.surface === 'playlist') {
        if (isPlaylistBusy) {
          return
        }
        setAddUrlPopoverOpen(false)
        await onParsePlaylist(trimmedUrl)
        return
      }

      if (activeTab === 'playlist') {
        if (isPlaylistBusy) {
          return
        }
        setAddUrlPopoverOpen(false)
        await onParsePlaylist(trimmedUrl)
        return
      }

      if (isOneClickDownloadEnabled) {
        await submitOneClickUrls([trimmedUrl])
        return
      }

      setAddUrlPopoverOpen(false)
      await onParseSingle(trimmedUrl)
    },
    [
      activeTab,
      isOneClickDownloadEnabled,
      isPlaylistBusy,
      onEmptyUrl,
      onInvalidUrl,
      onParseSocial,
      onParseCollection,
      onParseProfile,
      submitOneClickUrls,
      onParsePlaylist,
      onParseSingle,
      onResolveUrl
    ]
  )

  /** Queue multiline input in one-click mode, or route a single URL through the standard flow. */
  const handleConfirmAddUrl = useCallback(async () => {
    const urls = classifyIngestText(addUrlValue).urls
    if (urls.length === 0) {
      await submitUrl(addUrlValue)
      return
    }

    if (urls.length > 1) {
      if (!isOneClickDownloadEnabled) {
        return
      }
      await submitOneClickUrls(urls)
      return
    }

    await submitUrl(urls[0])
  }, [addUrlValue, isOneClickDownloadEnabled, submitOneClickUrls, submitUrl])

  return {
    isSubmitting,
    addUrlPopoverOpen,
    addUrlValue,
    batchRequiresOneClick,
    canConfirmAddUrl,
    hasAddUrlValue,
    handleActiveTabChange,
    handleConfirmAddUrl,
    handleOpenAddUrlPopover,
    setAddUrlPopoverOpen,
    setAddUrlValue,
    submitUrl
  }
}
