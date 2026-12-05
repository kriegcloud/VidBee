import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as O from "effect/Option";
import * as Str from "effect/String";
import type { AsrTierId } from "@vidbee/transcription/Literal.model";

/**
 *
 * **Example** (Read installed model bytes)
 *
 * ```ts
 * import type { AsrTierRow } from "./asr-model-shared.js"
 * export const row: AsrTierRow = { id: "minimal", bytes: 0, ready: false }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface AsrTierRow {
  bytes: number;
  id: AsrTierId;
  ready: boolean;
}

/**
 *
 * **Example** (Track a download of unknown size)
 *
 * ```ts
 * import type { AsrDownloadView } from "./asr-model-shared.js"
 * export const download: AsrDownloadView = { received: 512, total: null }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface AsrDownloadView {
  received: number;
  tier?: AsrTierId | undefined;
  total: number | null;
}

/**
 *
 * **Example** (Inspect a machine with four cores)
 *
 * ```ts
 * import type { AsrMachineView } from "./asr-model-shared.js"
 * export const machine: AsrMachineView = { class: "low", cpuCount: 4, ramBytes: 4096 }
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface AsrMachineView {
  class: "low" | "mid" | "high";
  cpuCount: number;
  gpu?: "amd" | "apple" | "intel" | "nvidia" | "unknown" | undefined;
  gpuName?: string | null | undefined;
  os?: "linux" | "macos" | "other" | "windows" | undefined;
  ramBytes: number;
}

/**
 *
 * **Example** (Inspect available tier rows)
 *
 * ```ts
 * import type { AsrModelStatusView } from "./asr-model-shared.js"
 * export const tiers: AsrModelStatusView["tiers"] = []
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface AsrModelStatusView {
  bytes: number;
  downloads: AsrDownloadView[];
  language?: string | undefined;
  machine?: AsrMachineView | undefined;
  pendingTiers: AsrTierId[];
  ready: boolean;
  recommended: AsrTierId[];
  tiers: AsrTierRow[];
}

/**
 * Format a byte count for the settings model list.
 *
 * **Example** (Format one kilobyte)
 *
 * ```ts
 * import { formatBytes } from "./asr-model-shared.js"
 * formatBytes(1024) // => "1.0 KB"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const formatBytes = (bytes: number): string => {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(1)} ${units[index]}`;
};

/**
 * Format RAM without a trailing .0, e.g. 64 GB.
 *
 * **Example** (Format whole gigabytes)
 *
 * ```ts
 * import { formatRam } from "./asr-model-shared.js"
 * formatRam(16 * 1024 ** 3) // => "16 GB"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const formatRam = (bytes: number): string => {
  const gb = bytes / 1024 ** 3;
  if (gb >= 1) {
    return `${gb >= 10 ? gb.toFixed(0) : gb.toFixed(1)} GB`;
  }
  return formatBytes(bytes);
};

/**
 * Show a short GPU label, never the raw ANGLE string.
 *
 * **Example** (Read a concise Apple GPU label)
 *
 * ```ts
 * import { displayGpuName } from "./asr-model-shared.js"
 * displayGpuName("Apple M3 Pro", "apple", () => "GPU") // => "Apple M3 Pro"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const displayGpuName: {
  (
    gpu: "amd" | "apple" | "intel" | "nvidia" | "unknown" | undefined,
    fallback: (kind: string) => string
  ): (gpuName: string | null | undefined) => string;
  (
    gpuName: string | null | undefined,
    gpu: "amd" | "apple" | "intel" | "nvidia" | "unknown" | undefined,
    fallback: (kind: string) => string
  ): string;
} = dual(
  3,
  (
    gpuName: string | null | undefined,
    gpu: "amd" | "apple" | "intel" | "nvidia" | "unknown" | undefined,
    fallback: (kind: string) => string
  ): string => {
    const raw = Str.trim(gpuName ?? "");
    const apple = O.getOrUndefined(Str.match(/Apple\s+M\d+(?:\s+(?:Pro|Max|Ultra|Plus))?/i)(raw))?.[0];
    if (apple != null && apple !== "") {
      return Str.replace(/\s+/g, " ")(apple);
    }
    if (raw !== "" && !/angle/i.test(raw)) {
      return raw;
    }
    return fallback(gpu ?? "unknown");
  }
);

/**
 * Normalize IPC download progress into the picker view model.
 *
 * **Example** (Project a single fallback progress report)
 *
 * ```ts
 * import { toDownloadViews } from "./asr-model-shared.js"
 * toDownloadViews(undefined, { received: 512, total: null })[0]?.received // => 512
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const toDownloadViews: {
  (
    fallback: { received: number; tier?: AsrTierId | undefined; total: number | null } | null | undefined
  ): (
    downloads: Array<{ received: number; tier?: AsrTierId | undefined; total: number | null }> | undefined
  ) => AsrDownloadView[];
  (
    downloads: Array<{ received: number; tier?: AsrTierId | undefined; total: number | null }> | undefined,
    fallback: { received: number; tier?: AsrTierId | undefined; total: number | null } | null | undefined
  ): AsrDownloadView[];
} = dual(
  2,
  (
    downloads: Array<{ received: number; tier?: AsrTierId | undefined; total: number | null }> | undefined,
    fallback: { received: number; tier?: AsrTierId | undefined; total: number | null } | null | undefined
  ): AsrDownloadView[] => {
    const source = downloads != null && downloads.length > 0 ? downloads : fallback != null ? [fallback] : [];
    return A.map(source, (item) => ({
      received: item.received,
      total: item.total,
      tier: item.tier,
    }));
  }
);

/**
 * Map IPC model status into the picker/dialog view model.
 *
 * **Example** (Project an initial model status)
 *
 * ```ts
 * import { toModelStatusView } from "./asr-model-shared.js"
 * toModelStatusView({ bytes: 0, ready: false }).tiers // => []
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const toModelStatusView = (next: {
  pendingTiers?: AsrTierId[] | undefined;
  bytes: number;
  downloads?: Array<{ received: number; tier?: AsrTierId | undefined; total: number | null }> | undefined;
  downloading?: { received: number; tier?: AsrTierId | undefined; total: number | null } | null | undefined;
  language?: string | undefined;
  machine?: AsrMachineView | undefined;
  ready: boolean;
  recommended?: AsrTierId[] | undefined;
  tiers?: Array<{ bytes: number; id: AsrTierId; ready: boolean }> | undefined;
}): AsrModelStatusView => ({
  pendingTiers: next.pendingTiers ?? [],
  bytes: next.bytes,
  ready: next.ready,
  downloads: toDownloadViews(next.downloads, next.downloading),
  language: next.language,
  machine: next.machine,
  recommended: next.recommended ?? [],
  tiers: A.map(next.tiers ?? [], (tier) => ({
    id: tier.id,
    ready: tier.ready,
    bytes: tier.bytes,
  })),
});

/**
 * True when a download stopped because the user cancelled it.
 *
 * **Example** (Classify an explicitly canceled model operation)
 *
 * ```ts
 * import { isCancelledDownload } from "./asr-model-shared.js"
 * isCancelledDownload(new Error("Download cancelled")) // => true
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isCancelledDownload = (error: unknown): boolean => {
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : String(error);
  return name === "AbortError" || /download cancelled|operation was aborted/i.test(message);
};
