import { $DesktopId } from "@vidbee/identity/packages";
import * as S from "effect/Schema";

const $I = $DesktopId.create("main/lib/MainFailure.errors");

/**
 * Carries a main-only failure and the original thrown value. `make` keeps that value's identity. Encoding rebuilds a defect and is not the legacy or RPC surface.
 *
 * **Details**
 *
 * RPC adapters map this carrier once to `DownloadsFailure` before completion. They do not encode `original`.
 *
 * **Example** (Keep the original thrown value)
 *
 * ```ts
 * import { MainFailure } from "./MainFailure.errors.js"
 * export const original = Object.assign(new Error("filesystem"), { code: "EIO" });
 * export const carried = MainFailure.make({ operation: "read", legacyMessage: original.message, original });
 * carried.original === original // => true
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export class MainFailure extends S.TaggedError<MainFailure, { readonly brand: unique symbol }>($I`MainFailure`)(
  "MainFailure",
  {
    operation: S.String,
    legacyMessage: S.String,
    original: S.Defect({ includeStack: true }),
  },
  $I.annoteError("MainFailure", {
    description: "Expected main failure retaining its original host value.",
  })
) {}
