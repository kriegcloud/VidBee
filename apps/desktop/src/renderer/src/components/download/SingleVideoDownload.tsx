import { Button } from '@renderer/components/ui/button'
import { Label } from '@renderer/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@renderer/components/ui/radio-group'
import { RemoteImage } from '@renderer/components/ui/remote-image'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { TabItem, Tabs, TabsList } from '@renderer/components/ui/tabs'
import { cn } from '@renderer/lib/utils'
import type { VideoFormat, VideoInfo } from '@shared/types'
import { TimeRangeOptions } from '@vidbee/ui/components/ui/time-range-options'
import { useAtom } from 'jotai'
import { ExternalLink, Loader2, Settings2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { settingsAtom } from '../../store/settings'
import { pickPreferredAudioFormatId } from './audio-format-preferences'
import { DownloadParseErrorBanner } from './DownloadParseErrorBanner'
import { filterFormatsByType, getDisplayFormats } from './format-presentation'
import {
  singleVideoCodecs,
  singleVideoContainers,
  singleVideoFilteredFormats,
  singleVideoFormatDurationLabel,
  singleVideoFormatLabels,
  singleVideoFormatsByCodec,
  singleVideoFormatsByContainer,
  singleVideoFramerates,
  singleVideoPublishFormats,
  singleVideoScheduleCodec,
  singleVideoScheduleContainer,
  singleVideoScheduleFps
} from './SingleVideoDownloadPresentation.model'

export interface SingleVideoState {
  title: string
  activeTab: 'video' | 'audio'
  selectedVideoFormat: string
  selectedAudioFormat: string
  customDownloadPath: string
  startTime: string
  endTime: string
  selectedContainer?: string
  selectedCodec?: string
  selectedFps?: string
  /** The filters leave no format to choose, although one was selected before. */
  nothingListed?: boolean
}

interface SingleVideoDownloadProps {
  loading: boolean
  error: string | null
  videoInfo: VideoInfo | null
  state: SingleVideoState
  feedbackSourceUrl?: string | null
  ytDlpCommand?: string
  onStateChange: (state: Partial<SingleVideoState>) => void
  onEditLink?: () => void
}

const formatDuration = singleVideoFormatDurationLabel

interface FormatListProps {
  formats: VideoFormat[]
  /** What an empty list says. */
  emptyText: string
  type: 'video' | 'audio'
  codec?: string
  selectedFormat: string
  nothingListed: boolean
  onFormatChange: (formatId: string) => void
  onNothingListedChange: (nothingListed: boolean) => void
}

/** Render the selectable quality list for the current container/codec filters. */
const FormatList = ({
  formats,
  emptyText,
  type,
  codec,
  selectedFormat,
  nothingListed,
  onFormatChange,
  onNothingListedChange
}: FormatListProps) => {
  const { t } = useTranslation()
  const [settings] = useAtom(settingsAtom)
  // null until the effect below has filtered the formats once.
  const [videoFormats, setVideoFormats] = useState<VideoFormat[] | null>(null)
  const [audioFormats, setAudioFormats] = useState<VideoFormat[] | null>(null)

  useEffect(() => {
    singleVideoPublishFormats({
      formats,
      type,
      codec,
      selectedFormat,
      preset: settings.oneClickQuality,
      preferredLanguage: settings.preferredAudioLanguage,
      getDisplayFormats,
      pickPreferredAudioFormatId,
      setVideoFormats,
      setAudioFormats,
      onFormatChange
    })
  }, [
    formats,
    settings.oneClickQuality,
    type,
    selectedFormat,
    onFormatChange,
    codec,
    settings.preferredAudioLanguage
  ])

  const {
    formatSize,
    formatVideoQuality,
    formatAudioQuality,
    formatVideoDetail,
    formatAudioDetail
  } = singleVideoFormatLabels(t)

  const list = type === 'video' ? videoFormats : audioFormats

  // Without a selected format Download is off anyway.
  const hidesSelection = list ? list.length === 0 && selectedFormat !== '' : undefined
  useEffect(() => {
    // The list is also empty for a moment after a change of the tab, so the selection stays.
    if (hidesSelection !== undefined && hidesSelection !== nothingListed) {
      onNothingListedChange(hidesSelection)
    }
  }, [hidesSelection, nothingListed, onNothingListedChange])

  if (!list) {
    return null
  }
  if (list.length === 0) {
    return (
      <p className="px-2.5 py-2 text-muted-foreground text-xs" role="status">
        {emptyText}
      </p>
    )
  }

  return (
    <RadioGroup
      aria-label={t('download.selectFormat')}
      className="w-full gap-0.5"
      onValueChange={onFormatChange}
      value={selectedFormat}
    >
      {list.map((format) => {
        const qualityLabel =
          type === 'video' ? formatVideoQuality(format) : formatAudioQuality(format)
        const detailLabel = type === 'video' ? formatVideoDetail(format) : formatAudioDetail(format)
        const language = format.language?.trim()
        const sizeLabel = formatSize(format.filesize || format.filesize_approx)
        const isSelected = selectedFormat === format.format_id

        return (
          <label
            className={cn(
              'relative flex cursor-pointer items-center rounded-md px-2.5 py-2 transition-colors duration-150 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-inset',
              isSelected ? 'bg-muted' : 'hover:bg-muted/60'
            )}
            htmlFor={`${type}-${format.format_id}`}
            key={format.format_id}
          >
            <RadioGroupItem
              className="sr-only"
              id={`${type}-${format.format_id}`}
              value={format.format_id}
            />

            <div className="grid min-w-0 flex-1 grid-cols-[5.5rem_minmax(0,1fr)_4.5rem] items-center gap-3">
              <span className="font-medium text-sm tabular-nums">
                <bdi>{qualityLabel}</bdi>
              </span>

              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate text-muted-foreground text-xs">
                  <bdi>{detailLabel}</bdi>
                </span>
                {language && (
                  <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-medium text-[10px] text-muted-foreground uppercase">
                    {language}
                  </span>
                )}
              </div>

              <span className="text-end text-muted-foreground text-xs tabular-nums">
                <bdi>{sizeLabel}</bdi>
              </span>
            </div>
          </label>
        )
      })}
    </RadioGroup>
  )
}

export function SingleVideoDownload({
  loading,
  error,
  videoInfo,
  state,
  feedbackSourceUrl,
  ytDlpCommand,
  onStateChange,
  onEditLink
}: SingleVideoDownloadProps) {
  const { t } = useTranslation()
  const [showAdvanced, setShowAdvanced] = useState(false)

  const { title, activeTab, selectedContainer, selectedCodec, selectedFps, startTime, endTime } =
    state
  const displayTitle = title || videoInfo?.title || t('download.fetchingVideoInfo')

  const relevantFormats = useMemo(() => {
    if (!videoInfo?.formats) {
      return []
    }
    return filterFormatsByType(videoInfo.formats, activeTab)
  }, [videoInfo?.formats, activeTab])

  const missingText =
    activeTab === 'video' ? t('download.linkHasNoVideo') : t('download.linkHasNoAudio')
  const emptyText = relevantFormats.length > 0 ? t('download.noMatchingFormats') : missingText

  const containers = useMemo(() => singleVideoContainers(relevantFormats), [relevantFormats])

  useEffect(
    () =>
      singleVideoScheduleContainer({
        containers,
        selectedContainer,
        activeTab,
        onStateChange,
        schedule: (callback) => {
          const timer = setTimeout(callback, 0)
          return () => clearTimeout(timer)
        }
      }),
    [containers, selectedContainer, activeTab, onStateChange]
  )

  const formatsByContainer = useMemo(
    () => singleVideoFormatsByContainer({ relevantFormats, selectedContainer }),
    [relevantFormats, selectedContainer]
  )

  const codecs = useMemo(
    () => singleVideoCodecs({ formatsByContainer, activeTab }),
    [formatsByContainer, activeTab]
  )

  useEffect(
    () =>
      singleVideoScheduleCodec({
        codecs,
        selectedCodec,
        onStateChange,
        schedule: (callback) => {
          const timer = setTimeout(callback, 0)
          return () => clearTimeout(timer)
        }
      }),
    [codecs, selectedCodec, onStateChange]
  )

  const formatsByCodec = useMemo(
    () => singleVideoFormatsByCodec({ formatsByContainer, selectedCodec, activeTab }),
    [formatsByContainer, selectedCodec, activeTab]
  )

  const framerates = useMemo(
    () => singleVideoFramerates({ formatsByCodec, activeTab }),
    [formatsByCodec, activeTab]
  )

  useEffect(() => {
    if (selectedContainer && !containers.includes(selectedContainer)) {
      // Left over from the other tab. The frame rates are known once the container has changed.
      return
    }
    return singleVideoScheduleFps({
      framerates,
      selectedFps,
      activeTab,
      onStateChange,
      schedule: (callback) => {
        const timer = setTimeout(callback, 0)
        return () => clearTimeout(timer)
      }
    })
  }, [containers, framerates, selectedContainer, selectedFps, activeTab, onStateChange])

  const filteredFormats = useMemo(
    () => singleVideoFilteredFormats({ formatsByCodec, selectedFps, activeTab }),
    [formatsByCodec, selectedFps, activeTab]
  )

  const hasParseResult = Boolean(loading || error || videoInfo)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!hasParseResult && (
        <div className="flex min-h-[140px] flex-col items-center justify-center rounded-md border border-border/70 border-dashed bg-muted/20 px-6 text-center">
          <p className="text-muted-foreground text-sm">{t('download.enterUrl')}</p>
        </div>
      )}

      {loading && !error && (
        <div className="flex min-h-[140px] flex-col items-center justify-center gap-3 rounded-md border border-border/70 border-dashed bg-muted/20">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-muted-foreground text-sm">{t('download.fetchingVideoInfo')}</p>
        </div>
      )}

      {error && (
        <DownloadParseErrorBanner
          error={error}
          onEditLink={onEditLink}
          showFeedback
          sourceUrl={feedbackSourceUrl}
          title={t('errors.fetchInfoFailed')}
          ytDlpCommand={ytDlpCommand}
        />
      )}

      {!loading && videoInfo && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2.5 rounded-md border border-border/70 border-dashed bg-muted/20 p-2">
            <div className="relative aspect-video w-24 shrink-0 overflow-hidden rounded-md bg-muted">
              <RemoteImage
                alt={displayTitle}
                className="h-full w-full object-cover"
                src={videoInfo.thumbnail}
              />
            </div>

            <div className="min-w-0 flex-1">
              <h2 className="line-clamp-2 font-medium text-sm leading-snug" dir="auto">
                {displayTitle}
              </h2>
              <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
                {videoInfo.uploader && (
                  <span className="truncate" dir="auto">
                    {videoInfo.uploader}
                  </span>
                )}
                {videoInfo.uploader && videoInfo.duration ? <span>·</span> : null}
                {videoInfo.duration ? (
                  <span className="shrink-0 tabular-nums">
                    {formatDuration(videoInfo.duration)}
                  </span>
                ) : null}
                {videoInfo.webpage_url && (
                  <a
                    aria-label={t('download.metadata.source')}
                    className="shrink-0 transition-colors hover:text-foreground"
                    href={videoInfo.webpage_url}
                    rel="noreferrer"
                    target="_blank"
                  >
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <Tabs
              onValueChange={(value) => onStateChange({ activeTab: value as 'video' | 'audio' })}
              size="compact"
              value={activeTab}
            >
              <TabsList
                aria-label={t('playlist.downloadType')}
                className="rounded-md [&>div]:rounded-md"
              >
                <TabItem label={t('download.video')} value="video" />
                <TabItem label={t('download.audio')} value="audio" />
              </TabsList>
            </Tabs>

            <Button
              aria-label={t('advancedOptions.title')}
              aria-pressed={showAdvanced}
              className={cn(
                'h-7 w-7 shrink-0 rounded-md bg-muted p-0 text-muted-foreground transition-colors duration-150',
                showAdvanced && 'text-foreground'
              )}
              onClick={() => setShowAdvanced(!showAdvanced)}
              size="sm"
              title={t('advancedOptions.title')}
              variant="ghost"
            >
              <Settings2 className="h-3.5 w-3.5" />
            </Button>
          </div>

          {showAdvanced && (
            <div className="space-y-3 rounded-md bg-muted/40 p-3">
              <div
                className={cn('grid gap-2', activeTab === 'video' ? 'grid-cols-3' : 'grid-cols-2')}
              >
                <div className="min-w-0 space-y-1">
                  <Label
                    className="font-medium text-muted-foreground text-xs"
                    htmlFor="download-filter-container"
                  >
                    {t('download.metadata.format')}
                  </Label>
                  <Select
                    disabled={containers.length <= 1}
                    onValueChange={(value) => onStateChange({ selectedContainer: value })}
                    value={selectedContainer || ''}
                  >
                    <SelectTrigger className="h-7 text-xs" id="download-filter-container">
                      <SelectValue placeholder={t('download.metadata.format')} />
                    </SelectTrigger>
                    <SelectContent>
                      {containers.map((ext) => (
                        <SelectItem className="text-xs" key={ext} value={ext}>
                          {ext.toUpperCase()}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="min-w-0 space-y-1">
                  <Label
                    className="font-medium text-muted-foreground text-xs"
                    htmlFor="download-filter-codec"
                  >
                    {t('download.metadata.codec')}
                  </Label>
                  <Select
                    disabled={codecs.length <= 1}
                    onValueChange={(value) => onStateChange({ selectedCodec: value })}
                    value={selectedCodec || 'auto'}
                  >
                    <SelectTrigger className="h-7 text-xs" id="download-filter-codec">
                      <SelectValue placeholder={t('download.codecAuto')} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem className="text-xs" value="auto">
                        {t('download.codecAuto')}
                      </SelectItem>
                      {codecs.map((codecName) => (
                        <SelectItem className="text-xs" key={codecName} value={codecName}>
                          {codecName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {activeTab === 'video' && (
                  <div className="min-w-0 space-y-1">
                    <Label
                      className="font-medium text-muted-foreground text-xs"
                      htmlFor="download-filter-fps"
                    >
                      {t('download.frameRate')}
                    </Label>
                    <Select
                      disabled={framerates.length === 0}
                      onValueChange={(value) => onStateChange({ selectedFps: value })}
                      value={selectedFps || 'highest'}
                    >
                      <SelectTrigger className="h-7 text-xs" id="download-filter-fps">
                        <SelectValue placeholder={t('download.fpsHighest')} />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem className="text-xs" value="highest">
                          {t('download.fpsHighest')}
                        </SelectItem>
                        {framerates.map((fps) => (
                          <SelectItem className="text-xs" key={fps} value={String(fps)}>
                            {fps} fps
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
              <TimeRangeOptions
                endTime={endTime}
                onEndTimeChange={(value) => onStateChange({ endTime: value })}
                onStartTimeChange={(value) => onStateChange({ startTime: value })}
                startTime={startTime}
              />
            </div>
          )}

          <div className="max-h-64 overflow-y-auto">
            <FormatList
              codec={selectedCodec}
              emptyText={emptyText}
              formats={filteredFormats}
              nothingListed={state.nothingListed ?? false}
              onFormatChange={(formatId) =>
                onStateChange(
                  activeTab === 'video'
                    ? { selectedVideoFormat: formatId }
                    : { selectedAudioFormat: formatId }
                )
              }
              onNothingListedChange={(nothingListed) => onStateChange({ nothingListed })}
              selectedFormat={
                activeTab === 'video' ? state.selectedVideoFormat : state.selectedAudioFormat
              }
              type={activeTab}
            />
          </div>
        </div>
      )}
    </div>
  )
}
