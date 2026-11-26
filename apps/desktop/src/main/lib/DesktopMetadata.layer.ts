import { mapPlaylistInfo } from "@vidbee/downloader-core";
import { DownloadTiming } from "@vidbee/downloader-core/DownloadTiming.service";
import { formatYtDlpCommand, isTransientYtDlpNetworkError } from "@vidbee/downloader-core/yt-dlp-args";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { PlaylistEntry, PlaylistInfo, VideoInfoCommandResult } from "../../shared/Downloads.model.js";
import { DesktopMetadata } from "./DesktopMetadata.service.js";
import { DesktopMetadataHost } from "./DesktopMetadataHost.service.js";
import { JsonSyntax } from "./JsonSyntax.service.js";
import { carry, tryHost, unwrapLegacy } from "./MediaFiles.driver.js";
import { MetadataProcess } from "./MetadataProcess.service.js";
import type { ObservedValue } from "../../renderer/src/transport/RpcObservation.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

const MetadataFields = S.Struct({
  title: S.optional(S.Unknown),
  thumbnail: S.optional(S.Unknown),
  description: S.optional(S.Unknown),
  extractor_key: S.optional(S.Unknown),
  uploader: S.optional(S.Unknown),
  view_count: S.optional(S.Unknown),
  duration: S.optional(S.Unknown),
});
const hasText = (value: unknown): boolean => {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return Str.trim(value).length > 0;
  throw new TypeError("Metadata text must support trim");
};
const fromSync = <A>(run: () => A) =>
  Effect.try({
    try: run,
    catch: (original) => carry("DesktopMetadata.hydrateDownloadMetadata", original),
  });

const Estimate = S.Struct({
  filesize: S.optional(S.Unknown),
  filesize_approx: S.optional(S.Unknown).pipe(S.mutableKey),
  tbr: S.optional(S.Unknown),
});
const VideoFields = S.Struct({ formats: S.optional(S.Unknown), duration: S.optional(S.Unknown) });
const PlaylistFields = S.Struct({
  id: S.optional(S.Unknown),
  title: S.optional(S.Unknown),
  entries: S.optional(S.Unknown),
});
const inflate = (value: unknown): ObservedValue => {
  // These two externally supplied nulls have a specifically frozen parser-error contract.
  if (value === null) throw new TypeError("Cannot read properties of null (reading 'formats')");
  if (!S.is(VideoFields)(value) || !A.isArray(value.formats)) return value;
  const hasDuration = Boolean(value.duration);
  if (!hasDuration || Number(value.duration) <= 0) return value;
  for (const format of value.formats) {
    if (format === null) throw new TypeError("Cannot read properties of null (reading 'filesize')");
    if (!S.is(Estimate)(format)) continue;
    const hasSize = Boolean(format.filesize) || Boolean(format.filesize_approx);
    if (!hasSize && typeof format.tbr === "number" && format.tbr > 0) {
      format.filesize_approx = Math.round(((format.tbr * 1000) / 8) * Number(value.duration));
    }
  }
  return value;
};

const hasBrowser = (browser: string | undefined): boolean => {
  const configured = Boolean(browser);
  return configured && browser !== "none";
};
const isBlocked = (message: string | null): boolean => Boolean(message);

const compose = Effect.fn("DesktopMetadata.compose")(function* () {
  const host = yield* DesktopMetadataHost;
  const process = yield* MetadataProcess;
  const syntax = yield* JsonSyntax;
  const timing = yield* DownloadTiming;
  const sync = <A>(run: () => A): Effect.Effect<A, MainFailure> =>
    Effect.try({
      try: run,
      catch: (original) => carry("DesktopMetadata.fetch", original),
    });
  const settingsForUrl = Effect.fn("DesktopMetadata.settingsForUrl")(function* (url: string) {
    const settings = yield* sync(host.readSettings);
    const overlay = yield* tryHost("DesktopMetadata.settingsForUrl", () =>
      host.applyCookieSettings(url, {
        browserForCookies: settings.browserForCookies,
        cookiesPath: settings.cookiesPath,
      })
    );
    const hasOverlay = Boolean(overlay);
    return hasOverlay ? { ...settings, ...overlay } : settings;
  });
  const cookieAccessError = () => host.probeCookieAccess(host.readSettings().browserForCookies);
  const parse = (text: string) =>
    syntax.parse(text).pipe(Effect.mapError((failure) => carry("DesktopMetadata.parse", failure.defect)));
  const execMetadata = Effect.fn("DesktopMetadata.execMetadata")(function* (
    url: string,
    args: string[],
    signal?: AbortSignal
  ) {
    return yield* sync(host.executable).pipe(
      Effect.flatMap((executable) => process.run(executable, args, signal)),
      Effect.tapError((failure) => sync(() => host.error("Failed to fetch metadata for:", url, failure.original)))
    );
  });
  const execVideo = Effect.fn("DesktopMetadata.execVideo")(function* (
    url: string,
    args: string[],
    signal?: AbortSignal
  ) {
    const stdout = yield* execMetadata(url, args, signal);
    return yield* parse(stdout).pipe(
      Effect.catch((failure) => {
        const first = A.findFirst(
          A.map(Str.split(stdout, /\r?\n/), Str.trim),
          (line) => Str.startsWith("{")(line) || Str.startsWith("[")(line)
        );
        return O.isNone(first) ? Effect.fail(failure) : parse(first.value);
      }),
      Effect.flatMap((value) => sync(() => inflate(value))),
      Effect.mapError((failure) =>
        carry("DesktopMetadata.parseVideo", new Error(`Failed to parse video info: ${String(failure.original)}`))
      )
    );
  });
  const retry = <A>(run: () => Effect.Effect<A, MainFailure>): Effect.Effect<A, MainFailure> => {
    const attempt = (number: number): Effect.Effect<A, MainFailure> =>
      run().pipe(
        Effect.catch((failure) => {
          const original = failure.original;
          const message = original instanceof Error ? original.message : String(original);
          return number < 3 && isTransientYtDlpNetworkError(message)
            ? timing.sleep(1000).pipe(Effect.andThen(() => attempt(number + 1)))
            : Effect.fail(failure);
        })
      );
    return Effect.suspend(() => attempt(1));
  };
  const fetchVideoInfo = Effect.fn("DesktopMetadata.fetchVideoInfo")(function* (url: string, signal?: AbortSignal) {
    const settings = yield* settingsForUrl(url);
    if (hasBrowser(settings.browserForCookies)) {
      const blocked = yield* sync(cookieAccessError);
      if (isBlocked(blocked))
        return yield* sync(() => {
          throw new Error(blocked ?? "");
        });
    }
    const args = yield* sync(() => host.buildVideoArgs(url, settings));
    return yield* retry(() => execVideo(url, args, signal));
  });
  return DesktopMetadata.of({
    fetchVideoInfo,
    fetchVideoInfoWithCommand: Effect.fn("DesktopMetadata.fetchVideoInfoWithCommand")(function* (url) {
      const settings = yield* settingsForUrl(url);
      const args = yield* sync(() => host.buildVideoArgs(url, settings));
      const ytDlpCommand = yield* sync(() => formatYtDlpCommand(args));
      if (hasBrowser(settings.browserForCookies)) {
        const blocked = yield* sync(cookieAccessError);
        if (isBlocked(blocked)) return VideoInfoCommandResult.make({ error: blocked ?? "", ytDlpCommand });
      }
      return yield* retry(() => execVideo(url, args)).pipe(
        Effect.map((info) => VideoInfoCommandResult.make({ info, ytDlpCommand })),
        Effect.catch((failure) =>
          Effect.succeed(
            VideoInfoCommandResult.make({
              ytDlpCommand,
              error: failure.original instanceof Error ? failure.original.message : "Failed to fetch video info",
            })
          )
        )
      );
    }),
    fetchPlaylistInfo: Effect.fn("DesktopMetadata.fetchPlaylistInfo")(function* (url, signal) {
      const settings = yield* settingsForUrl(url);
      if (hasBrowser(settings.browserForCookies)) {
        const blocked = yield* sync(cookieAccessError);
        if (isBlocked(blocked))
          return yield* sync(() => {
            throw new Error(blocked ?? "");
          });
      }
      const args = yield* sync(() => host.buildPlaylistArgs(url, settings));
      return yield* retry(() =>
        execMetadata(url, args, signal).pipe(
          Effect.flatMap((stdout) =>
            parse(stdout).pipe(
              Effect.flatMap((value) =>
                sync(() => {
                  if (value === null) throw new TypeError("Cannot read properties of null (reading 'entries')");
                  const mapped = mapPlaylistInfo(S.is(PlaylistFields)(value) ? value : {}, url);
                  return PlaylistInfo.make({
                    ...mapped,
                    entries: A.map(mapped.entries, (entry) => PlaylistEntry.make(entry)),
                  });
                })
              ),
              Effect.mapError((failure) =>
                carry(
                  "DesktopMetadata.parsePlaylist",
                  new Error(`Failed to parse playlist info: ${String(failure.original)}`)
                )
              )
            )
          )
        )
      );
    }),
    hydrateDownloadMetadata: Effect.fn("DesktopMetadata.hydrateDownloadMetadata")(function* (options, signal) {
      yield* fromSync(() => signal?.throwIfAborted());
      const complete = yield* fromSync(() => hasText(options.title) && hasText(options.thumbnail));
      if (complete) return options;
      return yield* fetchVideoInfo(options.url, signal).pipe(
        Effect.onExit(() => timing.turn("DesktopMetadata.hydrate.awaitFetch")),
        Effect.flatMap((info) =>
          fromSync(() => {
            signal?.throwIfAborted();
            // Inspect only consumed fields and retain the supplied observations without decoding clones.
            const metadata = S.is(MetadataFields)(info) ? info : {};
            return {
              ...options,
              title: hasText(options.title) ? options.title : metadata.title,
              thumbnail: hasText(options.thumbnail) ? options.thumbnail : metadata.thumbnail,
              description: options.description ?? metadata.description,
              channel: options.channel ?? metadata.extractor_key,
              uploader: options.uploader ?? metadata.uploader ?? metadata.extractor_key,
              viewCount: options.viewCount ?? metadata.view_count,
              duration: options.duration ?? metadata.duration,
            };
          })
        ),
        Effect.catch((failure) =>
          fromSync(() => {
            signal?.throwIfAborted();
            host.warn("Failed to hydrate download metadata", unwrapLegacy(failure));
            return options;
          })
        )
      );
    }),
  });
});

/**
 * Metadata fetch, retry, parsing and hydration over primitive host providers.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { layer } from "./DesktopMetadata.layer.js";
 * import * as Layer from "effect/Layer";
 * Layer.isLayer(layer) === true;
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = Layer.effect(DesktopMetadata, compose().pipe(Effect.withSpan("DesktopMetadata.compose")));
