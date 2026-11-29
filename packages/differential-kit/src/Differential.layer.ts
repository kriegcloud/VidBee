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

/**
 * Provides the differential service with filesystem and process support for disposable source plants.
 *
 * **Example** (Compose the recorder and historical loader)
 *
 * ```ts
 * import { differentialKitLayer } from "@vidbee/differential-kit"
 * import { gitModulesLayer } from "@vidbee/differential-kit"
 * import * as Layer from "effect/Layer"
 *
 * const git = gitModulesLayer({ root: "/checkout", scratch: "/checkout/.cache/parity", paths: ["src"] })
 * const parity = Layer.merge(differentialKitLayer, git)
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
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
        (request: typeof PlantRequest.Encoded) => plants(request),
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner)
      ),
    });
  })
).pipe(Layer.provide(NodeServices.layer));
