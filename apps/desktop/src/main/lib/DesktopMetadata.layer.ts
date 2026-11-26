import { mapPlaylistInfo } from "@vidbee/downloader-core";
import { DownloadTiming } from "@vidbee/downloader-core/DownloadTiming.service";
import { formatYtDlpCommand, isTransientYtDlpNetworkError } from "@vidbee/downloader-core/yt-dlp-args";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as O from "effect/Option";
import * as P from "effect/Predicate";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { PlaylistEntry, PlaylistInfo, VideoInfoCommandResult } from "../../shared/Downloads.model.js";
import { DesktopMetadata } from "./DesktopMetadata.service.js";
import { DesktopMetadataHost } from "./DesktopMetadataHost.service.js";
import { JsonSyntax } from "./JsonSyntax.service.js";
import { carry, tryHost } from "./MediaFiles.driver.js";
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
const TrimMethod = S.declare<(this: unknown) => unknown>(
  (value): value is (this: unknown) => unknown => typeof value === "function"
);
const hasText = (value: unknown, failureMessage: string): boolean => {
  if (value === undefined || value === null) return false;
  const trim: unknown = Reflect.get(Object(value), "trim", value);
  if (S.is(TrimMethod)(trim)) return P.isTruthy(Reflect.apply(trim, value, []));
  throw new TypeError(failureMessage);
};

/**
 * Hydration observations retained without decoding or cloning caller values.
 *
 * @category models
 * @since 0.0.0
 */
export interface HydrationFields {
  readonly channel?: unknown;
  readonly description?: unknown;
  readonly duration?: unknown;
  readonly thumbnail?: unknown;
  readonly title?: unknown;
  readonly uploader?: unknown;
  readonly viewCount?: unknown;
}

/**
 * Hydrate missing display fields with one awaited fetch and the original warning boundary.
 *
 * **Example** (Read the shared hydration program)
 *
 * ```ts
 * import { hydrateMetadata } from "./DesktopMetadata.layer.js";
 * void hydrateMetadata;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const hydrateMetadata = Effect.fn("DesktopMetadata.hydrateMetadata")(function* <T extends HydrationFields, A>(
  options: T,
  host: {
    readonly signal: AbortSignal | undefined;
    readonly complete: () => boolean;
    readonly fetch: () => Effect.Effect<A, MainFailure>;
    readonly metadata: (info: A) => HydrationFields;
    readonly warn: (original: unknown) => void;
    readonly afterFetch: Effect.Effect<void>;
  }
) {
  const sync = <B>(run: () => B) =>
    Effect.try({
      try: run,
      catch: (original) => carry("DesktopMetadata.hydrateDownloadMetadata", original),
    });
  yield* sync(() => host.signal?.throwIfAborted());
  if (yield* sync(host.complete)) return options;
  return yield* Effect.suspend(host.fetch).pipe(
    Effect.onExit(() => host.afterFetch),
    Effect.flatMap((info) =>
      sync(() => {
        host.signal?.throwIfAborted();
        const metadata = host.metadata(info);
        return {
          ...options,
          title: hasText(options.title, "options.title?.trim is not a function") ? options.title : metadata.title,
          thumbnail: hasText(options.thumbnail, "options.thumbnail?.trim is not a function")
            ? options.thumbnail
            : metadata.thumbnail,
          description: options.description ?? metadata.description,
          channel: options.channel ?? metadata.channel,
          uploader: options.uploader ?? metadata.uploader,
          viewCount: options.viewCount ?? metadata.viewCount,
          duration: options.duration ?? metadata.duration,
        };
      })
    ),
    Effect.catch((failure) =>
      sync(() => {
        host.signal?.throwIfAborted();
        host.warn(failure.original);
        return options;
      })
    )
  );
});

/**
 * Acquire current settings, await extension cookies and preserve the original object without an overlay.
 *
 * **Example** (Read the shared settings owner)
 *
 * ```ts
 * import { metadataSettingsForUrl } from "./DesktopMetadata.layer.js";
 * void metadataSettingsForUrl;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const metadataSettingsForUrl = Effect.fn("DesktopMetadata.settingsForUrl")(function* <
  Settings extends { readonly browserForCookies?: string | undefined; readonly cookiesPath?: string | undefined },
>(
  url: string,
  host: {
    readonly read: () => Settings;
    readonly overlay: (
      url: string,
      settings: Pick<Settings, "browserForCookies" | "cookiesPath">
    ) => Promise<Partial<Settings> | undefined>;
  }
) {
  const settings = yield* Effect.try({
    try: host.read,
    catch: (original) => carry("DesktopMetadata.settingsForUrl", original),
  });
  const overlay = yield* tryHost("DesktopMetadata.settingsForUrl", () =>
    Promise.resolve(
      host.overlay(url, {
        browserForCookies: settings.browserForCookies,
        cookiesPath: settings.cookiesPath,
      })
    )
  );
  const hasOverlay = Boolean(overlay);
  return hasOverlay ? { ...settings, ...overlay } : settings;
});

/**
 * Acquire the binary inside the diagnostic boundary and await its complete captured output.
 *
 * **Example** (Read the shared command owner)
 *
 * ```ts
 * import { captureMetadata } from "./DesktopMetadata.layer.js";
 * void captureMetadata;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const captureMetadata = Effect.fn("DesktopMetadata.execMetadata")(function* (
  url: string,
  args: string[],
  signal: AbortSignal | undefined,
  host: {
    readonly executable: () => string;
    readonly run: (
      executable: string,
      args: string[],
      signal: AbortSignal | undefined
    ) => Effect.Effect<string, MainFailure>;
    readonly error: (url: string, original: unknown) => void;
  }
) {
  const sync = <A>(run: () => A) =>
    Effect.try({
      try: run,
      catch: (original) => carry("DesktopMetadata.execMetadata", original),
    });
  return yield* sync(host.executable).pipe(
    Effect.flatMap((executable) => host.run(executable, args, signal)),
    Effect.tapError((failure) => sync(() => host.error(url, failure.original)))
  );
});

// An optional unknown field accepts the original object without reading it.
// Native assignment then preserves accessors, proxy traps and strict-mode failures.
const EstimateTarget = S.declare<{ filesize_approx?: unknown }>((value): value is { filesize_approx?: unknown } =>
  P.isObjectKeyword(value)
);
// Class bodies retain strict assignment semantics in compatibility CJS loaders too.
class EstimateWriter {
  // Reflect.apply supplies observed operands without eager Number coercion.
  // Arithmetic itself retains native conversion hints, BigInt errors and throws.
  static estimate(rate: number, duration: number): number {
    return Math.round(((rate * 1000) / 8) * duration);
  }
  static write(format: { filesize_approx?: unknown }, estimate: number): void {
    format.filesize_approx = estimate;
  }
}
const PlaylistFields = S.Struct({
  id: S.optional(S.Unknown),
  title: S.optional(S.Unknown),
  entries: S.optional(S.Unknown),
});
/**
 * Mutate only missing format estimates, retaining the parsed object and the
 * original property-read order at the metadata observation boundary.
 *
 * **Example** (Keep parsed metadata identity)
 *
 * ```ts
 * import { inflateMetadataSizes } from "./DesktopMetadata.layer.js";
 * const info = { duration: 2, formats: [{ tbr: 8 }] };
 * inflateMetadataSizes(info) === info;
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const inflateMetadataSizes = <Value>(value: Value): Value => {
  if (value === null) throw new TypeError("Cannot read properties of null (reading 'formats')");
  if (value === undefined) throw new TypeError("Cannot read properties of undefined (reading 'formats')");
  if (!P.isObjectKeyword(value)) return value;
  const read = (target: object, key: string): unknown => Reflect.get(target, key);
  const formats = read(value, "formats");
  if (!A.isArray(formats)) return value;
  const hasDuration = Boolean(read(value, "duration"));
  if (!hasDuration || Number(read(value, "duration")) <= 0) return value;
  const duration = read(value, "duration");
  const currentFormats = read(value, "formats");
  if (!A.isArray(currentFormats)) throw new TypeError("Metadata formats must be iterable");
  for (const format of currentFormats) {
    if (format === null) throw new TypeError("Cannot read properties of null (reading 'filesize')");
    if (format === undefined) throw new TypeError("Cannot read properties of undefined (reading 'filesize')");
    if (!P.isObjectKeyword(format)) continue;
    const hasSize = Boolean(read(format, "filesize")) || Boolean(read(format, "filesize_approx"));
    if (!hasSize && typeof read(format, "tbr") === "number" && Number(read(format, "tbr")) > 0) {
      const estimate = Reflect.apply(EstimateWriter.estimate, undefined, [read(format, "tbr"), duration]);
      if (S.is(EstimateTarget)(format)) EstimateWriter.write(format, estimate);
    }
  }
  return value;
};

/**
 * Recover the first JSON line only after parsing the complete video payload fails.
 *
 * **Example** (Read the shared payload parser)
 *
 * ```ts
 * import { parseMetadataPayload } from "./DesktopMetadata.layer.js";
 * void parseMetadataPayload;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const parseMetadataPayload = Effect.fn("DesktopMetadata.parseMetadataPayload")(function* <Value>(
  stdout: string,
  parse: (text: string) => Effect.Effect<Value, MainFailure>
) {
  return yield* parse(stdout).pipe(
    Effect.catch((failure) => {
      const first = A.findFirst(
        A.map(Str.split(stdout, /\r?\n/), Str.trim),
        (line) => Str.startsWith("{")(line) || Str.startsWith("[")(line)
      );
      return O.isNone(first) ? Effect.fail(failure) : parse(first.value);
    })
  );
});

/**
 * Interpret video metadata and inflate only its missing size estimates.
 *
 * **Example** (Read the shared video interpreter)
 *
 * ```ts
 * import { interpretVideoMetadata } from "./DesktopMetadata.layer.js";
 * void interpretVideoMetadata;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const interpretVideoMetadata = Effect.fn("DesktopMetadata.interpretVideoMetadata")(function* <Value>(
  stdout: string,
  host: {
    readonly parse: (text: string) => Effect.Effect<Value, MainFailure>;
    readonly inflate: (value: Value) => Value;
  }
) {
  return yield* host.parse(stdout).pipe(
    Effect.flatMap((value) =>
      Effect.try({
        try: () => host.inflate(value),
        catch: (original) => carry("DesktopMetadata.inflate", original),
      })
    ),
    Effect.mapError((failure) =>
      carry("DesktopMetadata.parseVideo", new Error(`Failed to parse video info: ${String(failure.original)}`))
    )
  );
});

/**
 * Interpret playlist JSON separately from video's first-line recovery and preserve parser/mapping failures.
 *
 * **Example** (Read the playlist interpreter)
 *
 * ```ts
 * import { interpretPlaylistMetadata } from "./DesktopMetadata.layer.js";
 * void interpretPlaylistMetadata;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const interpretPlaylistMetadata = Effect.fn("DesktopMetadata.interpretPlaylistMetadata")(function* <
  Value,
  Result,
>(
  stdout: string,
  url: string,
  host: {
    readonly parse: (text: string) => Effect.Effect<Value, MainFailure>;
    readonly map: (value: Value, url: string) => Result;
  }
) {
  return yield* host.parse(stdout).pipe(
    Effect.flatMap((value) =>
      Effect.try({
        try: () => host.map(value, url),
        catch: (original) => carry("DesktopMetadata.mapPlaylist", original),
      })
    ),
    Effect.mapError((failure) =>
      carry("DesktopMetadata.parsePlaylist", new Error(`Failed to parse playlist info: ${String(failure.original)}`))
    )
  );
});

/**
 * Await complete process output before interpreting it, leaving capture failures outside parser diagnostics.
 *
 * **Example** (Read the captured-output continuation)
 *
 * ```ts
 * import { interpretCapturedMetadata } from "./DesktopMetadata.layer.js";
 * void interpretCapturedMetadata;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const interpretCapturedMetadata = Effect.fn("DesktopMetadata.interpretCapturedMetadata")(function* <
  Result,
>(host: {
  readonly capture: () => Effect.Effect<string, MainFailure>;
  readonly interpret: (stdout: string) => Effect.Effect<Result, MainFailure>;
}) {
  const stdout = yield* Effect.suspend(host.capture);
  return yield* host.interpret(stdout);
});

const isBlocked = (message: string | null): boolean => Boolean(message);

/**
 * Fetch one metadata result after settings and cookie gating, preparing arguments only after permission succeeds.
 *
 * **Example** (Read the outer metadata owner)
 *
 * ```ts
 * import { fetchMetadata } from "./DesktopMetadata.layer.js";
 * void fetchMetadata;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const fetchMetadata = Effect.fn("DesktopMetadata.fetchMetadata")(function* <
  Settings extends { readonly browserForCookies?: string | undefined },
  Result,
>(host: {
  readonly settings: () => Effect.Effect<Settings, MainFailure>;
  readonly cookieError: () => string | null;
  readonly args: (settings: Settings) => string[];
  readonly run: (args: string[]) => Effect.Effect<Result, MainFailure>;
}) {
  const sync = <A>(run: () => A) =>
    Effect.try({
      try: run,
      catch: (original) => carry("DesktopMetadata.fetch", original),
    });
  const settings = yield* Effect.suspend(host.settings);
  yield* sync(() => {
    const configured = Boolean(settings.browserForCookies);
    if (configured && settings.browserForCookies !== "none") {
      const blocked = host.cookieError();
      if (isBlocked(blocked)) throw new Error(blocked ?? "");
    }
  });
  const args = yield* sync(() => host.args(settings));
  return yield* host.run(args);
});

/**
 * Prepare the displayed command before cookie gating and catch only failures from the retried probe.
 *
 * **Example** (Read the command-result owner)
 *
 * ```ts
 * import { fetchMetadataWithCommand } from "./DesktopMetadata.layer.js";
 * void fetchMetadataWithCommand;
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const fetchMetadataWithCommand = Effect.fn("DesktopMetadata.fetchMetadataWithCommand")(function* <
  Settings extends { readonly browserForCookies?: string | undefined },
  Result,
>(host: {
  readonly settings: () => Effect.Effect<Settings, MainFailure>;
  readonly args: (settings: Settings) => string[];
  readonly command: (args: string[]) => string;
  readonly cookieError: () => string | null;
  readonly run: (args: string[]) => Effect.Effect<Result, MainFailure>;
}) {
  const sync = <A>(run: () => A) =>
    Effect.try({
      try: run,
      catch: (original) => carry("DesktopMetadata.fetchWithCommand", original),
    });
  const settings = yield* Effect.suspend(host.settings);
  const args = yield* sync(() => host.args(settings));
  const ytDlpCommand = yield* sync(() => host.command(args));
  const blocked = yield* sync(() => {
    const configured = Boolean(settings.browserForCookies);
    return configured && settings.browserForCookies !== "none" ? host.cookieError() : null;
  });
  if (isBlocked(blocked)) return { error: blocked ?? "", ytDlpCommand };
  return yield* Effect.suspend(() => host.run(args)).pipe(
    Effect.map((info) => ({ info, ytDlpCommand })),
    Effect.catch((failure) =>
      Effect.succeed({
        ytDlpCommand,
        error: failure.original instanceof Error ? failure.original.message : "Failed to fetch video info",
      })
    )
  );
});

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
 * import { layer } from "./DesktopMetadata.layer.js";
 * import * as Layer from "effect/Layer";
 * Layer.isLayer(layer) === true;
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = Layer.effect(DesktopMetadata, compose().pipe(Effect.withSpan("DesktopMetadata.compose")));
