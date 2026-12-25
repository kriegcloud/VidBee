import { Captions } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TranscriptSidePanelPorts, TranscriptSidePanelProps } from "../../pages/TranscriptRoute.props.js";

/**
 * Render the transcript caption and conversation shell. The route supplies the conversation content.
 *
 * **Example** (Mount the transcript workspace)
 *
 * ```ts
 * import { TranscriptSidePanel } from "./TranscriptSidePanel.js"
 * export const Workspace = TranscriptSidePanel
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export function TranscriptSidePanel(props: TranscriptSidePanelProps & { readonly ports: TranscriptSidePanelPorts }) {
  const { CaptionsPane, useConversation } = props.ports;
  const { t } = useTranslation();
  const conversation = useConversation(props, {
    id: "transcript",
    label: t("transcript.title"),
    icon: <Captions aria-hidden className="size-4" />,
  });
  if (props.collapsed || conversation === null) return null;
  const { tabs, activePrompt, history, onTranslate } = conversation;
  const {
    currentSegmentId,
    currentTimeMs,
    downloadId,
    error = null,
    failed = false,
    noSpeech,
    noSpeechDetail,
    noTranscript = false,
    onCancel,
    onRetry,
    onSeek,
    onStart,
    ready,
    resolveColorIndex,
    resolveSpeaker,
    running,
    runningLabel,
    segments,
    sourceByline,
    sourceCover,
    sourceDurationMs,
    sourceTitle,
    sources,
    speakers,
    stage = null,
    stageHistory = [],
    streamLive = running,
  } = props;
  return (
    <div className="relative flex h-full min-h-0 flex-col border-border/60 border-t bg-background lg:border-t-0 lg:border-s">
      {tabs}
      <div className="relative flex min-h-0 flex-1 flex-col" data-vt="transcript-tab">
        {activePrompt ?? (
          <CaptionsPane
            collapsed={false}
            currentSegmentId={currentSegmentId}
            currentTimeMs={currentTimeMs}
            downloadId={downloadId}
            embedded
            error={error}
            failed={failed}
            noSpeech={noSpeech}
            noSpeechDetail={noSpeechDetail}
            noTranscript={noTranscript}
            onCancel={onCancel}
            onRetry={onRetry}
            onSeek={onSeek}
            onStart={onStart}
            onTranslate={onTranslate}
            ready={ready}
            resolveColorIndex={resolveColorIndex}
            resolveSpeaker={resolveSpeaker}
            running={running}
            runningLabel={runningLabel}
            segments={segments}
            sourceByline={sourceByline}
            sourceCover={sourceCover}
            sourceDurationMs={sourceDurationMs}
            sources={sources}
            sourceTitle={sourceTitle}
            speakers={speakers}
            stage={stage}
            stageHistory={stageHistory}
            streamLive={streamLive}
          />
        )}
        {history}
      </div>
    </div>
  );
}
