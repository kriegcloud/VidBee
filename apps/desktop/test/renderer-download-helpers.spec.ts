import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as esbuild from "esbuild";
import { loadHistoryFromClients } from "../src/renderer/src/hooks/RendererDownload.program.js";
import { AcknowledgementFailure } from "../src/renderer/src/store/Downloads.atoms.js";

const root = process.cwd();
const base = "cccbdf88";

const lane = new Set([
  "apps/desktop/src/renderer/src/components/download/download-contents.ts",
  "apps/desktop/src/renderer/src/components/download/download-item-utils.ts",
  "apps/desktop/src/renderer/src/components/download/playlist-expanded-state.ts",
  "apps/desktop/src/renderer/src/components/download/PlaylistExpanded.model.ts",
  "apps/desktop/src/renderer/src/hooks/use-cached-thumbnail.ts",
  "apps/desktop/src/renderer/src/hooks/use-download-origin-contexts.ts",
  "apps/desktop/src/renderer/src/hooks/use-history-sync.ts",
  "apps/desktop/src/renderer/src/hooks/use-import-local-media.ts",
  "apps/desktop/src/renderer/src/hooks/use-local-poster.ts",
  "apps/desktop/src/renderer/src/lib/download-error-guidance.ts",
  "apps/desktop/src/renderer/src/lib/download-list-focus.ts",
  "apps/desktop/src/renderer/src/lib/download-list-geometry.ts",
  "apps/desktop/src/renderer/src/lib/download-list-rows.ts",
  "apps/desktop/src/renderer/src/lib/download-list-scroll-margin.ts",
  "apps/desktop/src/renderer/src/lib/download-task-tree.ts",
  "apps/desktop/src/renderer/src/lib/download-transfer-locate.ts",
  "apps/desktop/src/renderer/src/lib/download-url.ts",
  "apps/desktop/src/renderer/src/lib/DownloadList.model.ts",
  "apps/desktop/src/renderer/src/lib/local-file-link.ts",
  "apps/desktop/src/renderer/src/lib/local-file-src.ts",
  "apps/desktop/src/renderer/src/lib/local-poster-input.ts",
  "apps/desktop/src/renderer/src/lib/open-context-menu.ts",
  "apps/desktop/src/renderer/src/lib/pick-local-media.ts",
]);

const gitText = (relativePath: string): string =>
  execFileSync("git", ["show", `${base}:${relativePath}`], { cwd: root, encoding: "utf8" });

const stubFor = (absolutePath: string): string | undefined => {
  if (absolutePath.endsWith(`${path.sep}lib${path.sep}logger.ts`)) return "logger";
  if (absolutePath.endsWith(`${path.sep}lib${path.sep}ipc.ts`)) return "ipc";
  if (absolutePath.endsWith(`${path.sep}store${path.sep}downloads.ts`)) return "downloads";
  if (absolutePath.endsWith(`${path.sep}store${path.sep}transcripts.ts`)) return "transcripts";
  if (absolutePath.endsWith(`${path.sep}hooks${path.sep}renderer-download-clients.ts`)) return "clients";
  if (absolutePath.endsWith(`${path.sep}hooks${path.sep}RendererDownload.program.ts`)) return "program";
  return undefined;
};

const stubs: Record<string, string> = {
  logger: `exports.logger = { error: (...args) => { globalThis.__logs.push(args) } }`,
  ipc: `
    exports.ipcServices = {
      history: { getHistory: () => globalThis.__bridge.history() },
      thumbnail: {
        getThumbnailPath: (url) => globalThis.__bridge.thumbnail(url),
        getLocalPoster: (input) => globalThis.__bridge.poster(input),
      },
      fs: { selectMediaFiles: () => globalThis.__bridge.select() },
      transcript: { importLocal: (payload) => globalThis.__bridge.importLocal(payload) },
    }
  `,
  downloads: `
    exports.replaceHistoryRecordsAtom = { key: "replace" }
    exports.addHistoryRecordAtom = { key: "add" }
    exports.downloadRecordsAtom = { key: "records" }
  `,
  transcripts: `
    exports.transcriptMapAtom = { key: "transcripts" }
    exports.loadTranscriptMapAtom = { key: "load" }
  `,
  clients: `
    exports.loadHistoryRecords = () => globalThis.__bridge.history()
    exports.loadThumbnailPathForHook = (url) => globalThis.__bridge.thumbnail(url)
    exports.loadLocalPosterForHook = (input) => globalThis.__bridge.poster(input)
    exports.selectMediaFilesForHook = () => globalThis.__bridge.select()
    exports.importLocalPathsForHook = (paths) => globalThis.__bridge.importLocal({ paths })
  `,
  program: `
    exports.classifyThumbnailUrl = (...args) => globalThis.__program.classifyThumbnailUrl(...args)
    exports.importApplicationSteps = (...args) => globalThis.__program.importApplicationSteps(...args)
    exports.shouldRequestImport = (...args) => globalThis.__program.shouldRequestImport(...args)
    exports.originContextRecords = (...args) => globalThis.__program.originContextRecords(...args)
    exports.sameContextRecords = (...args) => globalThis.__program.sameContextRecords(...args)
  `,
  react: `
    exports.useState = (init) => globalThis.__react.useState(init)
    exports.useEffect = (effect) => globalThis.__react.useEffect(effect)
    exports.useCallback = (fn) => globalThis.__react.useCallback(fn)
    exports.useRef = (init) => globalThis.__react.useRef(init)
  `,
  jotai: `
    exports.useSetAtom = (atom) => globalThis.__react.useSetAtom(atom)
    exports.useStore = () => globalThis.__react.useStore()
  `,
  "@tanstack/react-router": `exports.useNavigate = () => globalThis.__react.useNavigate()`,
  "react-i18next": `exports.useTranslation = () => globalThis.__react.useTranslation()`,
  sonner: `exports.toast = { success: (...args) => globalThis.__toasts.push(["success", ...args]), error: (...args) => globalThis.__toasts.push(["error", ...args]) }`,
  "@shared/constants": `exports.APP_PROTOCOL_SCHEME = "vidbee://"`,
};

const bundle = async (entry: string, era: "legacy" | "port", mutate?: (text: string) => string): Promise<string> => {
  const built = await esbuild.build({
    absWorkingDir: root,
    stdin: {
      contents: era === "legacy" ? gitText(entry) : readFileSync(path.join(root, entry), "utf8"),
      resolveDir: path.join(root, path.dirname(entry)),
      sourcefile: entry,
      loader: "ts",
    },
    bundle: true,
    format: "cjs",
    platform: "node",
    write: false,
    logLevel: "silent",
    plugins: [
      {
        name: "lane-era",
        setup: (build) => {
          build.onResolve({ filter: /.*/ }, (args) => {
            if (args.kind === "entry-point") return null;
            if (args.path in stubs) return { path: args.path, namespace: "stub" };
            if (!args.path.startsWith(".")) return null;
            const resolved = path.resolve(args.resolveDir, args.path);
            const withExtension = resolved.endsWith(".ts") || resolved.endsWith(".tsx") ? resolved : `${resolved}.ts`;
            const stub = stubFor(withExtension);
            if (stub !== undefined) return { path: stub, namespace: "stub" };
            const relativePath = path.relative(root, withExtension);
            if (era === "legacy" && lane.has(relativePath)) return { path: relativePath, namespace: "git" };
            return null;
          });
          build.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
            contents: stubs[args.path] ?? "",
            loader: "js",
            resolveDir: root,
          }));
          build.onLoad({ filter: /.*/, namespace: "git" }, (args) => ({
            contents: mutate !== undefined && args.path === entry ? mutate(gitText(args.path)) : gitText(args.path),
            loader: "ts",
            resolveDir: path.join(root, path.dirname(args.path)),
          }));
        },
      },
    ],
  });
  const output = built.outputFiles[0]?.text;
  if (output === undefined) throw new Error(`no bundle for ${entry}`);
  if (era === "port" && mutate !== undefined) return mutate(output);
  return output;
};

const load = (code: string, sandbox: Record<string, unknown>): Record<string, unknown> => {
  const module = { exports: {} as Record<string, unknown> };
  const context = vm.createContext({
    ...sandbox,
    module,
    exports: module.exports,
    console,
    URL,
    Math,
    Date,
    Map,
    Set,
    Promise,
    AbortSignal,
    AbortController,
    TextEncoder,
    TextDecoder,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    Buffer,
    process,
    performance,
    decodeURIComponent,
    encodeURI,
  });
  vm.runInContext(code, context, { filename: "renderer-download-bundle.cjs" });
  return module.exports;
};

const project = (value: unknown): unknown => {
  if (value instanceof Map) return ["map", [...value.entries()].map(([key, item]) => [key, project(item)])];
  if (value instanceof Set) return ["set", [...value].map(project)];
  if (Array.isArray(value)) return value.map(project);
  if (typeof value === "function") return "function";
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const projected: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) projected[key] = project(record[key]);
    return projected;
  }
  return value;
};

const same = (left: unknown, right: unknown): void => {
  assert.equal(JSON.stringify(project(left)), JSON.stringify(project(right)));
};

const pair = async (
  entry: string,
  mutate?: (text: string) => string
): Promise<{ legacy: Record<string, unknown>; port: Record<string, unknown> }> => ({
  legacy: load(await bundle(entry, "legacy"), {}),
  port: load(mutate === undefined ? await bundle(entry, "port") : mutate(await bundle(entry, "port")), {}),
});

interface ReactHarness {
  readonly cleanup: () => void;
  readonly flush: () => void;
  readonly start: () => void;
  readonly strictCycle: () => void;
  readonly useCallback: <A>(fn: A) => A;
  readonly useEffect: (effect: () => void | (() => void)) => void;
  readonly useNavigate: () => unknown;
  readonly useRef: (init: unknown) => { current: unknown };
  readonly useSetAtom: (atom: { readonly key: string }) => unknown;
  readonly useState: (init: unknown) => readonly [unknown, (value: unknown) => void];
  readonly useStore: () => unknown;
  readonly useTranslation: () => { readonly t: (key: string, values?: unknown) => string };
}

const createReact = (store: unknown, setters: Record<string, unknown>, navigate: unknown): ReactHarness => {
  const states: unknown[] = [];
  let cursor = 0;
  let pending: Array<() => void | (() => void)> = [];
  let cleanups: Array<() => void> = [];
  return {
    useState: (init) => {
      const index = cursor++;
      if (index === states.length) states.push(typeof init === "function" ? (init as () => unknown)() : init);
      return [
        states[index],
        (value) => {
          const current = states[index];
          states[index] = typeof value === "function" ? (value as (previous: unknown) => unknown)(current) : value;
        },
      ];
    },
    useEffect: (effect) => {
      pending.push(effect);
    },
    useCallback: (fn) => fn,
    useRef: (init) => {
      const index = cursor++;
      if (index === states.length) states.push({ current: init });
      return states[index] as { current: unknown };
    },
    useSetAtom: (atom) => {
      const setter = setters[atom.key];
      if (setter === undefined) throw new Error(`missing setter ${atom.key}`);
      return setter;
    },
    useStore: () => store,
    useNavigate: () => navigate,
    useTranslation: () => ({
      t: (key, values) => (values === undefined ? key : `${key}:${JSON.stringify(values)}`),
    }),
    start: () => {
      cursor = 0;
      pending = [];
    },
    flush: () => {
      const effects = pending;
      pending = [];
      cleanups = [];
      for (const effect of effects) {
        const cleanup = effect();
        if (typeof cleanup === "function") cleanups.push(cleanup);
      }
    },
    cleanup: () => {
      const current = cleanups;
      cleanups = [];
      for (const cleanup of current) cleanup();
    },
    strictCycle: () => {
      // This app's development StrictMode runs setup, cleanup, then setup again.
    },
  };
};

const record = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  url: `https://example.test/${id}`,
  title: id,
  createdAt: 1,
  entryType: "history",
  ...extra,
});

it("pure download helpers match the pre-port modules", async () => {
  const guidance = await pair("apps/desktop/src/renderer/src/lib/download-error-guidance.ts");
  const samples = [
    undefined,
    null,
    "",
    "   ",
    "  HTTP  ",
    "SecretStorage not available",
    "sign in to confirm you’re not a bot",
    "Could not find cookies database in /Library/Safari",
    "unable to extract video info",
    "something else",
  ];
  for (const sample of samples) {
    same(
      (guidance.legacy.getDownloadErrorGuidance as (value: unknown) => unknown)(sample),
      (guidance.port.getDownloadErrorGuidance as (value: unknown) => unknown)(sample)
    );
  }

  const focusEntry = "apps/desktop/src/renderer/src/lib/download-list-focus.ts";
  const focusLegacy = load(await bundle(focusEntry, "legacy"), {});
  const focusPort = load(await bundle(focusEntry, "port"), {});
  for (const api of [focusLegacy, focusPort]) {
    (api.rememberDownloadListFocus as (id: string) => void)("row");
  }
  same((focusLegacy.takeDownloadListFocus as () => unknown)(), (focusPort.takeDownloadListFocus as () => unknown)());
  same((focusLegacy.takeDownloadListFocus as () => unknown)(), (focusPort.takeDownloadListFocus as () => unknown)());

  const geometry = await pair("apps/desktop/src/renderer/src/lib/download-list-geometry.ts");
  same(
    (geometry.legacy.downloadListRowOffset as (start: number, margin: number) => unknown)(30, 10),
    (geometry.port.downloadListRowOffset as (start: number, margin: number) => unknown)(30, 10)
  );
  const geometryInput = {
    listRect: { left: 1, right: 9, top: 4 },
    matchingIds: new Set(["a"]),
    measurements: [undefined, { start: 12, size: 0 }],
    rows: [
      { kind: "task", record: { id: "missing", entryType: "history" } },
      { kind: "task", record: { id: "a", entryType: "history" } },
    ],
    scrollMargin: 2,
  };
  same(
    (geometry.legacy.downloadListGeometryRows as (input: unknown) => unknown)(geometryInput),
    (geometry.port.downloadListGeometryRows as (input: unknown) => unknown)(geometryInput)
  );

  const margin = await pair("apps/desktop/src/renderer/src/lib/download-list-scroll-margin.ts");
  const list = { getBoundingClientRect: () => ({ top: 40 }) };
  const viewport = { getBoundingClientRect: () => ({ top: 10 }), scrollTop: 5 };
  same(
    (margin.legacy.readDownloadListScrollMargin as (list: unknown, viewport: unknown) => unknown)(list, viewport),
    (margin.port.readDownloadListScrollMargin as (list: unknown, viewport: unknown) => unknown)(list, viewport)
  );

  const urls = await pair("apps/desktop/src/renderer/src/lib/download-url.ts");
  for (const input of [
    { fallbackUrl: " https://example.test/a ", webpageUrl: "  " },
    { fallbackUrl: " https://example.test/a ", webpageUrl: " https://example.test/b " },
    {},
  ]) {
    same(
      (urls.legacy.resolveDownloadTargetUrl as (input: unknown) => unknown)(input),
      (urls.port.resolveDownloadTargetUrl as (input: unknown) => unknown)(input)
    );
  }

  const parent = record("parent", { createdAt: 2 });
  const child = record("child", { parentId: "parent", createdAt: 3 });
  const tree = await pair("apps/desktop/src/renderer/src/lib/download-task-tree.ts");
  const legacyTree = (
    tree.legacy.buildDownloadTaskTree as (
      records: unknown[],
      matches: unknown[],
      contexts?: unknown[]
    ) => {
      roots: unknown[];
      children: Map<string, unknown[]>;
      matchingIds: Set<string>;
      contextIds: Set<string>;
    }
  )([parent, child, record("child", { parentId: "parent", title: "later" })], [child], []);
  const portTree = (
    tree.port.buildDownloadTaskTree as (
      records: unknown[],
      matches: unknown[],
      contexts?: unknown[]
    ) => {
      roots: unknown[];
      children: Map<string, unknown[]>;
      matchingIds: Set<string>;
      contextIds: Set<string>;
    }
  )([parent, child, record("child", { parentId: "parent", title: "later" })], [child], []);
  same(legacyTree.roots, portTree.roots);
  same(legacyTree.children.get("parent"), portTree.children.get("parent"));
  same([...legacyTree.matchingIds], [...portTree.matchingIds]);
  same([...legacyTree.contextIds], [...portTree.contextIds]);

  const rows = await pair("apps/desktop/src/renderer/src/lib/download-list-rows.ts");
  const saved = new Map([["https://example.test/a", { id: "saved", title: "" }]]);
  const listInput = {
    records: [
      record("a", { batchId: "", playlistId: "list", playlistTitle: "", title: "A", playlistSize: 0, createdAt: 4 }),
      record("b", { batchId: "batch", batchTitle: "Batch", playlistSize: 3, batchOrder: 0, createdAt: 2 }),
      record("c", { batchId: "batch", batchOrder: 0, createdAt: 5, title: "" }),
    ],
    filtered: [
      record("a", { batchId: "", playlistId: "list", playlistTitle: "", title: "A", playlistSize: 0, createdAt: 4 }),
      record("b", { batchId: "batch", batchTitle: "Batch", playlistSize: 3, batchOrder: 0, createdAt: 2 }),
    ],
    contexts: [],
    isExpanded: () => false,
    savedProfileGroups: saved,
  };
  const legacyModel = (rows.legacy.buildDownloadListModel as (input: unknown) => unknown)(listInput);
  const portModel = (rows.port.buildDownloadListModel as (input: unknown) => unknown)(listInput);
  same(legacyModel, portModel);

  const files = await pair("apps/desktop/src/renderer/src/lib/local-file-link.ts");
  for (const href of [
    undefined,
    "",
    "https://example.test/a",
    "/tmp/a.mp4",
    "C:\\clip.mp4",
    "file:///tmp/a.mp4",
    "//host/a",
  ]) {
    same(
      (files.legacy.parseLocalFileLink as (href: unknown) => unknown)(href),
      (files.port.parseLocalFileLink as (href: unknown) => unknown)(href)
    );
  }
  const src = await pair("apps/desktop/src/renderer/src/lib/local-file-src.ts");
  for (const filePath of ["https://example.test/a.mp4", "C:\\a.mp4", "/tmp/a.m4a?x=1", "/tmp/a.webm"]) {
    same(
      (src.legacy.toLocalFileSrc as (value: string) => unknown)(filePath),
      (src.port.toLocalFileSrc as (value: string) => unknown)(filePath)
    );
    same(
      (src.legacy.mediaMimeType as (value: string) => unknown)(filePath),
      (src.port.mediaMimeType as (value: string) => unknown)(filePath)
    );
  }
  const poster = await pair("apps/desktop/src/renderer/src/lib/local-poster-input.ts");
  const posterRows = [
    { existingFilePath: undefined, thumbnail: undefined },
    { existingFilePath: "/tmp/a.mp4", thumbnail: "https://example.test/t.jpg" },
    { existingFilePath: "/tmp/a.mp4", thumbnail: "", outputDirectory: "/tmp" },
    { existingFilePath: null, fileCount: 2, outputDirectory: "/tmp" },
    { existingFilePath: "", collectionSummary: { total: 1 }, outputDirectory: "" },
  ];
  for (const row of posterRows) {
    same(
      (poster.legacy.selectLocalPosterInput as (row: unknown) => unknown)(row),
      (poster.port.selectLocalPosterInput as (row: unknown) => unknown)(row)
    );
  }

  const labels = await pair("apps/desktop/src/renderer/src/components/download/download-item-utils.ts");
  const item = {
    selectedFormat: { ext: "mp4", height: 0, fps: 60, format_note: "", acodec: "none", vcodec: "avc1" },
    savedFileName: "clip.MP4",
    type: "video",
  };
  for (const name of [
    "getFormatLabel",
    "getQualityLabel",
    "getCodecLabel",
    "canRetryDownload",
    "canViewTranscriptFromMenu",
  ]) {
    const legacyFn = labels.legacy[name];
    const portFn = labels.port[name];
    if (name === "canRetryDownload")
      same(
        (legacyFn as (status: string) => unknown)("cancelled"),
        (portFn as (status: string) => unknown)("cancelled")
      );
    else if (name === "canViewTranscriptFromMenu")
      same(
        (legacyFn as (input: unknown) => unknown)({ fileExists: false }),
        (portFn as (input: unknown) => unknown)({ fileExists: false })
      );
    else same((legacyFn as (input: unknown) => unknown)(item), (portFn as (input: unknown) => unknown)(item));
  }
  const audioItem = { type: "audio", selectedFormat: { height: 1080, fps: 60, acodec: "aac", vcodec: "none" } };
  same(
    (labels.legacy.getCodecLabel as (input: unknown) => unknown)(audioItem),
    (labels.port.getCodecLabel as (input: unknown) => unknown)(audioItem)
  );
  same(
    (labels.legacy.getQualityLabel as (input: unknown) => unknown)(audioItem),
    (labels.port.getQualityLabel as (input: unknown) => unknown)(audioItem)
  );

  const contents = await pair("apps/desktop/src/renderer/src/components/download/download-contents.ts");
  const contentInput = {
    download: {
      taskKind: "subtitles",
      status: "completed",
      savedFileName: "",
      subtitleStatus: "downloaded",
      subtitleLanguages: ["", "en"],
    },
    t: (key: string) => key,
    transcript: { listState: "completed", sourceKind: "asr", sourceFilePath: "", record: { language: "en" } },
  };
  same(
    (contents.legacy.resolveDownloadContents as (input: unknown) => unknown)(contentInput),
    (contents.port.resolveDownloadContents as (input: unknown) => unknown)(contentInput)
  );
});

it("locate reads getters in the pre-port order and pick preserves rejections", async () => {
  const locate = await pair("apps/desktop/src/renderer/src/lib/download-transfer-locate.ts");
  const run = async (api: Record<string, unknown>) => {
    const trace: unknown[] = [];
    const session = { align: "center" as const, deadline: Date.now() + 1000, signal: new AbortController().signal };
    let mounted = false;
    await (api.locateDownloadTransferTarget as (input: unknown) => Promise<void>)({
      downloadId: "",
      expandGroup: () => trace.push("expand"),
      getLocation: () => {
        trace.push("location");
        return undefined;
      },
      getRowIndex: () => {
        trace.push("index");
        return 1;
      },
      isGroupExpanded: () => {
        trace.push("expanded");
        return false;
      },
      isRowMounted: () => {
        trace.push("mounted");
        return mounted;
      },
      scrollToIndex: () => trace.push("scroll"),
      session,
      waitForFrame: async () => {
        trace.push("wait");
      },
    });
    await (api.locateDownloadTransferTarget as (input: unknown) => Promise<void>)({
      downloadId: "row",
      expandGroup: (groupId: string) => trace.push(["expand", groupId]),
      getLocation: () => {
        trace.push("location");
        return { groupId: "group", expandedRowIndex: 2 };
      },
      getRowIndex: () => {
        trace.push("index");
        return 2;
      },
      isGroupExpanded: () => {
        trace.push("expanded");
        return trace.filter((item) => item === "expanded").length > 1;
      },
      isRowMounted: () => {
        trace.push("mounted");
        mounted = true;
        return mounted;
      },
      scrollToIndex: () => trace.push("scroll"),
      session,
      waitForFrame: async () => {
        trace.push("wait");
      },
    });
    return trace;
  };
  assert.deepEqual(await run(locate.legacy), await run(locate.port));

  const pick = await pair("apps/desktop/src/renderer/src/lib/pick-local-media.ts");
  const thrown = new Error("select failed");
  for (const api of [pick.legacy, pick.port]) {
    const skipped = await (api.pickAndImportLocalMedia as (input: unknown) => Promise<boolean>)({
      selectMediaFiles: async () => [],
      importMediaPaths: async () => {
        throw new Error("imported");
      },
    });
    assert.equal(skipped, false);
    await assert.rejects(
      (api.pickAndImportLocalMedia as (input: unknown) => Promise<boolean>)({
        selectMediaFiles: () => {
          throw thrown;
        },
        importMediaPaths: async () => undefined,
      }),
      (error: unknown) => error === thrown
    );
  }
});

it("hooks, playlist storage and context menus match under StrictMode", async () => {
  const {
    classifyThumbnailUrl,
    importApplicationSteps,
    originContextRecords,
    sameContextRecords,
    shouldRequestImport,
  } = await import("../src/renderer/src/hooks/RendererDownload.program.js");
  const logs: unknown[] = [];
  const toasts: unknown[] = [];
  const trace: unknown[] = [];
  const bridge = {
    history: () => {
      trace.push("history");
      return Promise.resolve([{ id: "a" }]);
    },
    thumbnail: (url: string) => {
      trace.push(["thumbnail", url]);
      return Promise.resolve("vidbee://cache/a");
    },
    poster: (input: unknown) => {
      trace.push(["poster", input]);
      return Promise.resolve("vidbee://poster");
    },
    select: () => {
      trace.push("select");
      return Promise.resolve(["/tmp/a.mp4"]);
    },
    importLocal: (payload: unknown) => {
      trace.push(["import", payload]);
      return Promise.resolve({ imported: [{ downloadId: "a", historyItem: { id: "a" } }], rejected: [] });
    },
  };
  const store = {
    get: () => ({ a: { creation: { origin: "browser" } } }),
    sub: (_atom: unknown, _publish: () => void) => () => trace.push("unsubscribe"),
  };
  const added: unknown[] = [];
  const setters = {
    replace: (value: unknown) => trace.push(["replace", value]),
    add: (value: unknown) => added.push(value),
    load: async () => {
      trace.push("load");
    },
  };
  const navigate = async (input: unknown) => {
    trace.push(["navigate", input]);
  };
  const sandbox = {
    __logs: logs,
    __toasts: toasts,
    __bridge: bridge,
    __program: {
      classifyThumbnailUrl,
      importApplicationSteps,
      originContextRecords,
      sameContextRecords,
      shouldRequestImport,
    },
    __store: store,
    localStorage: {
      values: new Map<string, string>(),
      getItem(key: string) {
        return this.values.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        this.values.set(key, value);
      },
    },
    MouseEvent: class {
      readonly type: string;
      constructor(type: string, init: Record<string, unknown>) {
        this.type = type;
        Object.assign(this, init);
      }
    },
  };
  const renderHook = async (entry: string, invoke: (api: Record<string, unknown>, react: ReactHarness) => unknown) => {
    const results: unknown[] = [];
    for (const era of ["legacy", "port"] as const) {
      logs.length = 0;
      toasts.length = 0;
      trace.length = 0;
      added.length = 0;
      const react = createReact(store, setters, navigate);
      const sandboxForEra = { ...sandbox, __react: react, __logs: logs, __toasts: toasts };
      const api = load(await bundle(entry, era), sandboxForEra);
      react.start();
      const first = await invoke(api, react);
      react.flush();
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      react.start();
      const afterEffect = await invoke(api, react);
      react.cleanup();
      react.start();
      const second = await invoke(api, react);
      react.flush();
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      results.push({ first, afterEffect, second, trace: [...trace], logs: [...logs], toasts: [...toasts] });
    }
    same(results[0], results[1]);
  };

  await renderHook("apps/desktop/src/renderer/src/hooks/use-history-sync.ts", (api) => {
    (api.useHistorySync as () => void)();
    return "history";
  });
  await renderHook("apps/desktop/src/renderer/src/hooks/use-cached-thumbnail.ts", (api) =>
    (api.useCachedThumbnail as (url: string) => unknown)("https://example.test/t.jpg")
  );
  await renderHook("apps/desktop/src/renderer/src/hooks/use-local-poster.ts", (api) =>
    (api.useLocalPoster as (input: unknown) => unknown)({ filePath: "/tmp/a.mp4", directory: null })
  );
  await renderHook("apps/desktop/src/renderer/src/hooks/use-download-origin-contexts.ts", (api) =>
    (api.useDownloadOriginContexts as (records: unknown[], origin: string, platform: string) => unknown)(
      [record("a")],
      "browser",
      "all"
    )
  );
  await renderHook("apps/desktop/src/renderer/src/hooks/use-import-local-media.ts", async (api) => {
    const imported = (api.useImportLocalMedia as () => { importMediaPaths: (paths: string[]) => Promise<void> })();
    await imported.importMediaPaths([]);
    await imported.importMediaPaths(["/tmp/a.mp4"]);
    return added.length;
  });

  const playlistEntry = "apps/desktop/src/renderer/src/components/download/playlist-expanded-state.ts";
  const storage = sandbox.localStorage;
  const exercisePlaylist = async (era: "legacy" | "port") => {
    storage.values.clear();
    logs.length = 0;
    const react = createReact(store, setters, navigate);
    const api = load(await bundle(playlistEntry, era), { ...sandbox, __react: react });
    const missing = (api.loadPlaylistExpanded as (id: string) => boolean)("group");
    (api.savePlaylistExpanded as (id: string, expanded: boolean) => void)("group", true);
    const stored = storage.values.get("playlist_expanded_group");
    storage.values.clear();
    react.start();
    const hook = (
      api.usePlaylistExpanded as () => {
        expand: (id: string) => void;
        isExpanded: (id: string) => boolean;
        toggle: (id: string) => void;
      }
    )();
    const first = hook.isExpanded("group");
    const second = hook.isExpanded("group");
    hook.expand("group");
    const afterExpand = hook.isExpanded("group");
    hook.expand("group");
    const storedAfterRepeatExpand = storage.values.get("playlist_expanded_group");
    hook.toggle("group");
    return {
      missing,
      stored,
      first,
      second,
      afterExpand,
      storedAfterRepeatExpand,
      afterToggle: hook.isExpanded("group"),
      storedAfterToggle: storage.values.get("playlist_expanded_group"),
      logs: [...logs],
    };
  };
  same(await exercisePlaylist("legacy"), await exercisePlaylist("port"));

  const menuEntry = "apps/desktop/src/renderer/src/lib/open-context-menu.ts";
  const menu = {
    legacy: load(await bundle(menuEntry, "legacy"), sandbox),
    port: load(await bundle(menuEntry, "port"), sandbox),
  };
  const open = (api: Record<string, unknown>) => {
    const events: unknown[] = [];
    const target = {
      getBoundingClientRect: () => ({ left: 1, width: 4, bottom: 9.6 }),
      dispatchEvent: (event: unknown) => events.push(event),
    };
    (api.openContextMenuFromClick as (event: unknown) => void)({
      preventDefault() {},
      stopPropagation() {},
      currentTarget: target,
    });
    return events;
  };
  same(open(menu.legacy), open(menu.port));
});

it("named mutants diverge from the pre-port guidance and tree", async () => {
  const guidanceEntry = "apps/desktop/src/renderer/src/lib/download-error-guidance.ts";
  const legacy = load(await bundle(guidanceEntry, "legacy"), {});
  const mutated = load(
    await bundle(guidanceEntry, "port", (text) => {
      const needle = "secretstorage not available";
      if (!text.includes(needle)) throw new Error("guidance mutant missed the bundled pattern");
      return text.replaceAll(needle, "secretstorage-removed");
    }),
    {}
  );
  assert.notDeepEqual(
    (legacy.getDownloadErrorGuidance as (value: string) => unknown)("SecretStorage not available"),
    (mutated.getDownloadErrorGuidance as (value: string) => unknown)("SecretStorage not available")
  );
  const treeEntry = "apps/desktop/src/renderer/src/lib/download-task-tree.ts";
  const legacyTree = load(await bundle(treeEntry, "legacy"), {});
  const parent = record("parent");
  const child = record("child", { parentId: "parent" });
  const original = (
    legacyTree.buildDownloadTaskTree as (records: unknown[], matches: unknown[]) => { roots: Array<{ id: string }> }
  )([parent, child], [child]).roots[0]?.id;
  const mutatedTree = load(
    await bundle(treeEntry, "port", (text) => {
      const needle = text.match(/roots\.push\((record\d*)\)/);
      const token = needle?.[0];
      if (token === undefined) throw new Error("tree mutant missed the bundled root push");
      return text.replace(token, "roots.push(matches[0])");
    }),
    {}
  );
  const changed = (
    mutatedTree.buildDownloadTaskTree as (records: unknown[], matches: unknown[]) => { roots: Array<{ id: string }> }
  )([parent, child], [child]).roots[0]?.id;
  assert.notEqual(changed, original);
});

it.effect("history is read only after the downloads watch registers", () =>
  Effect.gen(function* () {
    const order: string[] = [];
    const token = { document: "d", client: "c", generation: 1, family: "downloads", serial: 1 };
    const ready = yield* Deferred.make<void>();
    const result = yield* loadHistoryFromClients({
      consume: (use) =>
        Effect.gen(function* () {
          order.push("watch");
          yield* use({ _tag: "Registered", token, epoch: "epoch" });
          yield* Deferred.await(ready);
        }),
      read: (received) =>
        Effect.sync(() => {
          order.push(`read:${received.serial}`);
          return [{ id: "row" }];
        }),
      apply: (cut) => {
        order.push(`cut:${cut.through}`);
      },
    });
    yield* Deferred.succeed(ready, undefined);
    assert.deepEqual(order, ["watch", "cut:0", "read:1"]);
    assert.deepEqual(result, [{ id: "row" }]);
  })
);

it.effect("a watch failure before registration fails history with that acknowledgement", () =>
  Effect.gen(function* () {
    const failure = AcknowledgementFailure.make({ message: "watch closed" });
    const exit = yield* Effect.exit(
      loadHistoryFromClients({
        consume: () => Effect.fail(failure),
        read: () => Effect.die("read before watch"),
        apply: () => undefined,
      })
    );
    assert.equal(exit._tag, "Failure");
    if (exit._tag === "Failure") {
      const reason = exit.cause.reasons[0];
      assert.equal(reason?._tag, "Fail");
      if (reason?._tag === "Fail") assert.equal(reason.error, failure);
    }
  })
);
