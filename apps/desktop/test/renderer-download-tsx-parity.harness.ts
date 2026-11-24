import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import * as esbuild from "esbuild";
import { Window } from "happy-dom";
import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Provider, createStore } from "jotai";

const root = process.cwd();
const base = "f28d553c";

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
  const normalized = repoRelative.replaceAll(path.sep, "/").replace(/\.(tsx|ts|js)$/, "");
  const candidates = [
    `${normalized}.tsx`,
    `${normalized}.ts`,
    `${normalized}.js`,
    `${normalized}/index.tsx`,
    `${normalized}/index.ts`,
  ];
  const tree = gitTreePaths();
  for (const candidate of candidates) {
    if (tree.has(candidate)) {
      return candidate;
    }
  }
  throw new Error(`legacy git missing at ${base}: ${normalized} (tried ${candidates.join(", ")})`);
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
const pass=(tag)=>(props)=>{const extras=tag==="Switch"?{onClick:()=>props?.onToggle?.()}:{};return React.createElement("div",{"data-ui-stub":tag,...(props||{}),...extras},props&&props.children);};
const exportsObject={};
for (const name of ${JSON.stringify(uiStubNames)}) {
  exportsObject[name]=pass(name);
}
module.exports=exportsObject;`;

const childComponentStub = `const React=require("react");
const make=(tag)=>(props)=>React.createElement("div",{"data-stub-child":tag,...(props||{})},props&&props.children);
const names=["DownloadDialog","PlaylistDownload","SingleVideoDownload","CookiesSetupDialog","DownloadItem","default"];
const out={};
for (const name of names) out[name]=make(name);
module.exports=out;`;

const rendererUiStubKeys = [
  "@renderer/components/ui/button",
  "@renderer/components/ui/card",
  "@renderer/components/ui/checkbox",
  "@renderer/components/ui/dialog",
  "@renderer/components/ui/dropdown-menu",
  "@renderer/components/ui/input",
  "@renderer/components/ui/badge",
  "@renderer/components/ui/item",
  "@renderer/components/ui/select",
  "@renderer/components/ui/tooltip",
  "@renderer/components/ui/scroll-area",
  "@renderer/components/ui/context-menu",
  "@renderer/components/ui/accordion",
  "@renderer/components/ui/label",
  "@renderer/components/ui/switch",
  "@renderer/components/ui/progress",
  "@renderer/components/ui/radio-group",
  "@renderer/components/ui/tabs",
] as const;

const rendererUiStubSuffix: Record<string, string> = Object.fromEntries(
  rendererUiStubKeys.map((key) => [key.replace(/^@renderer\//, ""), key])
);

const stubModules: Record<string, string> = {
  child: childComponentStub,
  "@renderer/components/ui/button": stubUiProxy,
  "@renderer/components/ui/card": stubUiProxy,
  "@renderer/components/ui/checkbox": stubUiProxy,
  "@renderer/components/ui/dialog": stubUiProxy,
  "@renderer/components/ui/dropdown-menu": stubUiProxy,
  "@renderer/components/ui/input": stubUiProxy,
  "@renderer/components/ui/badge": stubUiProxy,
  "@renderer/components/ui/item": stubUiProxy,
  "@renderer/components/ui/select": stubUiProxy,
  "@renderer/components/ui/tooltip": stubUiProxy,
  "@renderer/components/ui/scroll-area": stubUiProxy,
  "@renderer/lib/utils": `module.exports={cn:(...parts)=>parts.filter(Boolean).join(" ")};`,
  "@vidbee/ui/components/ui/download-empty-state": stubUiProxy,
  "@vidbee/ui/components/ui/download-filter-bar": stubUiProxy,
  "@vidbee/ui/components/ui/download-queue-status": stubUiProxy,
  "@vidbee/ui/components/ui/download-selection-toolbar": stubUiProxy,
  "@vidbee/ui/components/ui/download-platform-icon": stubUiProxy,
  "@vidbee/ui/components/ui/download-record-context-menu": `const React=require("react"); exports.DownloadRecordContextMenuItems=(props)=>React.createElement("div",{"data-record-menu":1},props.children);`,
  "@vidbee/ui/components/ui/time-range-options": stubUiProxy,
  "@vidbee/ui/components/ui/feedback-link-buttons": stubUiProxy,
  "@vidbee/ui/components/agent-response": `const React=require("react"); exports.AgentResponse=({children,className})=>React.createElement("article",{"data-agent-response":1,className},children);`,
  "@vidbee/ui/components/ui/remote-image": `const React=require("react");
exports.RemoteImage=(props)=>React.createElement("img",{"data-remote-image":props.src||"",className:props.className||"",alt:props.alt||""});
exports.RemoteImageProvider=({children})=>children;`,
  "@vidbee/ui/lib/download-platform": `exports.ALL_DOWNLOAD_PLATFORM_FILTER="all";
exports.downloadPlatformDisplayLabel=()=>"all";
exports.listDownloadPlatformCounts=()=>[{key:"all",count:1}];
exports.matchesDownloadPlatformFilter=()=>true;`,
  "@vidbee/ui/lib/download-queue-progress": `exports.getDownloadQueueProgress=()=>0;`,
  "@vidbee/ui/lib/download-transfer-target": `exports.prepareDownloadTransferTarget=async()=>undefined; exports.registerDownloadTransferLocator=()=>()=>undefined;`,
  "@vidbee/ui/lib/url-kind": `exports.isBrowserOpenableUrl=(url)=>typeof url==="string"&&url.startsWith("http");`,
  "@vidbee/ui/lib/saved-social-profile-groups": `exports.indexOnlyFansChatOwners=()=>new Map();
exports.indexSavedSocialProfileGroups=()=>new Map();
exports.SavedSocialProfileGroup={};`,
  "react-i18next": `exports.useTranslation=()=>({t:(key,opts)=>opts===undefined?key:\`\${key}:\${JSON.stringify(opts)}\`,i18n:{language:"en"}});
exports.Trans=({children})=>children;`,
  sonner: `exports.toast={success:(msg)=>{globalThis.__downloadParity.trace.push(["toast-success",msg]);},error:(msg)=>{globalThis.__downloadParity.trace.push(["toast-error",msg]);},info:(msg)=>{globalThis.__downloadParity.trace.push(["toast-info",msg]);}};`,
  "@tanstack/react-router": `exports.useNavigate=()=>async(opts)=>{globalThis.__downloadParity.trace.push(["navigate",opts]);};`,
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
  "playlist-expanded": `exports.usePlaylistExpanded=()=>({expanded:new Set(),toggle:(id)=>{globalThis.__downloadParity.trace.push(["expand-toggle",id]);}});`,
  i18next: `const api={use:()=>api,init:()=>Promise.resolve(),t:(key)=>key,on:()=>api,off:()=>api,dir:()=>"ltr",language:"en"};
api.default=api;
module.exports=api;
module.exports.default=api;`,
  "renderer-i18n": `const api={on:()=>api,off:()=>api,use:()=>api,init:()=>Promise.resolve(),t:(k)=>k,language:"en"}; module.exports={default:api}; module.exports.default=api;`,
  "ai-troubleshoot": `const Effect=require("effect/Effect");
exports.runDownloadTroubleshoot=()=>Effect.sync(()=>{globalThis.__downloadParity.trace.push(["troubleshoot-run"]);});`,
  "@renderer/lib/ipc": `exports.ipcServices={
history:{getHistoryItems:()=>Promise.resolve([]),removeHistoryItems:(ids)=>{globalThis.__downloadParity.trace.push(["ipc-remove",ids]); return Promise.resolve();},removeHistoryByPlaylist:()=>Promise.resolve(),deleteHistoryFiles:()=>Promise.resolve()},
thumbnail:{getThumbnailPath:(url)=>{globalThis.__downloadParity.trace.push(["thumbnail",url]); return Promise.resolve("/cache");}},
ai:{createAgentThread:(args)=>{globalThis.__downloadParity.trace.push(["create-thread",args]); return Promise.resolve({id:"thread-1"});},
sendAgentMessage:(args)=>{globalThis.__downloadParity.trace.push(["send-message",args]); return Promise.resolve();}},
filesystem:{openPath:(p)=>{globalThis.__downloadParity.trace.push(["open-path",p]); return Promise.resolve("");}},
settings:{openCookiesPane:()=>{globalThis.__downloadParity.trace.push(["open-cookies"]); return Promise.resolve();}},
browserCookies:{inspectCookieHealth:()=>Promise.resolve({status:"ready",source:"file",sites:[]}),writeCookiesFile:()=>Promise.resolve(true),getExtensionConnection:()=>Promise.resolve({connected:false,sites:[],sources:[]}),setExtensionSourceOrder:(order)=>{globalThis.__downloadParity.trace.push(["extension-order",order]); return Promise.resolve({connected:false,sites:[],sources:[]});},removeExtensionSource:(id)=>{globalThis.__downloadParity.trace.push(["extension-remove",id]); return Promise.resolve({connected:false,sites:[],sources:[]});},getBrowserProfilePath:()=>Promise.resolve("/tmp/cookies"),getBrowserProfiles:()=>Promise.resolve([]),listInstalledBrowsers:()=>Promise.resolve(["chromium"]),validateBrowserProfilePath:()=>Promise.resolve({valid:true})},
fs:{openMacFilesAndFoldersSettings:()=>{globalThis.__downloadParity.trace.push(["open-files-settings"]); return Promise.resolve(true);},openFile:()=>Promise.resolve(true),openPath:(p)=>{globalThis.__downloadParity.trace.push(["open-path",p]); return Promise.resolve("");}},
};`,
  "@renderer/lib/logger": `exports.logger={error:(...args)=>{globalThis.__downloadParity.trace.push(["log-error",...args]);}};`,
  "@renderer/lib/foundation": `exports.foundationClients={
app:{getPlatform:()=>Promise.resolve("linux"),getVersion:()=>Promise.resolve("0.0.0"),getOsVersion:()=>Promise.resolve(""),getDownloaderStatus:()=>Promise.resolve({ready:true}),getYtDlpKernelStatus:()=>Promise.resolve({ready:true}),retryYtDlpKernelPreparation:()=>Promise.resolve(),quit:()=>Promise.resolve(),showMessageBox:()=>Promise.resolve({response:0}),getSiteIcon:()=>Promise.resolve("")},
window:{openUrl:(url)=>{globalThis.__downloadParity.trace.push(["open-url",url]);},minimize:()=>Promise.resolve(),maximize:()=>Promise.resolve(),close:()=>Promise.resolve(),isMaximized:()=>Promise.resolve(false),setAlwaysOnTop:()=>Promise.resolve()},
settings:{getAll:()=>Promise.resolve({}),get:()=>Promise.resolve(""),set:()=>Promise.resolve(),setAll:()=>Promise.resolve(),reset:()=>Promise.resolve(),shouldPromptWhatsNew:()=>Promise.resolve(false),markWhatsNewSeen:()=>Promise.resolve()}};
exports.foundationEffects=()=>({settings:{},app:{},window:{}});
exports.runFoundationEffect=async(_effect,recover)=>{if(recover){return recover(new Error("parity-foundation-recover"));}return undefined;};
exports.isFoundationDeparture=()=>false;`,
  "@renderer/lib/plain-translate": `exports.plainTranslate=(key)=>key;`,
  "@renderer/lib/url": `exports.withDesktopUtm=(url)=>url;`,
  "@renderer/lib/local-file-link": `exports.parseLocalFileLink=()=>null; exports.remarkDesktopFileLinks=()=>undefined;`,
  "@renderer/lib/download-error-guidance": `exports.getDownloadErrorGuidance=(error)=>error;`,
  "@renderer/components/ui/context-menu": stubUiProxy,
  "@renderer/components/ui/accordion": stubUiProxy,
  "@renderer/components/ui/label": stubUiProxy,
  "@renderer/components/ui/switch": stubUiProxy,
  "@renderer/components/ui/progress": stubUiProxy,
  "@renderer/components/ui/radio-group": stubUiProxy,
  "@renderer/components/ui/tabs": stubUiProxy,
  "@vidbee/downloader-core/cookie-setup": `exports.getCookieSetupFailureKind=()=>undefined;
exports.unconfiguredCookieHealth=()=>({status:"unconfigured",source:"none",sites:[]});
exports.configuredCookieHealth=()=>({status:"ready",source:"file",sites:[]});
exports.listSelectableCookieBrowsers=()=>["none","chromium","firefox"];
exports.isWindowsBlockedCookieBrowser=()=>false;
exports.COOKIES_GUIDE_URL="https://guide";exports.VIDBEE_EXTENSION_CHROME_URL="https://chrome";`,
  "@vidbee/downloader-core/browser-cookies-setting": `exports.parseBrowserCookiesSetting=()=>{const seed=globalThis.__downloadParitySeed?.settings;const raw=seed&&seed.browserForCookies;if(typeof raw==="string"&&raw.startsWith("{")){return JSON.parse(raw);}return {browser:"chromium",profile:"/tmp/cookies"};};
exports.buildBrowserCookiesSetting=(browser,profile)=>({browser,profile});`,
  "@vidbee/ui/lib/download-platform": `exports.LOCAL_DOWNLOAD_PLATFORM_KEY="local";
exports.resolveDownloadPlatform=(url)=>({key:typeof url==="string"&&url.startsWith("https://")?"remote":"local"});
exports.ALL_DOWNLOAD_PLATFORM_FILTER="all";
exports.downloadPlatformDisplayLabel=()=>"all";
exports.listDownloadPlatformCounts=()=>[{key:"all",count:1}];
exports.matchesDownloadPlatformFilter=()=>true;`,
  "@vidbee/ui/components/ui/download-content-stack": `exports.DOWNLOAD_STACK_CHIP_CLASS="chip"; exports.DOWNLOAD_STACK_BUSY_RING_CLASS="ring";`,
  "@renderer/components/settings/ai-provider-icon": `const React=require("react");
const make=(tag)=>(props)=>React.createElement("span",{"data-ai-icon":tag,...(props||{})});
exports.aiModelIconComponent=()=>make("model");
exports.aiProviderIconComponent=()=>make("provider");
exports.AiProviderIcon=make("provider");`,
  "@renderer/lib/ai-prompt-label": `exports.aiPromptLabel=()=>"label";`,
  "cookies-setup-dialog-model": `exports.cookiesSetupDialogCanRetry=()=>false; exports.cookiesSetupDialogFooterLabel=()=>"ok";`,
  "legacy-document": `exports.getDesktopDocument=()=>({owner:{invokePromise:()=>Promise.resolve()},runtime:{contextEffect:Promise.resolve()}});`,
  "@renderer/hooks/use-download-selection": `const React=require("react");
exports.useDownloadSelection=(orderedIds=[],rangeIds=[])=>{const [selectedIds,setSelectedIds]=React.useState(()=>new Set(orderedIds.slice(0,1)));
const allSelected=orderedIds.length>0&&orderedIds.every((id)=>selectedIds.has(id));
return{allSelected,clearSelection:()=>setSelectedIds(new Set()),selectAll:()=>setSelectedIds(new Set(orderedIds)),selectedIds,selectIds:(ids)=>setSelectedIds(new Set(ids)),selectItem:(id)=>setSelectedIds((prev)=>{const next=new Set(prev);next.add(id);return next;}),setSelectedIds,toggleSelectAll:()=>{}};};`,
  "@renderer/hooks/use-download-origin-contexts": `exports.useDownloadOriginContexts=()=>({contextIds:[],labelById:new Map(),recordsByContext:new Map(),...(globalThis.__downloadParity.originContexts&&globalThis.__downloadParity.originContexts())});`,
  "@renderer/hooks/use-extension-cookie-connection": `exports.useExtensionCookieConnection=()=>{const c=globalThis.__downloadParity.extension();return{connected:Boolean(c.connected),sites:c.sites||[],sources:c.sources||[],browser:c.browser,activeSourceId:c.activeSourceId,lastSeenAt:c.lastSeenAt};};`,
  "@renderer/components/feedback/FeedbackLinks": `const React=require("react"); exports.useAppInfo=()=>({version:"0",platform:"linux"}); exports.FeedbackLinkButtons=()=>React.createElement("div",{"data-feedback-links":1});`,
  "ai-prompts": `exports.AI_CHAT_PROMPT_ID="chat-prompt";`,
  "renderer-download-program": `exports.originContextRecords=()=>[]; exports.sameContextRecords=()=>true;`,
  "playlist-group-presentation-parity": `exports.aggregatePlaylistGroupPercent=(records,_patches,total)=>{let sum=0;for(const r of records){if(r.status==="completed")sum+=1;}return total>0?Math.min((sum/total)*100,100):0;};exports.playlistGroupRecordIsActive=(r)=>["pending","downloading","active"].includes(r.status);exports.playlistGroupActiveStatuses=["pending","downloading","active"];`,
  "cookies-dialog-presentation-parity": `exports.cookiesSetupDialogCanRetry=(id,ready)=>Boolean(id)&&ready;exports.cookiesSetupFailureDescription=(_k,t)=>t("download.cookiesSetupNeeded");`,
  "advanced-options-presentation-parity": `exports.advancedOptionsWrappedInAccordion=(show)=>show;exports.advancedOptionsNextDownloadSubs=(value,next)=>next;`,
  "playlist-download-presentation-parity": `exports.materializePlaylistSelection=()=>[];`,
  "single-video-presentation-parity": `exports.singleVideoFormatDurationLabel=()=>""; exports.singleVideoCodecShortName=()=>"";`,
  "format-presentation": `exports.filterFormatsByType=()=>[]; exports.getDisplayFormats=()=>({videoFormats:[],audioFormats:[]});`,
  "audio-format-preferences": `exports.pickPreferredAudioFormatId=()=>"";`,
  "next-themes": `exports.useTheme=()=>({theme:"light"});`,
  streamdown: `exports.defaultRemarkPlugins=[];`,
  "stub-unified-history-home": `const React=require("react");
exports.UnifiedDownloadHistory=(props)=>React.createElement("div",{"data-unified-history-shell":1,"data-open-settings":String(typeof props.onOpenSettings==="function")});`,
  "@shared/agent-chat": `exports.AGENT_WORKSPACE_ID="agent-workspace";`,
  "@shared/constants": `exports.APP_PROTOCOL_SCHEME="vidbee://";`,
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
  cookieSetupRequestAtom: atom(null),
  cookieSetupAutoPromptedAtom: atom(false),
  extensionConnectionAtom: atom(null),
};`,
  "parity-transcripts": `const { atom } = require("jotai");
module.exports={transcriptMapAtom:atom(new Map()),loadTranscriptMapAtom:atom(null,()=>undefined)};`,
  "parity-live-patch": `const { atom } = require("jotai");
module.exports={downloadLivePatchesAtom:atom(new Map())};`,
  "@tanstack/react-virtual": `exports.useVirtualizer=()=>({getVirtualItems:()=>[],getTotalSize:()=>0,measure:()=>undefined,scrollToOffset:()=>undefined,measureElement:()=>undefined});`,
  "@vidbee/ui/components/ui/list-marquee-box": stubUiProxy,
  "@vidbee/ui/lib/list-marquee": `exports.isListIgnoreTarget=()=>false;`,
  "@vidbee/ui/lib/use-list-marquee": `exports.useListMarqueeSelection=()=>({dragging:false,box:null,onPointerDown:()=>{},onPointerMove:()=>{},onPointerUp:()=>{}});`,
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
    settings: seed?.settings ?? { browserForCookies: "chromium", cookiesPath: "/tmp/cookies", browserForCookiesProfile: "" },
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
      typeof key === "object" && key !== null && "init" in key
        ? String((key as { init?: unknown }).init)
        : String(key);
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
    ],
    plugins: [
      {
        name: "download-tsx-parity",
        setup: (build) => {
          const cookiesParityEntry =
            bundleEntry.includes("CookiesSetup") || bundleEntry.includes("ExtensionCookie");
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
          build.onResolve({ filter: /\.tsx?$/ }, (args) => {
            const normalized = args.path.replaceAll(path.sep, "/");
            for (const [suffix, key] of Object.entries(rendererUiStubSuffix)) {
              if (normalized.endsWith(`${suffix}.tsx`) || normalized.endsWith(`${suffix}.ts`)) {
                return { path: key, namespace: "stub" };
              }
            }
            return null;
          });
          build.onResolve({ filter: /^~/ }, () => ({ path: "icon", namespace: "stub" }));
          build.onResolve({ filter: /^react-i18next$/ }, () => ({ path: "react-i18next", namespace: "stub" }));
          build.onResolve({ filter: /^sonner$/ }, () => ({ path: "sonner", namespace: "stub" }));
          build.onResolve({ filter: /^@tanstack\/react-router$/ }, () => ({
            path: "@tanstack/react-router",
            namespace: "stub",
          }));
          build.onResolve({ filter: /^lucide-react$/ }, () => ({ path: "lucide-react", namespace: "stub" }));
          build.onResolve({ filter: /^i18next$/ }, () => ({ path: "i18next", namespace: "stub" }));
          build.onResolve({ filter: /^next-themes$/ }, () => ({ path: "next-themes", namespace: "stub" }));
          build.onResolve({ filter: /^streamdown$/ }, () => ({ path: "streamdown", namespace: "stub" }));
          build.onResolve({ filter: /^@tanstack\/react-virtual$/ }, () => ({
            path: "@tanstack/react-virtual",
            namespace: "stub",
          }));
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
          for (const moduleId of Object.keys(stubModules)) {
            build.onResolve({ filter: new RegExp(`^${moduleId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }, () => ({
              path: moduleId,
              namespace: "stub",
            }));
          }
          build.onResolve({ filter: /^@vidbee\/ui\// }, (args) => ({
            path: stubModules[args.path] !== undefined ? args.path : "@vidbee/ui/proxy",
            namespace: "stub",
          }));
          build.onResolve({ filter: /^\./ }, (args) => {
            const resolved = path.resolve(args.resolveDir, args.path);
            const relative = path.relative(root, resolved).replaceAll(path.sep, "/");
            const entryBase = path.basename(bundleEntry);
            const targetBase = path.basename(relative);
            if (
              bundleEntry.endsWith("Home.tsx") &&
              (relative.includes("UnifiedDownloadHistory") || args.path.includes("UnifiedDownloadHistory"))
            ) {
              return { path: "stub-unified-history-home", namespace: "stub" };
            }
            if (relative.includes("playlist-expanded-state") || args.path.includes("playlist-expanded-state")) {
              return { path: "playlist-expanded", namespace: "stub" };
            }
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
            if (relative.includes("ai-prompt-label")) {
              return { path: "@renderer/lib/ai-prompt-label", namespace: "stub" };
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
            if (relative.includes("legacy/document.ts")) {
              return { path: "legacy-document", namespace: "stub" };
            }
            if (relative.includes("RendererDownload.program")) {
              return { path: "renderer-download-program", namespace: "stub" };
            }
            if (relative.includes("use-extension-cookie-connection")) {
              return { path: "@renderer/hooks/use-extension-cookie-connection", namespace: "stub" };
            }
            if (relative.includes("AiTroubleshoot.program") || args.path.includes("AiTroubleshoot.program")) {
              return { path: "ai-troubleshoot", namespace: "stub" };
            }
            if (relative.includes("compatibility/shared/ai-prompts") || relative.includes("ai-prompts")) {
              return { path: "ai-prompts", namespace: "stub" };
            }
            if (relative.includes("format-presentation")) {
              return { path: "format-presentation", namespace: "stub" };
            }
            if (relative.includes("audio-format-preferences")) {
              return { path: "audio-format-preferences", namespace: "stub" };
            }
            if (relative.includes("PlaylistDownloadGroupPresentation.model")) {
              return { path: "playlist-group-presentation-parity", namespace: "stub" };
            }
            if (relative.includes("CookiesSetupDialogPresentation.model")) {
              return { path: "cookies-dialog-presentation-parity", namespace: "stub" };
            }
            if (relative.includes("AdvancedOptionsPresentation.model")) {
              return { path: "advanced-options-presentation-parity", namespace: "stub" };
            }
            if (relative.includes("PlaylistDownloadPresentation.model")) {
              return { path: "playlist-download-presentation-parity", namespace: "stub" };
            }
            if (relative.includes("SingleVideoDownloadPresentation.model")) {
              return { path: "single-video-presentation-parity", namespace: "stub" };
            }
            if (relative.includes("/skills/") || args.path.includes("SKILL.md")) {
              return { path: "child", namespace: "stub" };
            }
            if (
              targetBase !== entryBase &&
              ["DownloadDialog", "PlaylistDownload", "SingleVideoDownload", "CookiesSetupDialog", "DownloadItem"].some(
                (segment) => relative.includes(segment)
              )
            ) {
              return { path: "child", namespace: "stub" };
            }
            if (era === "legacy") {
              const rel = repoRelativePath(resolved);
              if (rel.startsWith("apps/desktop/") || rel.startsWith("compatibility/")) {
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
  const context = vm.createContext({
    module,
    exports: module.exports,
    require,
    console,
    process,
    Error,
    TypeError,
    Buffer,
    window: dom.window,
    document: dom.document,
    globalThis: {
      window: dom.window,
      document: dom.document,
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
    Object.assign(globalThis, {
      window: priorWindow,
      document: priorDocument,
      IS_REACT_ACT_ENVIRONMENT: priorAct,
    });
  }
};

export const mountBundledStrict = async (
  code: string,
  exportName: string,
  props: Record<string, unknown>,
  sandbox: ParitySandbox,
  drive?: (document: Document, trace: unknown[]) => Promise<void> | void
): Promise<MountResult> => {
  const dom = vmDom();
  const Component = loadBundledExport(code, exportName, sandbox, props, dom);
  return withDom(dom, async () => {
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
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (drive) await drive(dom.document, sandbox.trace);
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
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
  const legacy = await mountBundledStrict(legacyCode, exportName, props, legacySandbox, drive);

  const portSandbox = createParitySandbox(seed);
  portSandbox.setRaw({ key: "records" }, seed?.records ?? defaultRecords);
  portSandbox.setRaw({ key: "settings" }, seed?.settings ?? { browserForCookies: "none", cookiesPath: "" });
  const portCode = await bundleDownloadTsx(entry, "port");
  const port = await mountBundledStrict(portCode, exportName, props, portSandbox, drive);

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