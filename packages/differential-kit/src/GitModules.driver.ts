import { createRequire } from "node:module";
import { compileFunction } from "node:vm";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as R from "effect/Record";
import * as Str from "effect/String";
import * as Esbuild from "esbuild";
import { DifferentialError } from "./Differential.errors.js";
import { workspacePaths } from "./Workspace.js";
import type * as Path from "effect/Path";

export interface GitModuleOptions {
  readonly aliases?: Readonly<Record<string, string>>;
  readonly external?: ReadonlyArray<string>;
  readonly plugins?: ReadonlyArray<Esbuild.Plugin>;
}

interface BundleInput {
  readonly entry: string;
  readonly options: GitModuleOptions;
  readonly path: Path.Path;
  readonly root: string;
  readonly tree: string;
}

export const loadBundle = Effect.fnUntraced(function* ({ path, root, tree, entry, options }: BundleInput) {
  const workspace = workspacePaths(path);
  const file = yield* workspace.member(tree, entry);
  const aliases = yield* Effect.forEach(
    R.toEntries(options.aliases ?? {}),
    ([name, directory]) => workspace.member(tree, directory).pipe(Effect.map((target) => [name, target] as const)),
    { concurrency: 1 }
  );
  const dependencies = path.join(root, "node_modules");
  const guard: Esbuild.Plugin = {
    name: "no-live-workspace-source",
    setup: (build) => {
      build.onLoad({ filter: /.*/, namespace: "file" }, (args) => {
        if (!workspace.contains(tree, args.path) && !workspace.contains(dependencies, args.path)) {
          return { errors: [{ text: `Git graph has an undeclared source path: ${path.relative(root, args.path)}` }] };
        }
        return undefined;
      });
    },
  };

  const bundle = yield* Effect.tryPromise({
    try: () =>
      Esbuild.build({
        absWorkingDir: tree,
        entryPoints: [file],
        bundle: true,
        write: false,
        platform: "node",
        format: "cjs",
        alias: R.fromEntries(aliases),
        external: [...(options.external ?? [])],
        nodePaths: [dependencies],
        plugins: [...(tree === root ? [] : [guard]), ...(options.plugins ?? [])],
        logLevel: "silent",
        tsconfigRaw: { compilerOptions: { experimentalDecorators: true } },
      }),
    catch: (cause) => DifferentialError.make({ operation: "load", detail: file, cause }),
  });
  const output = A.head(bundle.outputFiles ?? []);
  if (output._tag === "None") {
    return yield* DifferentialError.make({ operation: "load", detail: `No bundle emitted for ${entry}` });
  }
  return yield* Effect.try({
    try: (): unknown => {
      const nativeRequire = createRequire(path.join(root, "package.json"));
      const resolveExternal = (id: string) => {
        if (Str.startsWith(".")(id) || path.isAbsolute(id)) {
          throw new Error(`Dynamic local require must be bundled: ${id}`);
        }
        const resolved = nativeRequire.resolve(id);
        if (path.isAbsolute(resolved) && !workspace.contains(dependencies, resolved)) {
          throw new Error(`Dynamic workspace require must be bundled: ${id}`);
        }
        return resolved;
      };
      const requireExternal = Object.assign((id: string): unknown => nativeRequire(resolveExternal(id)), {
        resolve: resolveExternal,
      });
      const module: { exports: unknown } = { exports: {} };
      const evaluate = compileFunction(output.value.text, ["require", "module", "exports", "__filename", "__dirname"], {
        filename: file,
      });
      evaluate(requireExternal, module, module.exports, file, path.dirname(file));
      return module.exports;
    },
    catch: (cause) => DifferentialError.make({ operation: "load", detail: file, cause }),
  });
});
