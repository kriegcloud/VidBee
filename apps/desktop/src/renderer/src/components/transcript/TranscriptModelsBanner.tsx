import { useTranslation } from "react-i18next";
import type { ModelPrepStatus } from "@vidbee/transcription/Model.model";
import type { ComponentType } from "react";

interface PrepProgressProps {
  readonly "aria-label": string;
  readonly "aria-valuemax": number;
  readonly "aria-valuemin": number;
  readonly "aria-valuenow": number;
  readonly className: string;
  readonly value: number;
}

/** Render the boot-model download bar from the document's prep snapshot.
 *
 * **Example** (Render with the application's progress control)
 *
 * ```ts
 * import { createElement } from "react"
 * import { TranscriptModelsBannerView } from "./TranscriptModelsBanner.js"
 * export const banner = (Progress: Parameters<typeof TranscriptModelsBannerView>[0]["Progress"]) =>
 *   createElement(TranscriptModelsBannerView, {
 *     status: { ready: false, downloading: true, percent: 42 },
 *     Progress
 *   })
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export const TranscriptModelsBannerView = ({
  status,
  Progress,
}: {
  readonly status: ModelPrepStatus;
  readonly Progress: ComponentType<PrepProgressProps>;
}) => {
  const { t } = useTranslation();
  if (status.ready || !status.downloading) return null;
  return (
    <div className="border-border/60 border-t bg-muted/40 px-4 py-2">
      <div className="flex items-center gap-3">
        <p className="shrink-0 text-muted-foreground text-xs">{t("transcript.modelsPreparing")}</p>
        <Progress
          aria-label={t("transcript.modelsProgressLabel")}
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={status.percent}
          className="h-1.5 flex-1"
          value={status.percent}
        />
        <span className="w-8 shrink-0 text-right text-muted-foreground text-xs tabular-nums">{status.percent}%</span>
      </div>
    </div>
  );
};
