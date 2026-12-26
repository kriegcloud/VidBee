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

/** Where a confirmed link goes. Only `one-click` starts a download without another question. */
type SubmitRoute = 'collection' | 'one-click' | 'playlist' | 'profile' | 'single' | 'social'

/** Choose the route of a link, for the submission and for the words on its button. */
const resolveSubmitRoute = (
  url: string,
  options: {
    activeTab: AddUrlTab
    isOneClickDownloadEnabled: boolean
    opensCollections: boolean
    opensSocial: boolean
  }
): SubmitRoute => {
  const mappedSource = resolveMappedProfileSource(url)
  if (mappedSource && mappedSource.platform !== 'facebook') {
    return 'profile'
  }
  if (options.opensCollections && resolveCollectionProfile(url)) {
    return 'collection'
  }
  if (options.opensSocial && resolveSocialSource(url)) {
    return 'social'
  }
  if (
    isVscoGalleryUrl(url) ||
    isFacebookGalleryUrl(url) ||
    isTikTokPhotoUrl(url) ||
    isThreadsUrl(url) ||
    isPinterestUrl(url)
  ) {
    return 'one-click'
  }
  const { surface } = resolveDownloadWorkflow(url)
  if (surface === 'browser-profile' || surface === 'native-profile') {
    return 'profile'
  }
  if (surface === 'playlist' || options.activeTab === 'playlist') {
    return 'playlist'
  }
  return options.isOneClickDownloadEnabled ? 'one-click' : 'single'
}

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
  /** Whether confirming starts the downloads at once instead of opening a dialog first. */
  confirmStartsDownload: boolean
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
  const opensCollections = onParseCollection !== undefined
  const opensSocial = onParseSocial !== undefined
  const confirmStartsDownload =
    addUrlValues.length === 1
      ? resolveSubmitRoute(addUrlValues[0], {
          activeTab,
          isOneClickDownloadEnabled,
          opensCollections,
          opensSocial
        }) === 'one-click'
      : isOneClickDownloadEnabled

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
      const route = resolveSubmitRoute(trimmedUrl, {
        activeTab,
        isOneClickDownloadEnabled,
        opensCollections,
        opensSocial
      })

      if (route === 'one-click') {
        await submitOneClickUrls([trimmedUrl])
        return
      }
      if (route === 'playlist' && isPlaylistBusy) {
        return
      }

      setAddUrlPopoverOpen(false)
      if (route === 'profile') {
        await onParseProfile(trimmedUrl)
      } else if (route === 'collection') {
        await onParseCollection?.(trimmedUrl)
      } else if (route === 'social') {
        await onParseSocial?.(trimmedUrl)
      } else if (route === 'playlist') {
        await onParsePlaylist(trimmedUrl)
      } else {
        await onParseSingle(trimmedUrl)
      }
    },
    [
      activeTab,
      isOneClickDownloadEnabled,
      isPlaylistBusy,
      opensCollections,
      opensSocial,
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
    confirmStartsDownload,
    hasAddUrlValue,
    handleActiveTabChange,
    handleConfirmAddUrl,
    handleOpenAddUrlPopover,
    setAddUrlPopoverOpen,
    setAddUrlValue,
    submitUrl
  }
}
