import { $DesktopId } from "@vidbee/identity/packages";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as S from "effect/Schema";
import { JsonSyntax } from "./JsonSyntax.service.js";
import { carry } from "./MediaFiles.driver.js";
import type { MainFailure } from "./MainFailure.errors.js";
import type { MigrationSession } from "./MigrationTask.model.js";

const $I = $DesktopId.create("main/lib/MigrationSource.driver");

// This is the reader's historical admission protocol, not validation of a
// convertible task. Missing fields and truthy scalar parts reach conversion.
const Candidate = S.Struct({ id: S.Unknown, options: S.Unknown, item: S.Unknown }).pipe(
  $I.annoteSchema("SessionSourceCandidate", {
    description: "Uncoerced source fields checked for historical truthiness.",
  })
);
const Session = S.declare<MigrationSession>((value): value is MigrationSession => {
  if (!S.is(Candidate)(value)) return false;
  return Boolean(value.id && value.options && value.item);
}).pipe(
  $I.annoteSchema("SessionSourceItem", {
    description: "Legacy session view admitted only by id/options/item truthiness; conversion owns interpretation.",
  })
);
const Envelope = S.Struct({ version: S.Unknown, items: S.Unknown }).pipe(
  $I.annoteSchema("SessionSourceEnvelope", { description: "Uncoerced source version and items observations." })
);
const Items = S.Array(S.Unknown).pipe(
  $I.annoteSchema("SessionSourceItems", { description: "Ordered raw records filtered individually without cloning." })
);

/**
 * Existing startup filesystem and warning observations. Existence is outside
 * the reader catch; read, parse and filter failures are inside it.
 * @category ports
 * @since 0.0.0
 */
export interface MigrationSourceHost {
  readonly exists: (path: string) => boolean;
  readonly read: (path: string) => string;
  readonly warn: (message: string, original: unknown) => void;
}

const readBody = Effect.fnUntraced(function* (path: string, host: MigrationSourceHost) {
  const present = yield* Effect.try({
    try: () => host.exists(path),
    catch: (original) => carry("migration.source.exists", original),
  });
  if (!present) return [];
  const read = Effect.fnUntraced(function* () {
    const text = yield* Effect.try({
      try: () => host.read(path),
      catch: (original) => carry("migration.source.read", original),
    });
    const syntax = yield* JsonSyntax;
    const payload = yield* syntax
      .parse(text)
      .pipe(Effect.mapError((failure) => carry("migration.source.parse", failure.defect)));
    if (!S.is(Envelope)(payload) || payload.version !== 1 || !S.is(Items)(payload.items)) return [];
    // Decode each retained observation independently. Rejecting the entire array
    // would discard good records when one neighbour is absent or falsy.
    return A.filter(payload.items, S.is(Session));
  });
  return yield* read().pipe(
    Effect.catch((failure) =>
      Effect.try({
        try: () => {
          host.warn("task-queue-migrate: failed to read session file:", failure.original);
          return [];
        },
        catch: (original) => carry("migration.source.warn", original),
      })
    )
  );
});

/**
 * Reads the legacy session source without coercing or cloning admitted records.
 * Supply JsonSyntax with the native migration parser at the compatibility edge.
 *
 * **Example** (Bind startup observations)
 *
 * ```ts
 * import { readMigrationSession } from "./MigrationSource.driver.js"
 * import type { MigrationSourceHost } from "./MigrationSource.driver.js"
 * export const bind = (host: MigrationSourceHost) => readMigrationSession(host)
 * ```
 *
 * @category drivers
 * @since 0.0.0
 */
export const readMigrationSession: {
  (
    host: MigrationSourceHost
  ): (path: string) => Effect.Effect<ReadonlyArray<MigrationSession>, MainFailure, JsonSyntax>;
  (path: string, host: MigrationSourceHost): Effect.Effect<ReadonlyArray<MigrationSession>, MainFailure, JsonSyntax>;
} = dual(2, readBody);
