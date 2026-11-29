import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { DifferentialError } from "./Differential.errors.js";
import type { ModulePair, ModuleRequest } from "./Differential.model.js";

export class GitModules extends Context.Service<
  GitModules,
  {
    readonly loadPair: (request: ModuleRequest) => Effect.Effect<ModulePair, DifferentialError>;
  }
>()("@vidbee/differential-kit/GitModules.service/GitModules") {}
