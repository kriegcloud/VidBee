/** Native worker composition for the isolated desktop process. */
import { spawn } from "node:child_process";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { LegacyTiming } from "@vidbee/task-queue/LegacyTiming.service";
import { requestLayer } from "@vidbee/task-queue/ProcessControl.driver";
import { backgroundChildSpawnOptions, lowerChildPriority } from "@vidbee/task-queue-legacy/process";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Scheduler from "effect/Scheduler";
import { AtomicFilesLive } from "../../../transcription/src/AtomicFiles.layer.js";
import { layer as audioLayer } from "../../../transcription/src/Audio.layer.js";
import { AudioAbortLive } from "../../../transcription/src/AudioAbort.driver.js";
import { CheckpointsLive } from "../../../transcription/src/Checkpoints.layer.js";
import { MirrorPreferenceLive } from "../../../transcription/src/MirrorPreference.layer.js";
import { MirrorPreference } from "../../../transcription/src/MirrorPreference.service.js";
import { ModelFileIOLive } from "../../../transcription/src/ModelFileIO.layer.js";
import { ModelFilesLive } from "../../../transcription/src/ModelFiles.layer.js";
import { ModelHttpLive } from "../../../transcription/src/ModelHttp.layer.js";
import { ModelsHooks } from "../../../transcription/src/Models.service.js";
import { SeedFilesLive } from "../../../transcription/src/SeedFiles.layer.js";
import { makeQualifiedSherpaNativeLoader, SherpaLive } from "../../../transcription/src/Sherpa.driver.js";
import { TranscriptionFilesLive } from "../../../transcription/src/TranscriptionFiles.layer.js";
import { TranscriptionHostPrimitivesLive } from "../../../transcription/src/TranscriptionHost.driver.js";
import { TranscriptionHostLive } from "../../../transcription/src/TranscriptionHost.layer.js";
import { TranscriptionHost } from "../../../transcription/src/TranscriptionHost.service.js";
import { TranscriptionIdsLive } from "../../../transcription/src/TranscriptionIds.layer.js";
import { rawLayer as processLayer } from "../../../transcription/src/TranscriptionProcess.layer.js";
import { makeRawProcessPrimitiveLayer } from "../../../downloader-core-legacy/src/Process.layer.js";
import { transcriptionCause } from "../bridge/errors.js";
import { makeOwnedTranscriptionTimeLayer } from "../../../transcription/src/TranscriptionTime.layer.js";
import { binaryLayer, layer as waveLayer } from "../../../transcription/src/WaveReader.layer.js";
import { WorkerHandlerLive } from "../../../transcription/src/WorkerHandler.layer.js";
import { makeSubscribedWorkerLoop } from "../../../transcription/src/WorkerLoop.layer.js";
import { WorkerLoop } from "../../../transcription/src/WorkerLoop.service.js";
import {
  beforeUnhandledWorkerPreparation,
  exitWorkerFailure,
  setBlockingWorkerStdout,
  subscribeWorkerInput,
  WorkerNodeOutput,
} from "../host/worker-node.js";
import { WorkerProtocolLive, WorkerResultJsonLive } from "../../../transcription/src/WorkerProtocol.layer.js";
import { makeObservedWorkerSessionFactoryLayer } from "../../../transcription/src/WorkerSessionFactory.layer.js";

const platform = NodeServices.layer;
const files = TranscriptionFilesLive.pipe(Layer.provideMerge(platform));
const time = makeOwnedTranscriptionTimeLayer({
  arm: (ms, callback, options, repeat) => {
    const timer = repeat ? setInterval(callback, ms) : setTimeout(callback, ms);
    if (!options.keepAlive) timer.unref();
    return () => repeat ? clearInterval(timer) : clearTimeout(timer);
  },
  runSink: (action) => {
    Effect.runFork(action).addObserver((exit) => {
      if (exit._tag === "Failure") exitWorkerFailure(exit.cause);
    });
  },
});
const ids = TranscriptionIdsLive.pipe(Layer.provide(SecureRandom.layerWebCrypto));
const host = TranscriptionHostLive.pipe(Layer.provideMerge(files), Layer.provide(TranscriptionHostPrimitivesLive));
const foundation = Layer.mergeAll(host, time, ids, LegacyTiming.layer);
const atomic = AtomicFilesLive.pipe(Layer.provideMerge(foundation));
const checkpoints = CheckpointsLive.pipe(Layer.provideMerge(atomic));
let runtime: ManagedRuntime.ManagedRuntime<WorkerLoop, never>;
const audioPrimitive = makeRawProcessPrimitiveLayer(
  () => runtime,
  transcriptionCause,
  undefined,
  (command, args, options) => {
    if (Array.isArray(options.stdio) && options.stdio[0] === "ignore") {
      const child = spawn(command, [...args], { stdio: ["ignore", "pipe", "pipe"], ...backgroundChildSpawnOptions() });
      lowerChildPriority(child.pid);
      return child;
    }
    return spawn(command, [...args]);
  }
);
const audioProcesses = processLayer.pipe(Layer.provide(audioPrimitive), Layer.provide(requestLayer));
const modelProcesses = processLayer.pipe(
  Layer.provide(makeRawProcessPrimitiveLayer(() => runtime, transcriptionCause)),
  Layer.provide(requestLayer)
);
const audioHost = Layer.effect(TranscriptionHost)(
  Effect.map(TranscriptionHost, (value) => ({ ...value, lowerPriority: () => Effect.void }))
).pipe(Layer.provide(host));
const waves = waveLayer.pipe(Layer.provide(binaryLayer), Layer.provide(files));
const audio = audioLayer.pipe(
  Layer.provideMerge(checkpoints),
  Layer.provide(audioProcesses),
  Layer.provide(audioHost),
  Layer.provide(waves),
  Layer.provide(AudioAbortLive)
);
const io = ModelFileIOLive.pipe(Layer.provideMerge(modelProcesses), Layer.provide(platform));
const http = ModelHttpLive.pipe(Layer.provide(FetchHttpClient.layer));
const modelFiles = ModelFilesLive.pipe(Layer.provideMerge(foundation), Layer.provideMerge(io));
const hooks = Layer.succeed(ModelsHooks, {
  makeAbortController: () => new AbortController(),
  preferChina: MirrorPreference.use((mirror) => mirror.preferChina()).pipe(
    Effect.provide(MirrorPreferenceLive.pipe(Layer.provide(host)))
  ),
});
const sherpa = SherpaLive.pipe(Layer.provide(makeQualifiedSherpaNativeLoader(JSON.parse)), Layer.provide(time));
const dependencies = Layer.mergeAll(audio, modelFiles, http, hooks, sherpa);
const factory = makeObservedWorkerSessionFactoryLayer({
  beforeUnhandled: beforeUnhandledWorkerPreparation,
  onUnhandled: (cause) => Effect.sync(() => exitWorkerFailure(cause)),
}).pipe(Layer.provideMerge(dependencies));
const seeds = SeedFilesLive.pipe(Layer.provideMerge(atomic));
const protocol = WorkerProtocolLive.pipe(Layer.provide(files), Layer.provide(WorkerResultJsonLive));
const output = WorkerNodeOutput;
const handler = WorkerHandlerLive.pipe(
  Layer.provideMerge(factory),
  Layer.provideMerge(seeds),
  Layer.provideMerge(output)
);
const loop = makeSubscribedWorkerLoop({
  subscribe: subscribeWorkerInput,
  dispatch: (action, reject) => {
    Effect.runFork(action.pipe(Effect.provideService(Scheduler.PreventSchedulerYield, true))).addObserver((exit) => {
      if (exit._tag === "Failure") reject(exit.cause);
    });
  },
}).pipe(
  Layer.provide(handler),
  Layer.provide(output),
  Layer.provide(protocol),
  Layer.provide(Layer.succeed(Scheduler.PreventSchedulerYield, true))
);
setBlockingWorkerStdout();
process.on("uncaughtException", exitWorkerFailure);
process.on("unhandledRejection", exitWorkerFailure);
const abort = new AbortController();
process.on("SIGTERM", () => abort.abort());
process.on("SIGINT", () => abort.abort());
runtime = ManagedRuntime.make(loop);
runtime.runCallback(
  WorkerLoop.use((service) => service.run(abort.signal, () => abort.abort())),
  {
    onExit: (exit) => {
      if (exit._tag === "Failure") exitWorkerFailure(exit.cause);
      runtime.runCallback(runtime.disposeEffect, { onExit: () => process.exit(0) });
    },
  }
);
