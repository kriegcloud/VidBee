import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Num from "effect/Number";
import * as R from "effect/Record";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { carry } from "./MediaFiles.driver.js";
import { OwnedVideoResult, VideoResultManifest } from "./VideoLibraryPublication.model.js";
import type { Path } from "effect/Path";
import type { MainFailure } from "./MainFailure.errors.js";
import type { VideoSkillDocument } from "./VideoLibrary.service.js";

/**
 * Synchronous filesystem, entropy and digest observations used by publication.
 * Parsing preserves the original syntax failure at the supplied parser boundary.
 *
 * @category type-level
 * @since 0.0.0
 */
export interface VideoPublicationHost {
  readonly digest: (text: string) => string;
  readonly exists: (file: string) => boolean;
  readonly isFile: (file: string) => boolean;
  readonly isoDate: (timestamp: number) => string;
  readonly parse: (text: string) => Effect.Effect<unknown, MainFailure>;
  readonly paths: Path;
  readonly read: (file: string) => string;
  readonly refused: (message: string) => MainFailure;
  readonly rename: (from: string, to: string) => void;
  readonly unlink: (file: string) => void;
  readonly uuid: () => string;
  readonly write: (file: string, text: string) => void;
}

const invalidSkillCharacters = /[^a-zA-Z0-9_-]+/g;
const jsonValue = S.fromJsonString(S.Unknown);
const manifestJson = S.fromJsonString(S.Unknown, { space: 2 });
const manifestProperties = S.Record(S.String, S.Unknown);

/**
 * Publishes exact Markdown and manifest bytes in that order, preserving edited
 * answers under revision names and retaining the base's cleanup-failure precedence.
 * The synchronous publication region cannot be interrupted between host calls.
 *
 * **Example** (Bind publication primitives)
 *
 * ```ts
 * import { publishVideoDocument } from "./VideoLibraryPublication.program.js"
 * import type { VideoPublicationHost } from "./VideoLibraryPublication.program.js"
 * import type { VideoSkillDocument } from "./VideoLibrary.service.js"
 * export const bind = (host: VideoPublicationHost) =>
 *   (media: string, document: VideoSkillDocument) => publishVideoDocument(host, media, document)
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const publishVideoDocument = Effect.fn("VideoLibrary.publishDocument")(function* (
  host: VideoPublicationHost,
  media: string,
  document: VideoSkillDocument
) {
  const observe = <A>(operation: string, read: () => A) =>
    Effect.try({ try: read, catch: (original) => carry(operation, original) });
  const encode = (value: unknown) =>
    S.encodeUnknownEffect(jsonValue)(value).pipe(Effect.mapError((error) => carry("library.json", error)));
  const atomic = Effect.fnUntraced(function* (file: string, text: string) {
    const uuid = yield* observe("library.uuid", host.uuid);
    const temporary = `${file}.${uuid}.tmp`;
    const written = yield* Effect.exit(
      observe("library.write", () => host.write(temporary, text)).pipe(
        Effect.andThen(observe("library.rename", () => host.rename(temporary, file)))
      )
    );
    if (yield* observe("library.temporary.exists", () => host.exists(temporary))) {
      yield* observe("library.temporary.unlink", () => host.unlink(temporary));
    }
    return yield* written;
  });
  const publish = Effect.fnUntraced(function* () {
    if (Str.isEmpty(Str.trim(document.text))) return null;
    const skill = Str.replace(/^-+|-+$/g, "")(Str.replace(invalidSkillCharacters, "-")(document.skill));
    if (Str.isEmpty(skill)) return yield* host.refused("Skill name cannot produce a safe filename");
    const directory = host.paths.dirname(media);
    const manifestPath = host.paths.join(directory, ".vidbee-ai-results.json");
    let manifest: VideoResultManifest = {};
    if (yield* observe("library.manifest.exists", () => host.exists(manifestPath))) {
      if (!(yield* observe("library.manifest.file", () => host.isFile(manifestPath)))) {
        return yield* host.refused("AI result manifest must be a regular file");
      }
      const manifestText = yield* observe("library.manifest.read", () => host.read(manifestPath));
      const raw = yield* host.parse(manifestText);
      manifest = yield* S.decodeUnknownEffect(VideoResultManifest)(raw).pipe(
        Effect.mapError((error) => carry("library.manifest", error))
      );
    }
    // A null root failed on the original property read, before metadata or writes.
    if (manifest === null || manifest === undefined) {
      yield* S.decodeUnknownEffect(manifestProperties)(manifest).pipe(
        Effect.mapError((error) => carry("library.manifest.readProperty", error))
      );
    }
    let name = `${skill}.md`;
    const rawPrevious = S.is(manifestProperties)(manifest) ? manifest[name] : undefined;
    const previous = S.is(manifestProperties)(rawPrevious) ? rawPrevious : {};
    const numericTime = yield* observe("library.generation", () => Num.Number(previous.createdAt));
    if (numericTime > document.createdAt) return null;
    const generatedAt = yield* observe("library.date", () => host.isoDate(document.createdAt));
    const metadata = {
      title: document.title,
      skill: document.skill,
      model: document.model,
      generated_at: generatedAt,
      media: `./${host.paths.basename(media)}`,
      source_url: document.sourceUrl,
    };
    const lines = yield* Effect.forEach(
      A.filter(R.toEntries(metadata), ([, value]) => value !== undefined),
      ([key, value]) => encode(value).pipe(Effect.map((encoded) => `${key}: ${encoded}`)),
      { concurrency: 1 }
    );
    const frontmatter = A.join(lines, "\n");
    const text = `---\n${frontmatter}\n---\n\n${Str.trim(document.text)}\n`;
    let file = host.paths.join(directory, name);
    if (yield* observe("library.destination.exists", () => host.exists(file))) {
      if (!(yield* observe("library.destination.file", () => host.isFile(file)))) {
        return yield* host.refused("AI result destination must be a regular file");
      }
      const existing = yield* observe("library.destination.read", () => host.read(file));
      if (existing === text) return file;
      if ((yield* observe("library.digest", () => host.digest(existing))) !== previous.hash) {
        const revision = Str.replace(invalidSkillCharacters, "-")(document.runId);
        name = `${skill}.generated-${revision}.md`;
        file = host.paths.join(directory, name);
        if (yield* observe("library.revision.exists", () => host.exists(file))) {
          if (
            (yield* observe("library.revision.file", () => host.isFile(file))) &&
            (yield* observe("library.revision.read", () => host.read(file))) === text
          )
            return file;
          return yield* host.refused("AI result revision already exists; keeping both existing files");
        }
      }
    }
    yield* atomic(file, text);
    const hash = yield* observe("library.digest", () => host.digest(text));
    // Scalar roots used to fail on assignment after the Markdown commit. Arrays
    // accepted that assignment, but JSON serialization ignored the named property.
    if (!S.is(manifestProperties)(manifest) && !S.is(S.Array(S.Unknown))(manifest)) {
      yield* S.decodeUnknownEffect(manifestProperties)(manifest).pipe(
        Effect.mapError((error) => carry("library.manifest.assign", error))
      );
    }
    manifest = S.is(manifestProperties)(manifest)
      ? R.set<string, unknown, string, OwnedVideoResult>(
          manifest,
          name,
          OwnedVideoResult.make({ hash, createdAt: document.createdAt })
        )
      : manifest;
    const encoded = yield* S.encodeUnknownEffect(manifestJson)(manifest).pipe(
      Effect.mapError((error) => carry("library.manifest.encode", error))
    );
    yield* atomic(manifestPath, `${encoded}\n`);
    return file;
  });
  return yield* Effect.uninterruptible(publish());
});
