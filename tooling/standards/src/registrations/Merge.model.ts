import { $StandardsId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";
import { InventoryFile } from "../Standards.model.js";

const $I = $StandardsId.create("registrations/Merge.model");
const version = S.Literal(1);
const paths = S.Array(S.String);
const ownershipRow = S.Struct({
  file: S.String,
  partition: LiteralKit(["legacy", "strict"]),
  capability: S.String,
  environments: S.Array(LiteralKit(["node", "web", "test"])),
});

/**
 * Restricts index reads and writes to the shared integration files.
 *
 * **Example** (Recognize an integration path)
 *
 * ```ts
 * import * as S from "effect/Schema";
 * import { RegistrationFile } from "./Merge.model.js";
 * const supported = S.is(RegistrationFile)("standards/scope.json");
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const RegistrationFile = LiteralKit([
  "standards/scope.json",
  "biome.jsonc",
  "biome.legacy.jsonc",
  "package.json",
  "apps/desktop/port-units.json",
  "apps/desktop/port-units.baseline.json",
  "apps/desktop/tsconfig.ported.node.json",
  "apps/desktop/tsconfig.ported.web.json",
  "apps/desktop/tsconfig.ported.test.json",
]);

/**
 * A repository-relative path accepted by the resolver.
 *
 * @category models
 * @since 0.0.0
 */
export type RegistrationFile = typeof RegistrationFile.Type;

/**
 * Validates the portions owned by the resolver before it reads source spans.
 *
 * **Example** (Validate the ownership manifest)
 *
 * ```ts
 * import * as S from "effect/Schema";
 * import { RegistrationShape } from "./Merge.model.js";
 * const valid = S.is(RegistrationShape["apps/desktop/port-units.json"])({ version: 1, files: [], renames: [] });
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const RegistrationShape = {
  "standards/scope.json": S.Struct({ version, files: S.Array(InventoryFile) }),
  "biome.jsonc": S.Struct({ files: S.Struct({ includes: paths }) }),
  "biome.legacy.jsonc": S.Struct({ files: S.Struct({ includes: paths }) }),
  "package.json": S.Struct({ scripts: S.Record(S.String, S.String) }),
  "apps/desktop/port-units.json": S.Struct({
    version,
    files: S.Array(ownershipRow),
    renames: S.Array(S.Struct({ from: S.String, to: S.String })),
  }),
  "apps/desktop/port-units.baseline.json": S.Struct({
    version,
    files: S.Array(ownershipRow),
    renames: S.Array(S.Struct({ from: S.String, to: S.String })),
  }),
  "apps/desktop/tsconfig.ported.node.json": S.Struct({ files: paths }),
  "apps/desktop/tsconfig.ported.web.json": S.Struct({ files: paths }),
  "apps/desktop/tsconfig.ported.test.json": S.Struct({ files: paths }),
};

/**
 * Carries the complete text of three unmerged index entries.
 *
 * **Example** (Construct fixture stages)
 *
 * ```ts
 * import { StageTexts } from "./Merge.model.js";
 * const fixture = StageTexts.make({ base: "{}", ours: "{}", theirs: "{}" });
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const StageTexts = S.Struct({ base: S.String, ours: S.String, theirs: S.String });

/**
 * Text snapshots from base, ours and theirs.
 *
 * @category models
 * @since 0.0.0
 */
export type StageTexts = typeof StageTexts.Type;

/**
 * Describes a file or entry that requires manual resolution.
 *
 * **Example** (Report a missing index stage)
 *
 * ```ts
 * import { MergeConflict } from "./Merge.model.js";
 * const issue = MergeConflict.make({ file: "package.json", key: ":1", message: "Missing index stage" });
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export class MergeConflict extends S.TaggedError<MergeConflict, { readonly brand: unique symbol }>()(
  "MergeConflict",
  { file: S.String, key: S.String, message: S.String, ours: S.optionalKey(S.Json), theirs: S.optionalKey(S.Json) },
  $I.annoteError("MergeConflict", { description: "An integration file needs manual resolution." })
) {}

/**
 * Records the available candidate text or the conflict preventing a write.
 *
 * **Example** (Recognize a candidate)
 *
 * ```ts
 * import * as S from "effect/Schema";
 * import { MergeResolution } from "./Merge.model.js";
 * const valid = S.is(MergeResolution)({ _tag: "Resolved", text: "{}" });
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MergeResolution = S.Union([
  S.TaggedStruct("Resolved", { text: S.String }),
  S.TaggedStruct("Unresolved", { conflict: MergeConflict }),
]);

/**
 * Candidate or typed reason why no candidate is available.
 *
 * @category models
 * @since 0.0.0
 */
export type MergeResolution = typeof MergeResolution.Type;
