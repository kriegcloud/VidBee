import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { OtlpConfiguration } from "./Otlp.model.js";

/** Load the OpenTelemetry SDK only when tracing is enabled; a failed load fails the layer.
 * **Example** (Keep the SDK out of memory)
 * ```ts
 * import { otlpLayerOnDemand } from "./Otlp.driver.js"
 * import { OtlpConfiguration } from "./Otlp.model.js"
 * import * as Layer from "effect/Layer"
 * const off = OtlpConfiguration.make({ enabled: false, endpoint: "", version: "" })
 * console.assert(otlpLayerOnDemand(off) === Layer.empty)
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const otlpLayerOnDemand = (configuration: OtlpConfiguration) =>
  configuration.enabled
    ? Layer.unwrap(
        Effect.map(
          Effect.promise(() => import("./Otlp.layer.js")),
          (module) => module.otlpLayer(configuration)
        )
      )
    : Layer.empty;
