import { strict as assert } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { types } from "node:util";
import vm from "node:vm";
import * as HashSet from "effect/HashSet";
import * as Predicate from "effect/Predicate";
import * as esbuild from "esbuild";

/**
 * Closed comparison domain: all primitives (including -0, NaN, bigint and symbols),
 * plain/null-prototype objects, arrays, functions (structure only, not executable
 * equivalence), class instances and prototype records reached by getPrototypeOf.
 * Supported slots are Map, Set, Date, RegExp, ArrayBuffer, SharedArrayBuffer,
 * typed arrays, DataView and native Error, checked by node:util intrinsic brands.
 * Integrity states, descriptors, order, aliases and prototype chains are encoded.
 * Own constructor properties on values, custom tags and all other intrinsics reject
 * with Unsupported. Prototype records are traversed only as prototypes; a record
 * reached solely through a constructor property is deliberately unsupported.
 * util.types.isProxy rejects detectable (including revoked) proxies before traps.
 * Hosts without proxy introspection cannot detect a transparent proxy; this harness
 * requires Node/Bun's isProxy. Function closure/body equality is outside the domain.
 */
export const toPlain = (value: unknown): unknown => {
  const seen = new WeakMap<object, number>();
  const prototypes = new WeakSet<object>();
  let nextId = 0;
  const encode = (input: unknown, prototypeOnly = false): unknown => {
    if (input === null || (typeof input !== "object" && typeof input !== "function")) return input;
    if (types.isProxy(input)) throw new Error("Unsupported intrinsic in comparison: Proxy");
    for (let owner = Object.getPrototypeOf(input); owner !== null; owner = Object.getPrototypeOf(owner)) {
      if (types.isProxy(owner)) throw new Error("Unsupported intrinsic in comparison: Proxy prototype");
      prototypes.add(owner);
    }
    prototypeOnly = prototypeOnly || prototypes.has(input);
    const previous = seen.get(input);
    if (typeof previous === "number") return { reference: previous };
    seen.set(input, nextId++);
    const ownConstructor = Object.getOwnPropertyDescriptor(input, "constructor")?.value;
    if (types.isProxy(ownConstructor)) throw new Error("Unsupported intrinsic in comparison: Proxy constructor");
    const hasSlots =
      types.isMap(input) ||
      types.isSet(input) ||
      types.isDate(input) ||
      types.isRegExp(input) ||
      types.isArrayBuffer(input) ||
      types.isSharedArrayBuffer(input) ||
      ArrayBuffer.isView(input) ||
      types.isNativeError(input);
    const nativePrototype =
      prototypeOnly &&
      Predicate.isFunction(ownConstructor) &&
      Object.getOwnPropertyDescriptor(ownConstructor, "prototype")?.value === input &&
      Function.prototype.toString.call(ownConstructor).includes("[native code]");
    if (!nativePrototype && (!prototypeOnly || hasSlots) && Object.hasOwn(input, "constructor")) {
      throw new Error("Unsupported intrinsic in comparison: own constructor");
    }
    if (nativePrototype) {
      return { builtinPrototype: Object.getOwnPropertyDescriptor(ownConstructor, "name")?.value };
    }
    // Reject concealed internal slots deliberately; a custom tag cannot prove a brand.
    for (let owner = input; owner !== null; owner = Object.getPrototypeOf(owner)) {
      const ctor = Object.getOwnPropertyDescriptor(owner, "constructor")?.value;
      if (types.isProxy(ctor)) throw new Error("Unsupported intrinsic in comparison: Proxy constructor");
      const native =
        Predicate.isFunction(ctor) &&
        Object.getOwnPropertyDescriptor(ctor, "prototype")?.value === owner &&
        Function.prototype.toString.call(ctor).includes("[native code]");
      if (native) break;
      if (Object.hasOwn(owner, Symbol.toStringTag)) {
        throw new Error("Unsupported intrinsic in comparison: custom Symbol.toStringTag");
      }
    }
    const tag = Object.prototype.toString.call(input).slice(8, -1);
    const proto = Object.getPrototypeOf(input);
    const prototypeConstructor =
      proto === null ? undefined : Object.getOwnPropertyDescriptor(proto, "constructor")?.value;
    if (types.isProxy(prototypeConstructor)) throw new Error("Unsupported intrinsic in comparison: Proxy constructor");
    const prototypeName = Predicate.isFunction(prototypeConstructor)
      ? Object.getOwnPropertyDescriptor(prototypeConstructor, "name")?.value
      : "anonymous";
    const prototype =
      proto === null
        ? "null"
        : Array.isArray(input) && prototypeName === "Array"
          ? "array"
          : Object.getPrototypeOf(proto) === null && prototypeName === "Object"
            ? "plain"
            : `constructor:${prototypeName}`;
    if (!prototypeOnly && typeof input === "object" && !hasSlots && !Array.isArray(input)) {
      if (tag !== "Object") throw new Error(`Unsupported intrinsic in comparison: ${tag}`);
      for (let owner = proto; owner !== null; owner = Object.getPrototypeOf(owner)) {
        const ctor = Object.getOwnPropertyDescriptor(owner, "constructor")?.value;
        if (types.isProxy(ctor)) throw new Error("Unsupported intrinsic in comparison: Proxy constructor");
        if (
          Predicate.isFunction(ctor) &&
          Function.prototype.toString.call(ctor).includes("[native code]") &&
          Object.getOwnPropertyDescriptor(ctor, "name")?.value !== "Object"
        ) {
          throw new Error("Unsupported intrinsic in comparison: failed intrinsic brand");
        }
      }
    }
    const properties = Reflect.ownKeys(input).map((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(input, key);
      if (descriptor === undefined) throw new Error("own property disappeared during comparison");
      const attributes = { enumerable: descriptor.enumerable, configurable: descriptor.configurable };
      return [
        key,
        "value" in descriptor
          ? {
              ...attributes,
              kind: "data",
              writable: descriptor.writable,
              value: encode(descriptor.value, Predicate.isFunction(input) && key === "prototype"),
            }
          : { ...attributes, kind: "accessor", get: encode(descriptor.get), set: encode(descriptor.set) },
      ];
    });
    // Stop at each realm's builtin prototype; custom prototypes have observable descriptors.
    const constructor = proto === null ? undefined : Object.getOwnPropertyDescriptor(proto, "constructor")?.value;
    if (types.isProxy(constructor)) throw new Error("Unsupported intrinsic in comparison: Proxy constructor");
    const builtinPrototype =
      Predicate.isFunction(constructor) &&
      Object.getOwnPropertyDescriptor(constructor, "prototype")?.value === proto &&
      Function.prototype.toString.call(constructor).includes("[native code]");
    const prototypeProperties = proto !== null && !builtinPrototype ? encode(proto, true) : undefined;
    const common = {
      tag,
      prototype,
      prototypeProperties,
      properties,
      extensible: Object.isExtensible(input),
      sealed: Object.isSealed(input),
      frozen: Object.isFrozen(input),
    };
    // Function name/arity are already represented by their own descriptors.
    if (typeof input !== "object") return common;
    if (prototypeOnly && !hasSlots) return common;
    if (types.isMap(input))
      return {
        ...common,
        entries: Array.from(Map.prototype.entries.call(input), ([key, entry]) => [encode(key), encode(entry)]),
      };
    if (types.isSet(input))
      return { ...common, values: Array.from(Set.prototype.values.call(input), (entry) => encode(entry)) };
    if (types.isDate(input)) return { ...common, value: Date.prototype.getTime.call(input) };
    if (types.isRegExp(input))
      return {
        ...common,
        source: Object.getOwnPropertyDescriptor(RegExp.prototype, "source")?.get?.call(input),
        flags: ["hasIndices", "global", "ignoreCase", "multiline", "dotAll", "unicode", "unicodeSets", "sticky"].map(
          (key) => Object.getOwnPropertyDescriptor(RegExp.prototype, key)?.get?.call(input)
        ),
      };
    const bufferSlot = (buffer: ArrayBufferLike, key: string): unknown =>
      Object.getOwnPropertyDescriptor(
        types.isSharedArrayBuffer(buffer) ? SharedArrayBuffer.prototype : ArrayBuffer.prototype,
        key
      )?.get?.call(buffer);
    if (types.isArrayBuffer(input) || types.isSharedArrayBuffer(input))
      return {
        ...common,
        byteLength: bufferSlot(input, "byteLength"),
        resizable: bufferSlot(input, "resizable"),
        maxByteLength: bufferSlot(input, "maxByteLength"),
        growable: bufferSlot(input, "growable"),
        bytes: Array.from(new Uint8Array(input)),
      };
    if (ArrayBuffer.isView(input)) {
      const viewPrototype = types.isDataView(input) ? DataView.prototype : Object.getPrototypeOf(Uint8Array.prototype);
      const slot = (key: string) => Object.getOwnPropertyDescriptor(viewPrototype, key)?.get?.call(input);
      const buffer: ArrayBufferLike = slot("buffer");
      const byteOffset: number = slot("byteOffset");
      const byteLength: number = slot("byteLength");
      if (bufferSlot(buffer, "resizable") === true || bufferSlot(buffer, "growable") === true) {
        throw new Error("Unsupported intrinsic in comparison: view over a resizable backing buffer");
      }
      return {
        ...common,
        byteOffset,
        byteLength,
        buffer: encode(buffer),
        bytes: Array.from(new Uint8Array(buffer, byteOffset, byteLength)),
      };
    }
    // Errors expose name/message as ordinary properties, already encoded as descriptors
    // on the value and custom prototypes; there are no intrinsic getters for these fields.
    if (types.isNativeError(input)) return common;
    if (Array.isArray(input)) return common;
    if (tag === "Object") {
      for (let owner = proto; owner !== null; owner = Object.getPrototypeOf(owner)) {
        const ctor = Object.getOwnPropertyDescriptor(owner, "constructor")?.value;
        if (types.isProxy(ctor)) throw new Error("Unsupported intrinsic in comparison: Proxy constructor");
        if (
          Predicate.isFunction(ctor) &&
          Function.prototype.toString.call(ctor).includes("[native code]") &&
          Object.getOwnPropertyDescriptor(ctor, "name")?.value !== "Object"
        ) {
          throw new Error("Unsupported intrinsic in comparison: failed intrinsic brand");
        }
      }
      return common;
    }
    throw new Error(`Unsupported intrinsic in comparison: ${tag}`);
  };
  return encode(value);
};

/** Assert port and base sandbox values match structurally. */
export const same = (left: unknown, right: unknown): void => {
  assert.deepStrictEqual(toPlain(left), toPlain(right));
};

export const BASE = "f28d553c";
const root = process.cwd();
const req = createRequire(import.meta.url);

export const gitText = (relativePath: string): string =>
  execFileSync("git", ["show", `${BASE}:${relativePath}`], { cwd: root, encoding: "utf8" });

// The oracle commit is immutable. Index its trees and blobs once instead of
// starting a Git process for every extension probe during component bundling.
const basePaths = HashSet.fromIterable(
  execFileSync("git", ["ls-tree", "-r", "-t", "-z", "--name-only", BASE], { cwd: root, encoding: "utf8" }).split("\0")
);

const existsAtBase = (relativePath: string): boolean => HashSet.has(basePaths, relativePath);

const GIT_EXT = ["", ".ts", ".tsx", ".js", "/index.ts", "/index.tsx", "/index.js"] as const;

export const lookupGitPath = (fromRelDir: string, request: string): string | null => {
  const baseDir = path.join(root, fromRelDir);
  const raw = request.startsWith(".") ? path.normalize(path.join(baseDir, request)) : path.join(root, request);
  const relRoot = path.relative(root, raw).replace(/\\/g, "/");
  if (relRoot.startsWith("..")) {
    throw new Error(`base resolve escaped repo: ${request} from ${fromRelDir}`);
  }
  const relBase = relRoot.replace(/\.(js|jsx|mjs|cjs)$/, "");
  for (const ext of GIT_EXT) {
    const candidate = `${relBase}${ext}`;
    if (existsAtBase(candidate)) {
      return candidate;
    }
  }
  if (!request.startsWith(".")) {
    if (request.startsWith("@shared/")) {
      const alias = `apps/desktop/src/shared/${request.replace(/^@shared\//, "").replace(/\.js$/, "")}`;
      for (const ext of GIT_EXT) {
        const candidate = `${alias}${ext}`;
        if (existsAtBase(candidate)) {
          return candidate;
        }
      }
    }
    const alias = `apps/desktop/src/renderer/src/${request.replace(/^@renderer\//, "").replace(/\.js$/, "")}`;
    for (const ext of GIT_EXT) {
      const candidate = `${alias}${ext}`;
      if (existsAtBase(candidate)) {
        return candidate;
      }
    }
    const shared = `apps/desktop/src/${request.replace(/^@shared\//, "shared/").replace(/\.js$/, "")}`;
    for (const ext of GIT_EXT) {
      const candidate = `${shared}${ext}`;
      if (existsAtBase(candidate)) {
        return candidate;
      }
    }
    const compat = `apps/desktop/src/compatibility/${request.replace(/^@\/compatibility\//, "").replace(/^\.\.\/\.\.\/\.\.\/compatibility\//, "")}`;
    for (const ext of GIT_EXT) {
      const candidate = `${compat}${ext}`;
      if (existsAtBase(candidate)) {
        return candidate;
      }
    }
  }
  return null;
};

export const resolveGitPath = (fromRelDir: string, request: string): string => {
  const resolved = lookupGitPath(fromRelDir, request);
  if (resolved === null) {
    throw bundleError(`missing at ${BASE}: ${request} (from ${fromRelDir})`);
  }
  return resolved;
};

// Discover names and export maps in git, including packages not previously imported here.
const workspacePackages = execFileSync("git", ["ls-tree", "-r", "--name-only", BASE, "packages", "apps"], {
  cwd: root,
  encoding: "utf8",
})
  .split("\n")
  .flatMap((file) => {
    if (!/^[^/]+\/[^/]+\/package\.json$/.test(file)) return [];
    const manifest = JSON.parse(gitText(file));
    return typeof manifest.name === "string" ? [{ directory: path.dirname(file), manifest }] : [];
  });

export const lookupGitWorkspace = (request: string): string | null => {
  const pkg = workspacePackages.find(
    ({ manifest }) => request === manifest.name || request.startsWith(`${manifest.name}/`)
  );
  if (pkg === undefined) {
    if (request.startsWith("@vidbee/")) throw bundleError(`workspace package missing at ${BASE}: ${request}`);
    return null;
  }
  const subpath = request === pkg.manifest.name ? "." : `.${request.slice(pkg.manifest.name.length)}`;
  const exports = pkg.manifest.exports;
  const choose = (target: unknown): string | null => {
    if (typeof target === "string") return target;
    if (target === null || typeof target !== "object") return null;
    for (const condition of ["node", "import", "default"]) {
      const found = choose(Reflect.get(target, condition));
      if (found !== null) return found;
    }
    return null;
  };
  let target = typeof exports === "string" && subpath === "." ? exports : choose(exports?.[subpath]);
  if (target === null && exports && typeof exports === "object") {
    for (const key of Object.keys(exports)) {
      const [prefix, suffix] = key.split("*");
      if (suffix === undefined || !subpath.startsWith(prefix) || !subpath.endsWith(suffix)) continue;
      const pattern = choose(exports[key]);
      if (pattern !== null)
        target = pattern.replaceAll("*", subpath.slice(prefix.length, subpath.length - suffix.length));
    }
  }
  if (target === null || target === undefined) throw bundleError(`workspace export missing at ${BASE}: ${request}`);
  return resolveGitPath(pkg.directory, target);
};

export const gitWorkspacePlugin = (): esbuild.Plugin => ({
  name: "git-workspace-exports",
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      const resolved = lookupGitWorkspace(args.path);
      return resolved === null ? null : { path: resolved, namespace: "git" };
    });
  },
});

const existsOnDisk = (relativePath: string): boolean => existsSync(path.join(root, relativePath));

export const lookupCurrentPath = (fromRelDir: string, request: string): string | null => {
  const baseDir = path.join(root, fromRelDir);
  const raw = request.startsWith(".") ? path.normalize(path.join(baseDir, request)) : path.join(root, request);
  const relRoot = path.relative(root, raw).replace(/\\/g, "/");
  if (relRoot.startsWith("..")) {
    throw new Error(`current resolve escaped repo: ${request} from ${fromRelDir}`);
  }
  const relBase = relRoot.replace(/\.(js|jsx|mjs|cjs)$/, "");
  for (const ext of GIT_EXT) {
    const candidate = `${relBase}${ext}`;
    if (existsOnDisk(candidate)) {
      return candidate;
    }
  }
  if (!request.startsWith(".")) {
    if (request.startsWith("@shared/")) {
      const alias = `apps/desktop/src/shared/${request.replace(/^@shared\//, "").replace(/\.js$/, "")}`;
      for (const ext of GIT_EXT) {
        const candidate = `${alias}${ext}`;
        if (existsOnDisk(candidate)) {
          return candidate;
        }
      }
    }
    const alias = `apps/desktop/src/renderer/src/${request.replace(/^@renderer\//, "").replace(/\.js$/, "")}`;
    for (const ext of GIT_EXT) {
      const candidate = `${alias}${ext}`;
      if (existsOnDisk(candidate)) {
        return candidate;
      }
    }
    const shared = `apps/desktop/src/${request.replace(/^@shared\//, "shared/").replace(/\.js$/, "")}`;
    for (const ext of GIT_EXT) {
      const candidate = `${shared}${ext}`;
      if (existsOnDisk(candidate)) {
        return candidate;
      }
    }
    const compat = `apps/desktop/src/compatibility/${request.replace(/^@\/compatibility\//, "").replace(/^\.\.\/\.\.\/\.\.\/compatibility\//, "")}`;
    for (const ext of GIT_EXT) {
      const candidate = `${compat}${ext}`;
      if (existsOnDisk(candidate)) {
        return candidate;
      }
    }
  }
  return null;
};

export const resolveCurrentPath = (fromRelDir: string, request: string): string => {
  const resolved = lookupCurrentPath(fromRelDir, request);
  if (resolved === null) {
    throw bundleError(`missing on disk: ${request} (from ${fromRelDir})`);
  }
  return resolved;
};

const stubModules: Record<string, string> = {
  ipc: `const { createIpcProxy } = require("electron-ipc-decorator/client");
exports.ipcServices = createIpcProxy({
  invoke: (...args) => window.electron.ipcRenderer.invoke(...args),
  on: () => () => undefined,
  removeListener: () => undefined,
});`,
  "style-stub": "module.exports = {}",
  "react-i18next-stub": "exports.useTranslation = () => ({ t: (key) => key })",
  "videojs-video-stub": `const push = (label) => globalThis.__videoJsTrace?.push(label);
exports.Video = () => null;
exports.VideoPlayer = ({ children }) => children;
exports.VideoSkin = () => null;
exports.usePlayer = () => ({ player: { dispose: () => push("video:dispose"), on: () => push("video:on") } });
exports.useMedia = () => ({});
exports.Audio = () => null;
exports.AudioPlayer = ({ children }) => children;
exports.AudioSkin = () => null;
exports.I18nProvider = ({ children }) => children;`,
  "tanstack-router-stub":
    'exports.useNavigate = () => () => undefined; exports.useRouterState = (input) => { const state = { location: { pathname: "/" } }; if (input instanceof Function) return input(state); if (input && input.select instanceof Function) return input.select(state); return state; };',
};

const EXTERNALS = new Set([
  "jotai",
  "react",
  "react/jsx-runtime",
  "react-dom",
  "react-dom/client",
  "effect",
  "effect/Effect",
  "effect/Function",
  "effect/Array",
  "effect/Option",
  "effect/Schema",
  "effect/HashMap",
  "effect/HashSet",
  "electron-ipc-decorator/client",
]);

const bundleError = (text: string): Error => new Error(text);

export const bundleBase = async (entry: string): Promise<string> => {
  const loader = entry.endsWith(".tsx") ? "tsx" : "ts";
  const built = await esbuild
    .build({
      absWorkingDir: root,
      stdin: {
        contents: gitText(entry),
        resolveDir: path.join(root, path.dirname(entry)),
        sourcefile: entry,
        loader,
      },
      bundle: true,
      format: "cjs",
      platform: "node",
      write: false,
      logLevel: "silent",
      external: [...EXTERNALS],
      plugins: [
        gitWorkspacePlugin(),
        {
          name: "transcript-base",
          setup: (build) => {
            build.onResolve({ filter: /\.css$/ }, () => ({ path: "style-stub", namespace: "stub" }));
            build.onResolve({ filter: /^@videojs\/react/ }, () => ({
              path: "videojs-video-stub",
              namespace: "stub",
            }));
            build.onResolve({ filter: /^react-i18next$/ }, () => ({
              path: "react-i18next-stub",
              namespace: "stub",
            }));
            build.onResolve({ filter: /^react$/ }, () => ({ path: "react", external: true }));
            build.onResolve({ filter: /^react\// }, () => ({ path: "react", external: true }));
            build.onResolve({ filter: /^jotai$/ }, () => ({ path: "jotai", external: true }));
            build.onResolve({ filter: /^effect/ }, (args) => ({ path: args.path, external: true }));
            build.onResolve({ filter: /^electron-ipc-decorator\/client$/ }, () => ({
              path: "electron-ipc-decorator/client",
              external: true,
            }));
            build.onResolve({ filter: /.*/ }, (args) => {
              if (args.kind === "entry-point") {
                return null;
              }
              if (args.path in stubModules) {
                return { path: args.path, namespace: "stub" };
              }
              if (EXTERNALS.has(args.path)) {
                return { path: args.path, external: true };
              }
              if (args.path === "@renderer/lib/ipc" || args.path.endsWith("/lib/ipc")) {
                return { path: "ipc", namespace: "stub" };
              }
              if (!args.path.startsWith(".")) {
                if (args.path.startsWith("@renderer/")) {
                  const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, "/");
                  const rel = resolveGitPath(fromRel, args.path);
                  return { path: rel, namespace: "git" };
                }
                const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, "/");
                const relOptional = lookupGitPath(fromRel, args.path);
                if (relOptional !== null) {
                  return { path: relOptional, namespace: "git" };
                }
                return { path: args.path, external: true };
              }
              const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, "/");
              const rel = resolveGitPath(fromRel, args.path);
              return { path: rel, namespace: "git" };
            });
            build.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
              const contents = stubModules[args.path];
              if (contents === undefined) {
                throw bundleError(`unstubbed: ${args.path}`);
              }
              return { contents, loader: "js" };
            });
            build.onLoad({ filter: /.*/, namespace: "git" }, (args) => ({
              contents: gitText(args.path),
              loader: args.path.endsWith(".json") ? "json" : args.path.endsWith(".tsx") ? "tsx" : "ts",
              resolveDir: path.join(root, path.dirname(args.path)),
            }));
          },
        },
      ],
    })
    .then(
      (value) => value,
      (error: Error) => {
        throw bundleError(`bundle ${entry}: ${error.message}`);
      }
    );
  const output = built.outputFiles[0]?.text;
  if (output === undefined) {
    throw bundleError(`no bundle for ${entry}`);
  }
  return output;
};

const nodeRequire = (id: string): unknown => {
  if (id in stubModules) {
    return loadCjs(stubModules[id]);
  }
  if (id === "ipc") {
    return loadCjs(stubModules.ipc);
  }
  if (id === "localStorage") {
    return { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
  }
  return req(id);
};

export const loadCjs = (code: string, extra?: Record<string, unknown>): Record<string, unknown> => {
  const module = { exports: {} as Record<string, unknown> };
  const React = req("react");
  const ReactDOMClient = req("react-dom/client");
  const sandbox: Record<string, unknown> = {
    module,
    exports: module.exports,
    React,
    require: (id: string) => {
      if (id === "react") {
        return React;
      }
      if (id === "react-dom/client") {
        return ReactDOMClient;
      }
      return nodeRequire(id);
    },
    console,
    Math,
    Date,
    JSON,
    Number,
    parseFloat,
    parseInt,
    isFinite,
    isNaN,
    setTimeout,
    clearTimeout,
    localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
    window: {
      electron: {
        ipcRenderer: {
          invoke: async (channel, ...args) => {
            if (channel === "transcript.getPlaybackCues") return globalThis.__playbackCueFetcher?.(...args) ?? null;
            return globalThis.window?.electron.ipcRenderer.invoke(channel, ...args);
          },
          on: () => () => undefined,
          removeListener: () => undefined,
        },
      },
      setTimeout,
      clearTimeout,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    },
    globalThis: {},
    process,
    Buffer,
    ...extra,
  };
  (sandbox.globalThis as { window: unknown; React: unknown }).window = sandbox.window;
  sandbox.globalThis = sandbox;
  (sandbox as { React: unknown }).React = React;
  vm.runInNewContext(code, sandbox, { filename: "transcript-base.cjs" });
  return module.exports;
};

export const loadBaseEntry = async (entry: string): Promise<Record<string, unknown>> =>
  loadCjs(await bundleBase(entry));

export const loadBaseVideoJsReaders = async (): Promise<Record<string, (...args: unknown[]) => unknown>> => {
  const source = gitText("apps/desktop/src/renderer/src/components/transcript/TranscriptVideoJsPlayer.tsx");
  const pick = (name: string): string => {
    const match = source.match(new RegExp(`const ${name} =[\\s\\S]*?\\n}`));
    if (match === null) {
      throw bundleError(`base reader missing: ${name}`);
    }
    return match[0].replace(`const ${name}`, `export const ${name}`);
  };
  const wrapped = `${pick("readPlayerClock")}\n${pick("readPlayerError")}\n${pick("readMediaElementError")}`;
  const compiled = (await esbuild.transform(wrapped, { format: "cjs", loader: "ts", target: "es2022" })).code;
  return loadCjs(compiled) as Record<string, (...args: unknown[]) => unknown>;
};

const fakeVideoJsStubCjs = `
const React = require("react");
const push = (label) => globalThis.__videoJsTrace?.push(label);
exports.VideoPlayer = exports.AudioPlayer = ({ children }) => children;
exports.VideoSkin = exports.AudioSkin = ({ children }) => React.createElement("div", {}, children);
exports.Video = exports.Audio = ({ children }) => React.createElement("div", {}, children);
exports.usePlayer = (selector) => {
  const state = globalThis.__activePlayerState ?? { currentTime: 0, duration: 0, error: null };
  return selector ? selector(state) : state;
};
exports.useMedia = () => globalThis.__activeMedia ?? {};
exports.I18nProvider = ({ children }) => children;
`;

const componentStubs: Record<string, string> = {
  ipc: stubModules.ipc,
  "style-stub": "module.exports = {}",
  "react-i18next-stub": "exports.useTranslation = () => ({ t: (key) => key })",
  "videojs-react-stub": fakeVideoJsStubCjs,
  "videojs-audio-stub": fakeVideoJsStubCjs,
  "videojs-video-stub": fakeVideoJsStubCjs,
  "tanstack-router-stub": stubModules["tanstack-router-stub"],
};

const legacyComponentPlugins = (): esbuild.Plugin[] => [
  gitWorkspacePlugin(),
  {
    name: "legacy-component",
    setup: (build) => {
      build.onResolve({ filter: /\.css$/ }, () => ({ path: "style-stub", namespace: "stub" }));
      build.onResolve({ filter: /^react-i18next$/ }, () => ({
        path: "react-i18next-stub",
        namespace: "stub",
      }));
      build.onResolve({ filter: /^@videojs\/react/ }, (args) => {
        const leaf = args.path.includes("/audio") ? "videojs-audio-stub" : "videojs-video-stub";
        return { path: leaf, namespace: "stub" };
      });
      build.onResolve({ filter: /^@videojs\/react\/audio/ }, () => ({
        path: "videojs-audio-stub",
        namespace: "stub",
      }));
      build.onResolve({ filter: /^react/ }, (args) => ({ path: args.path, external: true }));
      build.onResolve({ filter: /^jotai/ }, (args) => ({ path: args.path, external: true }));
      build.onResolve({ filter: /^@vidbee\/ui\// }, (args) => {
        const rel = "packages/ui/src/" + args.path.slice("@vidbee/ui/".length);
        return { path: resolveGitPath("", rel), namespace: "git" };
      });
      build.onResolve({ filter: /^@tanstack\/react-router$/ }, () => ({
        path: "tanstack-router-stub",
        namespace: "stub",
      }));
      build.onResolve({ filter: /^@tanstack\// }, (args) => ({ path: args.path, external: true }));
      build.onResolve({ filter: /^effect/ }, (args) => ({ path: args.path, external: true }));
      build.onResolve({ filter: /^@renderer\/lib\/ipc$/ }, () => ({ path: "ipc", namespace: "stub" }));
      build.onResolve({ filter: /^@renderer\// }, (args) => {
        const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, "/");
        const rel = resolveGitPath(fromRel, args.path);
        return { path: rel, namespace: "git" };
      });
      build.onResolve({ filter: /^@shared\// }, (args) => {
        const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, "/");
        const rel = resolveGitPath(fromRel, args.path);
        return { path: rel, namespace: "git" };
      });
      build.onResolve({ filter: /^\./ }, (args) => {
        const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, "/");
        const rel = resolveGitPath(fromRel, args.path);
        return { path: rel, namespace: "git" };
      });
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.path in componentStubs) {
          return { path: args.path, namespace: "stub" };
        }
        if (args.kind === "entry-point") {
          return null;
        }
        if (args.path.startsWith(".") || args.path.startsWith("@renderer/")) {
          return null;
        }
        return { path: args.path, external: true };
      });
      build.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
        const contents = componentStubs[args.path];
        if (contents === undefined) {
          throw bundleError(`unstubbed component stub: ${args.path}`);
        }
        return { contents, loader: "js" };
      });
      build.onLoad({ filter: /.*/, namespace: "git" }, (args) => ({
        contents: gitText(args.path),
        loader: args.path.endsWith(".json") ? "json" : args.path.endsWith(".tsx") ? "tsx" : "ts",
        resolveDir: path.join(root, path.dirname(args.path)),
      }));
    },
  },
];

const portComponentPlugins = (): esbuild.Plugin[] => [
  {
    name: "port-component",
    setup: (build) => {
      build.onResolve({ filter: /\.css$/ }, () => ({ path: "style-stub", namespace: "stub" }));
      build.onResolve({ filter: /^react-i18next$/ }, () => ({
        path: "react-i18next-stub",
        namespace: "stub",
      }));
      build.onResolve({ filter: /^@videojs\/react/ }, (args) => {
        const leaf = args.path.includes("/audio") ? "videojs-audio-stub" : "videojs-video-stub";
        return { path: leaf, namespace: "stub" };
      });
      build.onResolve({ filter: /^@videojs\/react\/audio/ }, () => ({
        path: "videojs-audio-stub",
        namespace: "stub",
      }));
      build.onResolve({ filter: /^react/ }, (args) => ({ path: args.path, external: true }));
      build.onResolve({ filter: /^jotai/ }, (args) => ({ path: args.path, external: true }));
      build.onResolve({ filter: /^@vidbee\/ui\// }, (args) => {
        const rel = "packages/ui/src/" + args.path.slice("@vidbee/ui/".length);
        return { path: resolveCurrentPath("", rel), namespace: "port" };
      });
      build.onResolve({ filter: /^@tanstack\/react-router$/ }, () => ({
        path: "tanstack-router-stub",
        namespace: "stub",
      }));
      build.onResolve({ filter: /^@tanstack\// }, (args) => ({ path: args.path, external: true }));
      build.onResolve({ filter: /^effect/ }, (args) => ({ path: args.path, external: true }));
      build.onResolve({ filter: /^@renderer\/lib\/ipc$/ }, () => ({ path: "ipc", namespace: "stub" }));
      build.onResolve({ filter: /^@renderer\// }, (args) => {
        const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, "/");
        const rel = resolveCurrentPath(fromRel, args.path);
        return { path: rel, namespace: "port" };
      });
      build.onResolve({ filter: /^@shared\// }, (args) => {
        const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, "/");
        const rel = resolveCurrentPath(fromRel, args.path);
        return { path: rel, namespace: "port" };
      });
      build.onResolve({ filter: /^\./ }, (args) => {
        const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, "/");
        const rel = resolveCurrentPath(fromRel, args.path);
        return { path: rel, namespace: "port" };
      });
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.path in componentStubs) {
          return { path: args.path, namespace: "stub" };
        }
        if (args.kind === "entry-point") {
          return null;
        }
        if (args.path.startsWith(".") || args.path.startsWith("@renderer/")) {
          return null;
        }
        return { path: args.path, external: true };
      });
      build.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
        const contents = componentStubs[args.path];
        if (contents === undefined) {
          throw bundleError(`unstubbed component stub: ${args.path}`);
        }
        return { contents, loader: "js" };
      });
      build.onLoad({ filter: /.*/, namespace: "port" }, (args) => ({
        contents: readFileSync(path.join(root, args.path), "utf8"),
        loader: args.path.endsWith(".json") ? "json" : args.path.endsWith(".tsx") ? "tsx" : "ts",
        resolveDir: path.join(root, path.dirname(args.path)),
      }));
    },
  },
];

export const bundlePortComponent = async (entry: string, extra = ""): Promise<string> => {
  const entryPath = path.join(root, entry);
  const built = await esbuild
    .build({
      absWorkingDir: root,
      stdin: {
        contents: readFileSync(entryPath, "utf8") + extra,
        resolveDir: path.dirname(entryPath),
        sourcefile: entry,
        loader: entry.endsWith(".tsx") ? "tsx" : "ts",
      },
      bundle: true,
      format: "cjs",
      platform: "node",
      write: false,
      logLevel: "silent",
      external: [...EXTERNALS, "react", "react-dom", "react-dom/client", "react/jsx-runtime"],
      plugins: [
        ...portComponentPlugins(),
        {
          name: "port-ipc",
          setup: (build) => {
            build.onResolve({ filter: /^@renderer\/lib\/ipc/ }, () => ({
              path: "ipc",
              namespace: "stub",
            }));
            build.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
              if (args.path === "ipc") {
                return { contents: stubModules.ipc, loader: "js" };
              }
              return null;
            });
          },
        },
      ],
    })
    .then(
      (value) => value,
      (error: Error) => {
        throw bundleError(`port component ${entry}: ${error.message}`);
      }
    );
  const output = built.outputFiles[0]?.text;
  if (output === undefined) {
    throw bundleError(`no port component bundle for ${entry}`);
  }
  return output;
};

export const bundleLegacyComponent = async (entry: string, extra = ""): Promise<string> => {
  const built = await esbuild
    .build({
      absWorkingDir: root,
      stdin: {
        contents: gitText(entry) + extra,
        resolveDir: path.join(root, path.dirname(entry)),
        sourcefile: entry,
        loader: entry.endsWith(".tsx") ? "tsx" : "ts",
      },
      bundle: true,
      format: "cjs",
      platform: "node",
      write: false,
      logLevel: "silent",
      external: [...EXTERNALS, "react", "react-dom", "react-dom/client", "react/jsx-runtime"],
      plugins: legacyComponentPlugins(),
    })
    .then(
      (value) => value,
      (error: Error) => {
        throw bundleError(`legacy component ${entry}: ${error.message}`);
      }
    );
  const output = built.outputFiles[0]?.text;
  if (output === undefined) {
    throw bundleError(`no legacy component bundle for ${entry}`);
  }
  return output;
};

// This entry probe observes import-time binding side effects only. App, ShareCapturePage,
// the hash predicate and hook bodies are substitutes; it makes no render/routing parity claim.
const shareMainStubModules: Record<string, string> = {
  "style-stub": "module.exports = {}",
  "desktop-document-stub": `
    exports.getDesktopDocument = () => ({
      runtime: {},
      close: async () => undefined,
    });
  `,
  "desktop-atom-stub": `
    const React = require("react");
    exports.DesktopAtomProvider = ({ children }) => children;
  `,
  "share-page-stub": `
    const React = require("react");
    exports.ShareCapturePage = () => React.createElement("div", { className: "share-capture-root" });
  `,
  "app-stub": `
    const React = require("react");
    exports.default = () => React.createElement("div", { className: "app-root" });
  `,
  "i18n-stub": `
    exports.default = { t: (key) => key };
  `,
  "logger-stub": `
    exports.logger = { warn() {}, error() {} };
  `,
  "foundation-stub": `
    exports.foundationClients = { app: { getVersion: async () => "0" } };
  `,
  "vite-preamble-stub": "module.exports = {}",
  "video-window-stub": "exports.isVideoWindowHash = () => false;",
  "share-card-stub": `
    exports.isShareCaptureHash = (hash) => typeof hash === "string" && hash.includes("share-capture");
  `,
  "media-bind-trace": `
    exports.bindTranscriptMediaPlayerClientsFromIpc = () => globalThis.__bindTrace.push("media");
    exports.bindTranscriptMediaPlayerClients = () => globalThis.__bindTrace.push("media");
    exports.useTranscriptMediaPlayer = () => ({ error: null, playablePath: null, retry: () => undefined });
    exports.releaseTranscriptMediaPlayerClients = () => undefined;
  `,
  "media-hook-trace": `
    exports.useTranscriptMediaPlayer = () => ({ error: null, playablePath: null, retry: () => undefined });
    exports.bindTranscriptMediaPlayerClients = () => globalThis.__bindTrace.push("media");
    exports.releaseTranscriptMediaPlayerClients = () => undefined;
  `,
  "position-bind-trace": `
    exports.bindTranscriptPlaybackPositionClients = () => globalThis.__bindTrace.push("position");
    exports.useTranscriptPlaybackPosition = () => ({ persistTime: () => undefined, getStartAt: () => 0, restartPlayback: () => undefined, startAt: 0 });
  `,
  "position-hook-trace": `
    exports.useTranscriptPlaybackPosition = () => ({ persistTime: () => undefined, getStartAt: () => 0, restartPlayback: () => undefined, startAt: 0 });
    exports.bindTranscriptPlaybackPositionClients = () => globalThis.__bindTrace.push("position");
  `,
  "cue-bind-trace": `
    exports.bindPlaybackCueSyncClients = () => globalThis.__bindTrace.push("cue");
    exports.useTranscriptPlaybackCues = () => [];
  `,
  "cue-hook-trace": `
    exports.useTranscriptPlaybackCues = () => [];
    exports.bindPlaybackCueSyncClients = () => globalThis.__bindTrace.push("cue");
  `,
};

const shareMainPlugins = (era: "legacy" | "port"): esbuild.Plugin => ({
  name: `share-main-${era}`,
  setup: (build) => {
    build.onResolve({ filter: /\.css$/ }, () => ({ path: "style-stub", namespace: "stub" }));
    build.onResolve({ filter: /transcript-media-player-clients$/ }, () => ({
      path: "media-bind-trace",
      namespace: "stub",
    }));
    build.onResolve({ filter: /use-transcript-media-player$/ }, () => ({
      path: era === "legacy" ? "media-hook-trace" : "media-bind-trace",
      namespace: "stub",
    }));
    build.onResolve({ filter: /transcript-playback-position\.clients$/ }, () => ({
      path: "position-bind-trace",
      namespace: "stub",
    }));
    build.onResolve({ filter: /use-transcript-playback-position$/ }, () => ({
      path: era === "legacy" ? "position-hook-trace" : "position-bind-trace",
      namespace: "stub",
    }));
    build.onResolve({ filter: /transcript-playback-cues\.clients$/ }, () => ({
      path: "cue-bind-trace",
      namespace: "stub",
    }));
    build.onResolve({ filter: /transcript-playback-cues$/ }, (args) => {
      if (args.importer.includes("clients")) {
        return null;
      }
      return { path: era === "legacy" ? "cue-hook-trace" : "cue-bind-trace", namespace: "stub" };
    });
    build.onResolve({ filter: /^\.\/legacy\/document$/ }, () => ({
      path: "desktop-document-stub",
      namespace: "stub",
    }));
    build.onResolve({ filter: /^\.\/runtime\/DesktopAtomProvider$/ }, () => ({
      path: "desktop-atom-stub",
      namespace: "stub",
    }));
    build.onResolve({ filter: /^\.\/pages\/ShareCapture$/ }, () => ({
      path: "share-page-stub",
      namespace: "stub",
    }));
    build.onResolve({ filter: /^\.\/App$/ }, () => ({ path: "app-stub", namespace: "stub" }));
    build.onResolve({ filter: /^\.\/i18n$/ }, () => ({ path: "i18n-stub", namespace: "stub" }));
    build.onResolve({ filter: /^(?:\.|@renderer)\/lib\/logger$/ }, () => ({ path: "logger-stub", namespace: "stub" }));
    build.onResolve({ filter: /^\.\/components\/error\/report-renderer-error$/ }, (args) => ({
      path: path.join(args.resolveDir, `${args.path}.ts`),
    }));
    build.onResolve({ filter: /^\.\/lib\/foundation$/ }, () => ({ path: "foundation-stub", namespace: "stub" }));
    build.onResolve({ filter: /@vitejs\/plugin-react\/preamble/ }, () => ({
      path: "vite-preamble-stub",
      namespace: "stub",
    }));
    build.onResolve({ filter: /types\/share-card/ }, () => ({
      path: "share-card-stub",
      namespace: "stub",
    }));
    build.onResolve({ filter: /shared\/VideoWindow\.model$/ }, () => ({
      path: "video-window-stub",
      namespace: "stub",
    }));
    build.onResolve({ filter: /^@renderer\// }, (args) => {
      if (era !== "legacy") {
        return null;
      }
      const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, "/");
      const rel = resolveGitPath(fromRel, args.path);
      return { path: rel, namespace: "git" };
    });
    build.onResolve({ filter: /^\.\// }, (args) => {
      if (era !== "legacy") {
        return null;
      }
      const fromRel = path.relative(root, args.resolveDir).replace(/\\/g, "/");
      const rel = resolveGitPath(fromRel, args.path);
      return { path: rel, namespace: "git" };
    });
    build.onResolve({ filter: /.*/ }, (args) => {
      if (Object.hasOwn(shareMainStubModules, args.path)) {
        return { path: args.path, namespace: "stub" };
      }
      if (args.kind === "entry-point") {
        return null;
      }
      if (era === "legacy" && (args.path.startsWith(".") || args.path.startsWith("@renderer/"))) {
        return null;
      }
      return { path: args.path, external: true };
    });
    build.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
      const contents = shareMainStubModules[args.path];
      if (contents === undefined) {
        throw bundleError(`share main unstubbed: ${args.path}`);
      }
      return { contents, loader: "js" };
    });
    build.onLoad({ filter: /.*/, namespace: "git" }, (args) => ({
      contents: gitText(args.path),
      loader: args.path.endsWith(".json") ? "json" : args.path.endsWith(".tsx") ? "tsx" : "ts",
      resolveDir: path.join(root, path.dirname(args.path)),
    }));
  },
});

export const evaluateShareCaptureMainEntry = async (era: "legacy" | "port", bindTrace: string[]): Promise<void> => {
  const entry = "apps/desktop/src/renderer/src/main.tsx";
  const buildInput =
    era === "legacy"
      ? {
          stdin: {
            contents: gitText(entry),
            resolveDir: path.join(root, path.dirname(entry)),
            sourcefile: entry,
            loader: "tsx" as const,
          },
        }
      : { entryPoints: [path.join(root, entry)] };
  const built = await esbuild
    .build({
      absWorkingDir: root,
      ...buildInput,
      bundle: true,
      format: "cjs",
      platform: "node",
      write: false,
      logLevel: "silent",
      external: ["react", "react-dom", "react-dom/client", "react/jsx-runtime"],
      define: {
        "import.meta.env.DEV": "false",
        "import.meta.hot": "undefined",
      },
      plugins: era === "legacy" ? [gitWorkspacePlugin(), shareMainPlugins(era)] : [shareMainPlugins(era)],
    })
    .then(
      (value) => value,
      (error: Error) => {
        throw bundleError(`share main: ${error.message}`);
      }
    );
  const output = built.outputFiles[0]?.text;
  if (output === undefined) {
    throw bundleError("share main bundle missing");
  }
  const shareLocation = { hash: "#/share-capture", href: "https://app.local/#/share-capture" };
  const reactDomClient = req("react-dom/client");
  const fakeRoot = {
    render: () => undefined,
    unmount: () => undefined,
  };
  const originalCreateRoot = reactDomClient.createRoot;
  reactDomClient.createRoot = () => fakeRoot;
  try {
    loadCjs(output, {
      __bindTrace: bindTrace,
      location: shareLocation,
      window: {
        location: shareLocation,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        electron: {
          ipcRenderer: {
            invoke: async () => undefined,
            on: () => () => undefined,
            removeListener: () => undefined,
          },
        },
        api: { on: () => () => undefined, removeListener: () => undefined, send: () => undefined },
      },
      document: {
        getElementById: () => ({ id: "root", nodeType: 1 }),
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
      navigator: { userAgent: "vitest", platform: "linux" },
    });
  } finally {
    reactDomClient.createRoot = originalCreateRoot;
  }
};

export type MediaIpcCall = { args: readonly unknown[]; channel: string };

export type MediaIpcTrace = MediaIpcCall[];

const defaultMediaAttachResult = async (): Promise<{ playablePath: string | null; reason: string | null }> => ({
  playablePath: "/prep.mp4",
  reason: null,
});

const resolveAttachFilePath = (args: readonly unknown[]): string => {
  if (args.length === 0 || args[0] === null || typeof args[0] !== "object" || !("filePath" in args[0])) {
    return "";
  }
  const filePath = (args[0] as { filePath: unknown }).filePath;
  return typeof filePath === "string" ? filePath : "";
};

/** Record renderer IPC invokes the way StrictMode media shell tests expect. */
export const createTestIpcRenderer = (trace: MediaIpcTrace) => ({
  invoke: async (channel: string, ...args: unknown[]) => {
    trace.push({ channel, args });
    if (channel === "player.attach") {
      const handler = globalThis.__mediaAttachHandler ?? defaultMediaAttachResult;
      const attached = await handler(resolveAttachFilePath(args));
      return { playablePath: attached.playablePath, reason: attached.reason };
    }
    return undefined;
  },
  on: () => ({}),
  removeListener: () => undefined,
});

export const installWindowMediaIpc = (trace: MediaIpcTrace): void => {
  const ipcRenderer = createTestIpcRenderer(trace);
  Object.assign(window, {
    electron: { ipcRenderer },
    api: {
      on: () => () => undefined,
      removeListener: () => undefined,
      send: () => undefined,
      getPathForFile: () => null,
    },
  });
};

/** Bundle the actual base hook and classifier with the common invoke boundary. */
export const bundleLegacyMediaHook = async (): Promise<string> =>
  bundleLegacyComponent("apps/desktop/src/renderer/src/hooks/use-transcript-media-player.ts");

export const assertIpcTracesEqual = (port: MediaIpcTrace, legacy: MediaIpcTrace): void => same(port, legacy);

export const assertLegacyAttachThenDetach = (legacy: MediaIpcTrace): void => {
  assert.ok(legacy.length > 0, "legacy ipc trace should be non-empty");
  const attachIndex = legacy.findIndex((entry) => entry.channel === "player.attach");
  assert.ok(attachIndex >= 0, "legacy ipc trace should include player.attach");
  const detachIndex = legacy.findIndex((entry, index) => entry.channel === "player.detach" && index > attachIndex);
  assert.ok(detachIndex >= 0, "legacy ipc trace should include player.detach after attach");
};

type MediaTimelineEntry =
  | { call: MediaIpcCall; kind: "ipc" }
  | { frame: { error: string | null; playablePath: string | null }; kind: "render" };

export const assertMediaTimelinesEqual = (port: MediaTimelineEntry[], legacy: MediaTimelineEntry[]): void =>
  same(port, legacy);

declare global {
  // Test-only attach behaviour shared by legacy and port eras.
  var __mediaAttachHandler:
    | ((filePath: string) => Promise<{ playablePath: string | null; reason: string | null }>)
    | undefined;
  var __legacyMediaIpcTrace: MediaIpcTrace | undefined;
}
