import { createRequire, isBuiltin } from "node:module";
import { compileFunction } from "node:vm";
import { parse } from "acorn";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import * as Esbuild from "esbuild";
import { DifferentialError } from "./Differential.errors.js";
import { workspacePaths } from "./Workspace.js";
import type * as Path from "effect/Path";

/**
 * Supplies repository-relative aliases, externals, and shared esbuild fixtures for the bundled graphs.
 *
 * @category models
 * @since 0.0.0
 */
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

const externalMatches = (pattern: string, id: string): boolean => {
  const star = Str.indexOf("*")(pattern);
  if (star._tag === "None") {
    return id === pattern || Str.startsWith(`${pattern}/`)(id);
  }
  return Str.startsWith(Str.slice(0, star.value)(pattern))(id) && Str.endsWith(Str.slice(star.value + 1)(pattern))(id);
};

const isRelative = (id: string) => id === "." || id === ".." || Str.startsWith("./")(id) || Str.startsWith("../")(id);

const resolverBuiltins = [
  "process",
  "vm",
  "repl",
  "worker_threads",
  "child_process",
  "cluster",
  "inspector",
  "inspector/promises",
];

const isSharedBuiltin = (id: string) =>
  isBuiltin(id) && id !== "module" && id !== "node:module" && !resolverBuiltins.includes(Str.replace(/^node:/, "")(id));

const requireReference = "__vidbeeHistoricalRequire";
const moduleReference = "__vidbeeHistoricalModule";
const ambientReference = "__vidbeeHistoricalAmbient";
const resolverReferences = {
  require: requireReference,
  module: moduleReference,
  process: ambientReference,
  global: ambientReference,
  globalThis: ambientReference,
  Bun: ambientReference,
  Worker: ambientReference,
  arguments: ambientReference,
  eval: ambientReference,
  Function: ambientReference,
};

const isIdentifier = (value: unknown, name: string) =>
  Predicate.isObject(value) && value.type === "Identifier" && value.name === name;

// Esbuild's metafile lists static dependencies only. Inspect the emitted code, including lazy
// function bodies, before evaluating it. A refusal inside require could be caught as a fallback.
const hasUnverifiedResolution = (node: unknown, externalIds: ReadonlyArray<string>): boolean => {
  const visit = (child: unknown) => hasUnverifiedResolution(child, externalIds);
  if (A.isArray(node)) return A.some(node, visit);
  if (!Predicate.isObject(node)) return false;
  if (node.type === "Property" && node.computed === false) return visit(node.value);
  if (
    node.type === "ImportExpression" ||
    node.type === "ThisExpression" ||
    node.type === "WithStatement" ||
    isIdentifier(node, ambientReference) ||
    isIdentifier(node, requireReference) ||
    isIdentifier(node, moduleReference)
  ) {
    return true;
  }
  if (node.type === "CallExpression" && isIdentifier(node.callee, requireReference)) {
    if (node.optional !== false || !A.isArray(node.arguments) || node.arguments.length !== 1) return true;
    const argument = node.arguments[0];
    return (
      !Predicate.isObject(argument) ||
      argument.type !== "Literal" ||
      !Predicate.isString(argument.value) ||
      !externalIds.includes(argument.value)
    );
  }
  if (node.type === "UnaryExpression" && node.operator === "typeof") {
    if (isIdentifier(node.argument, requireReference) || isIdentifier(node.argument, moduleReference)) return false;
  }
  if (node.type === "MemberExpression") {
    if (isIdentifier(node.object, moduleReference)) {
      return node.computed === false
        ? !isIdentifier(node.property, "exports")
        : !Predicate.isObject(node.property) || node.property.type !== "Literal" || node.property.value !== "exports";
    }
    if (node.computed === false) return visit(node.object);
  }
  return A.some(R.values(node), visit);
};

export const loadBundle = Effect.fnUntraced(function* ({ path, root, tree, entry, options }: BundleInput) {
  const workspace = workspacePaths(path);
  const file = yield* workspace.member(tree, entry);
  const aliases = yield* Effect.forEach(
    R.toEntries(options.aliases ?? {}),
    ([name, directory]) => workspace.member(tree, directory).pipe(Effect.map((target) => [name, target] as const)),
    { concurrency: 1 }
  );
  const dependencies = path.join(root, "node_modules");
  const historical = tree !== root;
  const nativeRequire = createRequire(path.join(root, "package.json"));
  const guard: Esbuild.Plugin = {
    name: "no-live-workspace-source",
    setup: (build) => {
      build.onLoad({ filter: /.*/, namespace: "file" }, (args) => {
        if (workspace.contains(tree, args.path)) {
          return undefined;
        }
        const detail = workspace.contains(dependencies, args.path)
          ? "Historical installed dependency is unverified"
          : "Git graph has an undeclared source path";
        return { errors: [{ text: `${detail}: ${path.relative(root, args.path)}` }] };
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
        metafile: true,
        platform: "node",
        format: "cjs",
        alias: R.fromEntries(aliases),
        external: [...(options.external ?? [])],
        nodePaths: [dependencies],
        plugins: [...(historical ? [guard] : []), ...(options.plugins ?? [])],
        logLevel: "silent",
        logOverride: { "empty-import-meta": "error" },
        tsconfigRaw: { compilerOptions: { experimentalDecorators: true } },
      }),
    catch: (cause) => DifferentialError.make({ operation: "load", detail: file, cause }),
  });
  const externalIds = A.flatMap(R.values(bundle.metafile.outputs), (emitted) =>
    A.filterMap(emitted.imports, (imported) =>
      imported.external === true ? Result.succeed(imported.path) : Result.failVoid
    )
  );
  if (historical) {
    for (const id of externalIds) {
      if (
        !isSharedBuiltin(id) &&
        (!isRelative(id) || A.some(options.external ?? [], (pattern) => externalMatches(pattern, id)))
      ) {
        // An unresolved bare import does not prove that the package was absent in the historical installation.
        return yield* DifferentialError.make({
          operation: "load",
          detail: `Historical installed dependency is unverified: ${id}`,
        });
      }
    }
  }
  const output = A.head(bundle.outputFiles ?? []);
  if (output._tag === "None") {
    return yield* DifferentialError.make({ operation: "load", detail: `No bundle emitted for ${entry}` });
  }
  if (historical) {
    const inspectionError = (cause: unknown) =>
      DifferentialError.make({ operation: "load", detail: `Could not inspect historical bundle: ${entry}`, cause });
    // Esbuild marks free references without rewriting local bindings or inert property names.
    // Only inspect this marked copy. Evaluate the original emitted code.
    const marked = yield* Effect.tryPromise({
      try: () => Esbuild.transform(output.value.text, { loader: "js", define: resolverReferences }),
      catch: inspectionError,
    });
    const unverified = yield* Effect.try({
      try: () =>
        hasUnverifiedResolution(
          parse(marked.code, { ecmaVersion: "latest", sourceType: "script", allowReturnOutsideFunction: true }),
          externalIds
        ),
      catch: inspectionError,
    });
    if (unverified) {
      return yield* DifferentialError.make({
        operation: "load",
        detail: `Dynamic workspace require must be bundled; historical runtime dependency resolution is unverified: ${entry}`,
      });
    }
  }
  return yield* Effect.try({
    try: (): unknown => {
      const resolveExternal = (id: string) => {
        if (Str.startsWith(".")(id) || path.isAbsolute(id)) {
          throw new Error(`Dynamic local require must be bundled: ${id}`);
        }
        if (historical && !isSharedBuiltin(id)) {
          throw new Error(`Historical installed dependency is unverified: ${id}`);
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
