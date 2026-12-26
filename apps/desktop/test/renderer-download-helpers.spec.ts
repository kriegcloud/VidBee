import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as esbuild from "esbuild";
import { loadHistoryFromClients } from "../src/renderer/src/hooks/RendererDownload.program.js";
import { fileName } from "../src/renderer/src/lib/LocalFiles.model.js";
import { AcknowledgementFailure } from "../src/renderer/src/store/Downloads.atoms.js";

// The pre-port comparison runs git and bundles both modules with esbuild; under shared-host load that exceeds 5 s.
const COLD_TRANSFORM_TEST_TIMEOUT_MS = 60_000;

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
  if (absolutePath.endsWith(`${path.sep}legacy${path.sep}document.ts`)) return "document";
  if (absolutePath.endsWith(`${path.sep}hooks${path.sep}RendererDownload.program.ts`)) return "program";
  return undefined;
};

const stubs: Record<string, string> = {
  logger: `
    const describe = (value) => {
      const named = value !== null && typeof value === "object" && typeof value.name === "string" && typeof value.message === "string"
      if (value instanceof Error || named) return { name: value.name, message: value.message }
      return value
    }
    exports.logger = { error: (...args) => { globalThis.__logs.push(args.map(describe)) } }
  `,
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
  document: `
    exports.getDesktopDocument = () => {
      globalThis.__documentTouches.push("getDesktopDocument")
      return {
        owner: {
          invokePromise(effect) {
            globalThis.__documentTouches.push("invokePromise")
            const next = globalThis.__documentQueue.shift()
            if (next && next.reject) return Promise.reject(next.error)
            return Promise.resolve(next ? next.value : undefined)
          }
        },
        runtime: { contextEffect: globalThis.__contextEffect }
      }
    }
  `,
  program: `
    const touch = (name, args) => {
      globalThis.__rpcCalls.push([name, args])
      return globalThis.__effectVoid
    }
    exports.classifyThumbnailUrl = (...args) => globalThis.__program.classifyThumbnailUrl(...args)
    exports.importApplicationSteps = (...args) => globalThis.__program.importApplicationSteps(...args)
    exports.shouldRequestImport = (...args) => globalThis.__program.shouldRequestImport(...args)
    exports.originContextRecords = (...args) => globalThis.__program.originContextRecords(...args)
    exports.sameContextRecords = (...args) => globalThis.__program.sameContextRecords(...args)
    exports.loadHistoryFromDocument = () => touch("loadHistoryFromDocument", [])
    exports.loadThumbnailPath = (url) => touch("loadThumbnailPath", [url])
    exports.loadLocalPoster = (input) => touch("loadLocalPoster", [input])
    exports.selectMediaFiles = () => touch("selectMediaFiles", [])
    exports.importLocalMedia = (paths) => touch("importLocalMedia", [paths])
  `,
  react: `
    exports.useState = (init) => globalThis.__react.useState(init)
    exports.useEffect = (effect, deps) => globalThis.__react.useEffect(effect, deps)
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
    Error,
    TypeError,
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
  readonly useEffect: (effect: () => void | (() => void), deps?: ReadonlyArray<unknown>) => void;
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

it(
  "pure download helpers match the pre-port modules",
  async () => {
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
    const address = {
      legacy: src.legacy.toLocalFileSrc as (value: string) => string,
      port: src.port.toLocalFileSrc as (value: string) => string,
    };
    for (const filePath of [
      "https://example.test/a.mp4",
      "vidbee://media/a%20b.mp4?x=1",
      "C:\\a.mp4",
      "C:\\My clips\\a b.mp4",
      "\\\\server\\share\\a.mp4",
      "/tmp/a.webm",
      "/tmp/Ünï 'quoted' [1] & + = ; ~.mp4",
    ]) {
      same(address.legacy(filePath), address.port(filePath));
    }
    // The old address was cut off or decoded at these characters. The new one leads back to the file.
    for (const [filePath, before, after] of [
      ["/tmp/a.m4a?x=1", "file:///tmp/a.m4a?x=1", "file:///tmp/a.m4a%3Fx=1"],
      ["/tmp/Take #2.mp4", "file:///tmp/Take%20#2.mp4", "file:///tmp/Take%20%232.mp4"],
      ["/tmp/50%25.mp4", "file:///tmp/50%25.mp4", "file:///tmp/50%2525.mp4"],
      ["/tmp/a\tb.mp4", "file:///tmp/ab.mp4", "file:///tmp/a%09b.mp4"],
      ["C:\\100% #1?.mp4", "file:///C:/100%%20#1?.mp4", "file:///C:/100%25%20%231%3F.mp4"],
      ["/tmp/a\\b.mp4", "file:///tmp/a/b.mp4", "file:///tmp/a%5Cb.mp4"],
    ] as const) {
      same(before, address.legacy(filePath));
      same(after, address.port(filePath));
      const { hash, pathname, search } = new URL(after);
      same("", `${search}${hash}`);
      same(filePath.startsWith("/") ? filePath : `/${filePath.replaceAll("\\", "/")}`, decodeURIComponent(pathname));
    }
    for (const filePath of ["https://example.test/a.mp4", "C:\\a.mp4", "/tmp/a.m4a?x=1", "/tmp/a.webm"]) {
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
  },
  COLD_TRANSFORM_TEST_TIMEOUT_MS
);

it.each([
  ["/clips/a.mp4", "a.mp4"],
  ["/clips/a\\b.mp4", "a\\b.mp4"],
  ["C:\\clips\\a.mp4", "a.mp4"],
  ["C:\\clips/a.mp4", "a.mp4"],
  ["a.mp4", "a.mp4"],
  ["/", "/"],
])("reads the file name of %s", (filePath, name) => {
  assert.equal(fileName(filePath), name);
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
    __documentTouches: [] as unknown[],
    __documentQueue: [] as Array<{ value?: unknown; reject?: boolean; error?: unknown }>,
    __rpcCalls: [] as unknown[],
    __effectVoid: Effect.void,
    __contextEffect: Effect.succeed(Context.empty()),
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
      sandbox.__documentTouches.length = 0;
      sandbox.__documentQueue.length = 0;
      sandbox.__rpcCalls.length = 0;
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

const depsEqual = (left: ReadonlyArray<unknown> | undefined, right: ReadonlyArray<unknown> | undefined): boolean => {
  if (left === undefined || right === undefined || left.length !== right.length) return false;
  return left.every((value, index) => Object.is(value, right[index]));
};

const createTrackingReact = (
  store: unknown,
  setters: Record<string, unknown>,
  navigate: unknown
): ReactHarness & { readonly read: () => unknown } => {
  const states: unknown[] = [];
  let cursor = 0;
  let pending: Array<{ effect: () => void | (() => void); deps: ReadonlyArray<unknown> | undefined }> = [];
  let cleanups: Array<() => void> = [];
  const previousDeps: Array<ReadonlyArray<unknown> | undefined> = [];
  let rendered: unknown;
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
    useEffect: (effect, deps) => {
      pending.push({ effect, deps });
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
      const runnable: Array<() => void | (() => void)> = [];
      effects.forEach((item, index) => {
        if (depsEqual(previousDeps[index], item.deps)) return;
        previousDeps[index] = item.deps;
        runnable.push(item.effect);
      });
      for (const cleanup of cleanups) cleanup();
      const invoke = () => {
        const next: Array<() => void> = [];
        for (const effect of runnable) {
          const cleanup = effect();
          if (typeof cleanup === "function") next.push(cleanup);
        }
        return next;
      };
      cleanups = invoke();
      for (const cleanup of cleanups) cleanup();
      cleanups = invoke();
    },
    cleanup: () => {
      const current = cleanups;
      cleanups = [];
      for (const cleanup of current) cleanup();
    },
    strictCycle: () => {},
    read: () => rendered,
    useSetRendered: (value: unknown) => {
      rendered = value;
    },
  } as ReactHarness & { readonly read: () => unknown; readonly useSetRendered: (value: unknown) => void };
};

it("unbound hooks match pre-port ipc calls, including StrictMode, rejection and a malformed import", async () => {
  const { classifyThumbnailUrl, importApplicationSteps, shouldRequestImport } = await import(
    "../src/renderer/src/hooks/RendererDownload.program.js"
  );
  const logs: unknown[] = [];
  const toasts: unknown[] = [];
  const trace: unknown[] = [];
  const documentTouches: unknown[] = [];
  const documentQueue: Array<{ value?: unknown; reject?: boolean; error?: unknown }> = [];
  const rpcCalls: unknown[] = [];
  const added: unknown[] = [];
  const replaced: unknown[] = [];
  let thumbnailPending: Array<(value: string) => void> = [];
  const bridge = {
    history: () => {
      trace.push(["history"]);
      return Promise.resolve([{ id: "a" }, null, 1]);
    },
    thumbnail: (url: string) => {
      trace.push(["thumbnail", url]);
      return new Promise<string>((resolve) => {
        thumbnailPending.push(resolve);
      });
    },
    poster: (input: unknown) => {
      trace.push(["poster", input]);
      return Promise.resolve("vidbee://poster");
    },
    select: () => {
      trace.push(["select"]);
      return Promise.resolve(["/tmp/a.mp4"]);
    },
    importLocal: (payload: unknown) => {
      trace.push(["import", payload]);
      return Promise.resolve({ imported: [{ downloadId: "a", historyItem: { id: "a" } }], rejected: [] });
    },
  };
  const setters = {
    replace: (value: unknown) => {
      replaced.push(value);
      trace.push(["replace", value]);
    },
    add: (value: unknown) => added.push(value),
    load: async () => {
      trace.push("load");
    },
  };
  const sandbox = {
    __vidbeeRendererDownloadClients: {},
    __logs: logs,
    __toasts: toasts,
    __documentTouches: documentTouches,
    __documentQueue: documentQueue,
    __rpcCalls: rpcCalls,
    __effectVoid: Effect.void,
    __contextEffect: Effect.succeed(Context.empty()),
    __bridge: bridge,
    __program: { classifyThumbnailUrl, importApplicationSteps, shouldRequestImport },
    __store: { get: () => ({}), sub: () => () => undefined },
    window: { vidbeeRpc: { present: true } },
    localStorage: { getItem: () => null, setItem: () => undefined },
  };
  const settle = async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  };
  const runEra = async (
    entry: string,
    era: "legacy" | "port",
    invoke: (api: Record<string, unknown>, react: ReturnType<typeof createTrackingReact>) => unknown
  ) => {
    logs.length = 0;
    toasts.length = 0;
    trace.length = 0;
    documentTouches.length = 0;
    documentQueue.length = 0;
    rpcCalls.length = 0;
    added.length = 0;
    replaced.length = 0;
    thumbnailPending = [];
    const react = createTrackingReact(sandbox.__store, setters, async () => undefined);
    const api = load(await bundle(entry, era), { ...sandbox, __react: react });
    react.start();
    const value = await invoke(api, react);
    react.flush();
    await settle();
    return {
      value,
      trace: [...trace],
      logs: [...logs],
      toasts: [...toasts],
      documentTouches: [...documentTouches],
      rpcCalls: [...rpcCalls],
      added: [...added],
      replaced: [...replaced],
      api,
      react,
    };
  };

  const history = "apps/desktop/src/renderer/src/hooks/use-history-sync.ts";
  const legacyHistory = await runEra(history, "legacy", (api) => {
    (api.useHistorySync as () => void)();
  });
  const portHistory = await runEra(history, "port", (api) => {
    (api.useHistorySync as () => void)();
  });
  same(legacyHistory.trace, portHistory.trace);
  same(legacyHistory.logs, portHistory.logs);
  assert.deepEqual(
    portHistory.trace.filter((item) => Array.isArray(item) && item[0] === "history"),
    [["history"], ["history"]]
  );
  assert.deepEqual(portHistory.replaced, [
    [{ id: "a" }, null, 1],
    [{ id: "a" }, null, 1],
  ]);
  assert.deepEqual(portHistory.documentTouches, []);
  assert.deepEqual(portHistory.rpcCalls, []);

  bridge.history = () => {
    trace.push(["history"]);
    return Promise.reject(new Error("history failed"));
  };
  const legacyRejected = await runEra(history, "legacy", (api) => {
    (api.useHistorySync as () => void)();
  });
  const portRejected = await runEra(history, "port", (api) => {
    (api.useHistorySync as () => void)();
  });
  same(legacyRejected.logs, portRejected.logs);
  same(legacyRejected.trace, portRejected.trace);
  assert.deepEqual(portRejected.replaced, []);
  same(portRejected.logs[0], ["Failed to load history:", { name: "Error", message: "history failed" }]);
  bridge.history = () => {
    trace.push(["history"]);
    return Promise.resolve([{ id: "a" }, null, 1]);
  };

  const thumbnail = "apps/desktop/src/renderer/src/hooks/use-cached-thumbnail.ts";
  const renderThumbnail = async (era: "legacy" | "port") => {
    const seen = await runEra(thumbnail, era, (api) =>
      (api.useCachedThumbnail as (url: string) => unknown)("https://cdn.test/a.jpg")
    );
    const late = thumbnailPending.slice();
    seen.react.cleanup();
    for (const resolve of late) resolve("vidbee://late");
    await settle();
    seen.react.start();
    const afterCleanup = (seen.api.useCachedThumbnail as (url: string) => unknown)("https://cdn.test/a.jpg");
    return { trace: seen.trace, logs: seen.logs, afterCleanup, documentTouches: seen.documentTouches };
  };
  const legacyThumbnail = await renderThumbnail("legacy");
  const portThumbnail = await renderThumbnail("port");
  same(legacyThumbnail, portThumbnail);
  assert.equal(portThumbnail.afterCleanup, undefined);
  assert.deepEqual(portThumbnail.documentTouches, []);
  assert.deepEqual(
    portThumbnail.trace.filter((item) => Array.isArray(item) && item[0] === "thumbnail"),
    [
      ["thumbnail", "https://cdn.test/a.jpg"],
      ["thumbnail", "https://cdn.test/a.jpg"],
    ]
  );

  const poster = "apps/desktop/src/renderer/src/hooks/use-local-poster.ts";
  const renderPoster = async (era: "legacy" | "port") => {
    logs.length = 0;
    trace.length = 0;
    documentTouches.length = 0;
    rpcCalls.length = 0;
    const react = createTrackingReact(sandbox.__store, setters, async () => undefined);
    const api = load(await bundle(poster, era), { ...sandbox, __react: react });
    const draw = (input: unknown) => {
      react.start();
      (api.useLocalPoster as (value: unknown) => unknown)(input);
      react.flush();
    };
    draw({ filePath: "/tmp/a.mp4", directory: null });
    draw({ filePath: "/tmp/a.mp4", directory: "/tmp/collection" });
    await settle();
    return { trace: [...trace], documentTouches: [...documentTouches], rpcCalls: [...rpcCalls] };
  };
  const legacyPoster = await renderPoster("legacy");
  const portPoster = await renderPoster("port");
  same(legacyPoster, portPoster);
  same(
    portPoster.trace.map((item) => (Array.isArray(item) ? item[1] : item)),
    [
      { directory: null, filePath: "/tmp/a.mp4" },
      { directory: null, filePath: "/tmp/a.mp4" },
      { directory: "/tmp/collection", filePath: "/tmp/a.mp4" },
      { directory: "/tmp/collection", filePath: "/tmp/a.mp4" },
    ]
  );

  const importer = "apps/desktop/src/renderer/src/hooks/use-import-local-media.ts";
  const renderImport = async (era: "legacy" | "port", mode: "success" | "reject" | "malformed") => {
    bridge.importLocal = (payload: unknown) => {
      trace.push(["import", payload]);
      if (mode === "reject") return Promise.reject(new Error("import failed"));
      if (mode === "malformed") return Promise.resolve(null);
      return Promise.resolve({ imported: [{ downloadId: "a", historyItem: { id: "a" } }], rejected: [] });
    };
    const seen = await runEra(importer, era, async (api) => {
      const hook = (
        api.useImportLocalMedia as () => {
          importMediaPaths: (paths: string[]) => Promise<void>;
          pickAndImportMedia: () => Promise<void>;
        }
      )();
      await hook.importMediaPaths([]);
      await hook.importMediaPaths(["/tmp/a.mp4"]);
      if (mode === "success") await hook.pickAndImportMedia();
      return added.length;
    });
    return seen;
  };
  for (const mode of ["success", "reject", "malformed"] as const) {
    const legacyImport = await renderImport("legacy", mode);
    const portImport = await renderImport("port", mode);
    same(
      { trace: legacyImport.trace, logs: legacyImport.logs, toasts: legacyImport.toasts, added: legacyImport.added },
      { trace: portImport.trace, logs: portImport.logs, toasts: portImport.toasts, added: portImport.added }
    );
    assert.deepEqual(portImport.documentTouches, []);
    assert.deepEqual(portImport.rpcCalls, []);
  }
  const malformed = await renderImport("legacy", "malformed");
  const malformedError = (malformed.logs[0] as unknown[])[1] as { name: string; message: string };
  assert.equal(malformedError.name, "TypeError");
  assert.equal(malformedError.message.includes("imported"), true);
  const success = await renderImport("port", "success");
  const payloads = success.trace
    .filter((item) => Array.isArray(item) && item[0] === "import")
    .map((item) => (item as unknown[])[1]);
  same(payloads, [{ paths: ["/tmp/a.mp4"] }, { paths: ["/tmp/a.mp4"] }]);
  for (const payload of payloads) assert.deepEqual(Object.keys(payload as object), ["paths"]);

  const runBoundHistory = async (values: unknown[]) => {
    const boundReact = createTrackingReact(sandbox.__store, setters, async () => undefined);
    const clientsEntry = "apps/desktop/src/renderer/src/hooks/renderer-download-clients.ts";
    const clientApi = load(await bundle(clientsEntry, "port"), { ...sandbox, __react: boundReact });
    const boundApi = load(await bundle(history, "port"), { ...sandbox, __react: boundReact });
    (clientApi.bindRendererDownloadClients as (clients: unknown) => void)(
      (clientApi.documentRendererDownloadClients as () => unknown)()
    );
    trace.length = 0;
    replaced.length = 0;
    logs.length = 0;
    documentTouches.length = 0;
    documentQueue.length = 0;
    rpcCalls.length = 0;
    for (const value of values) documentQueue.push({ value });
    boundReact.start();
    (boundApi.useHistorySync as () => void)();
    boundReact.flush();
    await settle();
    return {
      trace: [...trace],
      replaced: [...replaced],
      logs: [...logs],
      documentTouches: [...documentTouches],
      rpcCalls: [...rpcCalls],
    };
  };
  const boundKept = await runBoundHistory([
    [{ id: "kept" }, null],
    [{ id: "kept" }, null],
  ]);
  assert.deepEqual(
    boundKept.trace.filter((item) => Array.isArray(item) && item[0] === "history"),
    []
  );
  assert.deepEqual(boundKept.replaced, [
    [{ id: "kept" }, null],
    [{ id: "kept" }, null],
  ]);
  assert.deepEqual(
    boundKept.rpcCalls.map((item) => (item as unknown[])[0]),
    ["loadHistoryFromDocument", "loadHistoryFromDocument"]
  );
  assert.equal(boundKept.documentTouches.includes("getDesktopDocument"), true);
  assert.equal(boundKept.documentTouches.includes("invokePromise"), true);
  const boundMalformed = await runBoundHistory([7, 7]);
  assert.deepEqual(boundMalformed.replaced, []);
  same(boundMalformed.logs[0], ["Failed to load history:", 7]);

  const parentOld = record("parent", { title: "old" });
  const parentNew = record("parent", { title: "new" });
  const child = record("child", { parentId: "parent" });
  const trees = await pair("apps/desktop/src/renderer/src/lib/download-task-tree.ts");
  for (const api of [trees.legacy, trees.port]) {
    const root = (
      api.buildDownloadTaskTree as (records: unknown[], matches: unknown[]) => { roots: Array<{ title: string }> }
    )([parentOld, parentNew, child], [child]).roots[0];
    assert.equal(root?.title, "new");
  }
});

it("named mutants diverge from the current guidance and the pre-port tree", async () => {
  const guidanceEntry = "apps/desktop/src/renderer/src/lib/download-error-guidance.ts";
  const current = load(await bundle(guidanceEntry, "port"), {});
  const mutated = load(
    await bundle(guidanceEntry, "port", (text) => {
      const needle = "requested format is not available";
      if (!text.includes(needle)) throw new Error("guidance mutant missed the bundled pattern");
      return text.replaceAll(needle, "requested-format-removed");
    }),
    {}
  );
  assert.notDeepEqual(
    (current.getDownloadErrorGuidance as (value: string) => unknown)("Requested format is not available"),
    (mutated.getDownloadErrorGuidance as (value: string) => unknown)("Requested format is not available")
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
