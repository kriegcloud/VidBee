import * as NodeServices from "@effect/platform-node/NodeServices";
import { layer as capabilitiesLayer } from "@vidbee/downloader-core/ProcessCapabilities.layer";
import { LegacyTiming } from "@vidbee/task-queue/LegacyTiming.service";
import { requestLayer } from "@vidbee/task-queue/ProcessControl.driver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AtomicFilesLive } from "../../src/AtomicFiles.layer.js";
import { abortLayer } from "../../src/Audio.layer.js";
import { CheckpointsLive } from "../../src/Checkpoints.layer.js";
import { layer as providerLayer } from "../../src/ComputeProvider.layer.js";
import { memoryLayer } from "../../src/memory-store.js";
import { layer as partialsLayer } from "../../src/Partials.layer.js";
import { PartialsManifestLive } from "../../src/PartialsManifest.layer.js";
import { layer as probeLayer } from "../../src/RuntimeProbe.layer.js";
import { SeedFilesLive } from "../../src/SeedFiles.layer.js";
import { SeedStoreLive, SeedsLive } from "../../src/Seeds.layer.js";
import { TranscriptionFilesLive } from "../../src/TranscriptionFiles.layer.js";
import { TranscriptionHost } from "../../src/TranscriptionHost.service.js";
import { TranscriptionIds } from "../../src/TranscriptionIds.service.js";
import { layer as processLayer } from "../../src/TranscriptionProcess.layer.js";
import { TranscriptionTimeLive } from "../../src/TranscriptionTime.layer.js";
import { layer as attemptLayer } from "../../src/WorkerAttempt.layer.js";
import { WorkerProtocolLive, WorkerResultJsonLive } from "../../src/WorkerProtocol.layer.js";
import { commandsLayer, layer as runtimeLayer } from "../../src/WorkerRuntime.layer.js";

const host = Layer.succeed(TranscriptionHost, {
  snapshot: Effect.succeed({
    platform: "linux",
    arch: "x64",
    pid: 1,
    execPath: "/fixture/node",
    cwd: "/",
    temporaryDirectory: "/tmp",
    resourceDirectories: [],
    environment: {},
    cpuModel: "fixture",
    cpuCount: 1,
    ramBytes: 1,
    locale: "en",
    timeZone: "UTC",
  }),
  lowerPriority: Effect.fn("fixture.lowerPriority")(() => Effect.void),
  workerEnvironment: Effect.fn("fixture.workerEnvironment")(() => Effect.succeed({})),
  libraryDirectory: Effect.succeed(null),
  machine: Effect.fn("fixture.machine")(() => Effect.die("unused machine")),
  isProcessAlive: Effect.fn("fixture.isProcessAlive")(() => Effect.succeed(false)),
});
const ids = Layer.sync(TranscriptionIds, () => {
  let n = 0;
  return { uuid: Effect.sync(() => `fixture-${n++}`), hex: Effect.fn("fixture.hex")(() => Effect.succeed("abcdef")) };
});
const foundation = Layer.mergeAll(
  TranscriptionFilesLive,
  host,
  TranscriptionTimeLive,
  ids,
  LegacyTiming.layer,
  abortLayer
).pipe(Layer.provideMerge(NodeServices.layer));
const atomic = AtomicFilesLive.pipe(Layer.provideMerge(foundation));
const base = Layer.mergeAll(
  CheckpointsLive,
  WorkerProtocolLive.pipe(Layer.provide(WorkerResultJsonLive)),
  SeedFilesLive,
  memoryLayer
).pipe(Layer.provideMerge(atomic));
const partials = partialsLayer.pipe(Layer.provide(PartialsManifestLive), Layer.provideMerge(base));
const seeds = SeedsLive.pipe(Layer.provide(SeedStoreLive), Layer.provideMerge(partials));
const process = processLayer.pipe(
  Layer.provide(capabilitiesLayer),
  Layer.provide(requestLayer),
  Layer.provideMerge(seeds)
);
const probe = probeLayer.pipe(Layer.provideMerge(process));
const discovery = Layer.mergeAll(runtimeLayer, providerLayer).pipe(
  Layer.provide(commandsLayer),
  Layer.provideMerge(probe)
);
export const attempt = attemptLayer.pipe(Layer.provideMerge(discovery));
