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

const parseListing = (listing: string) =>
  Effect.forEach(
    A.filter(Str.split(listing, "\0"), Boolean),
    (entry) => {
      const [metadata, file] = Str.split(entry, "\t");
      const [mode, type, oid] = Str.split(metadata, " ");
      if (file === undefined || type !== "blob" || oid === undefined || (mode !== "100644" && mode !== "100755")) {
        return Effect.fail(
          DifferentialError.make({ operation: "git", detail: `Expected a regular Git blob: ${entry}` })
        );
      }
      // Paths may themselves contain a tab. Git emits them literally in the NUL-delimited listing.
      return Effect.succeed({ file: Str.slice(metadata.length + 1)(entry), oid });
    },
    { concurrency: 1 }
  );

const readBlobs = Effect.fnUntraced(function* (root: string, oids: ReadonlyArray<string>) {
  const blobs = MutableHashMap.empty<string, Uint8Array>();
  const contents = yield* git(root, ["cat-file", "--batch"], `${A.join(oids, "\n")}\n`);
  let offset = 0;
  for (const oid of oids) {
    const headerEnd = contents.indexOf(10, offset);
    const [actualOid, type, size] = Str.split(contents.toString("ascii", offset, headerEnd), " ");
    const length = Number(size);
    const start = headerEnd + 1;
    const end = start + length;
    if (
      headerEnd < offset ||
      actualOid !== oid ||
      type !== "blob" ||
      !Number.isSafeInteger(length) ||
      length < 0 ||
      contents[end] !== 10
    ) {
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

const PackageName = S.String.check(S.isPattern(/^(?:@[\w.-]+\/)?[\w.-]+$/));
const decodeManifest = S.decodeEffect(S.Struct({ name: PackageName }).pipe(S.fromJsonString));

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
  const files = yield* parseListing(listing.toString());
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
      const link = yield* paths.member(path.join(tree, "node_modules"), name);
      yield* fs.makeDirectory(path.dirname(link), { recursive: true });
      yield* fs.symlink(path.dirname(manifest), link);
    }
  }
});
