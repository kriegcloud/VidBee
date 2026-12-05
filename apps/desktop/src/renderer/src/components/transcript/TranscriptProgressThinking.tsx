import * as A from "effect/Array";
import * as Str from "effect/String";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { collapseTimedStages, formatElapsedClock } from "../../lib/transcript-library.js";
import type { ComponentType, ReactNode } from "react";

interface TranscriptProgressThinkingProps {
  /** Download this run belongs to, used to remember collapse across remounts. */
  downloadId?: string | undefined;
  ports: {
    readonly now: () => number;
    readonly ThinkingSteps: ComponentType<{
      className: string;
      children: ReactNode;
      defaultOpen: true;
      size: "compact";
      storageKey?: string | undefined;
    }>;
    readonly ThinkingStepsHeader: ComponentType<{ children: ReactNode; icon: "loader" }>;
    readonly ThinkingStepsContent: ComponentType<{ children: ReactNode }>;
    readonly ThinkingStep: ComponentType<{
      description: string;
      isLast: boolean;
      label: string;
      showIcon: false;
      status: "active" | "complete";
    }>;
  };
  running: boolean;
  runningLabel: string;
  stage?: string | null | undefined;
  stageHistory?: Array<{ stage: string; startedAt: number }> | undefined;
}

/**
 * localStorage key for this download's thinking-step open/collapsed state.
 *
 * **Example** (Find the collapse preference for one download)
 *
 * ```ts
 * import { transcriptProgressThinkingStorageKey } from "./TranscriptProgressThinking.js"
 * export const key = transcriptProgressThinkingStorageKey("download-1")
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const transcriptProgressThinkingStorageKey = (downloadId: string): string =>
  `vidbee:transcript-progress-thinking:${downloadId}`;

const TICK_MS = 1000;

/**
 * Show ASR pipeline stages as thinking steps while a transcript is running.
 *
 * **Example** (Render the progress list with the route's controls)
 *
 * ```ts
 * import { createElement } from "react"
 * import { TranscriptProgressThinking } from "./TranscriptProgressThinking.js"
 * export const steps = (ports: Parameters<typeof TranscriptProgressThinking>[0]["ports"]) =>
 *   createElement(TranscriptProgressThinking, { running: true, runningLabel: "Preparing", ports })
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export function TranscriptProgressThinking({
  downloadId,
  running,
  runningLabel,
  stage,
  stageHistory = [],
  ports,
}: TranscriptProgressThinkingProps) {
  const { t } = useTranslation();
  const { now: readClock, ThinkingStep, ThinkingSteps, ThinkingStepsContent, ThinkingStepsHeader } = ports;
  const [now, setNow] = useState(() => readClock());
  const fallbackStartedAt = useRef(readClock());
  useEffect(() => {
    if (!running) {
      fallbackStartedAt.current = readClock();
      return;
    }
    const timer = window.setInterval(() => {
      setNow(readClock());
    }, TICK_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [readClock, running]);

  if (!running) {
    return null;
  }

  const reportedStage = Str.trim(stage ?? "");
  const history =
    stageHistory.length > 0
      ? stageHistory
      : [
          {
            stage: reportedStage.length > 0 ? reportedStage : "preparing-audio",
            startedAt: fallbackStartedAt.current,
          },
        ];
  const rows = collapseTimedStages(history, now);
  const startedAt = rows[0]?.startedAt ?? now;
  const current = rows.at(-1);
  const currentLabel = current !== undefined ? t(current.labelKey) : runningLabel;
  const totalLabel = `${currentLabel} · ${formatElapsedClock(now - startedAt)}`;
  return (
    <ThinkingSteps
      className="w-full px-4 pt-4 font-sans"
      data-testid="transcript-streaming-status"
      defaultOpen
      size="compact"
      storageKey={
        downloadId !== undefined && downloadId.length > 0 ? transcriptProgressThinkingStorageKey(downloadId) : undefined
      }
    >
      <ThinkingStepsHeader data-testid="transcript-streaming-toggle" icon="loader">
        {totalLabel}
      </ThinkingStepsHeader>
      <ThinkingStepsContent>
        {A.map(rows, (row, index) => (
          <ThinkingStep
            description={formatElapsedClock(row.endedAt - row.startedAt)}
            isLast={index === rows.length - 1}
            key={row.id}
            label={t(row.labelKey)}
            showIcon={false}
            status={row.status}
          />
        ))}
      </ThinkingStepsContent>
    </ThinkingSteps>
  );
}
