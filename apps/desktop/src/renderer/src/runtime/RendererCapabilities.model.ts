import { SocialMediaPreviewSchema, SocialSourceSchema } from "@vidbee/downloader-core/social-media";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";
import { DownloadHistoryItem, DownloadItem } from "../../../shared/Downloads.model.js";
import {
  DownloadHistoryItem as LegacyDownloadHistoryItem,
  DownloadItem as LegacyDownloadItem,
} from "../../../shared/types/Desktop.model.js";
import { Token } from "../transport/DocumentDelivery.model.js";
import { RpcOptional } from "../transport/RpcField.model.js";
import { ObservedValue } from "../transport/RpcObservation.model.js";

/**
 * Chooses settlement or abandonment when an accepted invocation loses its document.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { InvocationDeparturePolicy } from "./RendererCapabilities.model.js";
 * InvocationDeparturePolicy.make("FailDocumentClosed");
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const InvocationDeparturePolicy = LiteralKit(["FailDocumentClosed", "AbandonLegacyInvoke"]);

/**
 * Names every phase of a compatibility invocation.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { CompatibilityInvocationState } from "./RendererCapabilities.model.js";
 * CompatibilityInvocationState.make("Accepted");
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const CompatibilityInvocationState = LiteralKit([
  "Accepted",
  "AwaitEnvelope",
  "WaitingCuts",
  "FallbackPosted",
  "Settled",
  "Abandoned",
]);

/**
 * Selects trusted local composition, never remote authority.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { DocumentMode } from "./RendererCapabilities.model.js";
 * DocumentMode.make("visible");
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const DocumentMode = LiteralKit(["visible", "capture"]);

/**
 * Names document binding lifecycle states.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { BindingState } from "./RendererCapabilities.model.js";
 * BindingState.make("idle");
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const BindingState = LiteralKit(["idle", "registering", "live", "closing", "closed", "failed"]);

/**
 * Names failures of a document capability binding.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { BindingFailureReason } from "./RendererCapabilities.model.js";
 * BindingFailureReason.make("NotRegistered");
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const BindingFailureReason = LiteralKit([
  "NotRegistered",
  "Replaced",
  "DocumentClosed",
  "ApplicationPrefixFailed",
]);

/**
 * Describes observer families with no remaining application listener or layout lease.
 *
 * **Example** (Retain only the deeplink observer)
 * ```ts
 * import { IdleVisibleObservers } from "./RendererCapabilities.model.js";
 * export const idle = IdleVisibleObservers.make({ downloads: true, deeplink: false, iconMenu: true });
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const IdleVisibleObservers = S.Struct({ downloads: S.Boolean, deeplink: S.Boolean, iconMenu: S.Boolean });

/**
 * Retains the actual Registered token and generation.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { RegistrationSlot } from "./RendererCapabilities.model.js";
 * export const schema = RegistrationSlot;
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const RegistrationSlot = S.Struct({
  generation: S.Int.check(S.isGreaterThanOrEqualTo(0), S.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
  token: Token,
  epoch: S.String,
});

/**
 * Carries both distinct capture-family tokens from the same logical client.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { CaptureTokens } from "./RendererCapabilities.model.js";
 * export const schema = CaptureTokens;
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const CaptureTokens = S.Struct({ card: Token, mermaid: Token }).check(
  S.makeFilter(
    (tokens) =>
      tokens.card.family === "capture-card" &&
      tokens.mermaid.family === "capture-mermaid" &&
      tokens.card.document === tokens.mermaid.document &&
      tokens.card.client === tokens.mermaid.client
  )
);

/**
 * Reports local binding failure without impersonating an observed owner rejection.
 *
 * **Example** (Use the contract)
 * ```ts
 * import { BindingFailure } from "./RendererCapabilities.model.js";
 * BindingFailure.make({ operation: "start", reason: "NotRegistered", message: "NotRegistered" });
 * ```
 * @category errors
 * @since 0.0.0
 */
export class BindingFailure extends S.TaggedError<BindingFailure, { readonly brand: unique symbol }>()(
  "BindingFailure",
  {
    operation: S.String,
    reason: BindingFailureReason,
    message: S.String,
  }
) {}

/**
 * Mutable renderer view of the social enqueue result; the wire contract stays frozen.
 *
 * **Example** (Validate a mutable result)
 * ```ts
 * import { SocialDownloadView } from "./RendererCapabilities.model.js";
 * SocialDownloadView.make({ groupId: "group", ids: [] });
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const SocialDownloadView = S.Struct({
  groupId: S.String.pipe(S.mutableKey),
  ids: S.Array(S.String).pipe(S.mutable, S.mutableKey),
});

/**
 * Preserves the legacy browser validation result's absent reason key.
 *
 * **Example** (Validate a result without a reason)
 * ```ts
 * import { BrowserValidationView } from "./RendererCapabilities.model.js";
 * BrowserValidationView.make({ valid: true });
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const BrowserValidationView = S.Struct({
  valid: S.Boolean.pipe(S.mutableKey),
  reason: S.String.pipe(S.optionalKey, S.mutableKey),
});

/**
 * Cookie file reasons emitted by the selected file owner and its local weak guard.
 *
 * **Example** (Validate a missing cookie file)
 * ```ts
 * import { CookieValidationView } from "./RendererCapabilities.model.js";
 * CookieValidationView.make({ valid: false, reason: "not-found" });
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const CookieValidationView = S.Struct({
  valid: S.Boolean.pipe(S.mutableKey),
  reason: LiteralKit(["not-found", "sqlite", "binary", "not-netscape"]).pipe(S.optionalKey, S.mutableKey),
});

/**
 * Mutable renderer view of the cancellation summary.
 *
 * **Example** (Use the renderer view)
 * ```ts
 * import { CancellationCountsView } from "./RendererCapabilities.model.js";
 * CancellationCountsView.make({ cancelled: 0, failed: 0 });
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const CancellationCountsView = S.Struct({
  cancelled: S.Finite.pipe(S.mutableKey),
  failed: S.Finite.pipe(S.mutableKey),
});

/**
 * Mutable renderer view of the queue summary.
 *
 * **Example** (Use the renderer view)
 * ```ts
 * import { QueueStatusView } from "./RendererCapabilities.model.js";
 * QueueStatusView.make({ active: 0, pending: 0 });
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const QueueStatusView = S.Struct({
  active: S.Finite.pipe(S.mutableKey),
  pending: S.Finite.pipe(S.mutableKey),
});

/**
 * Mutable renderer view of the history summary.
 *
 * **Example** (Use the renderer view)
 * ```ts
 * import { HistoryCountsView } from "./RendererCapabilities.model.js";
 * HistoryCountsView.make({ active: 0, completed: 0, error: 0, cancelled: 0, total: 0 });
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HistoryCountsView = S.Struct({
  active: S.Finite.pipe(S.mutableKey),
  completed: S.Finite.pipe(S.mutableKey),
  error: S.Finite.pipe(S.mutableKey),
  cancelled: S.Finite.pipe(S.mutableKey),
  total: S.Finite.pipe(S.mutableKey),
});

/**
 * Mutable renderer view of a saved split-image result.
 *
 * **Example** (Use the renderer view)
 * ```ts
 * import { SplitImageView } from "./RendererCapabilities.model.js";
 * SplitImageView.make({ path: "saved", count: 1 });
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const SplitImageView = S.Struct({
  path: S.String.pipe(S.mutableKey),
  count: S.Finite.pipe(S.mutableKey),
});

/**
 * Mutable renderer view of the social inspection envelope.
 *
 * **Example** (Use the renderer view)
 * ```ts
 * import { SocialInspectionView } from "./RendererCapabilities.model.js";
 * export const schema = SocialInspectionView;
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const SocialInspectionView = S.Struct({
  source: SocialSourceSchema.pipe(S.mutableKey),
  preview: SocialMediaPreviewSchema.pipe(S.mutableKey),
});

const persistedOption = ObservedValue.pipe(RpcOptional);
const persistedRowFields = {
  title: DownloadItem.fields.title,
  thumbnail: DownloadItem.fields.thumbnail,
  playlistId: DownloadItem.fields.playlistId,
  playlistIndex: DownloadItem.fields.playlistIndex,
  subscriptionId: DownloadItem.fields.subscriptionId,
  selectedFormat: persistedOption,
  description: persistedOption,
  sourceMediaKind: persistedOption,
  channel: persistedOption,
  uploader: persistedOption,
  viewCount: persistedOption,
  tags: persistedOption,
  duration: persistedOption,
  playlistTitle: persistedOption,
  playlistSize: persistedOption,
  mediaKind: persistedOption,
  batchId: persistedOption,
  batchKind: persistedOption,
  batchTitle: persistedOption,
  batchCategory: persistedOption,
  batchOrder: persistedOption,
  batchSourceCount: persistedOption,
  batchAssetCount: persistedOption,
  fileSize: persistedOption,
  startedAt: persistedOption,
  completedAt: persistedOption,
};

/**
 * Mutable active row view over the base projector's actual output domain.
 *
 * **Example** (Read the view)
 * ```ts
 * import { ActiveDownloadView } from "./RendererCapabilities.model.js";
 * export const view = ActiveDownloadView;
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const ActiveDownloadView = S.Struct({
  ...LegacyDownloadItem.fields,
  ...persistedRowFields,
});

/**
 * Mutable history row view, including the persisted path and the timestamp derived from startedAt.
 *
 * **Example** (Read the view)
 * ```ts
 * import { HistoryDownloadView } from "./RendererCapabilities.model.js";
 * export const view = HistoryDownloadView;
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const HistoryDownloadView = S.Struct({
  ...LegacyDownloadHistoryItem.fields,
  ...persistedRowFields,
  url: DownloadHistoryItem.fields.url,
  taskKind: DownloadHistoryItem.fields.taskKind,
  downloadPath: persistedOption,
  downloadedAt: ObservedValue.pipe(S.mutableKey),
});
