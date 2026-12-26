import { isAsrTierId } from "@vidbee/transcription/asr";
import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as Str from "effect/String";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { DownloadCookieSource } from "@vidbee/task-queue/Task.model";
import type { TranscriptInfoFields } from "../../pages/TranscriptInfo.model.js";
import type { TranscriptWidgetPorts } from "./TranscriptWidgets.props.js";

export { fileNameFromPath, type TranscriptInfoFields } from "../../pages/TranscriptInfo.model.js";

type InfoGroupKey = "file" | "media" | "transcript";

interface InfoRow {
  href?: string;
  key: string;
  label: string;
  platformDomain?: string | null | undefined;
  showPlatformIcon?: boolean;
  value: string;
}

interface InfoGroup {
  key: InfoGroupKey;
  label: string;
  rows: InfoRow[];
}

const GROUP_ORDER: InfoGroupKey[] = ["media", "file", "transcript"];

const hasText = (value: string | null | undefined): value is string => value != null && value.length > 0;

/**
 * True when the string is an http(s) URL that can be opened in a browser.
 *
 * **Example** (Recognize a link the Info tab can open)
 *
 * ```ts
 * import { isRemoteHttpUrl } from "./TranscriptInfoPane.js"
 * export const example = isRemoteHttpUrl("https://example.com")
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const isRemoteHttpUrl = (url: string | null | undefined): url is string =>
  Boolean(url && /^https?:\/\//i.test(url));

/**
 * Resolve a BCP-47 tag to a locale-aware language name.
 *
 * **Example** (Display a language in English)
 *
 * ```ts
 * import { languageDisplayName } from "./TranscriptInfoPane.js"
 * export const example = languageDisplayName("es", "en")
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const languageDisplayName: {
  (code: string, locale: string): string;
  (locale: string): (code: string) => string;
} = dual(2, (code: string, locale: string): string => {
  try {
    return new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
});

/**
 * True when at least one info field can be shown.
 *
 * **Example** (Check whether a transcript has any metadata)
 *
 * ```ts
 * import { hasTranscriptInfo } from "./TranscriptInfoPane.js"
 * export const example = hasTranscriptInfo({ segmentCount: 0, speakerCount: 0 })
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const hasTranscriptInfo = (info: TranscriptInfoFields): boolean =>
  Boolean(
    info.channel ||
      info.cookieSources !== undefined ||
      info.platformLabel ||
      info.playlist ||
      info.quality ||
      info.format ||
      info.codec ||
      info.description ||
      info.views ||
      info.tags ||
      info.downloadPath ||
      info.subscription ||
      (info.durationMs !== undefined && info.durationMs > 0) ||
      info.fileName ||
      (info.fileSize != null && info.fileSize > 0) ||
      isRemoteHttpUrl(info.url) ||
      info.sourceKind ||
      info.asrTier ||
      info.language ||
      info.createdAt ||
      info.downloadedAt ||
      info.startedAt ||
      info.completedAt ||
      info.segmentCount > 0 ||
      info.speakerCount > 0
  );

/**
 * Media and transcript metadata for the workspace Info tab, grouped by topic.
 *
 * **Example** (Render transcript metadata)
 *
 * ```ts
 * import { TranscriptInfoPane } from "./TranscriptInfoPane.js"
 * export const example = TranscriptInfoPane
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export function TranscriptInfoPane({
  ports,
  ...info
}: TranscriptInfoFields & { ports: TranscriptWidgetPorts["speakers"]["info"] }) {
  const { t, i18n } = useTranslation();
  const translate = useMemo(
    () => (key: string, options?: Record<string, unknown>) => (options === undefined ? t(key) : t(key, options)),
    [t]
  );
  const groups = useMemo(
    () => buildInfoGroups(info, translate, i18n.language, ports),
    [i18n.language, info, ports, translate]
  );
  if (groups.length === 0 && info.cookieSources === undefined) {
    return <p className="px-4 py-6 text-muted-foreground text-sm">{t("transcript.info.empty")}</p>;
  }

  return (
    <div className="pb-3" data-testid="transcript-info">
      {A.map(groups, (group) => (
        <section data-testid={`transcript-info-group-${group.key}`} key={group.key}>
          <h3 className="bg-muted/50 px-4 py-1.5 font-medium text-muted-foreground text-xs">{group.label}</h3>
          <dl className="divide-y divide-border/50">
            {A.map(group.rows, (row) => (
              <InfoRowView
                DownloadPlatformIcon={ports.DownloadPlatformIcon}
                key={row.key}
                openUrlLabel={t("transcript.info.openUrl")}
                row={row}
              />
            ))}
          </dl>
        </section>
      ))}
      {info.cookieSources !== undefined && (
        <dl className="border-border/50 border-t" data-testid="transcript-info-cookies">
          <InfoRowView
            DownloadPlatformIcon={ports.DownloadPlatformIcon}
            openUrlLabel={t("transcript.info.openUrl")}
            row={{
              key: "cookieSources",
              label: t("transcript.info.cookieSource"),
              value:
                info.cookieSources === null && info.configuredCookieSources !== undefined
                  ? t("transcript.info.cookiesConfigured", {
                      sources:
                        info.configuredCookieSources.length === 0
                          ? t("transcript.info.cookiesNotConfigured")
                          : cookieSourcesLabel(info.configuredCookieSources, translate),
                    })
                  : cookieSourcesLabel(info.cookieSources, translate),
            }}
          />
        </dl>
      )}
    </div>
  );
}

/** Describe the saved acquisition methods, keeping older downloads distinct from cookie-free ones. */
function cookieSourcesLabel(
  sources: DownloadCookieSource[] | null,
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  if (sources === null) {
    return t("transcript.info.cookiesUnavailable");
  }
  if (sources.length === 0) {
    return t("transcript.info.cookiesNone");
  }
  return A.join(
    A.map(sources, (source) => {
      const label =
        source.type === "extension"
          ? t("settings.cookiesSetup.extensionTitle")
          : source.type === "browser"
            ? t("transcript.info.cookiesBrowser")
            : source.type === "config"
              ? t("transcript.info.cookiesConfig")
              : t("settings.cookiesFile");
      const browser = source.browser == null ? undefined : Str.toLowerCase(source.browser);
      const browserLabel = hasText(browser)
        ? t(`settings.browserOptions.${browser}`, { defaultValue: source.browser })
        : undefined;
      return hasText(browserLabel) ? `${label} (${browserLabel})` : label;
    }),
    " + "
  );
}

interface InfoRowViewProps {
  DownloadPlatformIcon: TranscriptWidgetPorts["speakers"]["info"]["DownloadPlatformIcon"];
  openUrlLabel: string;
  row: InfoRow;
}

/**
 * One label/value row. Matches the original Info tab row layout.
 */
function InfoRowView({ DownloadPlatformIcon, openUrlLabel, row }: InfoRowViewProps) {
  return (
    <div className="flex gap-3 px-4 py-2.5">
      <dt className="w-28 shrink-0 pt-0.5 text-muted-foreground text-xs">{row.label}</dt>
      <dd className="min-w-0 flex-1 text-sm">
        {row.href !== undefined && row.href.length > 0 ? (
          <a
            aria-label={openUrlLabel}
            className="wrap-break-word text-primary hover:underline"
            href={row.href}
            rel="noopener noreferrer"
            target="_blank"
          >
            <bdi>{row.value}</bdi>
          </a>
        ) : (
          <span className="inline-flex min-w-0 items-center gap-1.5">
            {row.showPlatformIcon === true ? (
              <DownloadPlatformIcon className="block size-3.5" domain={row.platformDomain} />
            ) : null}
            <bdi className="wrap-break-word">{row.value}</bdi>
          </span>
        )}
      </dd>
    </div>
  );
}

/**
 * Build topic groups of visible Info tab rows from media and transcript fields.
 */
const buildInfoGroups = (
  info: TranscriptInfoFields,
  t: (key: string, options?: Record<string, unknown>) => string,
  locale: string,
  { formatBytes, formatClock, formatDate }: TranscriptWidgetPorts["speakers"]["info"]
): InfoGroup[] => {
  const buckets: Record<InfoGroupKey, InfoRow[]> = {
    file: [],
    media: [],
    transcript: [],
  };
  if (hasText(info.platformLabel)) {
    buckets.media.push({
      key: "platform",
      label: t("download.metadata.platform"),
      platformDomain: info.platformDomain,
      showPlatformIcon: true,
      value: info.platformLabel,
    });
  }
  if (hasText(info.channel)) {
    buckets.media.push({ key: "channel", label: t("transcript.info.channel"), value: info.channel });
  }
  if (hasText(info.playlist)) {
    buckets.media.push({
      key: "playlist",
      label: t("download.metadata.playlist"),
      value: info.playlist,
    });
  }
  if (info.durationMs !== undefined && info.durationMs > 0) {
    buckets.media.push({
      key: "duration",
      label: t("transcript.info.duration"),
      value: formatClock(info.durationMs / 1000),
    });
  }
  if (hasText(info.views)) {
    buckets.media.push({ key: "views", label: t("download.metadata.views"), value: info.views });
  }
  if (hasText(info.tags)) {
    buckets.media.push({ key: "tags", label: t("download.metadata.tags"), value: info.tags });
  }
  if (isRemoteHttpUrl(info.url)) {
    buckets.media.push({
      href: info.url,
      key: "url",
      label: t("transcript.info.url"),
      value: info.url,
    });
  }
  if (hasText(info.description)) {
    buckets.media.push({
      key: "description",
      label: t("download.metadata.description"),
      value: info.description,
    });
  }

  if (hasText(info.quality)) {
    buckets.file.push({
      key: "quality",
      label: t("download.metadata.quality"),
      value: info.quality,
    });
  }
  if (hasText(info.format)) {
    buckets.file.push({ key: "format", label: t("download.metadata.format"), value: info.format });
  }
  if (hasText(info.codec)) {
    buckets.file.push({ key: "codec", label: t("download.metadata.codec"), value: info.codec });
  }
  if (hasText(info.width)) {
    buckets.file.push({ key: "width", label: t("download.metadata.width"), value: info.width });
  }
  if (hasText(info.fps)) {
    buckets.file.push({ key: "fps", label: t("download.metadata.fps"), value: info.fps });
  }
  if (hasText(info.videoCodec)) {
    buckets.file.push({
      key: "videoCodec",
      label: t("download.metadata.videoCodec"),
      value: info.videoCodec,
    });
  }
  if (hasText(info.audioCodec)) {
    buckets.file.push({
      key: "audioCodec",
      label: t("download.metadata.audioCodec"),
      value: info.audioCodec,
    });
  }
  if (hasText(info.formatNote)) {
    buckets.file.push({
      key: "formatNote",
      label: t("download.metadata.formatNote"),
      value: info.formatNote,
    });
  }
  if (hasText(info.protocol)) {
    buckets.file.push({
      key: "protocol",
      label: t("download.metadata.protocol"),
      value: info.protocol,
    });
  }
  if (hasText(info.fileName)) {
    buckets.file.push({ key: "file", label: t("transcript.info.file"), value: info.fileName });
  }
  if (info.fileSize != null && info.fileSize > 0) {
    buckets.file.push({
      key: "fileSize",
      label: t("transcript.info.fileSize"),
      value: formatBytes(info.fileSize),
    });
  }
  if (hasText(info.downloadPath)) {
    buckets.file.push({
      key: "downloadPath",
      label: t("download.metadata.downloadPath"),
      value: info.downloadPath,
    });
  }
  if (hasText(info.subscription)) {
    buckets.file.push({
      key: "subscription",
      label: t("download.metadata.subscription"),
      value: info.subscription,
    });
  }
  if (info.downloadedAt != null && info.downloadedAt > 0) {
    buckets.file.push({
      key: "downloadedAt",
      label: t("history.date"),
      value: formatDate(info.downloadedAt),
    });
  }
  if (info.startedAt != null && info.startedAt > 0) {
    buckets.file.push({
      key: "startedAt",
      label: t("download.metadata.startedAt"),
      value: formatDate(info.startedAt),
    });
  }
  if (info.completedAt != null && info.completedAt > 0) {
    buckets.file.push({
      key: "completedAt",
      label: t("download.metadata.completedAt"),
      value: formatDate(info.completedAt),
    });
  }

  if (info.sourceKind === "captions" || info.sourceKind === "asr") {
    buckets.transcript.push({
      key: "source",
      label: t("transcript.info.source"),
      value: info.sourceKind === "captions" ? t("transcript.sourceCaptions") : t("transcript.sourceAi"),
    });
  }
  if (info.sourceKind !== "captions" && hasText(info.asrTier)) {
    buckets.transcript.push({
      key: "model",
      label: t("transcript.info.model"),
      value: isAsrTierId(info.asrTier) ? t(`settings.asrTier.${info.asrTier}.title`) : info.asrTier,
    });
  }
  if (hasText(info.language)) {
    buckets.transcript.push({
      key: "language",
      label: t("transcript.info.language"),
      value: languageDisplayName(info.language, locale),
    });
  }
  if (info.speakerCount > 0) {
    buckets.transcript.push({
      key: "speakers",
      label: t("transcript.info.speakers"),
      value: String(info.speakerCount),
    });
  }
  if (info.segmentCount > 0) {
    buckets.transcript.push({
      key: "segments",
      label: t("transcript.info.segments"),
      value: String(info.segmentCount),
    });
  }
  if (info.createdAt != null && info.createdAt > 0) {
    buckets.transcript.push({
      key: "createdAt",
      label: t("transcript.info.createdAt"),
      value: formatDate(info.createdAt),
    });
  }

  return A.map(
    A.filter(GROUP_ORDER, (key) => buckets[key].length > 0),
    (key) => ({
      key,
      label: t(`transcript.info.group.${key}`),
      rows: buckets[key],
    })
  );
};
