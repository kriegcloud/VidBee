import * as A from "effect/Array";
import * as Match from "effect/Match";
import { AlignLeft, Captions, Copy, FileText, Flame, Layers, List, Mic, Video } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { TranscriptSegmentView } from "../../store/TranscriptLibrary.model.js";
import type { TranscriptWidgetPorts } from "./TranscriptWidgets.props.js";

type ExportPorts = TranscriptWidgetPorts["export"];
type TranscriptExportStyle = Parameters<ExportPorts["buildText"]>[0]["style"];
type TranscriptExportFormat = Parameters<ExportPorts["buildText"]>[0]["format"];
type TranscriptExportGrouping = Parameters<ExportPorts["buildText"]>[0]["grouping"];
type TranscriptVideoEncode = Parameters<ExportPorts["exportVideo"]>[0]["mode"];

interface TranscriptExportDialogProps {
  isAudio?: boolean;
  mediaPath?: string | null;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  ports: ExportPorts;
  resolveSpeaker: (speakerId: string | null) => string;
  segments: TranscriptSegmentView[];
  sourceUrl?: string | null;
  title: string;
}

const STYLES: Array<{
  icon: typeof AlignLeft;
  id: TranscriptExportStyle;
}> = [
  { icon: AlignLeft, id: "transcript" },
  { icon: Captions, id: "subtitles" },
  { icon: List, id: "segments" },
  { icon: Mic, id: "whisper" },
  { icon: Video, id: "video" },
];

const FORMATS: Array<{ icon: typeof FileText; id: TranscriptExportFormat }> = [
  { icon: FileText, id: "txt" },
  { icon: FileText, id: "md" },
];

const SUBTITLE_FORMATS: typeof FORMATS = [{ icon: Captions, id: "srt" }, ...FORMATS];

const ENCODES: Array<{ icon: typeof Layers; id: TranscriptVideoEncode }> = [
  { icon: Layers, id: "soft" },
  { icon: Flame, id: "hard" },
];

const GROUPINGS: TranscriptExportGrouping[] = ["none", "words", "sentences"];

const NO_SEGMENTS: TranscriptSegmentView[] = [];

/**
 * Preview and export a transcript as text, or as a video with subtitles.
 *
 * **Example** (Render the preview dialog)
 *
 * ```ts
 * import { TranscriptExportDialog } from "./TranscriptExportDialog.js"
 * export const example = TranscriptExportDialog
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export function TranscriptExportDialog({
  isAudio = false,
  mediaPath = null,
  onOpenChange,
  open,
  ports,
  resolveSpeaker: currentResolveSpeaker,
  segments: currentSegments,
  title,
  sourceUrl,
}: TranscriptExportDialogProps) {
  const { t } = useTranslation();
  const {
    run,
    Badge,
    Button,
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    Label,
    Progress,
    ScrollArea,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
    Switch,
    cn,
    buildUnits,
    buildText,
    onProgress,
    saveText,
    openFileLocation,
    exportVideo: requestExport,
    cancelVideoExport,
    buildSrt,
    buildAss,
    textFilename,
    videoFilename,
  } = ports;
  const [style, setStyle] = useState<TranscriptExportStyle>("transcript");
  const [format, setFormat] = useState<TranscriptExportFormat>("txt");
  const [encode, setEncode] = useState<TranscriptVideoEncode>("soft");
  const [grouping, setGrouping] = useState<TranscriptExportGrouping>("none");
  const [showTimestamp, setShowTimestamp] = useState(true);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  // A closed dialog builds nothing, and keeps its last text while it fades out.
  const source = useRef({ resolveSpeaker: currentResolveSpeaker, segments: NO_SEGMENTS });
  if (open) {
    source.current = { resolveSpeaker: currentResolveSpeaker, segments: currentSegments };
  }
  const { resolveSpeaker, segments } = source.current;
  const isVideo = style === "video";
  const formats = style === "subtitles" ? SUBTITLE_FORMATS : FORMATS;
  const videoBlocked = isVideo && (isAudio || mediaPath === null || mediaPath.length === 0);
  const units = useMemo(() => buildUnits(segments, grouping), [buildUnits, grouping, segments]);
  const preview = useMemo(
    () =>
      buildText({
        format,
        grouping,
        resolveSpeaker,
        segments,
        showTimestamp,
        style,
      }),
    [buildText, format, grouping, resolveSpeaker, segments, showTimestamp, style]
  );

  useEffect(() => {
    if (!open) {
      setSaving(false);
      setProgress(null);
      return;
    }
    return onProgress(setProgress);
  }, [open, onProgress]);

  /** Select the default subtitle format and keep other styles in text formats. */
  const handleStyleChange = (next: TranscriptExportStyle) => {
    if (next === "subtitles") {
      setFormat("srt");
    } else if (format === "srt") {
      setFormat("txt");
    }
    setStyle(next);
  };

  /** Copy the current export preview. */
  const handleCopy = () => {
    if (preview.length === 0) {
      toast.error(t("transcript.export.empty"));
      return;
    }
    run(
      () => navigator.clipboard.writeText(preview),
      () => toast.success(t("transcript.export.copied")),
      () => toast.error(t("transcript.export.copyFailed"))
    );
  };

  /** Mux or burn the current cues into a new video file. */
  const exportVideo = () => {
    if (mediaPath === null || mediaPath.length === 0 || isAudio) {
      toast.error(t(isAudio ? "transcript.export.audioOnly" : "transcript.export.noMedia"));
      return;
    }
    setSaving(true);
    setProgress(null);
    run(
      () =>
        requestExport({
          defaultFileName: videoFilename(title, encode),
          mode: encode,
          sourcePath: mediaPath,
          subtitleText: encode === "hard" ? buildAss(units) : buildSrt(units),
        }),
      (result) =>
        Match.value(result).pipe(
          Match.when({ status: "canceled" }, () => {
            toast.info(t("transcript.export.cancelled"));
          }),
          Match.when({ status: "unavailable" }, ({ reason }) => {
            toast.error(t(reason === "audio-only" ? "transcript.export.audioOnly" : "transcript.export.noMedia"));
          }),
          Match.when({ status: "failed" }, () => {
            toast.error(t("transcript.export.videoSaveFailed"));
          }),
          Match.when({ status: "saved" }, ({ path }) => {
            toast.success(t("transcript.export.videoSaved"));
            onOpenChange(false);
            void openFileLocation(path);
          }),
          Match.exhaustive
        ),
      () => toast.error(t("transcript.export.videoSaveFailed")),
      () => {
        setSaving(false);
        setProgress(null);
      }
    );
  };

  /** Save the current preview using its selected file extension. */
  const handleExport = () => {
    if (preview.length === 0) {
      toast.error(t("transcript.export.empty"));
      return;
    }
    if (isVideo) {
      exportVideo();
      return;
    }
    setSaving(true);
    run(
      () =>
        saveText({
          content: preview,
          defaultFileName: textFilename(title, format, style === "subtitles"),
          ...(format === "md" && sourceUrl != null && sourceUrl.length > 0
            ? { source: { url: sourceUrl, label: t("transcript.info.url") } }
            : {}),
        }),
      (saved) => {
        if (saved === null) return;
        toast.success(t("transcript.export.saved"));
        onOpenChange(false);
        void openFileLocation(saved.path);
      },
      () => toast.error(t("transcript.export.saveFailed")),
      () => setSaving(false)
    );
  };

  /**
   * Close the dialog, cancelling an in-flight video export first.
   */
  const handleOpenChange = (next: boolean) => {
    if (!next && saving && isVideo) {
      cancelVideoExport();
    }
    if (!next && saving && !isVideo) {
      return;
    }
    onOpenChange(next);
  };

  const formatBadge = isVideo ? t(`transcript.export.encode.${encode}`) : t(`transcript.export.format.${format}`);
  const previewMessage = videoBlocked
    ? t(isAudio ? "transcript.export.audioOnly" : "transcript.export.noMedia")
    : preview.length > 0
      ? preview
      : t("transcript.export.empty");
  const canExport = preview.length > 0 && !saving && !videoBlocked;
  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogContent
        className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl"
        showCloseButton={false}
      >
        <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(0,1fr)_17.5rem]">
          <div className="flex min-h-0 flex-col border-e p-6">
            <DialogHeader className="gap-3">
              <div className="flex items-center justify-between gap-3">
                <DialogTitle>{t("transcript.export.preview")}</DialogTitle>
                <div className="flex items-center gap-1.5">
                  <Badge variant="secondary">{t(`transcript.export.style.${style}`)}</Badge>
                  <Badge variant="secondary">{formatBadge}</Badge>
                </div>
              </div>
              <DialogDescription className="sr-only">{t("transcript.export.description")}</DialogDescription>
            </DialogHeader>
            {isVideo ? (
              <p className="mt-4 text-muted-foreground text-xs leading-relaxed">
                {t(`transcript.export.${encode}Hint`)}
              </p>
            ) : null}
            <ScrollArea className="mt-4 h-[min(52vh,28rem)] rounded-md border">
              <pre className="whitespace-pre-wrap p-4 font-sans text-sm leading-relaxed [unicode-bidi:plaintext]">
                {previewMessage}
              </pre>
            </ScrollArea>
          </div>

          <div className="flex min-h-0 flex-col gap-6 overflow-y-auto p-6">
            <section className="space-y-3">
              <h3 className="font-medium text-sm">{t("transcript.export.styleLabel")}</h3>
              <div className="grid grid-cols-2 gap-2">
                {A.map(STYLES, (item) => {
                  const Icon = item.icon;
                  const selected = style === item.id;
                  return (
                    <Button
                      aria-pressed={selected}
                      className={cn(
                        "h-auto min-w-0 flex-col gap-2 whitespace-normal px-2 py-3 font-normal",
                        item.id === "video" && "col-span-2",
                        selected && "border-primary bg-primary/5"
                      )}
                      data-testid={`transcript-export-style-${item.id}`}
                      disabled={saving}
                      key={item.id}
                      onClick={() => handleStyleChange(item.id)}
                      type="button"
                      variant="outline"
                    >
                      <Icon />
                      <span className="text-xs">{t(`transcript.export.style.${item.id}`)}</span>
                    </Button>
                  );
                })}
              </div>
            </section>

            <section className="space-y-3">
              <h3 className="font-medium text-sm">
                {t(isVideo ? "transcript.export.encodeLabel" : "transcript.export.formatLabel")}
              </h3>
              <div className={cn("grid gap-2", isVideo ? "grid-cols-2" : "grid-cols-3")}>
                {A.map(isVideo ? ENCODES : formats, (item) => {
                  const Icon = item.icon;
                  const selected = isVideo ? encode === item.id : format === item.id;
                  return (
                    <Button
                      aria-pressed={selected}
                      className={cn(
                        "h-auto flex-col gap-2 px-2 py-3 font-normal",
                        selected && "border-primary bg-primary/5"
                      )}
                      data-testid={
                        isVideo ? `transcript-export-encode-${item.id}` : `transcript-export-format-${item.id}`
                      }
                      disabled={saving}
                      key={item.id}
                      onClick={() => {
                        if (isVideo) {
                          setEncode(item.id as TranscriptVideoEncode);
                          return;
                        }
                        setFormat(item.id as TranscriptExportFormat);
                      }}
                      type="button"
                      variant="outline"
                    >
                      <Icon />
                      <span className="text-xs">
                        {isVideo ? t(`transcript.export.encode.${item.id}`) : t(`transcript.export.format.${item.id}`)}
                      </span>
                      {isVideo ? (
                        <span className="text-[10px] text-muted-foreground">
                          {item.id === "soft" ? ".mkv" : ".mp4"}
                        </span>
                      ) : null}
                    </Button>
                  );
                })}
              </div>
            </section>

            <section className="space-y-4">
              <h3 className="font-medium text-sm">{t("transcript.export.options")}</h3>
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="transcript-export-grouping">{t("transcript.export.grouping")}</Label>
                <Select
                  disabled={saving}
                  onValueChange={(value) => setGrouping(value as TranscriptExportGrouping)}
                  value={grouping}
                >
                  <SelectTrigger className="w-36" id="transcript-export-grouping">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="z-[60]">
                    {A.map(GROUPINGS, (value) => (
                      <SelectItem key={value} value={value}>
                        {t(`transcript.export.groupingValue.${value}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {isVideo || format === "srt" ? null : (
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="transcript-export-timestamp">{t("transcript.export.showTimestamp")}</Label>
                  <Switch
                    checked={showTimestamp}
                    disabled={saving}
                    id="transcript-export-timestamp"
                    label=""
                    onToggle={() => setShowTimestamp((current) => !current)}
                  />
                </div>
              )}
            </section>
          </div>
        </div>

        <DialogFooter className="border-t px-6 py-4 sm:justify-between">
          <DialogClose asChild>
            <Button disabled={saving && !isVideo} type="button" variant="outline">
              {saving && isVideo ? t("transcript.export.cancelExport") : t("transcript.export.close")}
            </Button>
          </DialogClose>
          <div className="flex items-center gap-2">
            {saving && isVideo ? (
              <div className="me-2 flex min-w-28 flex-col gap-1">
                <Progress aria-label={t("transcript.export.exporting")} value={progress ?? 0} />
                <span className="text-muted-foreground text-xs">
                  {progress === null
                    ? t("transcript.export.exporting")
                    : t("transcript.export.progress", { percent: progress })}
                </span>
              </div>
            ) : null}
            <Button
              aria-label={t("transcript.export.copy")}
              disabled={saving || preview.length === 0 || videoBlocked}
              onClick={() => void handleCopy()}
              size="icon"
              type="button"
              variant="outline"
            >
              <Copy />
            </Button>
            <Button
              data-testid="transcript-export-action"
              disabled={!canExport}
              onClick={() => void handleExport()}
              type="button"
            >
              {saving ? t("transcript.export.exporting") : t("transcript.export.action")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
