import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { DifferentialKit } from "./Differential.service.js";
import { matrix } from "./Matrix.js";
import { observe } from "./Observation.driver.js";
import { compare } from "./Observation.js";
import { plants } from "./Plants.js";
import type { PlantRequest } from "./Differential.model.js";

export const differentialKitLayer = Layer.effect(
  DifferentialKit,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    return DifferentialKit.of({
      matrix,
      observe,
      compare,
      plants: Effect.fn("DifferentialKit.plants")(
        (request: PlantRequest) => plants(request),
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner)
      ),
    });
  })
).pipe(Layer.provide(NodeServices.layer));
