import { languageList, normalizeLanguageCode } from "@vidbee/i18n/languages";
import { ASR_TIERS, DEFAULT_ASR_TIER, parseAsrTier } from "@vidbee/transcription/asr";
import * as A from "effect/Array";
import * as O from "effect/Option";
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  const [statusFailed, setStatusFailed] = useState(false);
  const [upgradeFailed, setUpgradeFailed] = useState(false);
  const [busyTier, setBusyTier] = useState<AsrTierId | null>(null);
  // An error can arrive after the person closed the dialog, and a closed dialog shows nothing.
  const openRef = useRef(false);
  useEffect(() => {
    openRef.current = open;
    return () => {
      openRef.current = false;
    };
  }, [open]);
  const activeTier = parseAsrTier(currentTier, DEFAULT_ASR_TIER);
  const refresh = useCallback(() => {
    run(
      readStatus,
      (next) => {
        setStatus(next);
        setStatusFailed(false);
      },
      (error) => {
        logError("Failed to load transcription model status", error);
        setStatusFailed(true);
      }
    );
  }, [run, readStatus, logError]);

  useEffect(() => {
    if (!open) {
      setBusyTier(null);
      setUpgradeFailed(false);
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
    setUpgradeFailed(false);
    run(
      () => upgrade({ downloadId, tier }),
      (next) => {
        onUpgraded(next);
        onOpenChange(false);
      },
      (error) => {
        logError("Failed to upgrade transcript model", error);
        if (openRef.current) {
          setUpgradeFailed(true);
        } else {
          toast.error(t("transcript.changeModelFailed"));
        }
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
                  count: status.machine.cpuCount,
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
        {status === null ? (
          statusFailed ? (
            <div className="flex flex-wrap items-center gap-2" role="alert">
              <p className="text-destructive text-sm">{t("transcript.modelsLoadFailed")}</p>
              <Button onClick={refresh} size="sm" type="button" variant="outline">
                {t("transcript.promptTryAgain")}
              </Button>
            </div>
          ) : (
            <p className="flex items-center gap-2 text-muted-foreground text-sm" role="status">
              <Loader2 className="size-3.5 animate-spin" />
              {t("transcript.modelsLoading")}
            </p>
          )
        ) : null}
        {upgradeFailed ? (
          <p className="text-destructive text-sm" role="alert">
            {t("transcript.changeModelFailed")}
          </p>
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
