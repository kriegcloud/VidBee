import * as A from "effect/Array";
import * as O from "effect/Option";
import { Info, Users } from "lucide-react";
import { useMemo, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import {
  buildSpeakerTimelines,
  playheadPercent,
  rangePosition,
  speakerColor,
  speakingSharePercent,
} from "../../lib/transcript-speakers.js";
import { hasTranscriptInfo, TranscriptInfoPane } from "./TranscriptInfoPane.js";
import type { MouseEvent, ReactNode } from "react";
import type { SpeakerTimelineRow } from "../../lib/transcript-speakers.js";
import type { TranscriptInfoFields } from "../../pages/TranscriptInfo.model.js";
import type { TranscriptPlaybackTime } from "../../pages/TranscriptRoute.props.js";
import type { TranscriptSegmentView, TranscriptSpeakerView } from "../../store/TranscriptLibrary.model.js";
import type { TranscriptWidgetPorts } from "./TranscriptWidgets.props.js";

interface TranscriptSpeakersPaneProps {
  canAdjustSpeakers?: boolean;
  compact?: boolean;
  currentSpeakerId: string | null;
  durationMs: number;
  info?: TranscriptInfoFields | undefined;
  onAdjustSpeakers?: (() => void) | undefined;
  onSeek: (seconds: number) => void;
  ports: TranscriptWidgetPorts["speakers"];
  resolveSpeaker: (speakerId: string | null) => string;
  segments: TranscriptSegmentView[];
  showTopBorder?: boolean;
  speakers: TranscriptSpeakerView[];
  time: TranscriptPlaybackTime;
}

/**
 * Show speaker talking-time shares, a clickable speech timeline, and an Info tab.
 *
 * The pane keeps a min height so a portrait video frame cannot flex-shrink it away.
 *
 * **Example** (Render the speaker detail tabs)
 *
 * ```ts
 * import { TranscriptSpeakersPane } from "./TranscriptSpeakersPane.js"
 * export const example = TranscriptSpeakersPane
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export function TranscriptSpeakersPane({
  canAdjustSpeakers = false,
  compact = false,
  currentSpeakerId,
  durationMs,
  info,
  onAdjustSpeakers,
  onSeek,
  ports,
  resolveSpeaker,
  segments,
  showTopBorder = true,
  speakers,
  time,
}: TranscriptSpeakersPaneProps) {
  const { t } = useTranslation();
  const { Button, TabUnderline, cn } = ports;
  const rows = useMemo(() => buildSpeakerTimelines(speakers, segments), [segments, speakers]);
  const [tabOverride, setTabOverride] = useState<"speakers" | "info" | null>(null);
  const showSpeakerTab = rows.length > 0;
  const showInfoTab = info !== undefined && hasTranscriptInfo(info);
  // The chosen tab can disappear, for example when a new transcript has no speakers.
  const chosenTab = (tabOverride === "speakers" ? showSpeakerTab : showInfoTab) ? tabOverride : null;
  const activeTab = chosenTab ?? (showSpeakerTab ? "speakers" : "info");
  if (compact) {
    if (!(showSpeakerTab || showInfoTab || canAdjustSpeakers)) {
      return null;
    }
    const infoOpen = chosenTab === "info";
    const strip = (
      <CompactSpeakerStrip
        canAdjustSpeakers={canAdjustSpeakers}
        currentSpeakerId={currentSpeakerId}
        infoOpen={infoOpen}
        onAdjustSpeakers={onAdjustSpeakers}
        onSeek={onSeek}
        onToggleInfo={showInfoTab ? () => setTabOverride(infoOpen ? null : "info") : undefined}
        ports={ports}
        resolveSpeaker={resolveSpeaker}
        rows={rows}
      />
    );
    return (
      <>
        {strip}
        {infoOpen && info !== undefined ? (
          <section
            className="max-h-48 min-h-24 shrink-0 overflow-y-auto border-border/60 border-t bg-background"
            data-testid="transcript-compact-info"
          >
            <TranscriptInfoPane {...info} ports={ports.info} />
          </section>
        ) : null}
      </>
    );
  }

  if (!(showSpeakerTab || showInfoTab)) {
    return null;
  }

  return (
    <section
      className={cn("min-h-48 flex-1 overflow-y-auto border-border/60 bg-background", showTopBorder && "border-t")}
      data-testid="transcript-speakers"
    >
      <div className="sticky top-0 z-10 border-border/60 border-b bg-background px-4">
        <div className="flex items-center gap-4">
          <div
            aria-label={t("transcript.info.group.media")}
            className="relative flex items-center gap-4"
            role="tablist"
          >
            <TabUnderline activeId={activeTab} />
            {showSpeakerTab ? (
              <TabButton
                cn={cn}
                active={activeTab === "speakers"}
                label={t("transcript.speakers", { count: rows.length })}
                onSelect={() => setTabOverride("speakers")}
                value="speakers"
              />
            ) : null}
            {showInfoTab ? (
              <TabButton
                cn={cn}
                active={activeTab === "info"}
                label={t("transcript.info.tab")}
                onSelect={() => setTabOverride("info")}
                value="info"
              />
            ) : null}
          </div>
          {canAdjustSpeakers ? (
            <Button
              className="ms-auto h-6 px-2"
              data-testid="transcript-adjust-speakers"
              onClick={onAdjustSpeakers}
              size="sm"
              type="button"
              variant="outline"
            >
              {t("transcript.speakerCount.adjust")}
            </Button>
          ) : null}
        </div>
      </div>
      {activeTab === "info" && info !== undefined ? (
        <TranscriptInfoPane {...info} ports={ports.info} />
      ) : (
        <SpeakerTimelineList
          currentSpeakerId={currentSpeakerId}
          durationMs={durationMs}
          onSeek={onSeek}
          ports={ports}
          resolveSpeaker={resolveSpeaker}
          rows={rows}
          time={time}
        />
      )}
    </section>
  );
}

interface TabButtonProps {
  active: boolean;
  cn: TranscriptWidgetPorts["speakers"]["cn"];
  label: string;
  onSelect: () => void;
  value: string;
}

/**
 * Underline tab used in the media details header.
 */
function TabButton({ active, cn, label, onSelect, value }: TabButtonProps) {
  return (
    <button
      aria-selected={active}
      className={cn(
        "cursor-pointer border-transparent border-b-2 pt-3 pb-2 font-medium text-sm transition-colors duration-200",
        active ? "text-foreground" : "text-muted-foreground hover:text-foreground"
      )}
      data-tab-id={value}
      data-testid={`transcript-tab-${value}`}
      onClick={onSelect}
      role="tab"
      type="button"
      value={value}
    >
      {label}
    </button>
  );
}

interface CompactSpeakerStripProps {
  canAdjustSpeakers?: boolean;
  currentSpeakerId: string | null;
  infoOpen: boolean;
  onAdjustSpeakers?: (() => void) | undefined;
  onSeek: (seconds: number) => void;
  onToggleInfo?: (() => void) | undefined;
  ports: TranscriptWidgetPorts["speakers"];
  resolveSpeaker: (speakerId: string | null) => string;
  rows: SpeakerTimelineRow[];
}

/**
 * Horizontal speaker chips for the stacked (narrow) transcript layout.
 */
function CompactSpeakerStrip({
  canAdjustSpeakers = false,
  currentSpeakerId,
  infoOpen,
  onAdjustSpeakers,
  onSeek,
  onToggleInfo,
  ports,
  resolveSpeaker,
  rows,
}: CompactSpeakerStripProps) {
  const { t } = useTranslation();
  const { Button, SpeakerAvatar, cn } = ports;
  return (
    <div className="shrink-0 border-border/60 border-t bg-background px-3 py-2">
      <div className="flex items-center gap-2 overflow-x-auto">
        {canAdjustSpeakers ? (
          <Button
            aria-label={t("transcript.speakerCount.adjust")}
            className="size-7 shrink-0"
            data-testid="transcript-adjust-speakers"
            onClick={onAdjustSpeakers}
            size="icon"
            title={t("transcript.speakerCount.adjust")}
            type="button"
            variant="outline"
          >
            <Users className="size-3.5" />
          </Button>
        ) : null}
        {onToggleInfo !== undefined ? (
          <Button
            aria-expanded={infoOpen}
            aria-label={t("transcript.info.tab")}
            className={cn("size-7 shrink-0", infoOpen && "bg-muted")}
            data-testid="transcript-compact-info-toggle"
            onClick={onToggleInfo}
            size="icon"
            title={t("transcript.info.tab")}
            type="button"
            variant="outline"
          >
            <Info className="size-3.5" />
          </Button>
        ) : null}
        {A.map(rows, (row) => {
          const name = resolveSpeaker(row.speakerId);
          const current = currentSpeakerId === row.speakerId;
          return (
            <button
              className={cn(
                "flex shrink-0 cursor-pointer items-center gap-2 rounded-full border px-2 py-1 text-start transition-colors",
                current ? "border-border bg-muted" : "border-transparent hover:border-border hover:bg-muted/70"
              )}
              data-testid={`transcript-speaker-${row.speakerId}`}
              key={row.speakerId}
              onClick={() => onSeek((row.ranges[0]?.startMs ?? 0) / 1000)}
              type="button"
            >
              <SpeakerAvatar current={current} name={name} size="xs" sortIndex={row.sortIndex} />
              <span className="max-w-28 truncate font-medium text-xs">{name}</span>
              <span className="text-muted-foreground text-xs tabular-nums">
                {t("transcript.speakingShare", { percent: speakingSharePercent(row.share) })}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface SpeakerTimelineListProps {
  currentSpeakerId: string | null;
  durationMs: number;
  onSeek: (seconds: number) => void;
  ports: TranscriptWidgetPorts["speakers"];
  resolveSpeaker: (speakerId: string | null) => string;
  rows: SpeakerTimelineRow[];
  time: TranscriptPlaybackTime;
}

/**
 * Full speaker list with talking-time shares and seekable range tracks.
 */
function SpeakerTimelineList({
  currentSpeakerId,
  durationMs,
  onSeek,
  ports,
  resolveSpeaker,
  rows,
  time,
}: SpeakerTimelineListProps) {
  const { t } = useTranslation();
  const { SpeakerAvatar, cn } = ports;
  return (
    <ul className="divide-y divide-border/50">
      {A.map(rows, (row) => {
        const name = resolveSpeaker(row.speakerId);
        const color = speakerColor(row.sortIndex);
        const current = currentSpeakerId === row.speakerId;
        const firstRange = row.ranges[0];
        return (
          <li className={cn("px-4 py-3 transition-colors", current ? "bg-muted/50" : "")} key={row.speakerId}>
            <button
              aria-label={t("transcript.seekSpeaker", { name })}
              className="flex w-full cursor-pointer items-center gap-2 text-start"
              onClick={() => onSeek((firstRange?.startMs ?? 0) / 1000)}
              type="button"
            >
              <SpeakerAvatar current={current} name={name} size="xs" sortIndex={row.sortIndex} />
              <span className="min-w-0 flex-1 truncate font-medium text-sm">{name}</span>
              <span className="text-muted-foreground text-xs tabular-nums">
                {t("transcript.speakingShare", { percent: speakingSharePercent(row.share) })}
              </span>
            </button>
            <SpeakerTrack durationMs={durationMs} name={name} onSeek={onSeek} row={row} time={time}>
              <span className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-muted" />
              {A.map(row.ranges, (range) => {
                const position = rangePosition(range, durationMs);
                return (
                  <span
                    className={cn("absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full", color.bar)}
                    key={`${range.startMs}-${range.endMs}`}
                    style={position}
                  />
                );
              })}
            </SpeakerTrack>
          </li>
        );
      })}
    </ul>
  );
}

interface SpeakerTrackProps extends Pick<SpeakerTimelineListProps, "durationMs" | "onSeek" | "time"> {
  children: ReactNode;
  name: string;
  row: SpeakerTimelineRow;
}

/**
 * Move the playhead of one track; the speech ranges come in as children and stay as they are.
 */
function SpeakerTrack({ children, durationMs, name, onSeek, row, time }: SpeakerTrackProps) {
  const { t } = useTranslation();
  const currentTimeMs = useSyncExternalStore(time.subscribe, time.read);
  return (
    <button
      aria-label={t("transcript.seekSpeakerNext", { name })}
      className="relative mt-2 block h-6 w-full cursor-pointer"
      onClick={(event) => {
        // A key press has no position on the track.
        if (event.detail === 0) {
          onSeek(nextRangeStart(row, time.read()) / 1000);
          return;
        }
        handleTrackSeek(event, durationMs, onSeek);
      }}
      type="button"
    >
      {children}
      <span
        className="absolute top-1 bottom-1 w-0.5 rounded-full bg-foreground/70"
        style={{ left: `${playheadPercent(currentTimeMs, durationMs)}%` }}
      />
    </button>
  );
}

/** Start of the speaker's next segment. After the last one, begin again at the first. */
const nextRangeStart = (row: SpeakerTimelineRow, currentTimeMs: number): number =>
  A.findFirst(row.ranges, (range) => range.startMs > currentTimeMs).pipe(
    O.orElse(() => A.head(row.ranges)),
    O.match({ onNone: () => 0, onSome: (range) => range.startMs })
  );

/**
 * Seek to the clicked position on a speaker timeline track.
 */
const handleTrackSeek = (
  event: MouseEvent<HTMLButtonElement>,
  durationMs: number,
  onSeek: (seconds: number) => void
): void => {
  if (durationMs <= 0) {
    return;
  }
  const rect = event.currentTarget.getBoundingClientRect();
  if (rect.width <= 0) {
    return;
  }
  const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  onSeek((ratio * durationMs) / 1000);
};
