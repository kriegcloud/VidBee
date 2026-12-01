import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as S from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Str from "effect/String";
import { DifferentialError } from "./Differential.errors.js";
import { GitWorkspace, ModulePair, ModuleRequest } from "./Differential.model.js";
import { loadBundle } from "./GitModules.driver.js";
import { GitModules } from "./GitModules.service.js";
import { GitOid, GitPath, materialize } from "./GitSnapshot.js";
import { git, workspacePaths } from "./Workspace.js";
import type { GitModuleOptions } from "./GitModules.driver.js";

const decodeGitOid = S.decodeEffect(GitOid);
const decodeGitPath = S.decodeEffect(GitPath);
const decodeRequest = S.decodeEffect(ModuleRequest);
const decodeWorkspace = S.decodeEffect(GitWorkspace);

/**
 * Owns a scoped cache of historical Git snapshots for a workspace.
 *
 * **Example** (Limit materialization to a parser graph)
 *
 * ```ts
 * import { gitModulesLayer } from "@vidbee/differential-kit"
 * const layer = gitModulesLayer({ root: "/checkout", scratch: "/checkout/.cache/parity", paths: ["src/parser.ts"] })
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const gitModulesLayer = (input: typeof GitWorkspace.Encoded & { readonly options?: GitModuleOptions }) =>
  Layer.effect(
    GitModules,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const workspace = yield* decodeWorkspace(input);
      const root = yield* fs.realPath(workspace.root);
      const reportedRoot = yield* git(root, ["rev-parse", "--show-toplevel"]);
      if (root !== (yield* decodeGitPath(Str.slice(0, -1)(reportedRoot.toString())))) {
        return yield* DifferentialError.make({ operation: "git", detail: "Expected the Git worktree root" });
      }
      const validatePath = workspacePaths(path);
      for (const source of workspace.paths) {
        const full = yield* validatePath.member(root, source);
        if (validatePath.contains(path.join(root, ".git"), full)) {
          return yield* DifferentialError.make({ operation: "git", detail: "Git metadata cannot be a source path" });
        }
      }
      const scratch = path.resolve(workspace.scratch);
      yield* fs.makeDirectory(scratch, { recursive: true });
      const directory = yield* fs.makeTempDirectoryScoped({ directory: scratch, prefix: "git-" });
      const trees = MutableHashMap.empty<string, string>();
      const lock = yield* Semaphore.make(1);
      const options = input.options ?? {};

      const treeAt = Effect.fnUntraced(function* (commit: string) {
        const tree = MutableHashMap.get(trees, commit);
        if (Option.isSome(tree)) {
          return tree.value;
        }
        return yield* Effect.acquireUseRelease(
          fs.makeTempDirectory({ directory, prefix: `${commit}-` }),
          Effect.fnUntraced(function* (container) {
            // Terminate esbuild's package scope search outside the tracked snapshot.
            yield* fs.writeFileString(path.join(container, "package.json"), "{}");
            const snapshot = path.join(container, "tree");
            yield* materialize(GitWorkspace.make({ ...workspace, root }), commit, snapshot);
            MutableHashMap.set(trees, commit, snapshot);
            return snapshot;
          }),
          (snapshot, exit) =>
            Exit.isFailure(exit)
              ? fs.remove(snapshot, { recursive: true, force: true }).pipe(Effect.orDie)
              : Effect.void
        );
      }, lock.withPermit);

      const loadPair = Effect.fnUntraced(
        function* (inputRequest: typeof ModuleRequest.Encoded) {
          const request = yield* decodeRequest(inputRequest);
          const revision = yield* git(root, [
            "rev-parse",
            "--verify",
            "--end-of-options",
            `${request.revision}^{commit}`,
          ]);
          const commit = yield* decodeGitOid(Str.trim(revision.toString()));
          const tree = yield* treeAt(commit);
          const base = yield* loadBundle({ path, root, tree, entry: request.entry, options });
          const head = yield* loadBundle({
            path,
            root,
            tree: root,
            entry: request.headEntry ?? request.entry,
            options,
          });
          return ModulePair.make({ commit, base, head });
        },
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.mapError((cause) =>
          DifferentialError.make({ operation: "load", detail: "Could not load module pair", cause })
        )
      );

      return GitModules.of({ loadPair });
    }).pipe(
      Effect.mapError((cause) =>
        DifferentialError.make({ operation: "git", detail: "Could not acquire Git workspace", cause })
      )
    )
  ).pipe(Layer.provide(NodeServices.layer));
