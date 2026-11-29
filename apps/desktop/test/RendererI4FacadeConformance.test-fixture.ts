import type { makeCapabilityFacade } from "../src/renderer/src/runtime/RendererCapabilities.entry.js";
import type {
  LegacyBridgeableCapabilityShape,
  RendererCapabilityShape,
} from "../src/shared/types/CapabilityIpc.model.js";

type Facade = ReturnType<typeof makeCapabilityFacade>;
type Legacy = LegacyBridgeableCapabilityShape;
type BridgeableDownload = Omit<Facade["download"], "getVideoInfo" | "getVideoInfoWithCommand">;
type BridgeableFacade = Omit<Facade, "download"> & { download: BridgeableDownload };

/**
 * Checks every constructed method in both assignment directions and calls the
 * truthful facade through the resulting structural contract.
 *
 * **Example** (Check an actual facade)
 * ```ts
 * import { conformFacade } from "./RendererI4FacadeConformance.test-fixture.js";
 * export const check = conformFacade;
 * ```
 * @category testing
 * @since 0.0.0
 */
export const conformFacade = (actual: Facade) => {
  const forward: Legacy = actual;
  const reverse: BridgeableFacade = forward;
  const wire: RendererCapabilityShape = actual;
  const exact: Facade = wire;
  return { exact, forward, reverse };
};

type Active = Awaited<ReturnType<Legacy["download"]["getActiveDownloads"]>>[number];
type History = Awaited<ReturnType<Legacy["history"]["getHistory"]>>[number];

/**
 * Writes every top-level legacy row field on the actual mutable facade results.
 *
 * **Example** (Use the mutation witness)
 * ```ts
 * import { writeFacadeRows } from "./RendererI4FacadeConformance.test-fixture.js";
 * export const write = writeFacadeRows;
 * ```
 * @category testing
 * @since 0.0.0
 */
export const writeFacadeRows = ({
  active,
  history,
  detail,
  nextActive,
  nextHistory,
}: {
  readonly active: Awaited<ReturnType<Facade["download"]["getActiveDownloads"]>>;
  readonly history: Awaited<ReturnType<Facade["history"]["getHistory"]>>;
  readonly detail: NonNullable<Awaited<ReturnType<Facade["history"]["getHistoryById"]>>>;
  readonly nextActive: Active;
  readonly nextHistory: History;
}) => {
  const activeRow = active[0];
  const historyRow = history[0];
  if (activeRow === undefined || historyRow === undefined) {
    throw new Error("Expected mutable facade rows");
  }
  activeRow.sourceMediaKind = nextActive.sourceMediaKind;
  activeRow.collectionSummary = nextActive.collectionSummary;
  activeRow.cookieSources = nextActive.cookieSources;
  activeRow.configuredCookieSources = nextActive.configuredCookieSources;
  activeRow.id = nextActive.id;
  activeRow.url = nextActive.url;
  activeRow.title = nextActive.title;
  activeRow.thumbnail = nextActive.thumbnail;
  activeRow.type = nextActive.type;
  activeRow.status = nextActive.status;
  activeRow.progress = nextActive.progress;
  activeRow.error = nextActive.error;
  activeRow.speed = nextActive.speed;
  activeRow.ytDlpCommand = nextActive.ytDlpCommand;
  activeRow.ytDlpLog = nextActive.ytDlpLog;
  activeRow.duration = nextActive.duration;
  activeRow.fileSize = nextActive.fileSize;
  activeRow.savedFileName = nextActive.savedFileName;
  activeRow.filePath = nextActive.filePath;
  activeRow.createdAt = nextActive.createdAt;
  activeRow.startedAt = nextActive.startedAt;
  activeRow.completedAt = nextActive.completedAt;
  activeRow.description = nextActive.description;
  activeRow.channel = nextActive.channel;
  activeRow.uploader = nextActive.uploader;
  activeRow.viewCount = nextActive.viewCount;
  activeRow.tags = nextActive.tags;
  activeRow.origin = nextActive.origin;
  activeRow.agentConversation = nextActive.agentConversation;
  activeRow.parentId = nextActive.parentId;
  activeRow.taskKind = nextActive.taskKind;
  activeRow.subscriptionId = nextActive.subscriptionId;
  activeRow.selectedFormat = nextActive.selectedFormat;
  activeRow.resolvedFormatId = nextActive.resolvedFormatId;
  activeRow.subtitleStatus = nextActive.subtitleStatus;
  activeRow.subtitleLanguages = nextActive.subtitleLanguages;
  activeRow.playlistId = nextActive.playlistId;
  activeRow.playlistTitle = nextActive.playlistTitle;
  activeRow.playlistIndex = nextActive.playlistIndex;
  activeRow.playlistSize = nextActive.playlistSize;
  activeRow.mediaKind = nextActive.mediaKind;
  activeRow.batchId = nextActive.batchId;
  activeRow.batchKind = nextActive.batchKind;
  activeRow.batchTitle = nextActive.batchTitle;
  activeRow.batchCategory = nextActive.batchCategory;
  activeRow.batchOrder = nextActive.batchOrder;
  activeRow.batchSourceCount = nextActive.batchSourceCount;
  activeRow.batchAssetCount = nextActive.batchAssetCount;
  activeRow.outputDirectory = nextActive.outputDirectory;
  activeRow.fileCount = nextActive.fileCount;
  activeRow.downloadedCount = nextActive.downloadedCount;
  activeRow.skippedCount = nextActive.skippedCount;
  activeRow.failedCount = nextActive.failedCount;
  activeRow.totalSize = nextActive.totalSize;
  activeRow.internalStatus = nextActive.internalStatus;
  activeRow.subStatus = nextActive.subStatus;
  activeRow.statusReason = nextActive.statusReason;
  activeRow.nextRetryAt = nextActive.nextRetryAt;
  activeRow.attempt = nextActive.attempt;
  activeRow.maxAttempts = nextActive.maxAttempts;
  activeRow.errorCategory = nextActive.errorCategory;
  historyRow.sourceMediaKind = nextHistory.sourceMediaKind;
  historyRow.collectionSummary = nextHistory.collectionSummary;
  historyRow.cookieSources = nextHistory.cookieSources;
  historyRow.configuredCookieSources = nextHistory.configuredCookieSources;
  historyRow.id = nextHistory.id;
  historyRow.url = nextHistory.url;
  historyRow.title = nextHistory.title;
  historyRow.thumbnail = nextHistory.thumbnail;
  historyRow.type = nextHistory.type;
  historyRow.status = nextHistory.status;
  historyRow.downloadPath = nextHistory.downloadPath;
  historyRow.savedFileName = nextHistory.savedFileName;
  historyRow.filePath = nextHistory.filePath;
  historyRow.resolvedFormatId = nextHistory.resolvedFormatId;
  historyRow.subtitleStatus = nextHistory.subtitleStatus;
  historyRow.subtitleLanguages = nextHistory.subtitleLanguages;
  historyRow.fileSize = nextHistory.fileSize;
  historyRow.duration = nextHistory.duration;
  historyRow.downloadedAt = nextHistory.downloadedAt;
  historyRow.createdAt = nextHistory.createdAt;
  historyRow.startedAt = nextHistory.startedAt;
  historyRow.completedAt = nextHistory.completedAt;
  historyRow.error = nextHistory.error;
  historyRow.ytDlpCommand = nextHistory.ytDlpCommand;
  historyRow.ytDlpLog = nextHistory.ytDlpLog;
  historyRow.description = nextHistory.description;
  historyRow.channel = nextHistory.channel;
  historyRow.uploader = nextHistory.uploader;
  historyRow.viewCount = nextHistory.viewCount;
  historyRow.tags = nextHistory.tags;
  historyRow.origin = nextHistory.origin;
  historyRow.agentConversation = nextHistory.agentConversation;
  historyRow.parentId = nextHistory.parentId;
  historyRow.taskKind = nextHistory.taskKind;
  historyRow.subscriptionId = nextHistory.subscriptionId;
  historyRow.selectedFormat = nextHistory.selectedFormat;
  historyRow.playlistId = nextHistory.playlistId;
  historyRow.playlistTitle = nextHistory.playlistTitle;
  historyRow.playlistIndex = nextHistory.playlistIndex;
  historyRow.playlistSize = nextHistory.playlistSize;
  historyRow.mediaKind = nextHistory.mediaKind;
  historyRow.batchId = nextHistory.batchId;
  historyRow.batchKind = nextHistory.batchKind;
  historyRow.batchTitle = nextHistory.batchTitle;
  historyRow.batchCategory = nextHistory.batchCategory;
  historyRow.batchOrder = nextHistory.batchOrder;
  historyRow.batchSourceCount = nextHistory.batchSourceCount;
  historyRow.batchAssetCount = nextHistory.batchAssetCount;
  historyRow.outputDirectory = nextHistory.outputDirectory;
  historyRow.fileCount = nextHistory.fileCount;
  historyRow.downloadedCount = nextHistory.downloadedCount;
  historyRow.skippedCount = nextHistory.skippedCount;
  historyRow.failedCount = nextHistory.failedCount;
  historyRow.totalSize = nextHistory.totalSize;
  active.push(activeRow);
  history.push(historyRow);
  detail.url = historyRow.url;
  detail.taskKind = historyRow.taskKind;
  detail.title = historyRow.title;
  detail.thumbnail = historyRow.thumbnail;
  detail.playlistId = historyRow.playlistId;
  detail.playlistIndex = historyRow.playlistIndex;
  detail.subscriptionId = historyRow.subscriptionId;
  detail.description = historyRow.description;
  detail.cookieSources?.push({ type: "file" });
};
