import { DEFAULT_SPEAKER_COUNT, parseSpeakerCount, SPEAKER_COUNT_CHOICES } from "@vidbee/transcription/asr";
import * as A from "effect/Array";
import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { SpeakerCount } from "@vidbee/transcription/asr";
import type { TranscriptSnapshotView } from "../../store/TranscriptLibrary.model.js";
import type { TranscriptWidgetPorts } from "./TranscriptWidgets.props.js";

/**
 * Pin a speaker count and re-label the existing transcript, captions or ASR.
 *
 * **Example** (Render the speaker-count picker)
 *
 * ```ts
 * import { SpeakerCountDialog } from "./SpeakerCountDialog.js"
 * export const example = SpeakerCountDialog
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export function SpeakerCountDialog({
  currentCount,
  downloadId,
  onOpenChange,
  onUpdated,
  open,
  ports,
}: {
  currentCount: SpeakerCount | null | undefined;
  downloadId: string;
  onOpenChange: (open: boolean) => void;
  onUpdated: (snapshot: TranscriptSnapshotView) => void;
  open: boolean;
  ports: TranscriptWidgetPorts["speakerCount"];
}) {
  const { t } = useTranslation();
  const {
    Button,
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
    run,
    rediarize,
    logError,
  } = ports;
  const initial = parseSpeakerCount(currentCount, DEFAULT_SPEAKER_COUNT);
  const [selected, setSelected] = useState<SpeakerCount>(initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (open) {
      setFailed(false);
      setSelected(parseSpeakerCount(currentCount, DEFAULT_SPEAKER_COUNT));
    }
  }, [currentCount, open]);

  // An error can arrive after the person closed the dialog, and a closed dialog shows nothing.
  const openRef = useRef(false);
  useEffect(() => {
    openRef.current = open;
    return () => {
      openRef.current = false;
    };
  }, [open]);

  /**
   * Queue a speaker re-label with the chosen count. Caption or ASR text is kept.
   */
  const handleApply = () => {
    setBusy(true);
    setFailed(false);
    run(
      () => rediarize({ downloadId, speakerCount: selected }),
      (next) => {
        onUpdated(next);
        onOpenChange(false);
      },
      (error) => {
        logError("Failed to rediarize transcript", error);
        if (openRef.current) {
          setFailed(true);
        } else {
          toast.error(t("transcript.speakerCount.failed"));
        }
      },
      () => setBusy(false)
    );
  };

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          setSelected(initial);
        }
        onOpenChange(next);
      }}
      open={open}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("transcript.speakerCount.adjust")}</DialogTitle>
          <DialogDescription>{t("transcript.speakerCount.detail")}</DialogDescription>
        </DialogHeader>
        <Select
          disabled={busy}
          onValueChange={(value) => setSelected(parseSpeakerCount(value, DEFAULT_SPEAKER_COUNT))}
          value={String(selected)}
        >
          <SelectTrigger aria-label={t("transcript.speakerCount.adjust")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {A.map(SPEAKER_COUNT_CHOICES, (choice) => (
              <SelectItem key={String(choice)} value={String(choice)}>
                {choice === "auto"
                  ? t("transcript.speakerCount.auto")
                  : choice === 1
                    ? t("transcript.speakerCount.one")
                    : t("transcript.speakerCount.count", { count: choice })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {failed ? (
          <p className="text-destructive text-sm" role="alert">
            {t("transcript.speakerCount.failed")}
          </p>
        ) : null}
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)} variant="ghost">
            {t("transcript.export.close")}
          </Button>
          <Button disabled={busy} onClick={() => void handleApply()}>
            {busy ? <Loader2 className="animate-spin" /> : null}
            {t("transcript.speakerCount.apply")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
