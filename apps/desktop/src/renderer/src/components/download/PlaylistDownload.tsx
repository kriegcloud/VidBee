import { Button } from '@renderer/components/ui/button'
import { Checkbox } from '@renderer/components/ui/checkbox'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { TabItem, Tabs, TabsList } from '@renderer/components/ui/tabs'
import { cn } from '@renderer/lib/utils'
import type { PlaylistInfo } from '@shared/types'
import * as HashSet from 'effect/HashSet'
import { Loader2, Settings2 } from 'lucide-react'
import type { Dispatch, ReactNode, SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { DownloadParseErrorBanner } from './DownloadParseErrorBanner'
import {
  editPlaylistRange,
  emptyPlaylistSelection,
  type PlaylistSelection,
  togglePlaylistEntry,
  wholePlaylist
} from './PlaylistDownloadPresentation.model'

interface PlaylistDownloadProps {
  playlistPreviewLoading: boolean
  /** `message` replaces the technical text when the failure needs none. */
  playlistPreviewError: { error: string; message?: string } | null
  playlistInfo: PlaylistInfo | null
  playlistBusy: boolean
  selectedPlaylistEntries: PlaylistInfo['entries']
  selection: PlaylistSelection
  downloadType: 'video' | 'audio'
  downloadTypeId: string
  containerSelect: ReactNode
  advancedOptionsOpen: boolean
  setSelection: Dispatch<SetStateAction<PlaylistSelection>>
  setDownloadType: Dispatch<SetStateAction<'video' | 'audio'>>
  onAdvancedOpenChange: (open: boolean) => void
  onEditLink?: () => void
}

export function PlaylistDownload({
  playlistPreviewLoading,
  playlistPreviewError,
  playlistInfo,
  playlistBusy,
  selectedPlaylistEntries,
  selection,
  downloadType,
  downloadTypeId,
  containerSelect,
  advancedOptionsOpen,
  setSelection,
  setDownloadType,
  onAdvancedOpenChange,
  onEditLink
}: PlaylistDownloadProps) {
  const { t } = useTranslation()

  const checkedIds = HashSet.fromIterable(selectedPlaylistEntries.map((entry) => entry.id))

  const setEntryChecked = (entryId: string, checked: boolean) => {
    if (playlistInfo) {
      setSelection(togglePlaylistEntry({ playlist: playlistInfo, entryId, checked }))
    }
  }

  const handleRangeChange = (bound: 'start' | 'end', value: string) =>
    setSelection(editPlaylistRange({ bound, value }))

  return (
    <>
      {playlistPreviewLoading && !playlistPreviewError && (
        <div className="flex min-h-[140px] flex-col items-center justify-center gap-3 rounded-md border border-border/70 border-dashed bg-muted/20">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-muted-foreground text-sm">{t('playlist.fetchingInfo')}</p>
        </div>
      )}

      {playlistPreviewError && (
        <DownloadParseErrorBanner
          error={playlistPreviewError.error}
          message={playlistPreviewError.message}
          onEditLink={onEditLink}
          title={t('playlist.previewFailed')}
        />
      )}

      {playlistInfo && !playlistPreviewLoading && (
        <div className="flex flex-col gap-3">
          <div className="rounded-md border border-border/70 border-dashed bg-muted/20 p-2">
            <h2 className="line-clamp-2 font-medium text-sm leading-snug" dir="auto">
              {playlistInfo.title}
            </h2>
            <p className="mt-0.5 text-muted-foreground text-xs">
              {t('playlist.foundVideos', { count: playlistInfo.entryCount })}
              {selectedPlaylistEntries.length === playlistInfo.entryCount ? null : (
                <>
                  {' · '}
                  {selectedPlaylistEntries.length === 0
                    ? t('playlist.noEntriesSelected')
                    : t('playlist.selectedVideos', { count: selectedPlaylistEntries.length })}
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Tabs
              onValueChange={(value) => setDownloadType(value as 'video' | 'audio')}
              size="compact"
              value={downloadType}
            >
              <TabsList
                aria-label={t('playlist.downloadType')}
                className="rounded-md [&>div]:rounded-md"
                id={downloadTypeId}
              >
                <TabItem label={t('download.video')} value="video" />
                <TabItem label={t('download.audio')} value="audio" />
              </TabsList>
            </Tabs>

            {containerSelect}

            <Button
              aria-label={t('advancedOptions.title')}
              aria-pressed={advancedOptionsOpen}
              className={cn(
                'h-7 w-7 shrink-0 rounded-md bg-muted p-0 text-muted-foreground transition-colors duration-150',
                advancedOptionsOpen && 'text-foreground'
              )}
              onClick={() => onAdvancedOpenChange(!advancedOptionsOpen)}
              size="sm"
              title={t('advancedOptions.title')}
              variant="ghost"
            >
              <Settings2 className="h-3.5 w-3.5" />
            </Button>

            <div className="ms-auto flex gap-1">
              <Button
                className="h-7 px-2 text-xs"
                disabled={playlistBusy}
                onClick={() => setSelection(wholePlaylist)}
                size="sm"
                variant="ghost"
              >
                {t('playlist.selectAll')}
              </Button>
              <Button
                className="h-7 px-2 text-xs"
                disabled={playlistBusy}
                onClick={() => setSelection(emptyPlaylistSelection)}
                size="sm"
                variant="ghost"
              >
                {t('playlist.selectNone')}
              </Button>
            </div>
          </div>

          {advancedOptionsOpen && (
            <div className="grid grid-cols-2 gap-2 rounded-md bg-muted/40 p-3">
              <div className="min-w-0 space-y-1">
                <Label
                  className="font-medium text-muted-foreground text-xs"
                  htmlFor={`${downloadTypeId}-start`}
                >
                  {t('playlist.startIndex')}
                </Label>
                <Input
                  aria-label={t('playlist.startIndex')}
                  className="h-7 text-xs tabular-nums"
                  disabled={playlistBusy}
                  id={`${downloadTypeId}-start`}
                  onChange={(event) => handleRangeChange('start', event.target.value)}
                  placeholder="1"
                  value={selection._tag === 'Range' ? selection.start : ''}
                />
              </div>
              <div className="min-w-0 space-y-1">
                <Label
                  className="font-medium text-muted-foreground text-xs"
                  htmlFor={`${downloadTypeId}-end`}
                >
                  {t('playlist.endIndex')}
                </Label>
                <Input
                  aria-label={t('playlist.endIndex')}
                  className="h-7 text-xs tabular-nums"
                  disabled={playlistBusy}
                  id={`${downloadTypeId}-end`}
                  onChange={(event) => handleRangeChange('end', event.target.value)}
                  placeholder={playlistInfo.entryCount.toString()}
                  value={selection._tag === 'Range' ? selection.end : ''}
                />
              </div>
            </div>
          )}

          <div className="max-h-64 overflow-y-auto">
            <div className="flex flex-col gap-0.5">
              {playlistInfo.entries.map((entry) => {
                const checked = HashSet.has(checkedIds, entry.id)
                const checkboxId = `playlist-entry-${entry.id}`

                return (
                  <label
                    className={cn(
                      'flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 transition-colors duration-150',
                      checked ? 'bg-muted' : 'hover:bg-muted/60'
                    )}
                    htmlFor={checkboxId}
                    key={entry.id}
                  >
                    <Checkbox
                      aria-label={t('playlist.selectEntry', { index: entry.index })}
                      checked={checked}
                      className="shrink-0"
                      disabled={playlistBusy}
                      id={checkboxId}
                      onCheckedChange={(value) => setEntryChecked(entry.id, value === true)}
                    />
                    <span className="w-8 shrink-0 text-muted-foreground text-xs tabular-nums">
                      #{entry.index}
                    </span>
                    {entry.thumbnail ? (
                      <img
                        alt=""
                        className="h-10 w-10 shrink-0 rounded-md object-cover"
                        decoding="async"
                        loading="lazy"
                        src={entry.thumbnail}
                      />
                    ) : null}
                    <span className="min-w-0 flex-1 truncate text-xs" dir="auto">
                      {entry.title || t('download.fetchingVideoInfo')}
                    </span>
                  </label>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
