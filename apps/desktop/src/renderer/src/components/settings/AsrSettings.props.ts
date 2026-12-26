import type { AsrTierId } from "@vidbee/transcription/Literal.model";
import type { ButtonHTMLAttributes, ComponentType, ReactNode } from "react";
import type { CloudCatalog } from "../../../../shared/Transcript.model.js";
import type { AppSettings } from "../../../../shared/types/Desktop.model.js";
import type { AsrDownloadView, AsrModelStatusView, AsrTierRow } from "./asr-model-shared.js";

type Control<Props> = ComponentType<Props & { readonly children?: ReactNode }>;
type Box = Control<{ readonly className?: string }>;
type TextBox = Control<{ readonly className?: string; readonly id?: string; readonly role?: "alert" | "status" }>;
interface ControlLabel {
  readonly "aria-describedby"?: string;
  readonly "aria-label"?: string;
  readonly "aria-labelledby"?: string;
}

interface ModelItems {
  readonly Item: Control<{ readonly variant: "muted" }>;
  readonly ItemActions: Box;
  readonly ItemContent: Box;
  readonly ItemDescription: TextBox;
  readonly ItemTitle: TextBox;
}
interface SelectControls {
  readonly Select: Control<{ readonly onValueChange: (value: string) => void; readonly value: string }>;
  readonly SelectContent: Box;
  readonly SelectItem: Control<{ readonly value: string }>;
  readonly SelectTrigger: Control<ControlLabel & { readonly className: string }>;
  readonly SelectValue: Box;
}
type ModelButton = ComponentType<
  ButtonHTMLAttributes<HTMLButtonElement> & {
    readonly variant?: "default" | "outline" | "ghost";
    readonly size?: "sm" | "icon";
  }
>;

/**
 * Data and interactions for one ASR model row.
 *
 * **Example** (A model availability row)
 *
 * ```ts
 * import type { AsrModelRowProps } from "./AsrSettings.props.js"
 * export const ready: AsrModelRowProps["status"] = { id: "minimal", bytes: 1024, ready: true }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface AsrModelRowProps {
  readonly activeTier: AsrTierId;
  readonly busy: boolean;
  readonly disabled?: boolean | undefined;
  readonly downloading: AsrDownloadView | null;
  readonly onCancel?: (tier: AsrTierId) => void;
  readonly onDelete?: (tier: AsrTierId) => void;
  readonly onSelect: (tier: AsrTierId) => void;
  readonly recommended: boolean;
  readonly showSeparator: boolean;
  readonly status: AsrTierRow | undefined;
  readonly tier: AsrTierId;
}

/**
 * Shared settings controls used by the ASR row.
 *
 * **Example** (Supply the install action button)
 *
 * ```ts
 * import type { AsrModelRowControls } from "./AsrSettings.props.js"
 * export const InstallButton: AsrModelRowControls["Button"] = () => null
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface AsrModelRowControls extends ModelItems {
  readonly Badge: Control<{ readonly variant: "secondary" | "outline" }>;
  readonly Button: ModelButton;
  readonly ItemMedia: Control<{ readonly className: string; readonly variant: "icon" }>;
  readonly ItemSeparator: Box;
}

/**
 * The model picker uses existing settings inputs and selected transcription operations.
 *
 * **Example** (Select the local default tier)
 *
 * ```ts
 * import type { AsrModelPickerProps } from "./AsrSettings.props.js"
 * export const tier: AsrModelPickerProps["activeTier"] = "minimal"
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface AsrModelPickerProps {
  readonly activeTier: AsrTierId;
  readonly autoTranscribe?: boolean;
  readonly concurrency?: number;
  readonly onChangeConcurrency?: (value: number) => void;
  readonly onSelectTier: (tier: AsrTierId) => Promise<boolean>;
  readonly onToggleAutoTranscribe?: () => void;
  readonly provider: AppSettings["transcriptionProvider"];
}

/**
 * Settings view ports for local model controls and their original asynchronous operations.
 *
 * **Example** (Read the current model status)
 *
 * ```ts
 * import type { AsrPickerPorts } from "./AsrSettings.props.js"
 * export const poll = (ports: AsrPickerPorts) => ports.every(() => {}, 1500)
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface AsrPickerPorts extends ModelItems, SelectControls {
  readonly AsrModelRow: ComponentType<AsrModelRowProps>;
  readonly every: (callback: () => void, interval: number) => () => void;
  readonly ItemGroup: Box;
  readonly ItemSeparator: Box;
  readonly Switch: Control<ControlLabel & { readonly checked: boolean; readonly onToggle: () => void }>;
  readonly useModelActions: (input: {
    readonly status: AsrModelStatusView | null;
    readonly onSelectTier: AsrModelPickerProps["onSelectTier"];
    readonly markBusy: (tier: AsrTierId, busy: boolean) => void;
    readonly refresh: () => Promise<void>;
  }) => {
    readonly handleSelect: (tier: AsrTierId) => Promise<void>;
    readonly handleCancel: (tier: AsrTierId) => Promise<void>;
    readonly handleDelete: (tier: AsrTierId) => Promise<void>;
  };
  readonly useRefresh: (setStatus: (status: AsrModelStatusView) => void) => () => Promise<void>;
}

/**
 * Settings view ports supplied by the existing account and transcription owners.
 *
 * **Example** (Refresh the Cloud catalog)
 *
 * ```ts
 * import type { CloudTranscriptionPorts } from "./AsrSettings.props.js"
 * export const refresh = (ports: CloudTranscriptionPorts) => ports.readCatalog()
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface CloudTranscriptionPorts extends ModelItems, SelectControls {
  readonly Button: ModelButton;
  readonly ItemGroup: Box;
  readonly readCatalog: () => Promise<CloudCatalog>;
  readonly showError: (message: string) => void;
  readonly signIn: (onFailure: () => void) => void;
  readonly useAccount: () => {
    readonly user: object | null;
    readonly loading: boolean;
    readonly credits: { readonly remainingCredits: number } | null;
  };
}
