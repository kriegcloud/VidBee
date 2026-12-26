import type { AgentArtifact } from '@shared/agent-chat'
import { AgentOverview } from '@vidbee/ui/components/agent-overview'
import { useMemo, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import {
  hasOverviewStructure,
  overviewPlayhead,
  parseOverviewMarkdown
} from '../../../../compatibility/shared/overview-result'
import type { TranscriptPlaybackTime } from '../../pages/TranscriptRoute.props'
import { AgentResponseContent } from './AgentResponseContent'

const STOPPED: TranscriptPlaybackTime = { read: () => 0, subscribe: () => () => undefined }

interface TranscriptOverviewResultProps {
  /** Player position; without it no chapter is live. */
  time?: TranscriptPlaybackTime
  /** Start of the downloaded excerpt in the source, added to the player position. */
  sourceOffsetMs?: number
  /** Media duration in milliseconds; ends the last chapter. */
  durationMs?: number
  markdown: string
  artifacts?: AgentArtifact[]
  ownRunId?: string
  onSeek?: (seconds: number) => void
}

/**
 * Render an Overview as clickable chapters and quotes instead of markdown prose.
 *
 * @param props.time Player position so the live chapter can follow playback.
 * @param props.sourceOffsetMs Start of the downloaded excerpt in the source.
 * @param props.durationMs Media duration used as the last chapter end.
 * @param props.markdown Raw Overview prompt result.
 * @param props.onSeek Optional player control; chapters and quotes remain visible without it.
 */
export function TranscriptOverviewResult({
  time = STOPPED,
  sourceOffsetMs = 0,
  durationMs = 0,
  markdown,
  artifacts = [],
  ownRunId,
  onSeek
}: TranscriptOverviewResultProps) {
  const { t } = useTranslation()
  const parsed = useMemo(() => parseOverviewMarkdown(markdown), [markdown])
  const structured = hasOverviewStructure(parsed)
  const clock = structured ? time : STOPPED
  const currentTimeMs = useSyncExternalStore(clock.subscribe, clock.read) + sourceOffsetMs
  const playhead = useMemo(
    () => overviewPlayhead(parsed.chapters, currentTimeMs / 1000, durationMs / 1000),
    [currentTimeMs, durationMs, parsed.chapters]
  )
  if (!structured) {
    return (
      <AgentResponseContent
        artifacts={artifacts}
        onSeek={onSeek}
        ownRunId={ownRunId}
        text={markdown}
      />
    )
  }

  return (
    <AgentOverview
      {...parsed}
      activeIndex={playhead.index}
      labels={{
        chapters: t('transcript.overviewChapters'),
        quotes: t('transcript.overviewQuotes'),
        seek: (clock) => t('transcript.seekAt', { time: clock })
      }}
      onSeek={onSeek}
      progress={playhead.progress}
    />
  )
}
