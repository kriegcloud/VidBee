import { $DesktopId } from "@vidbee/identity/packages";
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Context from "effect/Context";
import * as S from "effect/Schema";
import { DownloadHistoryItem } from "../../shared/Downloads.model.js";
import type * as Effect from "effect/Effect";
import type { MainFailure } from "./MainFailure.errors.js";

const $I = $DesktopId.create("main/lib/LocalImport.service");

/**
 * Why one selected path was not imported.
 *
 * **Example** (Read a rejection reason)
 *
 * ```ts
 * import { LocalImportRejection } from "./LocalImport.service.js"
 * import * as S from "effect/Schema"
 * import * as Result from "effect/Result"
 * export const decoded = S.decodeResult(LocalImportRejection)("missing");
 * Result.isSuccess(decoded) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalImportRejection = LiteralKit(["missing", "not-media"]).pipe(
  $I.annoteSchema("LocalImportRejection", { description: "Local import rejection reason." })
);
/**
 * Decoded local-import rejection.
 *
 * @category type-level
 * @since 0.0.0
 */
export type LocalImportRejection = typeof LocalImportRejection.Type;
/**
 * One imported or reused local file after transcript enqueue and history projection.
 *
 * **Example** (Read an imported item)
 *
 * ```ts
 * import { LocalImportItem } from "./LocalImport.service.js"
 * void LocalImportItem
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalImportItem = S.Struct({
  path: S.String,
  downloadId: S.String,
  created: S.Boolean,
  reused: S.Boolean,
  historyItem: DownloadHistoryItem,
}).pipe($I.annoteSchema("LocalImportItem", { description: "One local file after serial import." }));
/**
 * Decoded imported item.
 *
 * @category type-level
 * @since 0.0.0
 */
export type LocalImportItem = typeof LocalImportItem.Type;
/**
 * Serial local-import result. Each path enqueues a transcript before its history projection.
 *
 * **Example** (Read the import result)
 *
 * ```ts
 * import { LocalImportResult } from "./LocalImport.service.js"
 * void LocalImportResult
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const LocalImportResult = S.Struct({
  imported: S.Array(LocalImportItem),
  rejected: S.Array(S.Struct({ path: S.String, reason: LocalImportRejection })),
}).pipe($I.annoteSchema("LocalImportResult", { description: "Serial local import outcome." }));
/**
 * Decoded local-import result.
 *
 * @category type-level
 * @since 0.0.0
 */
export type LocalImportResult = typeof LocalImportResult.Type;
/**
 * Imports paths one at a time: reuse or import, await transcript enqueue, then project history. Post-loop broadcasts stay with the transcript owner.
 *
 * **Example** (Read the local-import contract)
 *
 * ```ts
 * import { LocalImport } from "./LocalImport.service.js"
 * void LocalImport
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class LocalImport extends Context.Service<
  LocalImport,
  {
    readonly importPaths: (paths: ReadonlyArray<string>) => Effect.Effect<LocalImportResult, MainFailure>;
  }
>()($I`LocalImport`) {}
