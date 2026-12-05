import type { AsrTierId, SpeakerCount } from "@vidbee/transcription/Literal.model";
import type { ButtonHTMLAttributes, ComponentType, HTMLAttributes, ReactNode } from "react";
import type { TranscriptSegmentView, TranscriptSnapshotView } from "../../store/TranscriptLibrary.model.js";

type Control<Props> = ComponentType<Props & { children?: ReactNode | undefined }>;
type Box = Control<{ className?: string | undefined }>;
type ButtonControl = ComponentType<
  ButtonHTMLAttributes<HTMLButtonElement> & {
    size?: "sm" | "icon" | undefined;
    variant?: "ghost" | "outline" | undefined;
  }
>;

interface DialogControls {
  Button: ButtonControl;
  Dialog: Control<{ open: boolean; onOpenChange: (open: boolean) => void }>;
  DialogContent: Control<{ className: string; showCloseButton?: boolean | undefined }>;
  DialogDescription: Box;
  DialogFooter: Box;
  DialogHeader: Box;
  DialogTitle: Box;
}

interface SelectControls {
  Select: Control<{ disabled?: boolean | undefined; onValueChange: (value: string) => void; value: string }>;
  SelectContent: Box;
  SelectItem: Control<{ value: string }>;
  SelectTrigger: Control<HTMLAttributes<HTMLButtonElement>>;
  SelectValue: Box;
}

interface ModelTier {
  bytes: number;
  id: AsrTierId;
  ready: boolean;
}

interface ModelDownload {
  received: number;
  tier?: AsrTierId | undefined;
  total: number | null;
}

interface ModelMachine {
  cpuCount: number;
  gpu?: "amd" | "apple" | "intel" | "nvidia" | "unknown" | undefined;
  gpuName?: string | null | undefined;
  os?: string | undefined;
  ramBytes: number;
}

interface ModelStatus {
  downloads: ModelDownload[];
  language?: string | undefined;
  machine?: ModelMachine | undefined;
  recommended: AsrTierId[];
  tiers: ModelTier[];
}

type ExportStyle = "transcript" | "subtitles" | "segments" | "whisper" | "video";
type ExportFormat = "srt" | "txt" | "md";
type ExportGrouping = "none" | "words" | "sentences";
type VideoEncode = "soft" | "hard";
type ExportCue = { startMs: number; endMs: number; text: string };

type ExportOutcome =
  | { status: "saved"; path: string }
  | { status: "failed" }
  | { status: "canceled" }
  | { status: "unavailable"; reason: "audio-only" | "missing-source" };

type RunAction = <T>(
  invoke: () => Promise<T>,
  onSuccess: (value: T) => void,
  onError: (error: unknown) => void,
  onSettled?: () => void
) => void;

interface ExportPorts extends DialogControls, SelectControls {
  Badge: Control<{ variant: "secondary" }>;
  buildAss: (cues: ExportCue[]) => string;
  buildSrt: (cues: ExportCue[]) => string;
  buildText: (options: {
    format: ExportFormat;
    grouping: ExportGrouping;
    resolveSpeaker: (speakerId: string | null) => string;
    segments: TranscriptSegmentView[];
    showTimestamp: boolean;
    style: ExportStyle;
  }) => string;
  buildUnits: (segments: TranscriptSegmentView[], grouping: ExportGrouping) => ExportCue[];
  cancelVideoExport: () => void;
  cn: (...values: ReadonlyArray<string | boolean>) => string;
  DialogClose: Control<{ asChild: true }>;
  exportVideo: (options: {
    defaultFileName: string;
    mode: VideoEncode;
    sourcePath: string;
    subtitleText: string;
  }) => Promise<ExportOutcome>;
  Label: Control<{ htmlFor: string }>;
  onProgress: (listener: (percent: number | null) => void) => () => void;
  openFileLocation: (path: string) => Promise<unknown>;
  Progress: Control<{ value: number }>;
  run: RunAction;
  ScrollArea: Box;
  Switch: Control<{ checked: boolean; disabled: boolean; id: string; label: string; onToggle: () => void }>;
  saveText: (options: {
    content: string;
    defaultFileName: string;
    source?: { url: string; label: string };
  }) => Promise<{ path: string } | null>;
  textFilename: (title: string, format: ExportFormat, subtitles: boolean) => string;
  videoFilename: (title: string, mode: VideoEncode) => string;
}

interface InfoPorts {
  DownloadPlatformIcon: Control<{ className: string; domain?: string | null | undefined }>;
  formatBytes: (bytes: number) => string;
  formatClock: (seconds: number) => string;
  formatDate: (date: number) => string;
}

/**
 * Presentation controls and document actions supplied by the transcript route.
 *
 * **Example** (Use the presentation ports for the Info tab)
 *
 * ```ts
 * import type { TranscriptWidgetPorts } from "./TranscriptWidgets.props.js"
 * export const info = (ports: TranscriptWidgetPorts) => ports.speakers.info
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface TranscriptWidgetPorts {
  export: ExportPorts;
  source: SelectControls;
  speakerCount: DialogControls &
    SelectControls & {
      run: RunAction;
      rediarize: (input: { downloadId: string; speakerCount: SpeakerCount }) => Promise<TranscriptSnapshotView>;
      logError: (message: string, error: unknown) => void;
    };
  speakers: {
    Button: ButtonControl;
    SpeakerAvatar: Control<{ current: boolean; name: string; size: "xs"; sortIndex: number | null }>;
    TabUnderline: Control<{ activeId: string }>;
    cn: (...values: ReadonlyArray<string | boolean>) => string;
    formatClock: (seconds: number) => string;
    info: InfoPorts;
  };
  upgrade: DialogControls & {
    ItemGroup: Box;
    AsrModelRow: Control<{
      activeTier: AsrTierId;
      busy: boolean;
      disabled: boolean;
      downloading: ModelDownload | null;
      onSelect: (tier: AsrTierId) => void;
      recommended: boolean;
      showSeparator: boolean;
      status: ModelTier | undefined;
      tier: AsrTierId;
    }>;
    run: RunAction;
    status: () => Promise<ModelStatus>;
    upgrade: (input: { downloadId: string; tier: AsrTierId }) => Promise<TranscriptSnapshotView>;
    logError: (message: string, error: unknown) => void;
    formatRam: (bytes: number) => string;
    displayGpuName: (machine: ModelMachine, fallback: (kind: string) => string) => string;
  };
}
