import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { buildDownloadArgs as buildDownloadArgsEffect } from "@vidbee/downloader-core/yt-dlp-args";
import { DownloadFilesLive } from "@vidbee/downloader-core/DownloadFiles.layer";
import type { DownloadFiles } from "@vidbee/downloader-core/DownloadFiles.service";
import type { DownloadHost } from "@vidbee/downloader-core/DownloadHost.service";
import { downloadHostLayer } from "@vidbee/downloader-core/DownloadHost.layer";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as os from "node:os";
import { toSharedOptions, toSharedSettings } from "./args-builder.js";
import type { AppSettings, DownloadOptions } from "../../shared/types/index.js";

const hostCapabilities = {
  platform: () => process.platform,
  homeDirectory: () => os.homedir(),
  tempDirectory: () => os.tmpdir(),
  environment: () => ({ ...process.env }),
  setEnvironment: Effect.fn("ArgsBuilderHost.setEnvironment")((_key: string, _value: string) => Effect.void),
  makeAbortController: () => new AbortController(),
  uuid: () => "args-builder",
};

const platformLayer = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);
const argsRuntime = DownloadFilesLive.pipe(
  Layer.provideMerge(platformLayer),
  Layer.provideMerge(downloadHostLayer(hostCapabilities))
);
const argsManagedRuntime = ManagedRuntime.make(argsRuntime);
argsManagedRuntime.runSync(Effect.void);

type ArgsServices = DownloadFiles | DownloadHost | FileSystem.FileSystem | Path.Path;

const runDownloadArgsEffect = <A, E>(effect: Effect.Effect<A, E, ArgsServices>): A =>
  argsManagedRuntime.runSync(effect);

const buildDownloadArgsBody = (
  options: DownloadOptions,
  downloadPath: string,
  settings: AppSettings,
  jsRuntimeArgs: readonly string[] = []
): readonly string[] =>
  runDownloadArgsEffect(
    buildDownloadArgsEffect(
      toSharedOptions(options),
      downloadPath,
      toSharedSettings(settings),
      [...jsRuntimeArgs]
    )
  );

/**
 * Build the yt-dlp argv array for a download with desktop settings.
 *
 * **Example** (Confirm dual export)
 *
 * ```ts
 * import { buildDownloadArgs } from "./args-builder.entry.js";
 * typeof buildDownloadArgs === "function";
 * ```
 *
 * @category runtime
 * @since 0.0.0
 */
export const buildDownloadArgs: {
  (
    options: DownloadOptions,
    downloadPath: string,
    settings: AppSettings,
    jsRuntimeArgs?: readonly string[]
  ): readonly string[];
  (
    downloadPath: string,
    settings: AppSettings,
    jsRuntimeArgs?: readonly string[]
  ): (options: DownloadOptions) => readonly string[];
} = dual(4, buildDownloadArgsBody);