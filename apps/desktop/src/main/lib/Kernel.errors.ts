import { $DesktopId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";

const $I = $DesktopId.create("main/lib/Kernel.errors");
/** A deliberate kernel policy failure; compatibility reconstructs its original Error message.
 * **Example** (Inspect a policy failure)
 * ```ts
 * import { KernelFailure } from "./Kernel.errors.js"
 * KernelFailure.make({ legacyMessage: "Managed kernel is not ready" }).legacyMessage // => "Managed kernel is not ready"
 * ```
 * @category errors
 * @since 0.0.0
 */
export class KernelFailure extends S.TaggedError<KernelFailure, { readonly brand: unique symbol }>()(
  "KernelFailure",
  { legacyMessage: S.String },
  $I.annote("KernelFailure", { description: "Deliberate binary/kernel policy failure preserving its legacy message." })
) {}
