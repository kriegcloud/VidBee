import { DownloadProcess } from "@vidbee/downloader-core/DownloadProcess.service";
import { layer as DownloadProcessLive } from "@vidbee/downloader-core/Process.driver";
import { LegacyTiming } from "@vidbee/task-queue/LegacyTiming.service";
import { requestLayer } from "@vidbee/task-queue/ProcessControl.driver";
import * as Layer from "effect/Layer";
import { CaptureFilesLive } from "./CaptureFiles.layer.js";
import { CaptureFiles } from "./CaptureFiles.service.js";
import { NativeCaptureHostDriver } from "./CaptureHost.driver.js";
import { CaptureHostLive } from "./CaptureHost.layer.js";
import { CaptureTimersLive } from "./CaptureTimers.driver.js";
import { CaptureTimers } from "./CaptureTimers.service.js";
import { RecorderLive } from "./Recorder.layer.js";
import { VirtualDisplayLive } from "./VirtualDisplay.layer.js";
import type { NativeHostCapabilities } from "./CaptureHost.driver.js";
/** Required raw acquisition, file and timing boundaries, supplied without allocating replacement owners.
 * @category services
 * @since 0.0.0
 */
export interface CapturePlatformPrimitives {
  readonly files: typeof CaptureFiles.Service;
  readonly process: typeof DownloadProcess.Service;
  readonly timers: typeof CaptureTimers.Service;
  readonly timing: typeof LegacyTiming.Service;
}
/** Selects qualified primitives while retaining the stock platform as an explicit default.
 * @category services
 * @since 0.0.0
 */
export interface NativeCapturePlatformCapabilities extends NativeHostCapabilities {
  readonly qualifiedPrimitives?: CapturePlatformPrimitives;
}
/** Entrypoints supply live host identity; all native process and timer work belongs to this layer. */
export const CapturePlatformLive = (capabilities: NativeCapturePlatformCapabilities) => {
  const primitives = capabilities.qualifiedPrimitives;
  const host = CaptureHostLive.pipe(Layer.provide(NativeCaptureHostDriver(capabilities)));
  const process =
    primitives === undefined
      ? DownloadProcessLive.pipe(Layer.provide(requestLayer))
      : Layer.succeed(DownloadProcess, primitives.process);
  const timers = primitives === undefined ? CaptureTimersLive : Layer.succeed(CaptureTimers, primitives.timers);
  const timing = primitives === undefined ? LegacyTiming.layer : Layer.succeed(LegacyTiming, primitives.timing);
  const files = primitives === undefined ? CaptureFilesLive : Layer.succeed(CaptureFiles, primitives.files);
  const dependencies = Layer.mergeAll(host, process, files, timers, timing);
  return Layer.mergeAll(RecorderLive, VirtualDisplayLive).pipe(Layer.provideMerge(dependencies));
};
