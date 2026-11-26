import { $DesktopId } from "@vidbee/identity/packages";
import DatabaseConstructor from "better-sqlite3";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HashSet from "effect/HashSet";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { carry } from "./MediaFiles.driver.js";
import type { SocialAssetFile } from "@vidbee/downloader-core/social-media";

const $I = $DesktopId.create("main/lib/SocialManifest.driver");
const RawManifestRow = S.Struct({ id: S.Unknown, path: S.Unknown });
// SQLite's historical typed observation is intentionally weaker than a media
// path codec. Existence filtering and the original string operations consume
// the raw column values, including a surviving BLOB with an explicit kind.
const ManifestRows = S.Array(
  S.declare<{ readonly id: string; readonly path: string | null }>(
    (value): value is { readonly id: string; readonly path: string | null } => S.is(RawManifestRow)(value)
  )
).pipe($I.annoteSchema("ManifestRows", { description: "Uncoerced readonly SQLite asset observations." }));
const images = HashSet.fromIterable(["jpg", "jpeg", "png", "webp", "gif", "avif", "heic"]);
const audio = HashSet.fromIterable(["m4a", "mp3", "aac", "opus", "ogg", "wav", "flac"]);
const kind = (key: string, path: string): SocialAssetFile["kind"] => {
  const suffix = Str.slice(O.getOrElse(Str.lastIndexOf(":")(key), () => -1) + 1)(key);
  if (suffix === "image" || suffix === "video" || suffix === "audio") return suffix;
  const extension = Str.toLowerCase(Str.slice(O.getOrElse(Str.lastIndexOf(".")(path), () => -1) + 1)(path));
  if (HashSet.has(images, extension)) return "image";
  return HashSet.has(audio, extension) ? "audio" : "video";
};

/**
 * Readonly SQLite operations captured at acquisition, with receiver-bound methods.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface SocialManifestConnection {
  readonly close: () => unknown;
  readonly prepare: (sql: string) => { readonly all: (prefix: string) => unknown };
}

/**
 * Reads one post from a separately scoped readonly manifest connection. The
 * handle closes on query, decode or existence-probe failure before it escapes.
 *
 * **Example** (Bind manifest observations)
 *
 * ```ts
 * import { readSocialManifest } from "./SocialManifest.driver.js"
 * export const read = readSocialManifest("manifest.sqlite", { prefix: "twitter:1:", exists: () => true })
 * ```
 *
 * @category drivers
 * @since 0.0.0
 */
export const readSocialManifest = Effect.fnUntraced(function* (
  manifest: string,
  options: {
    readonly prefix: string;
    readonly exists: (path: string) => boolean;
    readonly open?: (path: string, options: { readonly: true; fileMustExist: true }) => SocialManifestConnection;
  }
) {
  const read = Effect.fnUntraced(function* (db: SocialManifestConnection) {
    const raw = yield* Effect.try({
      try: () =>
        db
          .prepare("SELECT id, path FROM assets WHERE id LIKE ? ESCAPE '\\' ORDER BY id")
          .all(`${Str.replace(/[\\%_]/g, "\\$&")(options.prefix)}%`),
      catch: (original) => carry("manifest.query", original),
    });
    const rows = yield* S.decodeUnknownEffect(ManifestRows)(raw).pipe(
      Effect.mapError((original) => carry("manifest.decode", original))
    );
    const assets = yield* Effect.forEach(
      rows,
      Effect.fnUntraced(function* (row) {
        // Probe raw SQLite values before consuming text fields: TEXT columns
        // can hold BLOBs, including paths that the base simply filters out.
        const exists = yield* Effect.try({
          try: () => Boolean(row.path) && Boolean(Reflect.apply(options.exists, undefined, [row.path])),
          catch: (original) => carry("manifest.assets", original),
        });
        if (!exists) return [];
        const path = row.path;
        if (path === null) return [];
        return yield* Effect.try({
          try: (): SocialAssetFile[] => [{ path, kind: kind(row.id, path) }],
          catch: (original) => carry("manifest.assets", original),
        });
      }),
      { concurrency: 1 }
    );
    return A.flatten(assets);
  });
  const result = yield* Effect.acquireUseRelease(
    Effect.try({
      try: () =>
        options.open !== undefined
          ? options.open(manifest, { readonly: true, fileMustExist: true })
          : new DatabaseConstructor(manifest, { readonly: true, fileMustExist: true }),
      catch: (original) => carry("manifest.open", original),
    }),
    (db) => Effect.exit(read(db)),
    (db) => Effect.try({ try: () => db.close(), catch: (original) => carry("manifest.close", original) })
  );
  // Capture the read outcome before release: JavaScript finally replaces a read
  // failure with a close failure, rather than retaining both in a Cause.
  return yield* Exit.isSuccess(result) ? Effect.succeed(result.value) : Effect.failCause(result.cause);
});
