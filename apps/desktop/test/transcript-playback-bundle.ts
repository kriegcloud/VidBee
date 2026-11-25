import { strict as assert } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";
import * as esbuild from "esbuild";

/** Structural copy for cross-sandbox comparisons (no JSON round-trip). */
export const toPlain = (value: unknown): unknown => {
  if (
    typeof value === "number" ||
    typeof value === "bigint" ||
    typeof value === "boolean" ||
    typeof value === "string"
  ) {
    return value;
  }
  if (typeof value === "symbol") {
    return value;
  }
  if (value === undefined || value === null) {
    return value;
  }
  if (value instanceof Date) {
    return { __type: "Date", value: value.toISOString() };
  }
  if (value instanceof Map) {
    return {
      __type: "Map",
      entries: [...value.entries()].map(([key, entry]) => [toPlain(key), toPlain(entry)]),
    };
  }
  if (value instanceof Set) {
    return { __type: "Set", values: [...value].map((entry) => toPlain(entry)) };
  }
  if (Array.isArray(value) || (typeof value === "object" && value !== null && "length" in value)) {
    return Array.from(value as ArrayLike<unknown>).map((entry) => toPlain(entry));
  }
  const out: Record<string, unknown> = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") {
      continue;
    }
    const entry = (value as Record<string, unknown>)[key];
    if (Object.prototype.toString.call(entry) === "[object Function]") {
      continue;
    }
    out[key] = toPlain(entry);
  }
  return out;
};

const flattenComparable = (value: unknown): unknown => {
  if (value instanceof Set) {
    return [...value].map((entry) => flattenComparable(entry));
  }
  if (value instanceof Map) {
    return [...value.entries()].map(([key, entry]) => [flattenComparable(key), flattenComparable(entry)]);
  }
  return value;
};

/** Assert port and base sandbox values match structurally. */
export const same = (left: unknown, right: unknown): void => {
  assert.deepStrictEqual(toPlain(flattenComparable(left)), toPlain(flattenComparable(right)));
};

export const BASE = "f28d553c";
const root = process.cwd();
const req = createRequire(import.meta.url);

export const gitText = (relativePath: string): string =>
  execFileSync("git", ["show", `${BASE}:${relativePath}`], { cwd: root, encoding: "utf8" });

const existsAtBase = (relativePath: string): boolean =>
  spawnSync("git", ["cat-file", "-e", `${BASE}:${relativePath}`], { cwd: root }).status === 0;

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
const playbackCues = async (downloadTaskId) => {
  const handler = globalThis.__playbackCueFetcher;
  if (handler instanceof Function) {
    return handler(downloadTaskId);
  }
  return null;
};
exports.ipcServices = createIpcProxy({
  invoke: async () => undefined,
  on: () => () => undefined,
  removeListener: () => undefined,
  transcript: {
    getPlaybackCues: playbackCues,
    getStatusMap: async () => globalThis.__transcriptStatusMap ?? {},
  },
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
exports.AudioSkin = () => null;`,
  "tanstack-router-stub":
    'exports.useNavigate = () => () => undefined; exports.useRouterState = (input) => { const state = { location: { pathname: "/" } }; if (input instanceof Function) return input(state); if (input && input.select instanceof Function) return input.select(state); return state; };',
};

stubModules["vidbee-ui-stub"] = `
  const React = require("react");
  exports.Button = ({ children, ...props }) => React.createElement("button", props, children);
  exports.buttonVariants = () => "";
`;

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
              loader: args.path.endsWith(".tsx") ? "tsx" : "ts",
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
          invoke: async () => undefined,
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
const push = (label) => globalThis.__videoJsTrace?.push(label);
const makeShell = (kind) => {
  const VideoPlayer = ({ children }) => children;
  const usePlayer = () => ({ player: { dispose: () => push(kind + ":dispose"), on: () => push(kind + ":on") } });
  return { VideoPlayer, usePlayer, Video: () => null, VideoSkin: () => null, useMedia: () => ({}) };
};
exports.Audio = () => null;
exports.AudioPlayer = makeShell("audio").VideoPlayer;
exports.AudioSkin = () => null;
exports.usePlayer = () => ({ player: { dispose: () => push("audio:dispose"), on: () => push("audio:on") } });
exports.Video = () => null;
exports.VideoPlayer = makeShell("video").VideoPlayer;
exports.VideoSkin = () => null;
exports.usePlayer = makeShell("video").usePlayer;
exports.useMedia = () => ({});
`;

const componentStubs: Record<string, string> = {
  "style-stub": "module.exports = {}",
  "react-i18next-stub": "exports.useTranslation = () => ({ t: (key) => key })",
  "videojs-react-stub": fakeVideoJsStubCjs,
  "videojs-audio-stub": fakeVideoJsStubCjs,
  "videojs-video-stub": fakeVideoJsStubCjs,
  "vidbee-ui-stub": stubModules["vidbee-ui-stub"],
  "tanstack-router-stub": stubModules["tanstack-router-stub"],
};

const legacyComponentPlugins = (): esbuild.Plugin[] => [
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
      build.onResolve({ filter: /^@vidbee\/ui/ }, () => ({
        path: "vidbee-ui-stub",
        namespace: "stub",
      }));
      build.onResolve({ filter: /^@tanstack\/react-router$/ }, () => ({
        path: "tanstack-router-stub",
        namespace: "stub",
      }));
      build.onResolve({ filter: /^@tanstack\// }, (args) => ({ path: args.path, external: true }));
      build.onResolve({ filter: /^effect/ }, (args) => ({ path: args.path, external: true }));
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
        loader: args.path.endsWith(".tsx") ? "tsx" : "ts",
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
      build.onResolve({ filter: /^@vidbee\/ui/ }, () => ({
        path: "vidbee-ui-stub",
        namespace: "stub",
      }));
      build.onResolve({ filter: /^@tanstack\/react-router$/ }, () => ({
        path: "tanstack-router-stub",
        namespace: "stub",
      }));
      build.onResolve({ filter: /^@tanstack\// }, (args) => ({ path: args.path, external: true }));
      build.onResolve({ filter: /^effect/ }, (args) => ({ path: args.path, external: true }));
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
        loader: args.path.endsWith(".tsx") ? "tsx" : "ts",
        resolveDir: path.join(root, path.dirname(args.path)),
      }));
    },
  },
];

export const bundlePortComponent = async (entry: string): Promise<string> => {
  const entryPath = path.join(root, entry);
  const built = await esbuild
    .build({
      absWorkingDir: root,
      entryPoints: [entryPath],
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

export const bundleLegacyComponent = async (entry: string): Promise<string> => {
  const built = await esbuild
    .build({
      absWorkingDir: root,
      stdin: {
        contents: gitText(entry),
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
    build.onResolve({ filter: /^\.\/lib\/logger$/ }, () => ({ path: "logger-stub", namespace: "stub" }));
    build.onResolve({ filter: /^\.\/lib\/foundation$/ }, () => ({ path: "foundation-stub", namespace: "stub" }));
    build.onResolve({ filter: /@vitejs\/plugin-react\/preamble/ }, () => ({
      path: "vite-preamble-stub",
      namespace: "stub",
    }));
    build.onResolve({ filter: /types\/share-card/ }, () => ({
      path: "share-card-stub",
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
      loader: args.path.endsWith(".tsx") ? "tsx" : "ts",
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
      plugins: [shareMainPlugins(era)],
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

/** Bundle the base media hook with a legacy ipc stub that records attach path as a string. */
export const bundleLegacyMediaHook = async (): Promise<string> => {
  const built = await esbuild.build({
    absWorkingDir: root,
    stdin: {
      contents: gitText("apps/desktop/src/renderer/src/hooks/use-transcript-media-player.ts"),
      resolveDir: path.join(root, "apps/desktop/src/renderer/src/hooks"),
      sourcefile: "use-transcript-media-player.ts",
      loader: "ts",
    },
    bundle: true,
    format: "esm",
    platform: "neutral",
    write: false,
    logLevel: "silent",
    external: ["react", "react-dom"],
    plugins: [
      {
        name: "legacy-media-hook",
        setup: (build) => {
          build.onResolve({ filter: /^@renderer\/lib\/ipc$/ }, () => ({
            path: "legacy-ipc",
            namespace: "stub",
          }));
          build.onResolve({ filter: /^@shared\// }, () => ({
            path: "shared-stub",
            namespace: "stub",
          }));
          build.onLoad({ filter: /.*/, namespace: "stub" }, (args) => {
            if (args.path === "legacy-ipc") {
              return {
                contents: `
                  const push = (channel, ...args) => {
                    globalThis.__legacyMediaIpcTrace?.push({ channel, args });
                  };
                  export const ipcServices = {
                    player: {
                      attach: async ({ filePath }) => {
                        push("player.attach", filePath);
                        const handler = globalThis.__mediaAttachHandler;
                        if (handler instanceof Function) {
                          return handler(filePath);
                        }
                        return { playablePath: "/prep.mp4", reason: null };
                      },
                      detach: async () => {
                        push("player.detach");
                      },
                    },
                  };
                `,
                loader: "js",
              };
            }
            return {
              contents: `
                export const isNativelyPlayableAudio = (filePath) =>
                  typeof filePath === "string" && filePath.endsWith(".mp3");
              `,
              loader: "js",
            };
          });
        },
      },
    ],
  });
  const output = built.outputFiles[0]?.text;
  if (output === undefined) {
    throw new Error("legacy media hook bundle missing");
  }
  return output;
};

export const assertPlayerAttachCallPair = (legacy: MediaIpcCall, port: MediaIpcCall): void => {
  assert.equal(legacy.channel, "player.attach");
  assert.equal(port.channel, "player.attach");
  assert.equal(legacy.args.length, 1);
  assert.equal(typeof legacy.args[0], "string");
  const legacyPath = legacy.args[0];
  assert.equal(port.args.length, 1);
  assert.ok(port.args[0] !== null && typeof port.args[0] === "object");
  const portRecord = port.args[0] as Record<string, unknown>;
  assert.deepStrictEqual(Object.keys(portRecord).sort(), ["filePath"]);
  assert.equal(portRecord.filePath, legacyPath);
};

export const assertIpcTracesEqualWithAttachContract = (port: MediaIpcTrace, legacy: MediaIpcTrace): void => {
  assert.equal(port.length, legacy.length, "ipc trace length");
  for (let index = 0; index < legacy.length; index++) {
    const legacyCall = legacy[index]!;
    const portCall = port[index]!;
    assert.equal(portCall.channel, legacyCall.channel, `ipc channel at ${index}`);
    if (legacyCall.channel === "player.attach") {
      assertPlayerAttachCallPair(legacyCall, portCall);
    } else {
      assert.deepStrictEqual(portCall.args, legacyCall.args, `ipc args for ${legacyCall.channel} at ${index}`);
    }
  }
};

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

export const assertMediaTimelinesEqualWithAttachContract = (port: MediaTimelineEntry[], legacy: MediaTimelineEntry[]): void => {
  assert.equal(port.length, legacy.length);
  for (let index = 0; index < legacy.length; index++) {
    const portEntry = port[index]!;
    const legacyEntry = legacy[index]!;
    assert.equal(portEntry.kind, legacyEntry.kind);
    if (portEntry.kind === "render" && legacyEntry.kind === "render") {
      assert.deepStrictEqual(portEntry.frame, legacyEntry.frame);
      continue;
    }
    if (portEntry.kind === "ipc" && legacyEntry.kind === "ipc") {
      if (portEntry.call.channel === "player.attach" && legacyEntry.call.channel === "player.attach") {
        assertPlayerAttachCallPair(legacyEntry.call, portEntry.call);
      } else {
        assert.deepStrictEqual(portEntry.call, legacyEntry.call);
      }
    }
  }
};

declare global {
  // Test-only attach behaviour shared by legacy and port eras.
  var __mediaAttachHandler:
    | ((filePath: string) => Promise<{ playablePath: string | null; reason: string | null }>)
    | undefined;
  var __legacyMediaIpcTrace: MediaIpcTrace | undefined;
}
