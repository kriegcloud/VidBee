import { mapPlaylistInfo } from "@vidbee/downloader-core";
import { DownloadTiming } from "@vidbee/downloader-core/DownloadTiming.service";
import { formatYtDlpCommand, isTransientYtDlpNetworkError } from "@vidbee/downloader-core/yt-dlp-args";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as P from "effect/Predicate";
import * as S from "effect/Schema";
import { PlaylistEntry, PlaylistInfo, VideoInfoCommandResult } from "../../shared/Downloads.model.js";
import {
  captureMetadata,
  fetchMetadata,
  fetchMetadataWithCommand,
  hydrateMetadata,
  inflateMetadataSizes,
  interpretCapturedMetadata,
  interpretPlaylistMetadata,
  interpretVideoMetadata,
  metadataSettingsForUrl,
  parseMetadataPayload,
} from "./DesktopMetadata.layer.js";
import { DesktopMetadata } from "./DesktopMetadata.service.js";
import { DesktopMetadataHost } from "./DesktopMetadataHost.service.js";
import { JsonSyntax } from "./JsonSyntax.service.js";
import { carry } from "./MediaFiles.driver.js";
import { MetadataProcess } from "./MetadataProcess.service.js";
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
const PlaylistFields = S.Struct({
  id: S.optional(S.Unknown),
  title: S.optional(S.Unknown),
  entries: S.optional(S.Unknown),
});
const TrimMethod = S.declare<(this: unknown) => unknown>(
  (value): value is (this: unknown) => unknown => typeof value === "function"
);
const hasText = (value: unknown, failureMessage: string): boolean => {
  if (value === undefined || value === null) return false;
  const trim: unknown = Reflect.get(Object(value), "trim", value);
  if (S.is(TrimMethod)(trim)) return P.isTruthy(Reflect.apply(trim, value, []));
  throw new TypeError(failureMessage);
};

const compose = Effect.fn("DesktopMetadata.compose")(function* () {
  const host = yield* DesktopMetadataHost;
  const process = yield* MetadataProcess;
  const syntax = yield* JsonSyntax;
  const timing = yield* DownloadTiming;
  const settingsForUrl = (url: string) =>
    metadataSettingsForUrl(url, {
      read: host.readSettings,
      overlay: host.applyCookieSettings,
    });
  const cookieAccessError = () => host.probeCookieAccess(host.readSettings().browserForCookies);
  const parse = (text: string) =>
    syntax.parse(text).pipe(Effect.mapError((failure) => carry("DesktopMetadata.parse", failure.defect)));
  const execMetadata = Effect.fn("DesktopMetadata.execMetadata")(function* (
    url: string,
    args: string[],
    signal?: AbortSignal
  ) {
    return yield* captureMetadata(url, args, signal, {
      executable: host.executable,
      run: process.run,
      error: (sourceUrl, original) => host.error("Failed to fetch metadata for:", sourceUrl, original),
    });
  });
  const execVideo = Effect.fn("DesktopMetadata.execVideo")(function* (
    url: string,
    args: string[],
    signal?: AbortSignal
  ) {
    const stdout = yield* execMetadata(url, args, signal);
    return yield* interpretVideoMetadata(stdout, {
      parse: (text) => parseMetadataPayload(text, parse),
      // A supplied native parser can observe a missing value; hydration retains
      // that pre-existing provider boundary. JSON.parse itself cannot return it.
      inflate: (value) => (value === undefined ? value : inflateMetadataSizes(value)),
    });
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
  const fetchVideoInfo = Effect.fn("DesktopMetadata.fetchVideoInfo")((url: string, signal?: AbortSignal) =>
    fetchMetadata({
      settings: () => settingsForUrl(url),
      cookieError: cookieAccessError,
      args: (settings) => host.buildVideoArgs(url, settings),
      run: (args) => retry(() => execVideo(url, args, signal)),
    })
  );
  return DesktopMetadata.of({
    fetchVideoInfo,
    fetchVideoInfoWithCommand: Effect.fn("DesktopMetadata.fetchVideoInfoWithCommand")((url) =>
      fetchMetadataWithCommand({
        settings: () => settingsForUrl(url),
        args: (settings) => host.buildVideoArgs(url, settings),
        command: formatYtDlpCommand,
        cookieError: cookieAccessError,
        run: (args) => retry(() => execVideo(url, args)),
      }).pipe(Effect.map((result) => VideoInfoCommandResult.make(result)))
    ),
    fetchPlaylistInfo: Effect.fn("DesktopMetadata.fetchPlaylistInfo")((url, signal) =>
      fetchMetadata({
        settings: () => settingsForUrl(url),
        cookieError: cookieAccessError,
        args: (settings) => host.buildPlaylistArgs(url, settings),
        run: (args) =>
          retry(() =>
            interpretCapturedMetadata({
              capture: () => execMetadata(url, args, signal),
              interpret: (stdout) =>
                interpretPlaylistMetadata(stdout, url, {
                  parse,
                  map: (value, sourceUrl) => {
                    if (value === null) throw new TypeError("Cannot read properties of null (reading 'entries')");
                    const mapped = mapPlaylistInfo(S.is(PlaylistFields)(value) ? value : {}, sourceUrl);
                    return PlaylistInfo.make({
                      ...mapped,
                      entries: A.map(mapped.entries, (entry) => PlaylistEntry.make(entry)),
                    });
                  },
                }),
            })
          ),
      })
    ),
    hydrateDownloadMetadata: Effect.fn("DesktopMetadata.hydrateDownloadMetadata")((options, signal) =>
      hydrateMetadata(options, {
        signal,
        complete: () =>
          hasText(options.title, "self.trim is not a function") &&
          hasText(options.thumbnail, "self.trim is not a function"),
        fetch: () => fetchVideoInfo(options.url, signal),
        metadata: (info) => {
          const value = S.is(MetadataFields)(info) ? info : {};
          return {
            title: value.title,
            thumbnail: value.thumbnail,
            description: value.description,
            channel: value.extractor_key,
            uploader: value.uploader ?? value.extractor_key,
            viewCount: value.view_count,
            duration: value.duration,
          };
        },
        warn: (original) => host.warn("Failed to hydrate download metadata", original),
        afterFetch: timing.turn("DesktopMetadata.hydrate.awaitFetch"),
      })
    ),
  });
});

/**
 * Metadata fetch, retry, parsing and hydration over primitive host providers.
 *
 * **Example** (The layer is a layer)
 *
 * ```ts
 * import { layer } from "./DesktopMetadataWire.layer.js";
 * import * as Layer from "effect/Layer";
 * Layer.isLayer(layer) === true;
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = Layer.effect(DesktopMetadata, compose().pipe(Effect.withSpan("DesktopMetadata.compose")));
