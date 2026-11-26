import * as Args from "@vidbee/downloader-core/yt-dlp-args";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import { toSharedSettings } from "../download-engine/args-builder.js";
import type { AppSettings } from "../../shared/types/index.js";
import type { CommandRuntime } from "./CommandUtils.model.js";

/**
 * Compose every desktop command calculation over a primitive runtime-argument provider.
 *
 * **Example** (Access makeCommandUtils)
 *
 * ```ts
 * import { makeCommandUtils } from "./CommandUtils.layer.js";
 * void makeCommandUtils;
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const makeCommandUtils = (runtime: CommandRuntime) => ({
  appendJsRuntimeArgs: (args: string[]): void => {
    const runtimeArgs = runtime.getJsRuntimeArgs();
    if (runtimeArgs.length > 0) args.push(...runtimeArgs);
  },
  appendYouTubeSafeExtractorArgs: (args: string[], url: string): void => Args.appendYouTubeSafeExtractorArgs(args, url),
  resolveFfmpegLocation: (ffmpegPath: string) =>
    Effect.map(Path.Path, (path) => Args.resolveFfmpegLocationFromPath(ffmpegPath, path)),
  buildVideoInfoArgs: Effect.fnUntraced(function* (url: string, settings: AppSettings) {
    return yield* Args.buildVideoInfoArgs(url, toSharedSettings(settings), runtime.getJsRuntimeArgs());
  }),
  buildCaptionExtractArgs: Effect.fnUntraced(function* (
    url: string,
    outputTemplate: string,
    settings: AppSettings,
    subtitleLanguages: readonly string[] = []
  ) {
    return yield* Args.buildCaptionExtractArgs(
      url,
      outputTemplate,
      toSharedSettings(settings),
      runtime.getJsRuntimeArgs(),
      subtitleLanguages
    );
  }),
  buildPlaylistInfoArgs: Effect.fnUntraced(function* (url: string, settings: AppSettings) {
    return yield* Args.buildPlaylistInfoArgs(url, toSharedSettings(settings), runtime.getJsRuntimeArgs());
  }),
  formatYtDlpCommand: Args.formatYtDlpCommand,
  toSharedSettings,
});
