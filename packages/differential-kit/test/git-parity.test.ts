import { fileURLToPath as fixturePath, pathToFileURL } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it, vi } from "@effect/vitest";
import * as A from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { DifferentialKit, differentialKitLayer, GitModules, gitModulesLayer, InputVector } from "../src/index.js";
import { processOutput, git as runGit } from "../src/Workspace.js";

const sourceRoot = fixturePath(new URL("../../../", import.meta.url));
const entry = "apps/desktop/src/renderer/src/lib/transcript-playlist.ts";
const entryModel = "apps/desktop/src/renderer/src/lib/TranscriptPlaylist.model.ts";
const project = fixturePath(new URL("../../../.cache/differential-kit-tests/", import.meta.url));
const fixtureEntry = "graph.cjs";
const workspaceManifest = "packages/feature/package.json";
const workspaceIndex = "packages/feature/index.js";
const graph = `const feature = require("@fixture/feature");
let local;
try { local = require("./candidate.cjs"); } catch { local = "base fallback"; }
module.exports = { feature, local };`;
const optionalEntry = "optional.cjs";
const optionalGraph = `try { module.exports = require("review-feature"); }
catch { module.exports = "base fallback"; }`;
const computedEntry = "computed.cjs";
const computedGraph = `const id = ["review", "historical"].join("-");
function load() {
  try { return require(id); }
  catch { return "fallback"; }
}
module.exports = { immediate: load(), load };`;
const lazyEntry = "lazy.cjs";
const lazyGraph = `const id = ["review", "historical"].join("-");
module.exports = () => {
  try { return require.resolve(id); }
  catch { return "fallback"; }
};`;
const resolverDependency = "review-process-resolver";
const resolverEntry = "process-resolver.cjs";
const resolverGraph = `const create = process.getBuiltinModule("module").createRequire(__filename);
try { module.exports = create("${resolverDependency}"); } catch { module.exports = "fallback"; }`;
const inertEntry = "inert-keys.cjs";
const inertGraph = `const baseName = require("node:path").basename;
const settings = { module: "esm", require: false };
function summarize({ module, require }, process) {
  return { module, require, process, member: settings.require, builtin: baseName("fixture/value") };
}
module.exports = summarize(settings, "local");`;
const externalEntry = "explicit-external.cjs";
const externalGraph =
  'try { module.exports = require("./external-value.cjs"); } catch { module.exports = "fallback"; }';
const optionalCallEntry = "optional-call.cjs";
const optionalCallGraph = 'module.exports = () => require?.("node:path"); require("node:path");';
const builtinEntry = "resolver-builtin.mjs";
const runtimeEntries = [
  ["ambient-global.cjs", 'module.exports = () => global["process"];'],
  ["ambient-global-this.cjs", 'module.exports = () => globalThis["process"];'],
  ["ambient-process-import.mjs", 'import process from "node:process"; export default () => process;'],
  ["ambient-require-cache.cjs", 'module.exports = () => require["cache"];'],
  ["ambient-module-method.cjs", 'module.exports = () => module["require"];'],
  ["ambient-dynamic-import.cjs", 'module.exports = () => import(["node:", "module"].join(""));'],
  ["ambient-bun.cjs", "module.exports = () => Bun;"],
  ["ambient-receiver.cjs", 'module.exports = function () { return this["process"]; };'],
  ["ambient-cjs-arguments.cjs", "module.exports = () => arguments[0].resolve;"],
  ["ambient-eval.cjs", 'module.exports = () => eval("process");'],
  ["ambient-inspector.mjs", 'import inspector from "node:inspector/promises"; export default inspector;'],
  [
    "ambient-before-evaluation.cjs",
    'module.exports = () => process.getBuiltinModule("module"); throw new Error("unexpected evaluation");',
  ],
] as const;
const httpEntry = "apps/desktop/src/main/lib/agent-cloud-budget.ts";
const httpBudget = "apps/desktop/src/main/lib/agent-budget.ts";
const httpEncoder = "apps/desktop/src/compatibility/shared/agent-errors.ts";
const importMapEntry = "imports-test.mjs";
const scopedManifest = "scoped/package.json";
const scopedEntry = "scoped/value.mjs";
const metaEntry = "import-meta.mjs";
const unnamedManifest = "packages/unnamed/package.json";
const unnamedEntry = "packages/unnamed/value.js";
const graphPaths = [fixtureEntry, workspaceManifest, workspaceIndex] as const;
const httpPaths = [httpEntry, httpBudget, httpEncoder] as const;

const makeHistory = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(project, { recursive: true });
  const scratch = yield* fs.makeTempDirectoryScoped({ directory: project, prefix: "history-" });
  const root = path.join(scratch, "repo");
  yield* fs.makeDirectory(root);
  const write = Effect.fnUntraced(function* (file: string, text: string) {
    const target = path.join(root, file);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.writeFileString(target, text);
  });
  yield* runGit(root, ["init", "-q", "--initial-branch=fixture"]);
  const original = yield* fs.readFileString(fixturePath(new URL("./fixtures/r3-playlist.txt", import.meta.url)));
  const candidate = yield* fs.readFileString(path.join(sourceRoot, entry));
  const candidateModel = yield* fs.readFileString(path.join(sourceRoot, entryModel));
  const httpSource = yield* fs.readFileString(path.join(sourceRoot, httpEntry));
  const budgetSource = yield* fs.readFileString(path.join(sourceRoot, httpBudget));
  const files = [
    [entry, original],
    [importMapEntry, 'import path from "#fixture"; export const separator = path.sep;'],
    [scopedManifest, '{"imports":{"#fixture":"path"}}'],
    [scopedEntry, 'import path from "#fixture"; export const separator = path.sep;'],
    [metaEntry, "export const hasUrl = Boolean(import.meta.url);"],
    [unnamedManifest, '{"type":"module"}'],
    [unnamedEntry, "export const value = 42;"],
    [fixtureEntry, graph],
    [optionalEntry, optionalGraph],
    [computedEntry, computedGraph],
    [lazyEntry, lazyGraph],
    [resolverEntry, resolverGraph],
    [inertEntry, inertGraph],
    [externalEntry, externalGraph],
    [optionalCallEntry, optionalCallGraph],
    ["external-value.cjs", 'module.exports = "tracked local";'],
    [builtinEntry, 'import * as resolver from "node:module"; export default () => resolver;'],
    ["resolver-builtin.cjs", 'module.exports = () => require("module");'],
    ...runtimeEntries,
    [workspaceManifest, '{"name":"@fixture/feature","main":"index.js"}'],
    [workspaceIndex, 'module.exports = "historical workspace";'],
    [httpEntry, httpSource],
    [httpBudget, budgetSource],
    [httpEncoder, "export const encodeAgentError = (value: { message: string }) => value.message;"],
  ] as const;
  const committer = "committer Fixture <fixture@example.invalid> 1000000000 +0000";
  const importHistory = A.join(
    [
      "commit refs/heads/fixture",
      "mark :1",
      committer,
      "data 4\nbase",
      ...A.map(
        files,
        ([file, text]) => `M 100644 inline ${file}
data ${new TextEncoder().encode(text).length}
${text}`
      ),
      'M 100644 inline "raw-names/bad\\377.cjs"\ndata 20\nmodule.exports = 1;\n',
      'M 100644 inline "raw-names/bad\\357\\277\\275.cjs"\ndata 20\nmodule.exports = 2;\n',
      'M 100644 inline "tabbed/one\\tfile \\303\\251.cjs"\ndata 20\nmodule.exports = 3;\n',
      'M 100644 inline "linked/value.cjs"\ndata 20\nmodule.exports = 4;\n',
      'M 120000 inline "linked/symlink.cjs"\ndata 9\nvalue.cjs',
      "",
      "commit refs/heads/fixture",
      committer,
      "data 4\nhead",
      "from :1",
      "",
      "get-mark :1",
      "done",
      "",
    ],
    "\n"
  );
  const imported = yield* runGit(root, ["fast-import", "--quiet"], importHistory);
  const base = Str.trim(imported.toString());
  yield* Effect.forEach(files, ([file, text]) => write(file, file === entry ? candidate : text), { concurrency: 4 });
  yield* write(workspaceIndex, 'module.exports = "candidate workspace";');
  yield* write("candidate.cjs", 'module.exports = "candidate only";');
  // The ported candidate parser imports its sibling model, which exists only in the working tree.
  yield* write(entryModel, candidateModel);
  yield* fs.makeDirectory(path.join(root, "node_modules/@fixture"), { recursive: true });
  yield* fs.symlink(path.join(root, "packages/feature"), path.join(root, "node_modules/@fixture/feature"));
  return { root, scratch, base, second: "HEAD", write, httpSource };
});

class History extends Context.Service<History, Effect.Success<ReturnType<typeof makeHistory>>>()(
  "@vidbee/differential-kit/test/git-parity.test/History"
) {}

const testLayer = Layer.mergeAll(
  differentialKitLayer,
  NodeServices.layer,
  Layer.effect(History, makeHistory()).pipe(Layer.provide(NodeServices.layer))
);

const withGit = Effect.fnUntraced(function* (
  history: Effect.Success<ReturnType<typeof makeHistory>>,
  selected: readonly [string, ...ReadonlyArray<string>],
  options?: import("../src/index.js").GitModuleOptions
) {
  const context = yield* Layer.build(
    gitModulesLayer({
      root: history.root,
      scratch: history.scratch,
      paths: selected,
      ...(options === undefined ? {} : { options }),
    })
  );
  return Context.get(context, GitModules);
});

const parserExport = (module: unknown) => {
  if (!Predicate.hasProperty(module, "parsePlaybackPlaylist") || typeof module.parsePlaybackPlaylist !== "function") {
    throw new Error("Missing transcript playlist parser");
  }
  return module.parsePlaybackPlaylist;
};

const parser = (module: unknown) => {
  const fn = parserExport(module);
  return (raw: string): unknown => Reflect.apply(fn, undefined, [raw]);
};

const playlistInputs = [
  ["a", null, "b"],
  ["a", 3, "b"],
  ["a", false, "b"],
  [" a ", null, 3, false, true, {}, ["nested"], "", "  ", "b", "a", ...A.makeBy(130, (index) => `id-${index}`)],
] as const;

const encodeRows = S.encodeEffect(S.Json.pipe(S.fromJsonString));

it("decodes fixture file URLs containing spaces and literal percent signs", () => {
  const url = pathToFileURL("VidBee Review/100%.ts");
  expect(fixturePath(url)).toMatch(/[/\\]VidBee Review[/\\]100%\.ts$/);
});

it.layer(testLayer)((it) => {
  it.effect(
    "keeps candidate imports metadata out of a nested historical snapshot",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const path = yield* Path.Path;
      yield* history.write("package.json", '{"imports":{"#fixture":"path"}}');
      const context = yield* Layer.build(
        gitModulesLayer({
          root: history.root,
          scratch: path.join(history.root, ".cache"),
          paths: [importMapEntry],
        })
      );
      const git = Context.get(context, GitModules);
      const candidate = yield* processOutput(history.root, [
        "node",
        "--input-type=module",
        "-e",
        `import("./${importMapEntry}").then(m => console.log(m.separator))`,
      ]);
      expect([candidate.exit, Str.trim(candidate.stdout.toString())]).toEqual([0, "/"]);
      const loaded = yield* Effect.result(git.loadPair({ revision: history.base, entry: importMapEntry }));
      expect(loaded).toMatchObject({ _tag: "Failure", failure: { _tag: "DifferentialError", operation: "load" } });
      const declared = yield* withGit(history, [scopedManifest, scopedEntry]);
      const pair = yield* declared.loadPair({ revision: history.base, entry: scopedEntry });
      expect([pair.base, pair.head]).toEqual([{ separator: "/" }, { separator: "/" }]);
    })
  );

  it.effect(
    "rejects import meta lost in either CommonJS bundle",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const git = yield* withGit(history, [metaEntry, inertEntry]);
      yield* history.write(metaEntry, "export const hasUrl = false;");
      const base = yield* Effect.result(git.loadPair({ revision: history.base, entry: metaEntry }));
      yield* history.write(metaEntry, "export const hasUrl = Boolean(import.meta.url);");
      const native = yield* processOutput(history.root, [
        "node",
        "--input-type=module",
        "-e",
        `import("./${metaEntry}").then(m => console.log(m.hasUrl))`,
      ]);
      expect([native.exit, Str.trim(native.stdout.toString())]).toEqual([0, "true"]);
      const head = yield* Effect.result(
        git.loadPair({ revision: history.base, entry: inertEntry, headEntry: metaEntry })
      );
      for (const outcome of [base, head]) {
        expect(outcome).toMatchObject({ _tag: "Failure", failure: { _tag: "DifferentialError", operation: "load" } });
      }
    })
  );

  it.effect(
    "resolves relative Git scratch from the caller working directory",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const path = yield* Path.Path;
      const scratch = path.relative(process.cwd(), history.scratch);
      const git = yield* withGit({ ...history, scratch }, [inertEntry]);
      const result = yield* Effect.result(git.loadPair({ revision: history.base, entry: inertEntry }));
      expect(result).toMatchObject({
        _tag: "Success",
        success: { base: { builtin: "value" }, head: { builtin: "value" } },
      });
    })
  );

  it.effect(
    "rejects lossy Git path decoding and accepts valid UTF-8 with tabs",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const entry = "tabbed/one\tfile é.cjs";
      yield* history.write(entry, "module.exports = 3;");
      yield* history.write("raw-names/bad�.cjs", "module.exports = 2;");
      const git = yield* withGit(history, ["tabbed"]);
      const valid = yield* git.loadPair({ revision: history.base, entry });
      expect([valid.base, valid.head]).toEqual([3, 3]);
      const raw = yield* withGit(history, ["raw-names"]);
      const outcome = yield* Effect.result(raw.loadPair({ revision: history.base, entry: "raw-names/bad�.cjs" }));
      expect(outcome).toMatchObject({ _tag: "Failure", failure: { _tag: "DifferentialError", operation: "load" } });
    })
  );

  it.effect(
    "keeps unnamed workspace manifests as historical metadata",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const git = yield* withGit(history, [unnamedManifest, unnamedEntry]);
      const result = yield* Effect.result(git.loadPair({ revision: history.base, entry: unnamedEntry }));
      expect(result).toMatchObject({ _tag: "Success", success: { base: { value: 42 }, head: { value: 42 } } });
    })
  );

  it.effect(
    "accepts regular Git entries and refuses a directory containing a symlink",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const entry = "linked/value.cjs";
      yield* history.write(entry, "module.exports = 4;");
      const scoped = yield* withGit(history, [entry]);
      const regular = yield* scoped.loadPair({ revision: history.base, entry });
      expect([regular.base, regular.head]).toEqual([4, 4]);
      const broad = yield* withGit(history, ["linked"]);
      const refusal = yield* Effect.exit(broad.loadPair({ revision: history.base, entry }));
      expect(Exit.isFailure(refusal) && refusal.cause.toString()).toContain("Expected a regular Git blob");
    })
  );

  it.effect(
    "ignores inherited Git repository overrides while loading the configured worktree",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const other = yield* makeHistory();
      const path = yield* Path.Path;
      const gitDir = path.join(other.root, ".git");
      // Use a revision that exists in the other repository only.
      const external = yield* runGit(other.root, ["update-ref", "refs/heads/other-only", other.base]);
      expect(external.byteLength).toBe(0);
      yield* Effect.acquireRelease(
        Effect.sync(() => vi.stubEnv("GIT_DIR", gitDir)),
        () => Effect.sync(() => vi.unstubAllEnvs())
      );
      const git = yield* withGit(history, [inertEntry]);
      const wrong = yield* Effect.result(git.loadPair({ revision: "other-only", entry: inertEntry }));
      expect(wrong).toMatchObject({ _tag: "Failure", failure: { _tag: "DifferentialError", operation: "load" } });
      const correct = yield* git.loadPair({ revision: history.base, entry: inertEntry });
      expect(correct.base).toMatchObject({ builtin: "value" });
    })
  );
});

it.layer(testLayer)((it) => {
  it.effect(
    "matches the R3 base parser on its four persisted playlist rows and detects a changed output",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      const history = yield* History;
      const git = yield* withGit(history, [entry]);
      const { base, head, commit } = yield* git.loadPair({ revision: history.base, entry });
      expect(commit).toBe(history.base);
      const baseline = parser(base);
      const candidate = parser(head);
      const rows = yield* Effect.forEach(
        playlistInputs,
        Effect.fnUntraced(function* (cells, index) {
          const raw = yield* encodeRows(cells);
          const vector = InputVector.make({
            id: `persisted-${index}`,
            input: raw,
            tag: "production-reachable",
            reason: "The desktop parses this persisted JSON directly.",
          });
          const left = yield* kit.observe({ invoke: () => baseline(raw) });
          const right = yield* kit.observe({ invoke: () => candidate(raw) });
          return { vector, base: left, head: right };
        }),
        { concurrency: 1 }
      );
      expect(kit.compare(rows)).toEqual({ differences: [], productionReachable: 0, exoticOnly: 0 });
      const first = A.headNonEmpty(rows);
      const dropped = yield* kit.observe({ invoke: () => ["a"] });
      const difference = kit.compare([{ ...first, head: dropped }]);
      expect(difference.productionReachable).toBe(1);
      expect(difference.differences).toMatchObject([{ field: "value", vector: { tag: "production-reachable" } }]);
    })
  );

  it.effect(
    "evaluates a fresh module instance on both sides and for every pair",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const git = yield* withGit(history, [entry]);
      const first = yield* git.loadPair({ revision: history.second, entry });
      const second = yield* git.loadPair({ revision: first.commit, entry });
      expect(first.base).not.toBe(first.head);
      expect(parserExport(first.base)).not.toBe(parserExport(first.head));
      expect(parserExport(first.base)).not.toBe(parserExport(second.base));
      expect(parserExport(first.head)).not.toBe(parserExport(second.head));
      expect(parser(second.base)('["base","head"]')).toEqual(["base", "head"]);
    })
  );
});

it.layer(testLayer)((it) => {
  it.effect(
    "materializes each resolved commit once and releases its disk snapshots on scope close",
    Effect.fnUntraced(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const history = yield* History;
      const snapshots = Effect.fnUntraced(function* () {
        const git = yield* withGit(history, [entry]);
        const first = yield* git.loadPair({ revision: history.base, entry });
        yield* git.loadPair({ revision: first.commit, entry });
        const second = yield* git.loadPair({ revision: history.second, entry });
        const dirs = yield* fs.readDirectory(history.scratch);
        const scope = Option.getOrUndefined(A.findFirst(dirs, Str.startsWith("git-")));
        expect(scope).toBeDefined();
        if (scope === undefined) return;
        const cached = yield* fs.readDirectory(path.join(history.scratch, scope));
        expect(cached).toHaveLength(2);
        expect(A.some(cached, Str.startsWith(first.commit))).toBe(true);
        expect(A.some(cached, Str.startsWith(second.commit))).toBe(true);
      });
      yield* Effect.scoped(snapshots());
      const remaining = yield* fs.readDirectory(history.scratch);
      expect(remaining).toEqual(["repo"]);
    })
  );

  it.effect(
    "preserves independent historical workspace and optional relative-file exports",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const git = yield* withGit(history, graphPaths);
      const pair = yield* git.loadPair({ revision: history.base, entry: fixtureEntry });
      expect(pair.base).toEqual({ feature: "historical workspace", local: "base fallback" });
      expect(pair.head).toEqual({ feature: "candidate workspace", local: "candidate only" });
    })
  );

  it.effect(
    "rejects a historical graph that would otherwise resolve a workspace package from head",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const git = yield* withGit(history, [fixtureEntry]);
      const exit = yield* Effect.exit(git.loadPair({ revision: history.base, entry: fixtureEntry }));
      expect(Exit.isFailure(exit)).toBe(true);
      expect(Exit.isFailure(exit) && exit.cause.toString()).toContain("Git graph has an undeclared source path");
    })
  );

  it.effect(
    "refuses a historical optional dependency found only in the candidate installation",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const git = yield* withGit(history, [optionalEntry]);
      const nativeCommand = ["node", "-p", 'require("./optional.cjs")'];
      // The resolver fixture may already have run in a shuffled suite.
      yield* history.write(`node_modules/${resolverDependency}/index.js`, 'module.exports = "candidate installation";');
      const beforeInstall = yield* processOutput(history.root, nativeCommand);
      expect([beforeInstall.exit, Str.trim(beforeInstall.stdout.toString())]).toEqual([0, "base fallback"]);
      const unverified = yield* Effect.exit(git.loadPair({ revision: history.base, entry: optionalEntry }));
      yield* history.write("node_modules/review-feature/index.js", 'module.exports = "candidate installation";');
      const afterInstall = yield* processOutput(history.root, nativeCommand);
      expect([afterInstall.exit, Str.trim(afterInstall.stdout.toString())]).toEqual([0, "candidate installation"]);
      const candidateOnly = yield* Effect.exit(git.loadPair({ revision: history.base, entry: optionalEntry }));
      for (const result of [candidateOnly, unverified]) {
        expect(Exit.isFailure(result) && result.cause.toString()).toContain(
          "Historical installed dependency is unverified"
        );
      }
    })
  );

  it.effect(
    "refuses computed historical requires and lazy resolution before evaluation",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const git = yield* withGit(history, [computedEntry, lazyEntry]);
      const command = ["node", "-p", 'require("./computed.cjs").immediate'];
      const head = yield* processOutput(history.root, command);
      expect([head.exit, Str.trim(head.stdout.toString())]).toEqual([0, "fallback"]);
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const historical = yield* fs.makeTempDirectoryScoped({ directory: history.scratch, prefix: "native-history-" });
      const dependency = path.join(historical, "node_modules/review-historical");
      yield* fs.makeDirectory(dependency, { recursive: true });
      yield* fs.writeFileString(path.join(historical, computedEntry), computedGraph);
      yield* fs.writeFileString(path.join(dependency, "index.js"), 'module.exports = "historical installation";');
      const base = yield* processOutput(historical, command);
      expect([base.exit, Str.trim(base.stdout.toString())]).toEqual([0, "historical installation"]);

      for (const entry of [computedEntry, lazyEntry]) {
        const failure = yield* Effect.result(git.loadPair({ revision: history.base, entry }));
        expect(failure).toMatchObject({
          _tag: "Failure",
          failure: {
            _tag: "DifferentialError",
            operation: "load",
            cause: { detail: expect.stringContaining("runtime dependency resolution is unverified") },
          },
        });
      }
      yield* history.write("node_modules/review-historical/index.js", 'module.exports = "candidate installation";');
      const found = yield* Effect.result(git.loadPair({ revision: history.base, entry: computedEntry }));
      expect(found).toMatchObject({
        _tag: "Failure",
        failure: {
          _tag: "DifferentialError",
          operation: "load",
          cause: { detail: expect.stringContaining("runtime dependency resolution is unverified") },
        },
      });
    })
  );

  it.effect(
    "refuses the process resolver when native base and candidate installations disagree",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const historical = yield* fs.makeTempDirectoryScoped({ directory: history.scratch, prefix: "native-resolver-" });
      yield* fs.writeFileString(path.join(historical, resolverEntry), resolverGraph);
      yield* history.write(`node_modules/${resolverDependency}/index.js`, 'module.exports = "candidate installation";');
      const command = ["node", "-p", `require("./${resolverEntry}")`];
      const nativeBase = yield* processOutput(historical, command);
      const nativeHead = yield* processOutput(history.root, command);
      expect([nativeBase.exit, Str.trim(nativeBase.stdout.toString())]).toEqual([0, "fallback"]);
      expect([nativeHead.exit, Str.trim(nativeHead.stdout.toString())]).toEqual([0, "candidate installation"]);
      const git = yield* withGit(history, [resolverEntry]);
      const failure = yield* Effect.result(git.loadPair({ revision: history.base, entry: resolverEntry }));
      expect(failure).toMatchObject({
        _tag: "Failure",
        failure: {
          _tag: "DifferentialError",
          operation: "load",
          cause: { detail: expect.stringContaining("runtime dependency resolution is unverified") },
        },
      });
    })
  );

  it.effect(
    "round-trips inert resolver keys, member names, and local bindings",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const git = yield* withGit(history, [inertEntry]);
      const native = yield* processOutput(history.root, ["node", "-p", `JSON.stringify(require("./${inertEntry}"))`]);
      expect([native.exit, Str.trim(native.stdout.toString())]).toEqual([
        0,
        '{"module":"esm","require":false,"process":"local","member":false,"builtin":"value"}',
      ]);
      const pair = yield* git.loadPair({ revision: history.base, entry: inertEntry });
      const value = { module: "esm", require: false, process: "local", member: false, builtin: "value" };
      expect(pair.base).toEqual(value);
      expect(pair.head).toEqual(value);
    })
  );

  it.effect(
    "refuses explicitly externalized historical relative imports",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const git = yield* withGit(history, [externalEntry, "external-value.cjs"], {
        external: ["./external-value.cjs"],
      });
      const failure = yield* Effect.result(git.loadPair({ revision: history.base, entry: externalEntry }));
      expect(failure).toMatchObject({
        _tag: "Failure",
        failure: {
          _tag: "DifferentialError",
          cause: { detail: "Historical installed dependency is unverified: ./external-value.cjs" },
        },
      });
    })
  );

  it.effect(
    "refuses both module resolver builtin specifiers before evaluating the bundle",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const git = yield* withGit(history, [builtinEntry, "resolver-builtin.cjs"]);
      for (const [entry, specifier] of [
        [builtinEntry, "node:module"],
        ["resolver-builtin.cjs", "module"],
      ] as const) {
        const failure = yield* Effect.result(git.loadPair({ revision: history.base, entry }));
        expect(failure).toMatchObject({
          _tag: "Failure",
          failure: {
            _tag: "DifferentialError",
            cause: { detail: `Historical installed dependency is unverified: ${specifier}` },
          },
        });
      }
    })
  );

  it.effect(
    "refuses an optional historical require call even for a verified static builtin",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const git = yield* withGit(history, [optionalCallEntry]);
      const failure = yield* Effect.result(git.loadPair({ revision: history.base, entry: optionalCallEntry }));
      expect(failure).toMatchObject({
        _tag: "Failure",
        failure: {
          _tag: "DifferentialError",
          cause: { detail: expect.stringContaining("runtime dependency resolution is unverified") },
        },
      });
    })
  );

  it.effect(
    "refuses ambient, module, and computed resolver references in lazy bodies",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const git = yield* withGit(
        history,
        A.map(runtimeEntries, ([entry]) => entry)
      );
      for (const [entry] of runtimeEntries) {
        const failure = yield* Effect.result(git.loadPair({ revision: history.base, entry }));
        expect(failure).toMatchObject({
          _tag: "Failure",
          failure: {
            _tag: "DifferentialError",
            operation: "load",
            cause: {
              detail: expect.stringMatching(/(?:installed dependency|runtime dependency resolution) is unverified/),
            },
          },
        });
      }
    })
  );

  it.effect(
    "rejects a runtime workspace require that bypasses the historical bundle",
    Effect.fnUntraced(function* () {
      const history = yield* History;
      const git = yield* withGit(history, [fixtureEntry], {
        plugins: [
          {
            name: "dynamic-workspace-plant",
            setup: (build) => {
              build.onLoad({ filter: /graph\.cjs$/ }, () => ({
                contents: 'const id = ["@fixture", "feature"].join("/"); module.exports = require(id);',
                loader: "js",
              }));
            },
          },
        ],
      });
      const exit = yield* Effect.exit(git.loadPair({ revision: history.base, entry: fixtureEntry }));
      expect(Exit.isFailure(exit)).toBe(true);
      expect(Exit.isFailure(exit) && exit.cause.toString()).toContain("Dynamic workspace require must be bundled");
    })
  );

  it.effect(
    "requires explicit Response observations and detects the real SDK overflow status plant",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      const history = yield* History;
      const git = yield* withGit(history, httpPaths);
      const baseline = yield* git.loadPair({ revision: history.base, entry: httpEntry });
      yield* history.write(httpEntry, Str.replace("status: 400", "status: 200")(history.httpSource));
      const planted = yield* git.loadPair({ revision: history.base, entry: httpEntry });
      const producer = (mod: unknown): Response => {
        if (!Predicate.hasProperty(mod, "sdkOverflowResponse") || typeof mod.sdkOverflowResponse !== "function") {
          throw new Error("Missing SDK overflow producer");
        }
        const response: unknown = mod.sdkOverflowResponse();
        if (!(response instanceof Response)) throw new Error("Missing SDK overflow response");
        return response;
      };
      const opaque = yield* Effect.exit(kit.observe({ invoke: () => producer(baseline.base) }));
      expect(Exit.isFailure(opaque) && opaque.cause.toString()).toContain("Project opaque");
      const observeResponse = (mod: unknown) =>
        kit.observe({
          invoke: () => {
            const response = producer(mod);
            return response
              .text()
              .then((body) => ({ status: response.status, ok: response.ok, headers: [...response.headers], body }));
          },
        });
      const base = yield* observeResponse(baseline.base);
      const normal = yield* observeResponse(baseline.head);
      const head = yield* observeResponse(planted.head);
      const vector = InputVector.make({
        id: "SDK overflow",
        input: null,
        tag: "production-reachable",
        reason: "Cloud chat invokes the overflow producer.",
      });
      expect(producer(baseline.base).status).toBe(400);
      expect(producer(planted.head).status).toBe(200);
      expect(kit.compare([{ vector, base, head: normal }]).productionReachable).toBe(0);
      expect(kit.compare([{ vector, base, head }]).differences).toMatchObject([{ field: "value" }]);
    })
  );
});
