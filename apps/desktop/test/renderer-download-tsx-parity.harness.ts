import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import * as esbuild from "esbuild";
import { Window } from "happy-dom";
import { createStore, Provider } from "jotai";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import * as TanStackRouter from "@tanstack/react-router";

const root = process.cwd();
const base = "f28d553c";

const parityDomShim = new Window({ url: "https://vidbee.local/" });
Object.assign(globalThis, {
  Event: parityDomShim.Event,
  KeyboardEvent: parityDomShim.KeyboardEvent,
  MouseEvent: parityDomShim.MouseEvent,
  Node: parityDomShim.Node,
  Element: parityDomShim.Element,
});

const parityRouterHistory = TanStackRouter.createMemoryHistory({ initialEntries: ["/"] });
const resetParityRouterHistory = (): void => {
  parityRouterHistory.replace("/");
};

const parityNavigate = (options: { readonly to?: string; readonly search?: Record<string, string> }) => {
  const traceHost = globalThis as { __downloadParity?: { trace: unknown[] } };
  traceHost.__downloadParity?.trace.push(["router-navigate", options]);
  const to = options.to ? (options.to.startsWith("/") ? options.to : `/${options.to}`) : "/";
  const search =
    options.search === undefined ? "" : `?${new URLSearchParams(options.search as Record<string, string>).toString()}`;
  parityRouterHistory.push(`${to}${search}`);
  return Promise.resolve();
};
const tanstackParityBridge: typeof TanStackRouter = new Proxy(TanStackRouter, {
  get(target, key) {
    if (key === "useNavigate") {
      return () => parityNavigate;
    }
    return target[key as keyof typeof target];
  },
});

export const gitText = (relativePath: string): string =>
  execFileSync("git", ["show", `${base}:${relativePath}`], { cwd: root, encoding: "utf8" });

let gitTreeAtBase: Set<string> | null = null;

const gitTreePaths = (): Set<string> => {
  if (gitTreeAtBase === null) {
    const listing = execFileSync("git", ["ls-tree", "-r", "--name-only", base], {
      cwd: root,
      encoding: "utf8",
    });
    gitTreeAtBase = new Set(listing.split("\n").filter((line) => line.length > 0));
  }
  return gitTreeAtBase;
};

const repoRelativePath = (absolute: string): string =>
  absolute.replaceAll(path.sep, "/").startsWith(`${root}/`)
    ? absolute.replaceAll(path.sep, "/").slice(root.length + 1)
    : absolute.replaceAll(path.sep, "/");

/** Resolve a repo-relative module path to the git object at `f28d553c`, or throw. */
export const resolveGitObjectPath = (repoRelative: string): string => {
  const normalized = repoRelative.replaceAll(path.sep, "/");
  const tree = gitTreePaths();
  if (tree.has(normalized)) {
    return normalized;
  }
  const stem = normalized.replace(/\.(tsx|ts|js)$/, "");
  const candidates = [`${stem}.tsx`, `${stem}.ts`, `${stem}.js`, `${stem}/index.tsx`, `${stem}/index.ts`];
  for (const candidate of candidates) {
    if (tree.has(candidate)) {
      return candidate;
    }
  }
  throw new Error(`legacy git missing at ${base}: ${normalized} (tried ${candidates.join(", ")})`);
};

const vidbeePackageEntry = (packageName: string, subpath: string, era: "legacy" | "port"): string => {
  const pkgJsonRel = `packages/${packageName}/package.json`;
  const pkgJsonSource = era === "legacy" ? gitText(pkgJsonRel) : readFileSync(path.join(root, pkgJsonRel), "utf8");
  const pkg = JSON.parse(pkgJsonSource) as { exports?: Record<string, string> };
  const exportsMap = pkg.exports ?? {};
  const exportKey = subpath.length === 0 ? "." : `./${subpath}`;
  const mapped = exportsMap[exportKey];
  if (typeof mapped === "string") {
    return `packages/${packageName}/${mapped.replace(/^\.\//, "")}`;
  }
  const direct = `packages/${packageName}/src/${subpath}`;
  const tree = gitTreePaths();
  const directTs = `${direct}.ts`;
  if (era === "legacy" && (tree.has(directTs) || tree.has(`${direct}.tsx`))) {
    return tree.has(directTs) ? directTs : `${direct}.tsx`;
  }
  if (era === "port") {
    if (existsSync(path.join(root, `${direct}.ts`))) return `${direct}.ts`;
    if (existsSync(path.join(root, `${direct}.tsx`))) return `${direct}.tsx`;
  }
  return `${direct}.ts`;
};

const stripImportMetaGlob = (source: string): string =>
  source
    .replace(/import\.meta\.glob\([\s\S]*?\)/g, "({})")
    .replace(/import\.meta\.env\.DEV/g, "false")
    .replace(/import\.meta\.env\.PROD/g, "true")
    .replace(/import\.meta\.env\.MODE/g, '"production"');

export const readSource = (relativePath: string, era: "legacy" | "port"): string => {
  if (era === "legacy") {
    const gitObject = resolveGitObjectPath(relativePath);
    return gitText(gitObject);
  }
  const absolute = path.join(root, relativePath);
  if (!existsSync(absolute)) {
    throw new Error(`port tree missing file: ${relativePath}`);
  }
  return readFileSync(absolute, "utf8");
};

const uiStubNames = [
  "Button",
  "Card",
  "CardContent",
  "CardDescription",
  "CardFooter",
  "CardHeader",
  "CardTitle",
  "Checkbox",
  "Dialog",
  "DialogContent",
  "DialogHeader",
  "DialogTitle",
  "DialogDescription",
  "DialogFooter",
  "Sheet",
  "SheetContent",
  "SheetDescription",
  "SheetHeader",
  "SheetTitle",
  "SheetTrigger",
  "SheetClose",
  "SheetFooter",
  "DropdownMenu",
  "DropdownMenuTrigger",
  "DropdownMenuContent",
  "DropdownMenuItem",
  "DropdownMenuSeparator",
  "DropdownMenuRadioGroup",
  "DropdownMenuRadioItem",
  "DropdownMenuCheckboxItem",
  "Input",
  "Badge",
  "Select",
  "SelectTrigger",
  "SelectContent",
  "SelectItem",
  "SelectValue",
  "Tooltip",
  "TooltipTrigger",
  "TooltipContent",
  "ScrollArea",
  "ScrollBar",
  "ContextMenu",
  "ContextMenuTrigger",
  "ContextMenuContent",
  "ContextMenuItem",
  "ContextMenuLabel",
  "ContextMenuSeparator",
  "Item",
  "ItemContent",
  "ItemTitle",
  "ItemDescription",
  "ItemActions",
  "ItemGroup",
  "ItemSeparator",
  "Label",
  "Switch",
  "Tabs",
  "TabsList",
  "TabsTrigger",
  "TabsContent",
  "Accordion",
  "AccordionItem",
  "AccordionTrigger",
  "AccordionContent",
  "Alert",
  "AlertTitle",
  "AlertDescription",
  "Separator",
  "Textarea",
  "FeedbackLinkButtons",
  "AlertCircle",
  "DownloadEmptyState",
  "DownloadFilterBar",
  "DownloadQueueStatus",
  "DownloadSelectionToolbar",
  "TimeRangeOptions",
  "RadioGroup",
  "RadioGroupItem",
  "TabItem",
  "TabsList",
  "DownloadPlatformIcon",
  "DownloadRecordContextMenuItems",
  "Progress",
  "ListMarqueeBox",
  "default",
];
const stubUiProxy = `const React=require("react");
const pass=(tag)=>(props)=>{const next=props||{};const {children,onClick,onToggle,type,...rest}=next;const raw=onClick??(tag==="Switch"?()=>onToggle?.():undefined);const invoke=(event)=>{if(typeof raw==="function"){raw({...event,stopPropagation:()=>undefined,preventDefault:()=>undefined});}};const host=tag==="Button"?"button":"div";return React.createElement(host,{"data-ui-stub":tag,type:type||"button",...rest,onClick:invoke,onMouseUp:tag==="Button"?invoke:undefined},children);};
const exportsObject={};
for (const name of ${JSON.stringify(uiStubNames)}) {
  exportsObject[name]=pass(name);
}
module.exports=exportsObject;`;

const stubModules: Record<string, string> = {
  "@vidbee/ui/components/ui/download-empty-state": stubUiProxy,
  "@vidbee/ui/components/ui/download-filter-bar": stubUiProxy,
  "@vidbee/ui/components/ui/download-queue-status": stubUiProxy,
  "@vidbee/ui/components/ui/download-selection-toolbar": stubUiProxy,
  "@vidbee/ui/components/ui/download-platform-icon": stubUiProxy,
  "@vidbee/ui/components/ui/download-record-context-menu": `const React=require("react"); exports.DownloadRecordContextMenuItems=(props)=>React.createElement("div",{"data-record-menu":1},props.children);`,
  "@vidbee/ui/components/ui/time-range-options": stubUiProxy,
  "@vidbee/ui/components/ui/feedback-link-buttons": `const React=require("react");
const pass=(tag)=>(props)=>React.createElement("div",{"data-ui-stub":tag,...(props||{})},props&&props.children);
exports.DOWNLOAD_FEEDBACK_ISSUE_TITLE="[Bug]: Download error report";
exports.FeedbackLinkButtons=pass("FeedbackLinkButtons");`,
  "@vidbee/ui/components/agent-response": `const React=require("react"); exports.AgentResponse=({children,className})=>React.createElement("article",{"data-agent-response":1,className},children);`,
  "@vidbee/ui/components/ui/remote-image": `const React=require("react");
exports.RemoteImage=(props)=>React.createElement("img",{"data-remote-image":props.src||"",className:props.className||"",alt:props.alt||""});
exports.RemoteImageProvider=({children})=>children;`,
  "react-i18next": `exports.useTranslation=()=>({t:(key,opts)=>opts===undefined?key:\`\${key}:\${JSON.stringify(opts)}\`,i18n:{language:"en"}});
exports.Trans=({children})=>children;`,
  sonner: `exports.toast={success:(msg)=>{globalThis.__downloadParity.trace.push(["toast-success",msg]);},error:(msg)=>{globalThis.__downloadParity.trace.push(["toast-error",msg]);},info:(msg)=>{globalThis.__downloadParity.trace.push(["toast-info",msg]);}};`,
  "lucide-react": `const React=require("react");
const Icon=(name)=>(props)=>React.createElement("span",{"data-lucide":name,...(props||{})});
const names=${JSON.stringify([
    "AlertCircle",
    "AlertTriangle",
    "ArrowDown",
    "ArrowUp",
    "Captions",
    "ChevronDown",
    "ChevronRight",
    "Copy",
    "ExternalLink",
    "FileAudio",
    "FolderOpen",
    "Layers",
    "ListFilter",
    "ListPlus",
    "Loader2",
    "MoreHorizontal",
    "Pause",
    "Play",
    "RotateCw",
    "Settings2",
    "Sparkles",
    "Trash2",
    "X",
  ])};
const out={};
for (const n of names) out[n]=Icon(n);
module.exports=new Proxy(out,{get:(target,key)=>Reflect.get(target,key)??Icon(String(key))});`,
  icon: `module.exports=()=>null;`,
  i18next: `const api={use:()=>api,init:()=>Promise.resolve(),t:(key)=>key,on:()=>api,off:()=>api,dir:()=>"ltr",language:"en"};
api.default=api;
module.exports=api;
module.exports.default=api;`,
  "renderer-i18n": `const api={on:()=>api,off:()=>api,use:()=>api,init:()=>Promise.resolve(),t:(k)=>k,language:"en"}; module.exports={default:api}; module.exports.default=api;`,
  "@renderer/lib/ipc": `exports.ipcServices={
history:{getHistoryItems:()=>Promise.resolve([]),removeHistoryItems:(ids)=>{globalThis.__downloadParity.trace.push(["ipc-remove",ids]); return Promise.resolve();},removeHistoryByPlaylist:()=>Promise.resolve(),deleteHistoryFiles:()=>Promise.resolve()},
download:{retryDownload:(id)=>{globalThis.__downloadParity.trace.push(["ipc-retry",id]); return Promise.resolve(true);}},
thumbnail:{getThumbnailPath:(url)=>{globalThis.__downloadParity.trace.push(["thumbnail",url]); return Promise.resolve("/cache");}},
ai:{createAgentThread:(args)=>{globalThis.__downloadParity.trace.push(["create-thread",args]); return Promise.resolve({id:"thread-1"});},
sendAgentMessage:(args)=>{globalThis.__downloadParity.trace.push(["send-message",args]); return Promise.resolve();}},
filesystem:{openPath:(p)=>{globalThis.__downloadParity.trace.push(["open-path",p]); return Promise.resolve("");}},
settings:{openCookiesPane:()=>{globalThis.__downloadParity.trace.push(["open-cookies"]); return Promise.resolve();}},
browserCookies:{inspectCookieHealth:()=>{globalThis.__downloadParity.trace.push(["cookie-health"]); return Promise.resolve({status:"ready",source:"file",sites:[]});},writeCookiesFile:()=>Promise.resolve(true),getExtensionConnection:()=>Promise.resolve({connected:false,sites:[],sources:[]}),setExtensionSourceOrder:(order)=>{globalThis.__downloadParity.trace.push(["extension-order",order]); return Promise.resolve({connected:false,sites:[],sources:[]});},removeExtensionSource:(id)=>{globalThis.__downloadParity.trace.push(["extension-remove",id]); return Promise.resolve({connected:false,sites:[],sources:[]});},getBrowserProfilePath:()=>Promise.resolve("/tmp/cookies"),getBrowserProfiles:()=>Promise.resolve([]),listInstalledBrowsers:()=>Promise.resolve(["chromium"]),validateBrowserProfilePath:()=>Promise.resolve({valid:true})},
fs:{openMacFilesAndFoldersSettings:()=>{globalThis.__downloadParity.trace.push(["open-files-settings"]); return Promise.resolve(true);},openFile:()=>Promise.resolve(true),openPath:(p)=>{globalThis.__downloadParity.trace.push(["open-path",p]); return Promise.resolve("");}},
};`,
  "@renderer/lib/foundation": `exports.foundationClients={
app:{getPlatform:()=>Promise.resolve("linux"),getVersion:()=>Promise.resolve("0.0.0"),getOsVersion:()=>Promise.resolve(""),getDownloaderStatus:()=>Promise.resolve({ready:true}),getYtDlpKernelStatus:()=>Promise.resolve({ready:true}),retryYtDlpKernelPreparation:()=>Promise.resolve(),quit:()=>Promise.resolve(),showMessageBox:()=>Promise.resolve({response:0}),getSiteIcon:()=>Promise.resolve("")},
window:{openUrl:(url)=>{globalThis.__downloadParity.trace.push(["open-url",url]);},minimize:()=>Promise.resolve(),maximize:()=>Promise.resolve(),close:()=>Promise.resolve(),isMaximized:()=>Promise.resolve(false),setAlwaysOnTop:()=>Promise.resolve()},
settings:{getAll:()=>Promise.resolve({}),get:()=>Promise.resolve(""),set:()=>Promise.resolve(),setAll:()=>Promise.resolve(),reset:()=>Promise.resolve(),shouldPromptWhatsNew:()=>Promise.resolve(false),markWhatsNewSeen:()=>Promise.resolve()}};
exports.foundationEffects=()=>({settings:{},app:{},window:{}});
exports.runFoundationEffect=async(_effect,recover)=>{if(recover){return recover(new Error("parity-foundation-recover"));}return undefined;};
exports.isFoundationDeparture=()=>false;`,
  "@vidbee/ui/components/ui/download-content-stack": `const React=require("react");
exports.DownloadContentStack=(props)=>React.createElement("div",{"data-download-stack":1,className:props.className},props.children);
exports.DOWNLOAD_STACK_CHIP_CLASS="chip"; exports.DOWNLOAD_STACK_BUSY_RING_CLASS="ring";`,
  "@vidbee/ui/components/ui/download-logs": `const React=require("react"); exports.DownloadLogs=()=>React.createElement("div",{"data-download-logs":1});`,
  "@vidbee/ui/components/ui/social-media-status": `const React=require("react"); exports.SocialMediaStatus=()=>React.createElement("div",{"data-social-media-status":1});`,
  "@renderer/components/settings/ai-provider-icon": `const React=require("react");
const make=(tag)=>(props)=>React.createElement("span",{"data-ai-icon":tag,...(props||{})});
exports.aiModelIconComponent=()=>make("model");
exports.aiProviderIconComponent=()=>make("provider");
exports.AiProviderIcon=make("provider");`,
  "next-themes": `exports.useTheme=()=>({theme:"light"});`,
  streamdown: `exports.defaultRemarkPlugins=[];`,
  "@vidbee/ui/components/ui/sheet": stubUiProxy,
  "@vidbee/ui/proxy": stubUiProxy,
  "parity-downloads": `const { atom } = require("jotai");
const seed = globalThis.__downloadParitySeed || {};
const buildMap = () => {
  const map = new Map();
  for (const r of seed.records || []) {
    const entryType = r.entryType === "history" ? "history" : "active";
    map.set(entryType + ":" + r.id, { ...r, entryType, progress: entryType === "history" ? undefined : r.progress ?? 0 });
  }
  return map;
};
const downloadRecordsAtom = atom(buildMap());
const downloadsArrayAtom = atom((get) => Array.from(get(downloadRecordsAtom).values()));
const historyDownloadsArrayAtom = atom((get) => get(downloadsArrayAtom).filter((r) => r.entryType === "history"));
const activeDownloadsArrayAtom = atom((get) => get(downloadsArrayAtom).filter((r) => r.entryType === "active"));
const downloadStatsAtom = atom(() => ({ total: (seed.records || []).length, active: 1, completed: 1 }));
const historyStatsAtom = atom(() => ({ total: 1, completed: 1, error: 1 }));
const recordsRevisionAtom = atom(0);
const noop = atom(null, () => undefined);
module.exports = {
  downloadRecordsAtom,
  downloadsArrayAtom,
  historyDownloadsArrayAtom,
  activeDownloadsArrayAtom,
  downloadStatsAtom,
  historyStatsAtom,
  recordsRevisionAtom,
  addDownloadAtom: noop,
  removeDownloadAtom: noop,
  replaceHistoryRecordsAtom: noop,
  clearHistoryRecordsAtom: noop,
  clearHistoryRecordsByStatusAtom: noop,
  removeHistoryRecordsAtom: noop,
  downloadLivePatchesAtom: atom(new Map()),
  ledgerIfBridged: () => undefined,
  bindDownloadLedger: () => undefined,
  onLedgerBind: () => undefined,
  publishLedgerWrite: () => undefined,
};`,
  "parity-store": `const { atom } = require("jotai");
const seed = globalThis.__downloadParitySeed || {};
module.exports = {
  settingsAtom: atom(seed.settings || { browserForCookies: "chromium", cookiesPath: "/tmp/cookies", browserForCookiesProfile: "" }),
  settingsLoadedAtom: atom(true),
  saveSettingAtom: atom(null, (_g, _s, key, val) => { globalThis.__downloadParity.trace.push(["save-setting", key, val]); }),
  saveAllSettingsAtom: atom(null, () => undefined),
  loadSettingsAtom: atom(null, () => undefined),
  enableDownloadNotificationsAtom: atom(true),
  cookieSetupRequestAtom: atom(seed.cookieSetupRequest ?? null),
  cookieSetupAutoPromptedAtom: atom(false),
  extensionConnectionAtom: atom(null),
};`,
  "parity-transcripts": `const { atom } = require("jotai");
module.exports={transcriptMapAtom:atom(new Map()),loadTranscriptMapAtom:atom(null,()=>undefined)};`,
  "parity-live-patch": `const { atom } = require("jotai");
module.exports={downloadLivePatchesAtom:atom(new Map())};`,
  "@vidbee/ui/components/ui/list-marquee-box": stubUiProxy,
  "parity-agent-tasks": `const { atom } = require("jotai");
module.exports = {
  agentTaskMapAtom: atom({}),
  agentTasksByDownloadAtom: atom(() => []),
  agentApprovalPendingAtom: atom(false),
  agentTaskAiSnapshotAtom: atom({ providers: [], prompts: [] }),
};`,
};

export type ParitySandbox = {
  readonly trace: unknown[];
  readonly seed: Record<string, unknown>;
  readonly atom: (key: unknown) => unknown;
  readonly set: (key: unknown) => (value: unknown) => void;
  readonly setRaw: (key: unknown, value: unknown) => void;
  readonly selection: () => Record<string, unknown>;
  readonly originContexts: () => unknown;
  readonly extension: () => unknown;
};

export const createParitySandbox = (seed?: Record<string, unknown>): ParitySandbox => {
  const trace: unknown[] = [];
  const resolvedSeed: Record<string, unknown> = {
    records: seed?.records ?? defaultRecords,
    settings: seed?.settings ?? {
      browserForCookies: "chromium",
      cookiesPath: "/tmp/cookies",
      browserForCookiesProfile: "",
    },
    ...seed,
  };
  const atoms = new Map<string, unknown>([
    ["records", seed?.records ?? []],
    ["downloads", seed?.records ?? []],
    ["settings", seed?.settings ?? { browserForCookies: "none", cookiesPath: "", browserForCookiesProfile: "" }],
  ]);
  const atom = (key: unknown) => {
    const name =
      typeof key === "object" && key !== null && "init" in key
        ? String((key as { init?: unknown }).init)
        : typeof key === "object" && key !== null && "toString" in key
          ? (key as { toString: () => string }).toString()
          : String(key);
    if (atoms.has(name)) return atoms.get(name);
    if (name.includes("settings")) return atoms.get("settings");
    if (name.includes("download") || name.includes("history")) return atoms.get("records");
    return atoms.get("records");
  };
  const setRaw = (key: unknown, value: unknown) => {
    const name =
      typeof key === "object" && key !== null && "init" in key ? String((key as { init?: unknown }).init) : String(key);
    atoms.set(name, value);
    trace.push(["set-atom", name, value]);
  };
  return {
    trace,
    seed: resolvedSeed,
    atom,
    set: (key) => (value) => setRaw(key, value),
    setRaw,
    selection: () => ({
      selected: new Set(seed?.selectedIds ?? ["h1"]),
      selectable: seed?.selectableIds ?? ["h1", "h2"],
      toggle: (id: string) => trace.push(["selection-toggle", id]),
      clear: () => trace.push(["selection-clear"]),
      selectAll: () => trace.push(["selection-all"]),
      contextMenu: (id: string) => trace.push(["selection-menu", id]),
    }),
    originContexts: () => ({
      contextIds: [],
      labelById: new Map([["manual", "manual"]]),
      recordsByContext: new Map(),
      manual: { label: "manual" },
    }),
    extension: () => ({
      connected: false,
      sites: [],
      sources: seed?.extensionSources ?? [],
      browser: undefined,
      activeSourceId: undefined,
      lastSeenAt: undefined,
      loading: false,
      refresh: () => trace.push(["extension-refresh"]),
      reorder: (index: number, destination: number) => trace.push(["extension-reorder", index, destination]),
    }),
  };
};

export const defaultRecords = [
  {
    id: "h1",
    entryType: "history",
    origin: "manual",
    url: "https://example.test/a",
    status: "completed",
    title: "A",
    batchId: "g1",
    playlistId: "g1",
  },
  { id: "q1", entryType: "queue", origin: "manual", url: "https://example.test/q", status: "pending", title: "Q" },
  { id: "h2", entryType: "history", origin: "agent", url: "https://example.test/b", status: "error", title: "B" },
];

export const bundleDownloadTsx = async (entry: string, era: "legacy" | "port"): Promise<string> => {
  const bundleEntry = entry;
  const contents = stripImportMetaGlob(readSource(entry, era));
  const built = await esbuild.build({
    absWorkingDir: root,
    stdin: { contents, resolveDir: path.join(root, path.dirname(entry)), sourcefile: entry, loader: "tsx" },
    bundle: true,
    format: "cjs",
    platform: "node",
    write: false,
    logLevel: "silent",
    jsx: "automatic",
    define: {
      "import.meta.env.DEV": "false",
      "import.meta.env.PROD": "true",
      "import.meta.env.MODE": '"production"',
    },
    alias:
      era === "legacy"
        ? {}
        : {
            "@renderer": path.join(root, "apps/desktop/src/renderer/src"),
            "@shared": path.join(root, "apps/desktop/src/shared"),
            "@vidbee/ui": path.join(root, "packages/ui/src"),
            "@vidbee/downloader-core": path.join(root, "packages/downloader-core/src"),
            "@vidbee/downloader-core-legacy": path.join(root, "packages/downloader-core-legacy/src"),
            "@vidbee/task-queue-legacy": path.join(root, "packages/task-queue-legacy/src"),
            "@vidbee/schema": path.join(root, "packages/schema/src"),
            "@vidbee/i18n": path.join(root, "packages/i18n/src"),
          },
    external: [
      "react",
      "react/jsx-runtime",
      "react-dom/client",
      "jotai",
      "jotai/utils",
      "jotai/vanilla",
      "effect",
      "effect/Effect",
      "effect/*",
      "@tanstack/react-router",
    ],
    plugins: [
      {
        name: "download-tsx-parity",
        setup: (build) => {
          const cookiesParityEntry = bundleEntry.includes("CookiesSetup") || bundleEntry.includes("ExtensionCookie");
          const resolveLegacyGit = (absolutePath: string): { path: string; namespace: "git" } => {
            const rel = repoRelativePath(absolutePath).replace(/\.(tsx|ts|js)$/, "");
            const gitObject = resolveGitObjectPath(rel);
            return { path: gitObject, namespace: "git" };
          };
          build.onResolve({ filter: /lib\/foundation(\.ts)?$/ }, (args) => {
            if (!cookiesParityEntry) {
              return null;
            }
            if (!args.path.replaceAll(path.sep, "/").includes("lib/foundation")) {
              return null;
            }
            return { path: "@renderer/lib/foundation", namespace: "stub" };
          });
          build.onResolve({ filter: /^~/ }, () => ({ path: "icon", namespace: "stub" }));
          build.onResolve({ filter: /^react-i18next$/ }, () => ({ path: "react-i18next", namespace: "stub" }));
          build.onResolve({ filter: /^sonner$/ }, () => ({ path: "sonner", namespace: "stub" }));
          build.onResolve({ filter: /^lucide-react$/ }, () => ({ path: "lucide-react", namespace: "stub" }));
          build.onResolve({ filter: /^i18next$/ }, () => ({ path: "i18next", namespace: "stub" }));
          build.onResolve({ filter: /^next-themes$/ }, () => ({ path: "next-themes", namespace: "stub" }));
          build.onResolve({ filter: /^streamdown$/ }, () => ({ path: "streamdown", namespace: "stub" }));
          build.onResolve({ filter: /^@renderer\/store\/settings$/ }, () => ({
            path: "parity-store",
            namespace: "stub",
          }));
          build.onResolve({ filter: /^@renderer\/store\/cookie-setup$/ }, () => ({
            path: "parity-store",
            namespace: "stub",
          }));
          build.onResolve({ filter: /^@renderer\/store\/downloads$/ }, () => ({
            path: "parity-downloads",
            namespace: "stub",
          }));
          build.onResolve({ filter: /^@renderer\/store\/download-live-patch$/ }, () => ({
            path: "parity-live-patch",
            namespace: "stub",
          }));
          build.onResolve({ filter: /^@renderer\/store\/agent-tasks$/ }, () => ({
            path: "parity-agent-tasks",
            namespace: "stub",
          }));
          build.onResolve({ filter: /^@renderer\/store\/transcripts$/ }, () => ({
            path: "parity-transcripts",
            namespace: "stub",
          }));
          build.onResolve({ filter: /^@renderer\/lib\/foundation$/ }, () => ({
            path: "@renderer/lib/foundation",
            namespace: "stub",
          }));
          build.onResolve({ filter: /^@renderer\/lib\/ipc$/ }, () => ({
            path: "@renderer/lib/ipc",
            namespace: "stub",
          }));
          build.onResolve({ filter: /^@renderer\// }, (args) => {
            if (args.path === "@renderer/components/settings/ai-provider-icon") {
              return { path: "@renderer/components/settings/ai-provider-icon", namespace: "stub" };
            }
            if (era !== "legacy") {
              return null;
            }
            const absolute = path.join(root, "apps/desktop/src/renderer/src", args.path.slice("@renderer/".length));
            return resolveLegacyGit(absolute);
          });
          build.onResolve({ filter: /^@shared\// }, (args) => {
            if (era !== "legacy") {
              return null;
            }
            const absolute = path.join(root, "apps/desktop/src/shared", args.path.slice("@shared/".length));
            return resolveLegacyGit(absolute);
          });
          build.onResolve({ filter: /^@vidbee\// }, (args) => {
            if (
              args.path.startsWith("@vidbee/ui/components/") ||
              args.path === "@vidbee/ui/components/agent-response"
            ) {
              if (stubModules[args.path] !== undefined) {
                return { path: args.path, namespace: "stub" };
              }
              return { path: "@vidbee/ui/proxy", namespace: "stub" };
            }
            if (era !== "legacy") {
              return null;
            }
            const sub = args.path.slice("@vidbee/".length);
            const slash = sub.indexOf("/");
            const pkg = slash === -1 ? sub : sub.slice(0, slash);
            const rest = slash === -1 ? "" : sub.slice(slash + 1);
            const repoFile = vidbeePackageEntry(pkg, rest, "legacy");
            return resolveLegacyGit(path.join(root, repoFile));
          });
          for (const moduleId of Object.keys(stubModules)) {
            build.onResolve({ filter: new RegExp(`^${moduleId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }, () => ({
              path: moduleId,
              namespace: "stub",
            }));
          }
          build.onResolve({ filter: /^@vidbee\/ui\// }, (args) => {
            if (args.path.includes("/lib/") || args.path.includes("/theme")) {
              return null;
            }
            if (stubModules[args.path] !== undefined) {
              return { path: args.path, namespace: "stub" };
            }
            return { path: "@vidbee/ui/proxy", namespace: "stub" };
          });
          build.onResolve({ filter: /^\./ }, (args) => {
            const resolved = path.resolve(args.resolveDir, args.path);
            const relative = path.relative(root, resolved).replaceAll(path.sep, "/");
            if (relative.endsWith("renderer/src/i18n.ts")) {
              return { path: "renderer-i18n", namespace: "stub" };
            }
            if (relative.endsWith("store/settings.ts") || relative.endsWith("store/cookie-setup.ts")) {
              return { path: "parity-store", namespace: "stub" };
            }
            if (relative.endsWith("store/downloads.ts") || relative.endsWith("store/download-ledger-bridge.ts")) {
              return { path: "parity-downloads", namespace: "stub" };
            }
            if (relative.endsWith("store/download-live-patch.ts")) {
              return { path: "parity-live-patch", namespace: "stub" };
            }
            if (relative.includes("ai-provider-icon")) {
              return { path: "@renderer/components/settings/ai-provider-icon", namespace: "stub" };
            }
            if (relative.endsWith("store/agent-tasks.ts")) {
              return { path: "parity-agent-tasks", namespace: "stub" };
            }
            if (relative.endsWith("store/transcripts.ts") || relative.includes("store/transcripts")) {
              return { path: "parity-transcripts", namespace: "stub" };
            }
            if (relative.endsWith("lib/ipc.ts") || relative.endsWith("lib/ipc.tsx")) {
              return { path: "@renderer/lib/ipc", namespace: "stub" };
            }
            if (cookiesParityEntry && relative.includes("/lib/foundation")) {
              return { path: "@renderer/lib/foundation", namespace: "stub" };
            }
            if (era === "legacy") {
              const rel = repoRelativePath(resolved);
              if (rel.startsWith("apps/desktop/") || rel.startsWith("compatibility/") || rel.startsWith("packages/")) {
                return resolveLegacyGit(resolved);
              }
            }
            return null;
          });
          build.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
            contents: stubModules[args.path] ?? stubUiProxy,
            loader: "js",
          }));
          build.onLoad({ filter: /.*/, namespace: "git" }, (args) => {
            if (args.path.endsWith("/i18n.ts")) {
              return {
                contents:
                  'const api={on:()=>api,off:()=>api,use:()=>api,init:()=>Promise.resolve(),t:(k)=>k,language:"en"}; export default api;',
                loader: "ts",
                resolveDir: root,
              };
            }
            if (args.path.endsWith(".json")) {
              return {
                contents: gitText(args.path),
                loader: "json",
                resolveDir: path.dirname(path.join(root, args.path)),
              };
            }
            return {
              contents: stripImportMetaGlob(gitText(args.path)),
              loader: args.path.endsWith(".tsx") ? "tsx" : "ts",
              resolveDir: path.dirname(path.join(root, args.path)),
            };
          });
        },
      },
    ],
  });
  let output = built.outputFiles[0]?.text;
  if (output === undefined) throw new Error(`bundle failed for ${entry} (${era})`);
  output = output
    .replace(/import_meta\d*\.glob\([\s\S]*?\}\)/g, "({})")
    .replace(/import\.meta\.glob\([\s\S]*?\}\)/g, "({})");
  return output;
};

const vmDom = (): Window => {
  const dom = new Window({ url: "https://vidbee.local/" });
  Object.assign(dom.window, {
    IS_REACT_ACT_ENVIRONMENT: true,
    scrollTo: () => undefined,
    scroll: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => true,
    electron: { ipcRenderer: { invoke: async () => undefined, on: () => undefined, removeListener: () => undefined } },
    api: { on: () => undefined, removeListener: () => undefined, send: () => undefined, getPathForFile: () => null },
  });
  return dom;
};

export type MountResult = { markup: string; trace: unknown[] };

const loadBundledExport = (
  code: string,
  exportName: string,
  sandbox: ParitySandbox,
  props: Record<string, unknown>,
  dom: Window
): React.ComponentType<Record<string, unknown>> => {
  const module = { exports: {} as Record<string, unknown> };
  const shimWindow = {
    localStorage: { getItem: () => null, setItem: () => undefined },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => true,
    electron: { ipcRenderer: { invoke: async () => undefined, on: () => undefined, removeListener: () => undefined } },
    api: { on: () => undefined, removeListener: () => undefined, send: () => undefined, getPathForFile: () => null },
  };
  const parityRequire = (request: string) => {
    if (request === "@tanstack/react-router") {
      return tanstackParityBridge;
    }
    if (request === "react" || request === "react/jsx-runtime") {
      return require(request);
    }
    if (request === "react-dom/client") {
      return require("react-dom/client");
    }
    if (request === "jotai" || request === "jotai/utils" || request === "jotai/vanilla") {
      return require(request);
    }
    if (request.startsWith("effect")) {
      return require(request);
    }
    return require(request);
  };
  const context = vm.createContext({
    module,
    exports: module.exports,
    require: parityRequire,
    console,
    process,
    Error,
    TypeError,
    Buffer,
    Event: dom.Event,
    KeyboardEvent: dom.KeyboardEvent,
    MouseEvent: dom.MouseEvent,
    Node: dom.Node,
    Element: dom.Element,
    window: dom.window,
    document: dom.document,
    globalThis: {
      window: dom.window,
      document: dom.document,
      Event: dom.Event,
      KeyboardEvent: dom.KeyboardEvent,
      MouseEvent: dom.MouseEvent,
      Node: dom.Node,
      Element: dom.Element,
      __downloadParity: sandbox,
      __downloadParitySeed: sandbox.seed,
      __props: props,
    },
    __downloadParity: sandbox,
    __downloadParitySeed: sandbox.seed,
    __props: props,
  });
  vm.runInContext(code, context, { filename: "download-tsx-parity.cjs" });
  const component = (context.module as { exports: Record<string, unknown> }).exports[exportName];
  const usable =
    typeof component === "function" ||
    (typeof component === "object" && component !== null && "$$typeof" in (component as object));
  if (!usable) {
    throw new Error(`missing export ${exportName}`);
  }
  return component as React.ComponentType<Record<string, unknown>>;
};

const withDom = async <T>(dom: Window, run: () => Promise<T>): Promise<T> => {
  const priorWindow = globalThis.window;
  const priorDocument = globalThis.document;
  const priorAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.document,
    HTMLElement: dom.HTMLElement,
    HTMLInputElement: dom.HTMLInputElement,
    HTMLButtonElement: dom.HTMLButtonElement,
    Event: dom.Event,
    KeyboardEvent: dom.KeyboardEvent,
    MouseEvent: dom.MouseEvent,
    Node: dom.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  try {
    return await run();
  } finally {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = priorAct;
  }
};

export const mountBundledStrict = async (
  code: string,
  exportName: string,
  props: Record<string, unknown>,
  sandbox: ParitySandbox,
  drive?: (document: Document, trace: unknown[]) => Promise<void> | void,
  entry?: string
): Promise<MountResult> => {
  const dom = vmDom();
  const Component = loadBundledExport(code, exportName, sandbox, props, dom);
  return withDom(dom, async () => {
    resetParityRouterHistory();
    Object.assign(globalThis, { __downloadParity: sandbox, __downloadParitySeed: sandbox.seed });
    const host = dom.document.createElement("div");
    host.id = "parity-root";
    dom.document.body.appendChild(host);
    const root: Root = createRoot(host);
    const store = createStore();
    const tree = React.createElement(
      Provider,
      { store },
      React.createElement(React.StrictMode, null, React.createElement(Component, props))
    );
    await act(async () => {
      root.render(tree);
    });
    await act(async () => {
      for (let attempt = 0; attempt < 40; attempt += 1) {
        if ((dom.document.querySelector("#parity-root")?.childElementCount ?? 0) > 0) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      if (drive) {
        await drive(dom.document, sandbox.trace);
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (host.innerHTML.trim().length > 0) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const markup = host.innerHTML;
    if (!markup.trim()) throw new Error(`empty markup for ${exportName}`);
    await act(async () => root.unmount());
    return { markup, trace: [...sandbox.trace] };
  });
};

export const mountParityPair = async (
  entry: string,
  exportName: string,
  props: Record<string, unknown>,
  drive?: (document: Document, trace: unknown[]) => Promise<void> | void,
  seed?: Record<string, unknown>
): Promise<{ legacy: MountResult; port: MountResult }> => {
  const legacySandbox = createParitySandbox(seed);
  legacySandbox.setRaw({ key: "records" }, seed?.records ?? defaultRecords);
  legacySandbox.setRaw({ key: "settings" }, seed?.settings ?? { browserForCookies: "none", cookiesPath: "" });
  const legacyCode = await bundleDownloadTsx(entry, "legacy");
  const legacy = await mountBundledStrict(legacyCode, exportName, props, legacySandbox, drive, entry);

  const portSandbox = createParitySandbox(seed);
  portSandbox.setRaw({ key: "records" }, seed?.records ?? defaultRecords);
  portSandbox.setRaw({ key: "settings" }, seed?.settings ?? { browserForCookies: "none", cookiesPath: "" });
  const portCode = await bundleDownloadTsx(entry, "port");
  const port = await mountBundledStrict(portCode, exportName, props, portSandbox, drive, entry);

  return { legacy, port };
};

export const normalizeMarkup = (markup: string): string => {
  let normalized = markup.replace(/\s+/g, " ").replace(/<!--.*?-->/g, "");
  const idByValue = new Map<string, string>();
  let nextId = 1;
  const canonicalId = (value: string): string => {
    const existing = idByValue.get(value);
    if (existing !== undefined) {
      return existing;
    }
    const token = `:id${nextId}:`;
    idByValue.set(value, token);
    nextId += 1;
    return token;
  };
  normalized = normalized.replace(/\sid="([^"]*)"/g, (_match, value: string) => ` id="${canonicalId(value)}"`);
  normalized = normalized.replace(/\sfor="([^"]*)"/g, (_match, value: string) => ` for="${canonicalId(value)}"`);
  return normalized.trim();
};
