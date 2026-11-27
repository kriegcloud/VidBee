import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";

const $I = $DesktopId.create("main/lib/CookieSample.model");

/**
 * The three sample classes observed before reading a cookie file as text.
 *
 * **Example** (Name a binary sample)
 * ```ts
 * import { CookieSampleKind } from "./CookieSample.model.js";
 * import * as S from "effect/Schema";
 * S.is(CookieSampleKind)("binary");
 * ```
 * @category schemas
 * @since 0.0.0
 */
export const CookieSampleKind = LiteralKit(["sqlite", "binary", "text"]).pipe(
  $I.annoteSchema("CookieSampleKind", { description: "The original cookie sample classification." })
);

/**
 * Decoded cookie sample classification.
 * @category type-level
 * @since 0.0.0
 */
export type CookieSampleKind = typeof CookieSampleKind.Type;

/**
 * Preserve Buffer's ASCII masking for the SQLite prefix and the following NUL test.
 *
 * **Example** (Reject a NUL byte)
 * ```ts
 * import { cookieSampleKind } from "./CookieSample.model.js";
 * cookieSampleKind(new Uint8Array([0])) === "binary";
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const cookieSampleKind = (sample: Uint8Array): CookieSampleKind => {
  if (sample.length >= 16) {
    const prefix = Uint8Array.from(sample.subarray(0, 15), (byte) => byte & 0x7f);
    if (new TextDecoder().decode(prefix) === "SQLite format 3") return "sqlite";
  }
  return sample.includes(0) ? "binary" : "text";
};
