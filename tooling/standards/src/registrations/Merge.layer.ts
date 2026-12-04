import * as A from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as S from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import { MergeConflict, StageTexts } from "./Merge.model.js";
import { GitIndex, RegistrationWriter } from "./Merge.service.js";

/**
 * Supplies read-only Git access and an atomic worktree writer for the current repository.
 *
 * **Example** (Connect the resolver to the Node platform)
 *
 * ```ts
 * import * as NodeServices from "@effect/platform-node/NodeServices";
 * import * as Layer from "effect/Layer";
 * import { registrationIO } from "./Merge.layer.js";
 * const live = registrationIO(".").pipe(Layer.provide(NodeServices.layer));
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const registrationIO = (cwd: string) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const git = yield* ChildProcessSpawner.ChildProcessSpawner;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const gitOutput = Effect.fnUntraced(
        function* (file: string, key: string, args: ReadonlyArray<string>) {
          const child = yield* git.spawn(ChildProcess.make("git", args, { cwd, stderr: "ignore" }));
          const text = yield* child.stdout.pipe(Stream.decodeText, Stream.mkString);
          const code = yield* child.exitCode;
          if (code !== 0) return yield* MergeConflict.make({ file, key, message: `Git exited ${code}` });
          return text;
        },
        Effect.scoped,
        Effect.mapError((error) =>
          S.is(MergeConflict)(error)
            ? error
            : MergeConflict.make({ file: "<git>", key: "process", message: error.message })
        )
      );
      const index = GitIndex.context({
        read: Effect.fnUntraced(function* (file) {
          yield* gitOutput("<repository>", "MERGE_HEAD", ["rev-parse", "--verify", "MERGE_HEAD"]).pipe(
            Effect.mapError(() =>
              MergeConflict.make({
                file: "<repository>",
                key: "MERGE_HEAD",
                message: "The worktree must have an in-progress Git merge",
              })
            )
          );
          const indexed = yield* gitOutput(file, "<index>", [
            "ls-files",
            "--unmerged",
            "-z",
            "--",
            `:(top,literal)${file}`,
          ]);
          const entries = Str.split("\0")(indexed);
          for (const stage of [1, 2, 3]) {
            if (!A.some(entries, (entry) => new RegExp(`^100(?:644|755) [0-9a-f]+ ${stage}\\t`, "u").test(entry)))
              return yield* MergeConflict.make({
                file,
                key: `:${stage}`,
                message: "Missing unmerged regular-file stage",
              });
          }
          const base = yield* gitOutput(file, ":1", ["cat-file", "blob", `:1:${file}`]);
          const ours = yield* gitOutput(file, ":2", ["cat-file", "blob", `:2:${file}`]);
          const theirs = yield* gitOutput(file, ":3", ["cat-file", "blob", `:3:${file}`]);
          return StageTexts.make({ base, ours, theirs });
        }),
      });
      const writer = RegistrationWriter.context({
        write: Effect.fnUntraced(
          function* (file, text) {
            const root = yield* gitOutput("<repository>", "worktree", ["rev-parse", "--show-toplevel"]).pipe(
              Effect.map(Str.replace(/\r?\n$/u, ""))
            );
            const destination = path.join(root, file);
            const directory = path.dirname(destination);
            const actualDirectory = yield* fs.realPath(directory);
            const actualRoot = yield* fs.realPath(root);
            if (actualDirectory !== path.join(actualRoot, path.dirname(file)))
              return yield* MergeConflict.make({
                file,
                key: "<worktree>",
                message: "Refusing to write through a symlink",
              });
            let mode = 0o644;
            if (yield* fs.exists(destination)) {
              const actualFile = yield* fs.realPath(destination);
              const info = yield* fs.stat(destination);
              if (actualFile !== path.join(actualDirectory, path.basename(file)) || info.type !== "File")
                return yield* MergeConflict.make({ file, key: "<worktree>", message: "Expected a regular file" });
              if ((yield* fs.readFileString(destination)) === text) return;
              mode = info.mode & 0o777;
            }
            const temporary = yield* fs.makeTempFileScoped({ directory, prefix: ".registrations-" });
            yield* fs.writeFileString(temporary, text);
            yield* fs.chmod(temporary, mode);
            yield* fs.rename(temporary, destination);
          },
          Effect.scoped,
          (effect, file) =>
            Effect.mapError(effect, (error) =>
              S.is(MergeConflict)(error)
                ? error
                : MergeConflict.make({ file, key: "<worktree>", message: error.message })
            )
        ),
      });
      return Context.merge(index, writer);
    })
  );
