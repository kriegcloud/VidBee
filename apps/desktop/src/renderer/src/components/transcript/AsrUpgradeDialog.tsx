import { languageList, normalizeLanguageCode } from "@vidbee/i18n/languages";
import { ASR_TIERS, DEFAULT_ASR_TIER, parseAsrTier } from "@vidbee/transcription/asr";
import * as A from "effect/Array";
import * as O from "effect/Option";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { AsrTierId } from "@vidbee/transcription/asr";
import type { TranscriptSnapshotView } from "../../store/TranscriptLibrary.model.js";
import type { TranscriptWidgetPorts } from "./TranscriptWidgets.props.js";

/**
 * Model picker that restarts transcription using the selected model.
 *
 * **Example** (Render the picker with the route bindings)
 *
 * ```ts
 * import { AsrUpgradeDialog } from "./AsrUpgradeDialog.js"
 * export const example = AsrUpgradeDialog
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export function AsrUpgradeDialog({
  currentTier,
  downloadId,
  onOpenChange,
  onUpgraded,
  open,
  ports,
}: {
  currentTier: AsrTierId | string | null | undefined;
  downloadId: string;
  onOpenChange: (open: boolean) => void;
  onUpgraded: (snapshot: TranscriptSnapshotView) => void;
  open: boolean;
  ports: TranscriptWidgetPorts["upgrade"];
}) {
  const { t, i18n } = useTranslation();
  const {
    AsrModelRow,
    Button,
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    ItemGroup,
    status: readStatus,
    upgrade,
    logError,
    run,
    formatRam,
    displayGpuName,
  } = ports;
  const [status, setStatus] = useState<Awaited<ReturnType<typeof readStatus>> | null>(null);
  const [busyTier, setBusyTier] = useState<AsrTierId | null>(null);
  const activeTier = parseAsrTier(currentTier, DEFAULT_ASR_TIER);
  const refresh = useCallback(() => {
    run(readStatus, setStatus, (error) => {
      logError("Failed to load transcription model status", error);
      setStatus((prev) => prev ?? { downloads: [], recommended: [], tiers: [] });
    });
  }, [run, readStatus, logError]);

  useEffect(() => {
    if (!open) {
      setBusyTier(null);
      return;
    }
    void refresh();
    const timer = window.setInterval(
      () => {
        void refresh();
      },
      busyTier !== null ? 400 : 1500
    );
    return () => {
      window.clearInterval(timer);
    };
  }, [busyTier, open, refresh]);

  const modelOptions = useMemo(
    () =>
      status !== null
        ? A.filter(ASR_TIERS, (tier) => tier.id !== activeTier).sort(
            (left, right) =>
              Number(status.recommended.includes(right.id)) - Number(status.recommended.includes(left.id))
          )
        : [],
    [activeTier, status]
  );

  /**
   * Cancel any active transcription and enqueue a new run with the selected model.
   */
  const handleSelect = (tier: AsrTierId) => {
    setBusyTier(tier);
    run(
      () => upgrade({ downloadId, tier }),
      (next) => {
        onUpgraded(next);
        onOpenChange(false);
      },
      (error) => {
        logError("Failed to upgrade transcript model", error);
        toast.error(error instanceof Error ? error.message : t("transcript.retryFailed"));
      },
      () => setBusyTier(null)
    );
  };

  const languageName =
    O.getOrUndefined(
      A.findFirst(languageList, (option) => option.value === normalizeLanguageCode(status?.language ?? i18n.language))
    )?.name ?? t("settings.asrLanguages.multi");

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("transcript.changeModel")}</DialogTitle>
          <DialogDescription>{t("transcript.qualityHintDetail")}</DialogDescription>
        </DialogHeader>
        {modelOptions.length > 0 ? (
          <div className="max-h-[60vh] space-y-3 overflow-y-auto">
            {status?.machine !== undefined ? (
              <p className="text-muted-foreground text-xs leading-relaxed">
                {t("settings.asrRecommendedFor", {
                  ram: formatRam(status.machine.ramBytes),
                  cores: status.machine.cpuCount,
                  language: languageName,
                  os: t(`settings.asrOs.${status.machine.os ?? "other"}`),
                  gpu: displayGpuName(status.machine, (kind) => t(`settings.asrGpu.${kind}`)),
                })}
              </p>
            ) : null}
            <ItemGroup>
              {A.map(modelOptions, (tier, index) => (
                <AsrModelRow
                  activeTier={activeTier}
                  busy={busyTier === tier.id}
                  disabled={busyTier != null && busyTier !== tier.id}
                  downloading={O.getOrNull(A.findFirst(status?.downloads ?? [], (item) => item.tier === tier.id))}
                  key={tier.id}
                  onSelect={(id) => void handleSelect(id)}
                  recommended={status?.recommended.includes(tier.id) ?? false}
                  showSeparator={index > 0}
                  status={O.getOrUndefined(A.findFirst(status?.tiers ?? [], (item) => item.id === tier.id))}
                  tier={tier.id}
                />
              ))}
            </ItemGroup>
          </div>
        ) : null}
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)} variant="ghost">
            {t("transcript.export.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
