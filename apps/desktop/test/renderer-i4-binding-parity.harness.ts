import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as A from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import { Path } from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as S from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import { ScenarioOutput } from "./RendererI4BindingOutput.model.js";
import type { PlatformError } from "effect/PlatformError";

const baseline = "4a11200866e690235999e54f6a966bf2e594bcf8";
const scenarioPaths = [
  "apps/desktop/test/RendererI4BindingScenario.entry.ts",
  "apps/desktop/test/RendererI4BindingOutput.model.ts",
];

const runCommand = Effect.fnUntraced(function* (command: ChildProcess.Command) {
  const spawner = yield* ChildProcessSpawner;
  const handle = yield* spawner.spawn(command);
  const capture = (stream: typeof handle.stdout) =>
    stream.pipe(
      Stream.decodeText(),
      Stream.runFold(() => "", Str.concat)
    );
  const result = yield* Effect.all(
    {
      stdout: capture(handle.stdout),
      stderr: capture(handle.stderr),
      status: handle.exitCode,
    },
    { concurrency: "unbounded" }
  );
  if (result.status !== 0) {
    return yield* Effect.die(
      new Error(`Renderer fixture process exited ${result.status}\n${result.stderr}${result.stdout}`)
    );
  }
  return result;
}, Effect.scoped);

const pinnedNode = Effect.fnUntraced(function* (repository: string, home: string) {
  const fs = yield* FileSystem;
  const path = yield* Path;
  const pinned = yield* fs.readFileString(path.join(repository, ".node-version")).pipe(Effect.map(Str.trim));
  const installed = path.join(home, ".local/share/mise/installs/node", pinned, "bin/node");
  const defaultNode = (yield* fs.exists(installed)) ? installed : "node";
  const launcher = yield* Config.String("VIDBEE_I4_NODE").pipe(Config.withDefault(defaultNode));
  const { stdout: actual } = yield* runCommand(ChildProcess.make(launcher, ["-p", "process.versions.node"]));
  if (Str.trim(actual) !== pinned) {
    return yield* Effect.die(new Error(`Renderer parity needs Node ${pinned}, got ${actual}`));
  }
  const { stdout: executable } = yield* runCommand(ChildProcess.make(launcher, ["-p", "process.execPath"]));
  return Str.trim(executable);
});

const linkDependencies: (
  repository: string,
  directory: string,
  source: string,
  target: string
) => Effect.Effect<void, PlatformError, FileSystem | Path> = Effect.fnUntraced(function* (
  repository: string,
  directory: string,
  source: string,
  target: string
) {
  const fs = yield* FileSystem;
  const path = yield* Path;
  yield* fs.makeDirectory(target, { recursive: true });
  for (const item of yield* fs.readDirectoryEntries(source)) {
    if (Str.startsWith(".")(item.name)) continue;
    const installed = path.join(source, item.name);
    const destination = path.join(target, item.name);
    if (Str.startsWith("@")(item.name) && item.type === "Directory") {
      yield* linkDependencies(repository, directory, installed, destination);
    } else {
      const real = yield* fs.realPath(installed);
      const workspace = path.relative(repository, real);
      const localPackage =
        !Str.startsWith("..")(workspace) && !A.contains(Str.split(workspace, path.sep), "node_modules");
      yield* fs.symlink(localPackage ? path.join(directory, workspace) : real, destination);
    }
  }
});

const childEnvironment = (directory: string, path: Path) => ({
  NODE_ENV: "development",
  TZ: "UTC",
  LANG: "C.UTF-8",
  HOME: directory,
  XDG_CACHE_HOME: path.join(directory, "cache"),
  XDG_CONFIG_HOME: path.join(directory, "config"),
  TMPDIR: directory,
  PORTLESS_URL: "",
  VITEST: "",
  VITE_VIDBEE_HOME_URL: "",
  // Node warns when both switches are set, and the text includes the process id.
  // `undefined` removes an inherited name; an empty string still counts as set.
  NO_COLOR: undefined,
  FORCE_COLOR: undefined,
});

const buildSource = `
import { resolve } from "node:path";
import { build, loadConfigFromFile } from "vite";
const desktop = resolve("apps/desktop");
const loaded = await loadConfigFromFile(
  { command: "build", mode: "development" },
  resolve(desktop, "electron.vite.config.ts"),
  desktop
);
if (!loaded?.config.renderer) throw new Error("Renderer Vite configuration is missing");
const renderer = loaded.config.renderer;
await build({
  ...renderer,
  configFile: false,
  root: resolve(desktop, "src/renderer"),
  mode: "development",
  envDir: desktop,
  build: {
    ...renderer.build,
    outDir: resolve("dist"),
    minify: false,
    emptyOutDir: true,
    sourcemap: false,
    manifest: true,
    rollupOptions: {
      ...renderer.build.rollupOptions,
      input: resolve(desktop, "test/RendererI4BindingScenario.entry.ts"),
      external: [/^node:/, "happy-dom"],
      output: {
        entryFileNames: "scenario.mjs",
        chunkFileNames: "assets/[name]-[hash].mjs"
      }
    }
  }
});
`;

const Provenance = S.Struct({ side: LiteralKit(["base", "candidate"]), revision: S.String }).pipe(S.fromJsonString);

/**
 * Build a side-owned renderer tree and expose fresh runs of its emitted browser entry.
 *
 * **Example** (Build the frozen baseline)
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { makeRendererFixture } from "./renderer-i4-binding-parity.harness.js"
 * export const fixture = makeRendererFixture("base").pipe(
 *   Effect.flatMap(({ run }) => run("app")),
 *   Effect.scoped
 * )
 * ```
 * @category testing
 * @since 0.0.0
 */
export const makeRendererFixture = Effect.fnUntraced(function* (
  side: "base" | "candidate",
  options: { readonly overlay?: boolean; readonly revision?: string } = {}
) {
  const fs = yield* FileSystem;
  const path = yield* Path;
  const repository = yield* path.fromFileUrl(new URL("../../..", import.meta.url));
  const home = yield* Config.String("HOME").pipe(Config.withDefault(""));
  const keep = yield* Config.String("VIDBEE_I4_KEEP_FIXTURE").pipe(Config.withDefault("0"));
  const executable = yield* pinnedNode(repository, home);
  const parent = path.join(repository, ".cache/i4-binding");
  yield* fs.makeDirectory(parent, { recursive: true });
  const scratch = { directory: parent, prefix: `${side}-` };
  const directory = yield* keep === "1" ? fs.makeTempDirectory(scratch) : fs.makeTempDirectoryScoped(scratch);
  const stdout = (command: ChildProcess.Command) => runCommand(command).pipe(Effect.map(({ stdout }) => stdout));
  const git = (args: ReadonlyArray<string>) => stdout(ChildProcess.make("git", args, { cwd: repository }));
  const revision =
    options.revision ?? (side === "base" ? baseline : yield* git(["rev-parse", "HEAD"]).pipe(Effect.map(Str.trim)));
  const archive = path.join(directory, "source.tar");
  yield* git(["archive", "--format=tar", `--output=${archive}`, revision]);
  // Keep source, assets and configuration without enrolling archived tests
  // in Vitest discovery while a renderer fixture exists under .cache.
  yield* runCommand(
    ChildProcess.make("tar", [
      "--exclude=apps/desktop/test",
      "--exclude=*.spec.*",
      "--exclude=*.test.*",
      "-xf",
      archive,
      "-C",
      directory,
    ])
  );
  yield* fs.remove(archive);
  if (side === "candidate" && options.overlay !== false) {
    // The working-tree overlay must preserve the archive's discovery isolation.
    const diff = yield* git([
      "diff",
      "--name-only",
      "-z",
      "HEAD",
      "--",
      ".",
      ":(exclude,glob)apps/desktop/test/**",
      ":(exclude,glob)**/*.spec.*",
      ":(exclude,glob)**/*.test.*",
    ]);
    const changed = Str.split(diff, "\0");
    for (const name of changed) {
      if (name === "") continue;
      const source = path.join(repository, name);
      const target = path.join(directory, name);
      if (yield* fs.exists(source)) {
        yield* fs.makeDirectory(path.dirname(target), { recursive: true });
        yield* fs.copyFile(source, target);
      } else {
        yield* fs.remove(target, { force: true });
      }
    }
  }
  yield* fs.makeDirectory(path.join(directory, "apps/desktop/test"), { recursive: true });
  for (const name of scenarioPaths) {
    yield* fs.copyFile(path.join(repository, name), path.join(directory, name));
  }
  yield* linkDependencies(
    repository,
    directory,
    path.join(repository, "node_modules"),
    path.join(directory, "node_modules")
  );
  yield* fs.writeFileString(path.join(directory, "build.mjs"), buildSource);
  const env = childEnvironment(directory, path);
  const childOptions = { cwd: directory, env, extendEnv: true };
  const build = yield* runCommand(ChildProcess.make(executable, ["build.mjs"], childOptions));
  const receipts = path.join(parent, "receipts", path.basename(directory));
  yield* fs.makeDirectory(receipts, { recursive: true });
  const provenance = yield* S.encodeEffect(Provenance)({ side, revision });
  yield* fs.writeFileString(path.join(receipts, "provenance.json"), provenance);
  yield* fs.writeFileString(path.join(receipts, "build.log"), build.stdout + build.stderr);
  yield* fs.copyFile(path.join(directory, "dist/.vite/manifest.json"), path.join(receipts, "manifest.json"));
  let invocation = 0;
  return {
    run: Effect.fnUntraced(function* (scenario: string) {
      const output = path.join(directory, "output.json");
      yield* fs.remove(output, { force: true });
      yield* runCommand(
        ChildProcess.make(executable, [path.join(directory, "dist/scenario.mjs"), scenario, output], childOptions)
      );
      const text = yield* fs.readFileString(output);
      yield* fs.writeFileString(path.join(receipts, `${String(++invocation)}-${scenario}.json`), text);
      return yield* S.decodeEffect(ScenarioOutput)(text);
    }),
  };
});
