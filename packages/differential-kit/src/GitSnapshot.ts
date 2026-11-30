import { $DifferentialKitId } from "@vidbee/identity/packages";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { DifferentialError } from "./Differential.errors.js";
import { git, workspacePaths } from "./Workspace.js";
import type { GitWorkspace } from "./Differential.model.js";

const $I = $DifferentialKitId.create("GitSnapshot");

const GitOid = S.String.check(S.isPattern(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)).pipe(
  $I.annoteSchema("GitOid", { description: "SHA-1 or SHA-256 object ID printed by Git." })
);
const GitPath = S.NonEmptyString.pipe($I.annoteSchema("GitPath", { description: "A nonempty path reported by Git." }));
const ListingHeader = S.TemplateLiteralParser([S.Literals(["100644", "100755"]), " blob ", GitOid]).pipe(
  $I.annoteSchema("ListingHeader", { description: "Mode and object ID of a regular Git blob." })
);
const BlobHeader = S.TemplateLiteralParser([
  GitOid,
  " blob ",
  S.NumberFromString.check(S.isInt(), S.isGreaterThanOrEqualTo(0)),
]).pipe($I.annoteSchema("BlobHeader", { description: "Blob object ID and the byte count of its payload." }));

export { GitOid, GitPath };

const decodeGitPath = S.decodeEffect(GitPath);

const decodeListingHeader = S.decodeUnknownEffect(ListingHeader);
const decodeBlobHeader = S.decodeUnknownEffect(BlobHeader);

const parseListing = Effect.fnUntraced(function* (listing: string) {
  const entries = Str.split(listing, "\0");
  if (Option.getOrUndefined(A.last(entries)) !== "") {
    return yield* DifferentialError.make({ operation: "git", detail: "Expected a NUL-terminated Git tree listing" });
  }
  return yield* Effect.forEach(
    A.dropRight(entries, 1),
    Effect.fnUntraced(function* (entry) {
      const separator = Str.indexOf("\t")(entry);
      if (Option.isNone(separator)) {
        return yield* DifferentialError.make({ operation: "git", detail: "Missing Git tree pathname separator" });
      }
      const [, , oid] = yield* decodeListingHeader(Str.slice(0, separator.value)(entry)).pipe(
        Effect.mapError((cause) =>
          DifferentialError.make({ operation: "git", detail: `Expected a regular Git blob: ${entry}`, cause })
        )
      );
      // A pathname may contain additional tabs. Git emits it literally in the NUL-delimited listing.
      const file = yield* decodeGitPath(Str.slice(separator.value + 1)(entry));
      return { file, oid };
    }),
    { concurrency: 1 }
  );
});

const readBlobs = Effect.fnUntraced(function* (root: string, oids: ReadonlyArray<string>) {
  const blobs = MutableHashMap.empty<string, Uint8Array>();
  const contents = yield* git(root, ["cat-file", "--batch"], `${A.join(oids, "\n")}\n`);
  let offset = 0;
  for (const oid of oids) {
    const headerEnd = contents.indexOf(10, offset);
    if (headerEnd < offset) {
      return yield* DifferentialError.make({ operation: "git", detail: `Missing Git batch header for ${oid}` });
    }
    const [actualOid, , length] = yield* decodeBlobHeader(contents.toString("ascii", offset, headerEnd));
    const start = headerEnd + 1;
    const end = start + length;
    if (actualOid !== oid || contents[end] !== 10) {
      return yield* DifferentialError.make({ operation: "git", detail: `Invalid Git batch response for ${oid}` });
    }
    MutableHashMap.set(blobs, oid, contents.subarray(start, end));
    offset = end + 1;
  }
  if (offset !== contents.length) {
    return yield* DifferentialError.make({ operation: "git", detail: "Unexpected data after Git batch response" });
  }
  return blobs;
});

const PackageName = S.String.check(S.isPattern(/^(?:@[\w.-]+\/)?[\w.-]+$/)).pipe(
  $I.annoteSchema("PackageName", { description: "Package name eligible for a snapshot workspace link." })
);
const decodeManifest = S.decodeEffect(S.Struct({ name: S.optionalKey(PackageName) }).pipe(S.fromJsonString));

export const materialize = Effect.fnUntraced(function* (workspace: GitWorkspace, commit: string, tree: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const paths = workspacePaths(path);
  const listing = yield* git(workspace.root, [
    "--literal-pathspecs",
    "ls-tree",
    "-rz",
    commit,
    "--",
    ...workspace.paths,
  ]);
  const decoded = yield* Effect.try({
    try: () => new TextDecoder("utf-8", { fatal: true }).decode(listing),
    catch: (cause) => DifferentialError.make({ operation: "git", detail: "Git tree path is not valid UTF-8", cause }),
  });
  const files = yield* parseListing(decoded);
  if (files.length === 0) {
    return yield* DifferentialError.make({
      operation: "git",
      detail: `No tracked source matches the declared paths at ${commit}`,
    });
  }
  const blobs = yield* readBlobs(workspace.root, A.dedupe(A.map(files, ({ oid }) => oid)));
  for (const { file, oid } of files) {
    const target = yield* paths.member(tree, file);
    const blob = MutableHashMap.get(blobs, oid);
    if (Option.isNone(blob)) {
      return yield* DifferentialError.make({ operation: "git", detail: `Missing Git blob: ${oid}` });
    }
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.writeFile(target, blob.value);
  }
  for (const { file } of files) {
    if (/^(apps|packages|tooling)\/[^/]+\/package\.json$/.test(file)) {
      const manifest = yield* paths.member(tree, file);
      const text = yield* fs.readFileString(manifest);
      const { name } = yield* decodeManifest(text);
      if (name === undefined) continue;
      const link = yield* paths.member(path.join(tree, "node_modules"), name);
      yield* fs.makeDirectory(path.dirname(link), { recursive: true });
      yield* fs.symlink(path.dirname(manifest), link);
    }
  }
});
