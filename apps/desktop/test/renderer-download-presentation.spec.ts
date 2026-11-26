import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { it } from "@effect/vitest";
import { buildBrowserCookiesSetting } from "@vidbee/downloader-core/browser-cookies-setting";
import { unconfiguredCookieHealth } from "@vidbee/downloader-core/cookie-setup";
import { normalizeSavedFileName } from "@vidbee/downloader-core/download-file";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { buildSync } from "esbuild";
import { Window } from "happy-dom";
import {
  agentTaskDistinctChipIndices,
  agentTaskFallbackTitle,
} from "../src/renderer/src/components/download/AgentTaskIndicatorPresentation.model.js";
import { runDownloadTroubleshoot } from "../src/renderer/src/components/download/AiTroubleshoot.program.js";
import {
  cookiesSetupDialogCanRetry,
  cookiesSetupFailureDescription,
} from "../src/renderer/src/components/download/CookiesSetupDialogPresentation.model.js";
import {
  runOptimisticOneClickDownload,
  runSingleVideoDialogDownload,
} from "../src/renderer/src/components/download/DownloadDialog.strict.js";
import { isEditableKeyboardTarget } from "../src/renderer/src/components/download/DownloadEditableTarget.web.model.js";
import {
  downloadHistoryVirtualOverscan,
  estimateDownloadHistoryRowSize,
} from "../src/renderer/src/components/download/DownloadHistoryVirtualListPresentation.model.js";
import { downloadItemControls } from "../src/renderer/src/components/download/DownloadItem.strict.js";
import { cookieFailureGuidanceCopy } from "../src/renderer/src/components/download/DownloadParseError.model.js";
import { defaultShowAddToPlaylist } from "../src/renderer/src/components/download/DownloadRecordMenu.model.js";
import {
  downloadHistorySourceFilterOptions,
  resolveDownloadExtensionModel,
  savedFileExtension,
  tryFileOperationPaths,
  uniqueStringIds,
} from "../src/renderer/src/components/download/DownloadRowOperations.model.js";
import {
  isRemoteDownloadUrl,
  runSelectionBulkRetry,
  selectionContextRemoteLinks,
  selectionRemoteUrlPredicate,
} from "../src/renderer/src/components/download/DownloadSelectionContextMenuPresentation.model.js";
import {
  downloadTaskTreeDepthPresentation,
  downloadTaskTreeShowsRecord,
} from "../src/renderer/src/components/download/DownloadTaskTreePresentation.model.js";
import { aggregatePlaylistGroupPercent } from "../src/renderer/src/components/download/PlaylistDownloadGroupPresentation.model.js";
import { materializePlaylistSelection } from "../src/renderer/src/components/download/PlaylistDownloadPresentation.model.js";
import {
  singleVideoCodecShortName,
  singleVideoFormatDurationLabel,
} from "../src/renderer/src/components/download/SingleVideoDownloadPresentation.model.js";
import {
  downloadHistoryBackgroundClickClearsSelection,
  downloadHistoryConfirmDialogCopy,
  downloadHistoryContextMenuSelectDecision,
  downloadHistoryFilteredRecords,
  downloadHistoryPruneSelectedIds,
  downloadHistoryRangeIds,
  downloadHistorySelectableIds,
  downloadHistorySelectedRecords,
  downloadHistorySelectionKeyAction,
  downloadHistoryVisibleIds,
  runDownloadHistoryConfirmAction,
  shouldResetDownloadPlatformFilter,
} from "../src/renderer/src/components/download/UnifiedDownloadHistoryPresentation.model.js";
import { playlistPreviewFacts } from "../src/renderer/src/components/playlist/PlaylistPreview.model.js";
import {
  applyCookieBrowser,
  CookieSetupFailure,
  cookiesSetupSelectedBrowserValue,
  cookiesSetupShowProfileField,
  detectCookieProfile,
  loadCookiePlatform,
  openCookieFilesSettings,
  openCookieLink,
  refreshCookieHealth,
  saveCookieSetting,
  selectCookieFile,
  validateCookieProfile,
} from "../src/renderer/src/components/settings/CookiesSetupPanelPresentation.model.js";
import {
  cookieBrowserLabel,
  cookieHealthBadgeLabel,
  cookieHealthBadgeVariant,
  cookiesHealthDescription,
  cookiesSourceLabel,
} from "../src/renderer/src/components/settings/CookiesSetupPresentation.model.js";
import {
  isDuplicateExtensionCookieSource,
  moveExtensionCookieSource,
  nextExtensionSourceOrder,
} from "../src/renderer/src/components/settings/ExtensionCookiesPresentation.model.js";
import {
  buildDesktopLocalImagePrefixes,
  desktopLocalImagePrefixes,
  thumbnailCachePath,
} from "../src/renderer/src/components/ui/RemoteImage.model.js";
import { mergeDesktopRemarkPlugins } from "../src/renderer/src/components/ui/ResponsePresentation.model.js";
import {
  advancedOptionsNextDownloadSubs,
  advancedOptionsWrappedInAccordion,
} from "../src/renderer/src/components/video/AdvancedOptionsPresentation.model.js";
import { homeDownloadHistoryProps } from "../src/renderer/src/pages/HomePresentation.model.js";
import { APP_PROTOCOL_SCHEME } from "../src/shared/constants.js";
import { buildVideoInfoDownloadMetadata } from "../src/shared/utils/video-info-metadata.js";
import { rCases } from "./desktop-downloads-characterization/continuation-r.mjs";

const compileSource = (contents: string, options: { loader: "ts" | "tsx"; format: "cjs" }) => {
  const output = buildSync({ stdin: { contents, loader: options.loader }, format: options.format, write: false });
  const code = output.outputFiles[0]?.text;
  assert.ok(code, "type erasure produced no output");
  return { code };
};

const root = process.cwd();
const base = "f28d553c";

const gitShow = (path: string) => execFileSync("git", ["show", `${base}:${path}`], { cwd: root, encoding: "utf8" });

const legacyEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target && target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tagName = target.tagName;
  return tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT";
};

it("strict row helpers match the pre-port bundle", async () => {
  const tryLegacy = async () => {
    const paths = ["/a", "/b"];
    for (const filePath of paths) {
      if (filePath === "/b") return true;
    }
    return false;
  };
  assert.equal(
    await Effect.runPromise(tryFileOperationPaths(["/a", "/b"], (path) => Effect.succeed(path === "/b"))),
    await tryLegacy()
  );
  const legacyGetSavedFileExtension = (fileName?: string): string | undefined => {
    const normalized = normalizeSavedFileName(fileName);
    if (!normalized) return undefined;
    if (!normalized.includes(".")) return undefined;
    return normalized.split(".").pop()?.toLowerCase();
  };
  for (const sample of ["clip.MP4", "title.f137.mp4", " spaced.webm ", "noext"]) {
    assert.equal(savedFileExtension(sample), legacyGetSavedFileExtension(sample));
  }
  assert.equal(resolveDownloadExtensionModel({ type: "audio" }), "mp3");
});

it("playlist preview facts match pre-port ordering", () => {
  const playlist = { entryCount: 4, title: "fixture" } as Parameters<typeof playlistPreviewFacts>[0];
  const entries = [
    { index: 2 } as Parameters<typeof playlistPreviewFacts>[1][0],
    { index: 5 } as Parameters<typeof playlistPreviewFacts>[1][0],
  ];
  const facts = playlistPreviewFacts(playlist, entries);
  assert.equal(facts.totalCount, 4);
  assert.equal(facts.selectedCount, 2);
  assert.equal(facts.firstIndex, 2);
  assert.equal(facts.lastIndex, 5);
});

it("cookie and menu presentation copies match legacy switches", () => {
  const t = (key: string) => key;
  assert.equal(cookieFailureGuidanceCopy("stale", t), "download.cookiesSetupStale");
  assert.equal(cookieBrowserLabel("none", t), "settings.none");
  assert.equal(
    cookieHealthBadgeLabel({ status: "invalid" } as Parameters<typeof cookieHealthBadgeLabel>[0], t),
    "settings.cookiesSetup.statusInvalid"
  );
  assert.equal(defaultShowAddToPlaylist(undefined), true);
  assert.equal(defaultShowAddToPlaylist(false), false);
  assert.equal(mergeDesktopRemarkPlugins([1], undefined, 2).length, 2);
  const health = { status: "unconfigured", source: "none", sites: [] } as Parameters<typeof cookiesSourceLabel>[0];
  assert.equal(cookiesSourceLabel(health, undefined, t), "settings.cookiesSetup.statusNotConfigured");
  assert.equal(cookiesHealthDescription(health, t), "settings.cookiesSetup.statusNotConfiguredHint");
});

it("extension cookie ordering matches legacy splice", () => {
  assert.deepEqual(moveExtensionCookieSource(["a", "b", "c"], 1, 0), ["b", "a", "c"]);
  const snapshot = {
    sources: [
      { id: "a", browser: "chromium", variant: "default", legacy: false, connected: false, sites: [] },
      { id: "b", browser: "chromium", variant: "default", legacy: false, connected: false, sites: [] },
      { id: "c", browser: "chromium", variant: "default", legacy: false, connected: false, sites: [] },
    ],
    connected: false,
    sites: [],
  } as Parameters<typeof nextExtensionSourceOrder>[0];
  assert.deepEqual(nextExtensionSourceOrder(snapshot, 1, 0), ["b", "a", "c"]);
  assert.equal(
    isDuplicateExtensionCookieSource(
      { id: "a", browser: "chromium", variant: "default", legacy: false } as Parameters<
        typeof isDuplicateExtensionCookieSource
      >[0],
      [
        { id: "b", browser: "chromium", variant: "default", legacy: false } as Parameters<
          typeof isDuplicateExtensionCookieSource
        >[0][0],
      ]
    ),
    true
  );
});

it.effect("download item strict controls follow false-cancel semantics", () =>
  Effect.gen(function* () {
    const trace: string[] = [];
    yield* downloadItemControls.handleCancel({
      isHistory: false,
      downloadId: "fixture",
      cancelDownload: () => Effect.succeed(false as boolean),
      removeDownload: (id) => {
        trace.push(id);
      },
      logError: () => {},
    });
    assert.deepEqual(trace, []);
    yield* downloadItemControls.handleCancel({
      isHistory: false,
      downloadId: "fixture",
      cancelDownload: () => Effect.succeed(true),
      removeDownload: (id) => {
        trace.push(id);
      },
      logError: () => {},
    });
    assert.deepEqual(trace, ["fixture"]);
  })
);

it.effect("single-video dialog refuses stale metadata", () =>
  Effect.gen(function* () {
    const trace: string[] = [];
    yield* runSingleVideoDialogDownload({
      videoInfo: { formats: [], webpage_url: "https://fixture.invalid/video" },
      videoInfoSourceUrl: "other",
      url: " https://fixture.invalid/video ",
      singleVideoState: {
        activeTab: "video",
        selectedVideoFormat: "137",
        selectedAudioFormat: "",
        title: "",
        startTime: "",
        endTime: "",
        customDownloadPath: "",
      },
      addDownload: () => trace.push("add"),
      t: (key) => key,
      transferToList: () => {},
      setOpen: () => {},
      toast: { error: (key) => trace.push(key), info: () => {} },
      logger: { error: () => {} },
      buildVideoInfoDownloadMetadata,
      startDownload: () => Effect.succeed(true),
      now: () => 1000,
      randomSuffix: () => "abc",
    });
    assert.deepEqual(trace, ["errors.fetchInfoFailed"]);
  })
);

it.effect("optimistic one-click false start matches legacy rollback", () =>
  Effect.gen(function* () {
    const trace: string[] = [];
    const scope = {
      trimmedUrl: "https://fixture.invalid/video",
      requestedType: "video",
      format: "best",
      containerFormat: "mp4",
      source: "source-element",
      addDownload: () => trace.push("add"),
      removeDownload: () => trace.push("remove"),
      toast: { error: () => trace.push("error"), info: () => trace.push("info"), success: () => trace.push("success") },
      t: (key: string) => key,
      transferToList: () => trace.push("transfer"),
      setUrl: () => {},
      logger: { error: () => {} },
      startDownload: () => Effect.succeed(false),
      now: () => 1000,
      randomSuffix: () => "abc",
    };
    const result = yield* runOptimisticOneClickDownload(scope);
    assert.equal(result, false);
    assert.deepEqual(trace, ["add", "remove", "info"]);
  })
);

it.effect("download troubleshoot program matches legacy ordering", () =>
  Effect.gen(function* () {
    const trace: string[] = [];
    yield* runDownloadTroubleshoot({
      diagnoseText: "fixture task",
      uiLanguage: "en",
      workspaceDownloadId: "workspace",
      chatPromptId: "prompt",
      createThread: (downloadId) => {
        trace.push(`create:${downloadId}`);
        return Effect.succeed({ id: "thread-1" });
      },
      sendMessage: (payload) => {
        trace.push(`send:${payload.text}`);
        return Effect.void;
      },
      onNavigate: (threadId) => {
        trace.push(`navigate:${threadId}`);
        return Effect.void;
      },
    });
    assert.deepEqual(trace, ["create:workspace", "send:$diagnose-task fixture task", "navigate:thread-1"]);
  })
);

it.effect("thumbnail cache path covers hit miss and error", () =>
  Effect.gen(function* () {
    const hit = yield* thumbnailCachePath("https://fixture/img.jpg", {
      getThumbnailPath: () => Effect.succeed("/cache/img"),
    });
    assert.equal(hit, "/cache/img");
    const miss = yield* thumbnailCachePath("https://fixture/miss.jpg", {
      getThumbnailPath: () => Effect.succeed(null),
    });
    assert.equal(miss, undefined);
    const failed = yield* thumbnailCachePath("https://fixture/err.jpg", {
      getThumbnailPath: () => Effect.die("ipc-failed"),
    });
    assert.equal(failed, undefined);
    assert.deepEqual(buildDesktopLocalImagePrefixes(APP_PROTOCOL_SCHEME), desktopLocalImagePrefixes);
    assert.equal(desktopLocalImagePrefixes[0], APP_PROTOCOL_SCHEME);
  })
);

it("download history virtual list estimates match presentation contract", () => {
  assert.equal(estimateDownloadHistoryRowSize("playlist", 0), 56);
  assert.equal(estimateDownloadHistoryRowSize("task", 0), 96);
  assert.equal(estimateDownloadHistoryRowSize("task", 1), 72);
  assert.equal(downloadHistoryVirtualOverscan, 8);
});

it("in-place row presentation matches legacy helpers", () => {
  assert.equal(advancedOptionsWrappedInAccordion(true), true);
  assert.equal(advancedOptionsNextDownloadSubs(false), true);
  assert.equal(downloadTaskTreeShowsRecord(new Set(["a"]), new Set(), "a"), true);
  assert.deepEqual(materializePlaylistSelection([], [{ id: "e1" }]), ["e1"]);
  assert.equal(aggregatePlaylistGroupPercent([{ id: "a", status: "completed" }], new Map(), 2), 50);
  assert.equal(singleVideoFormatDurationLabel(125), "2:05");
});

it("unified download history helpers cover filter reset and guards", () => {
  const records = [
    { id: "h1", entryType: "history", origin: "manual", url: "https://a" },
    { id: "h2", entryType: "history", origin: "agent", url: "https://b" },
    { id: "q1", entryType: "queue", origin: "manual", url: "https://q" },
  ];
  assert.deepEqual(downloadHistoryVisibleIds(records), ["h1", "h2"]);
  assert.deepEqual(
    downloadHistoryFilteredRecords(records, "all", "agent", () => true).map((row) => row.id),
    ["h2"]
  );
  assert.equal(shouldResetDownloadPlatformFilter("all", "all", [{ key: "manual" }]), false);
  assert.equal(shouldResetDownloadPlatformFilter("yt", "all", [{ key: "all" }]), true);
  assert.equal(shouldResetDownloadPlatformFilter("yt", "all", [{ key: "all" }, { key: "yt" }]), false);
  const selectable = downloadHistorySelectableIds(["h1", "q1"], downloadHistoryVisibleIds(records));
  assert.deepEqual(selectable, ["h1"]);
  assert.deepEqual(downloadHistoryRangeIds([{ kind: "task", record: { id: "h1" } }], selectable), ["h1"]);
  const selected = new Set(["h1"]);
  assert.deepEqual(
    downloadHistorySelectedRecords(records, selectable, selected).map((row) => row.id),
    ["h1"]
  );
  assert.equal(downloadHistorySelectedRecords(records, selectable, new Set()).length, 0);
  assert.equal(downloadHistoryContextMenuSelectDecision("h1", selected, selectable), "keep");
  assert.equal(
    downloadHistorySelectionKeyAction({
      defaultPrevented: false,
      confirmActionActive: false,
      editableTarget: false,
      targetIsElement: true,
      inListScope: true,
      inOverlayRole: false,
      key: "Escape",
      metaKey: false,
      ctrlKey: false,
      selectedCount: 1,
      selectableCount: 1,
    }),
    "clear-selection"
  );
  assert.equal(
    downloadHistoryBackgroundClickClearsSelection({
      contained: true,
      interactiveTarget: true,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
    }),
    false
  );
  assert.deepEqual(downloadHistoryPruneSelectedIds(selected, ["h1"]) ?? [], []);
});

it.effect("runDownloadHistoryConfirmAction deletes selected rows", () =>
  Effect.gen(function* () {
    const trace: unknown[] = [];
    yield* runDownloadHistoryConfirmAction({
      confirmAction: { type: "delete-selected", ids: ["h1", "h2"] },
      alsoDeleteFiles: false,
      historyRecords: [
        { id: "h1", entryType: "history" },
        { id: "h2", entryType: "history" },
      ],
      removeHistoryItems: (ids) => {
        trace.push(["remove", ids]);
        return Effect.void;
      },
      removeHistoryByPlaylist: () => Effect.void,
      removeHistoryRecords: (ids) => trace.push(["records", ids]),
      removeHistoryRecordsByPlaylist: () => undefined,
      deleteHistoryFiles: () => Effect.void,
      onPruneSelected: (ids) => trace.push(["prune", ids]),
      t: (key, opts) => (opts === undefined ? key : `${key}:${JSON.stringify(opts)}`),
      toast: { success: (key) => trace.push(["toast", key]), error: () => undefined },
      logError: () => undefined,
    });
    assert.deepEqual(trace, [
      ["remove", ["h1", "h2"]],
      ["records", ["h1", "h2"]],
      ["prune", ["h1", "h2"]],
      ["toast", 'notifications.itemsRemoved:{"count":2}'],
    ]);
  })
);

it.effect("runSelectionBulkRetry requeues successful retries", () =>
  Effect.gen(function* () {
    const trace: unknown[] = [];
    yield* runSelectionBulkRetry({
      kind: "download",
      targets: [{ id: "h1", url: "https://fixture", status: "error" }],
      retryDownload: (id) => {
        trace.push(["retry", id]);
        return Effect.succeed(true);
      },
      retryTranscript: () => Effect.void,
      addDownload: (record) => trace.push(["add", record.id, record.status]),
      t: (key) => key,
      toast: { info: (key) => trace.push(["info", key]), error: (key) => trace.push(["error", key]) },
      logError: () => undefined,
    });
    assert.deepEqual(trace, [
      ["retry", "h1"],
      ["add", "h1", "pending"],
    ]);
  })
);

it("home props and history source options match row contract", () => {
  assert.equal(downloadHistorySourceFilterOptions.length, 4);
  const onOpenSupportedSites = () => undefined;
  const props = homeDownloadHistoryProps({ onOpenSettings: () => undefined, onOpenSupportedSites });
  assert.equal(typeof props.onOpenSettings, "function");
  assert.equal(props.onOpenCookiesSettings, undefined);
  assert.equal(props.onOpenSupportedSites, onOpenSupportedSites);
});

it("row operations and cookies dialog presentation match contract", () => {
  assert.deepEqual(uniqueStringIds(["a", "b", "a"]), ["a", "b"]);
  const t = (key: string) => key;
  assert.equal(cookiesSetupFailureDescription("stale", t), "download.cookiesSetupStale");
  assert.equal(cookiesSetupDialogCanRetry("download-1", true), true);
  assert.equal(cookiesSetupDialogCanRetry(undefined, true), false);
});

it("presentation shells bind strict symbols with word boundaries", () => {
  const checks: Array<[string, string]> = [
    ["apps/desktop/src/renderer/src/pages/Home.tsx", "homeDownloadHistoryProps"],
    ["apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx", "downloadHistoryFilteredRecords"],
    ["apps/desktop/src/renderer/src/components/settings/CookiesSetupPanel.tsx", "cookiesSourceLabel"],
    [
      "apps/desktop/src/renderer/src/components/download/DownloadSelectionContextMenuItems.tsx",
      "selectionContextRemoteLinks",
    ],
    ["apps/desktop/src/renderer/src/components/download/DownloadTroubleshootButton.tsx", "runDownloadTroubleshoot"],
    ["apps/desktop/src/renderer/src/components/ui/remote-image.tsx", "thumbnailCachePath"],
    ["apps/desktop/src/renderer/src/components/download/AgentTaskIndicator.tsx", "agentTaskDistinctChipIndices"],
    [
      "apps/desktop/src/renderer/src/components/download/DownloadHistoryVirtualList.tsx",
      "estimateDownloadHistoryRowSize",
    ],
    ["apps/desktop/src/renderer/src/components/download/CookiesSetupDialog.tsx", "cookiesSetupDialogCanRetry"],
  ];
  for (const [file, symbol] of checks) {
    const source = readFileSync(path.join(root, file), "utf8");
    assert.match(source, new RegExp(`\\b${symbol}\\b`), file);
    assert.doesNotMatch(source, new RegExp(`\\b${symbol}Broken\\b`), file);
  }
});

it("editable keyboard targets cover contenteditable", () => {
  const dom = new Window();
  const { HTMLElement } = dom;
  const prior = globalThis.HTMLElement;
  globalThis.HTMLElement = HTMLElement as typeof globalThis.HTMLElement;
  try {
    const contentEditable = dom.document.createElement("div");
    contentEditable.contentEditable = "true";
    assert.equal(isEditableKeyboardTarget(contentEditable), true);
    assert.equal(isEditableKeyboardTarget(dom.document.createElement("input")), true);
    assert.equal(isEditableKeyboardTarget(dom.document.createElement("div")), false);
    assert.equal(isEditableKeyboardTarget(contentEditable), legacyEditableTarget(contentEditable));
  } finally {
    globalThis.HTMLElement = prior;
    dom.close();
  }
});

it("selection predicate honors resolver output", () => {
  const resolve = (url: string) => ({ key: url.startsWith("https://") ? "remote" : "local" });
  const predicate = selectionRemoteUrlPredicate(resolve, "local");
  assert.equal(predicate("https://x"), true);
  assert.equal(predicate("file:///x"), false);
  assert.deepEqual(
    selectionContextRemoteLinks(
      [
        { id: "1", url: "https://fixture" },
        { id: "2", url: "file:///a" },
      ],
      predicate
    ),
    ["https://fixture"]
  );
  assert.deepEqual(
    selectionContextRemoteLinks(
      [
        { id: "1", url: "https://fixture" },
        { id: "2", url: "https://fixture" },
      ],
      predicate
    ),
    ["https://fixture"]
  );
});

it("agent task chip dedup matches stacked limit", () => {
  const rows = [{ key: "a" }, { key: "a" }, { key: "b" }, { key: "c" }];
  assert.deepEqual(agentTaskDistinctChipIndices(rows, 3), [0, 2, 3]);
});

it("selection remote links honor injected resolver", () => {
  const resolve = (url: string) => ({ key: url.startsWith("https://") ? "remote" : "local" });
  const predicate = selectionRemoteUrlPredicate(resolve, "local");
  const links = selectionContextRemoteLinks(
    [
      { id: "1", url: "https://fixture" },
      { id: "2", url: "file:///a" },
    ],
    predicate
  );
  assert.deepEqual(links, ["https://fixture"]);
  assert.equal(isRemoteDownloadUrl("https://x", resolve, "local"), true);
});

it("cookies setup panel transitions match legacy guards", () => {
  assert.equal(cookiesSetupSelectedBrowserValue("firefox", ["chromium", "firefox"]), "firefox");
  assert.equal(cookiesSetupSelectedBrowserValue("edge", ["chromium"]), "none");
  assert.equal(cookiesSetupShowProfileField("none"), false);
  assert.equal(cookiesSetupShowProfileField("chromium"), true);
  assert.equal(cookiesSetupShowProfileField("firefox"), true);
});

const runControlMatrixCase = async (isHistory: boolean, result: boolean | "error"): Promise<unknown[]> => {
  const trace: unknown[] = [];
  const settleCancel = async () => {
    const gate = await Effect.runPromise(Deferred.make<boolean, never>());
    const run = Effect.runPromise(
      downloadItemControls.handleCancel({
        isHistory,
        downloadId: "fixture",
        cancelDownload: () =>
          Effect.gen(function* () {
            trace.push(["request", "cancelDownload", "fixture"]);
            return yield* Deferred.await(gate);
          }),
        removeDownload: (id) => trace.push(["remove", id]),
        logError: (message) => trace.push(["error", message, {}]),
      })
    );
    await Promise.resolve();
    trace.push(["returned", "handleCancel"]);
    if (!isHistory) {
      if (result === "error") {
        await Effect.runPromise(Deferred.failCause(gate, Cause.die(new Error("control sentinel"))));
      } else {
        await Effect.runPromise(Deferred.succeed(gate, result === true));
      }
    }
    await run;
    trace.push(["settled", "handleCancel"]);
  };
  const settleVoid = async (name: "handlePause" | "handleResume", ipc: string) => {
    const gate = await Effect.runPromise(Deferred.make<void, never>());
    const run = Effect.runPromise(
      name === "handlePause"
        ? downloadItemControls.handlePause({
            isHistory,
            downloadId: "fixture",
            pauseDownload: () =>
              Effect.gen(function* () {
                trace.push(["request", ipc, "fixture"]);
                yield* Deferred.await(gate);
              }),
            logError: (message) => trace.push(["error", message, {}]),
          })
        : downloadItemControls.handleResume({
            isHistory,
            downloadId: "fixture",
            resumeDownload: () =>
              Effect.gen(function* () {
                trace.push(["request", ipc, "fixture"]);
                yield* Deferred.await(gate);
              }),
            logError: (message) => trace.push(["error", message, {}]),
          })
    );
    await Promise.resolve();
    trace.push(["returned", name]);
    if (!isHistory) {
      if (result === "error") {
        await Effect.runPromise(Deferred.failCause(gate, Cause.die(new Error("control sentinel"))));
      } else {
        await Effect.runPromise(Deferred.succeed(gate, undefined));
      }
    }
    await run;
    trace.push(["settled", name]);
  };
  await settleCancel();
  await settleVoid("handlePause", "pauseDownload");
  await settleVoid("handleResume", "resumeDownload");
  return trace;
};

const normalizeControlErrors = (trace: unknown[]) =>
  trace.map((entry) => {
    if (!Array.isArray(entry) || entry[0] !== "error") return entry;
    return [entry[0], entry[1], {}];
  });

it("download item controls match row-control history guard matrix", async () => {
  const legacyRows = await rCases["R/row-control-false-and-history-guards"](null);
  for (const { isHistory, result, trace: legacyTrace } of legacyRows) {
    const strictTrace = await runControlMatrixCase(isHistory, result);
    assert.deepEqual(
      normalizeControlErrors(strictTrace),
      normalizeControlErrors(legacyTrace),
      `isHistory=${isHistory} result=${String(result)}`
    );
  }
});

const baseFunctions = (file: string, names: readonly string[]): Record<string, (...args: unknown[]) => unknown> => {
  const source = gitShow(file);
  const bodies = names.map((name) => {
    const start = source.indexOf(`const ${name} =`);
    assert.ok(start >= 0, name);
    const end = source.indexOf("\n}", start);
    assert.ok(end > start, name);
    return source.slice(start, end + 2);
  });
  const compiled = compileSource(`${bodies.join("\n")}\nexport {${names.join(",")}};`, {
    loader: "ts",
    format: "cjs",
  }).code;
  const module = { exports: {} };
  Function("module", "exports", compiled)(module, module.exports);
  return module.exports;
};

const scalarResult = (fn: Function, args: unknown[]) => {
  try {
    return { value: Reflect.apply(fn, undefined, args) };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return { error: { name: error.name } };
  }
};

it("git scalar matrix: duration codec and cookie interpretation retain every falsy value", () => {
  const video = baseFunctions("apps/desktop/src/renderer/src/components/download/SingleVideoDownload.tsx", [
    "formatDuration",
    "getCodecShortName",
  ]);
  const cookies = baseFunctions("apps/desktop/src/renderer/src/components/settings/CookiesSetupPanel.tsx", [
    "browserLabel",
    "sourceLabel",
    "healthDescription",
    "healthBadgeLabel",
    "healthBadgeVariant",
  ]);
  const t = (key: string, options?: unknown) => ({ key, options });
  const values: unknown[] = [
    undefined,
    null,
    Number.NaN,
    0,
    "",
    false,
    true,
    125,
    "125",
    "avc1.42",
    "none",
    {},
    [],
    ["x"],
  ];
  for (const value of values) {
    for (const [oldName, current] of [
      ["formatDuration", singleVideoFormatDurationLabel],
      ["getCodecShortName", singleVideoCodecShortName],
    ] as const) {
      const old = video[oldName];
      assert.ok(old);
      assert.deepEqual(scalarResult(current, [value]), scalarResult(old, [value]), `${oldName} ${String(value)}`);
    }
    const browser = cookies.browserLabel;
    assert.ok(browser);
    assert.deepEqual(
      scalarResult(cookieBrowserLabel, [value, t]),
      scalarResult(browser, [value, t]),
      `browser ${String(value)}`
    );
    for (const source of ["browser", "extension", "file", "none"]) {
      const health = { status: "ok", source, browser: value, sites: [] };
      for (const [name, current, args] of [
        ["sourceLabel", cookiesSourceLabel, [health, undefined, t]],
        ["healthDescription", cookiesHealthDescription, [health, t]],
      ] as const) {
        const old = cookies[name];
        assert.ok(old);
        assert.deepEqual(
          scalarResult(current, [...args]),
          scalarResult(old, [...args]),
          `${name} ${source} ${String(value)}`
        );
      }
    }
  }
});

const cookieBaseClosure = (
  name: string,
  dependencies: Record<string, unknown>
): ((...args: unknown[]) => Promise<unknown>) => {
  const source = gitShow("apps/desktop/src/renderer/src/components/settings/CookiesSetupPanel.tsx");
  let body: string;
  if (name === "handleSettingChange" || name === "refreshHealth") {
    const start = source.indexOf(`const ${name} = useCallback(`);
    const asyncStart = source.indexOf("async", start);
    const end = source.indexOf(name === "refreshHealth" ? "\n  }," : "\n    },", asyncStart);
    assert.ok(start >= 0 && end > start);
    body = `const ${name} = ${source.slice(asyncStart, end)}\n}`;
  } else {
    const start = source.indexOf(`const ${name} = async`);
    const indent = ["validateProfilePath", "fetchPlatform", "detectProfilePath"].includes(name) ? "    " : "  ";
    const end = source.indexOf(`\n${indent}}`, start);
    assert.ok(start >= 0 && end > start, name);
    body = `${source.slice(start, end)}\n}`;
  }
  const code = compileSource(`${body}\nreturn ${name}`, { loader: "ts", format: "cjs" }).code;
  return Function(...Object.keys(dependencies), code)(...Object.values(dependencies));
};

it("git cookie programs preserve browser/file success recovery and ordered writes", async () => {
  for (const mode of [
    "browser",
    "profile-fail",
    "file",
    "cancel",
    "sqlite",
    "not-found",
    "invalid",
    "select-fail",
    "validation-fail",
    "save-fail",
  ]) {
    const error = new Error("fixture");
    const before: unknown[] = [];
    const after: unknown[] = [];
    const make = (trace: unknown[]) => {
      const save = async (input: unknown) => {
        trace.push(["save", input]);
        if (mode === "save-fail") throw error;
      };
      const profile = async (browser: unknown) => {
        trace.push(["profile", browser]);
        if (mode === "profile-fail") throw error;
        return "/profiles/current";
      };
      const select = async () => {
        trace.push(["select"]);
        if (mode === "select-fail") throw error;
        return mode === "cancel" ? null : "/cookies";
      };
      const validate = async (path: unknown) => {
        trace.push(["validate", path]);
        if (mode === "validation-fail") throw error;
        return { valid: !["sqlite", "not-found", "invalid"].includes(mode), reason: mode };
      };
      const log = (message: string, ...details: unknown[]) => trace.push(["log", message, ...details]);
      const success = (key: string) => trace.push(["success", key]);
      const fail = (key: string) => trace.push(["error", key]);
      return { save, profile, select, validate, log, success, error: fail };
    };
    const old = make(before);
    const current = make(after);
    const deps = {
      logger: { error: old.log },
      toast: { success: old.success, error: old.error },
      t: (key: string) => key,
      saveSetting: old.save,
      buildBrowserCookiesSetting,
      ipcServices: {
        browserCookies: { getBrowserProfilePath: old.profile },
        fs: { selectFile: old.select, validateCookiesFile: old.validate },
      },
    };
    const handle = cookieBaseClosure("handleSettingChange", deps);
    const native = cookieBaseClosure(
      mode === "browser" || mode === "profile-fail" ? "applyBrowser" : "handleSelectCookiesFile",
      { ...deps, handleSettingChange: handle }
    );
    await native("firefox");
    const adapt = <A>(run: () => Promise<A>) =>
      Effect.tryPromise({ try: run, catch: (error) => CookieSetupFailure.make({ error }) });
    const ports = {
      ...current,
      setting: (key: "browserForCookies" | "cookiesPath", value: string) =>
        saveCookieSetting(key, value, { ...current, save: (input) => adapt(() => current.save(input)) }),
    };
    if (mode === "browser" || mode === "profile-fail")
      await Effect.runPromise(
        applyCookieBrowser("firefox", { ...ports, profile: (browser) => adapt(() => current.profile(browser)) })
      );
    else
      await Effect.runPromise(
        selectCookieFile({
          ...ports,
          select: () => adapt(current.select),
          validate: (path) => adapt(() => current.validate(path)),
        })
      );
    assert.deepEqual(after, before, mode);
  }
});

it("git cookie health and validation preserve recovery publication and stale guards", async () => {
  for (const fail of [false, true])
    for (const active of [false, true]) {
      const error = new Error("fixture");
      const before: unknown[] = [];
      const after: unknown[] = [];
      const health = { status: "ok", source: "file", sites: [] } as const;
      const inspect = async () => {
        if (fail) throw error;
        return health;
      };
      const validation = async () => {
        if (fail) throw error;
        return { valid: true };
      };
      const deps = {
        parsedBrowserCookies: { browser: "firefox", profile: "Default" },
        settings: { cookiesPath: "/cookies" },
        ipcServices: { browserCookies: { inspectCookieHealth: inspect, validateBrowserProfilePath: validation } },
        setHealthLoading: (value: boolean) => before.push(["loading", value]),
        setHealth: (value: unknown) => before.push(["publish", value]),
        onHealthChange: (value: unknown) => before.push(["notify", value]),
        unconfiguredCookieHealth,
        logger: { error: (...args: unknown[]) => before.push(["log", ...args]) },
      };
      await cookieBaseClosure("refreshHealth", deps)();
      const adapt = <A>(run: () => Promise<A>) =>
        Effect.tryPromise({ try: run, catch: (error) => CookieSetupFailure.make({ error }) });
      await Effect.runPromise(
        refreshCookieHealth(
          { browser: "firefox", profile: "Default", cookiesPath: "/cookies" },
          {
            inspect: () => adapt(inspect),
            loading: (value) => after.push(["loading", value]),
            publish: (value) => after.push(["publish", value]),
            notify: (value) => after.push(["notify", value]),
            log: (...args) => after.push(["log", ...args]),
          }
        )
      );
      assert.deepEqual(after, before, `health ${fail}`);
      before.length = 0;
      after.length = 0;
      await cookieBaseClosure("validateProfilePath", {
        ...deps,
        isActive: active,
        browserForCookiesValue: "firefox",
        browserCookiesProfileValue: "Default",
        setProfileValidation: (value: unknown) => before.push(["publish", value]),
      })();
      await Effect.runPromise(
        validateCookieProfile("firefox", "Default", {
          validate: () => adapt(validation),
          active: () => active,
          publish: (value) => after.push(["publish", value]),
          log: (...args) => after.push(["log", ...args]),
        })
      );
      assert.deepEqual(after, before, `validation ${fail} active ${active}`);
    }
});

/** Evaluate the original declaration text with its original free inputs supplied. */
const baseValue = (file: string, name: string, environment: Record<string, unknown>): unknown => {
  const source = gitShow(file);
  const declaration = new RegExp(`(^|\n)([ ]*)(?:export )?const ${name}(?:[ :])`, "m").exec(source);
  assert.ok(declaration, name);
  const start = source.indexOf("=", declaration.index) + 1;
  const tail = source.slice(start);
  const nextDeclaration = new RegExp(`\n${declaration[2]}(?:const |export )`).exec(tail);
  const blank = tail.indexOf("\n\n");
  const end = Math.min(nextDeclaration?.index ?? tail.length, blank < 0 ? tail.length : blank);
  const expression = tail.slice(0, end).trim().replace(/;$/, "");
  const code = compileSource(`return (${expression});`, { loader: "tsx", format: "cjs" }).code;
  return Function(...Object.keys(environment), code)(...Object.values(environment));
};

it("git scalar matrix: row extension, group percent, browser controls and status labels", () => {
  const scalar: unknown[] = [
    undefined,
    null,
    Number.NaN,
    0,
    "",
    false,
    true,
    1,
    -1,
    "false",
    "none",
    "__proto__",
    {},
    [],
  ];
  const historyFile = "apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx";
  const saved = baseValue(historyFile, "getSavedFileExtension", { normalizeSavedFileName });
  assert.equal(typeof saved, "function");
  const extension = baseValue(historyFile, "resolveDownloadExtension", { getSavedFileExtension: saved });
  assert.equal(typeof extension, "function");
  const group = baseFunctions("apps/desktop/src/renderer/src/components/download/PlaylistDownloadGroup.tsx", [
    "aggregatePercent",
  ]).aggregatePercent;
  assert.ok(group);
  const cookies = baseFunctions("apps/desktop/src/renderer/src/components/settings/CookiesSetupPanel.tsx", [
    "healthBadgeLabel",
    "healthBadgeVariant",
  ]);
  const t = (key: string) => key;
  for (const value of [...scalar, "clip.", "clip.MP4"]) {
    assert.deepEqual(
      scalarResult(savedFileExtension, [value]),
      scalarResult(saved as Function, [value]),
      `saved ${String(value)}`
    );
    const record = { selectedFormat: { ext: value } };
    assert.deepEqual(
      scalarResult(resolveDownloadExtensionModel, [record]),
      scalarResult(extension as Function, [record]),
      `extension ${String(value)}`
    );
    for (const count of scalar) {
      const records = [{ id: "a", status: "downloading", progress: { percent: value } }];
      const patches = new Map();
      assert.deepEqual(
        scalarResult(aggregatePlaylistGroupPercent, [records, patches, count]),
        scalarResult(group, [records, patches, count]),
        "percent/count"
      );
    }
    for (const [name, current] of [
      ["healthBadgeLabel", cookieHealthBadgeLabel],
      ["healthBadgeVariant", cookieHealthBadgeVariant],
    ] as const) {
      const old = cookies[name];
      assert.ok(old);
      assert.deepEqual(scalarResult(current, [{ status: value }, t]), scalarResult(old, [{ status: value }, t]), name);
    }
    const file = "apps/desktop/src/renderer/src/components/settings/CookiesSetupPanel.tsx";
    const selected = baseValue(file, "selectedBrowserValue", {
      selectableBrowsers: ["chromium", "firefox"],
      browserForCookiesValue: value,
    });
    assert.deepEqual(
      Reflect.apply(cookiesSetupSelectedBrowserValue, undefined, [value, ["chromium", "firefox"]]),
      selected
    );
    assert.deepEqual(
      Reflect.apply(cookiesSetupShowProfileField, undefined, [value]),
      baseValue(file, "showProfileField", { selectedBrowserValue: value })
    );
  }
});

it("git scalar matrix: task depth title, failure copy, virtual estimates and Markdown plugins", () => {
  const values: unknown[] = [undefined, null, Number.NaN, 0, "", false, true, 1, -1, "2", "__proto__", {}, []];
  const taskFile = "apps/desktop/src/renderer/src/components/download/DownloadTaskTree.tsx";
  const source = gitShow(taskFile);
  const classExpression = /className=\{(depth[^\n]+)\}/.exec(source)?.[1];
  const styleExpression = /style=\{(depth[^\n]+)\}/.exec(source)?.[1];
  assert.ok(classExpression);
  assert.ok(styleExpression);
  const depthBase = Function("depth", `return {className:(${classExpression}),style:(${styleExpression})}`);
  const agentSource = gitShow("apps/desktop/src/renderer/src/components/download/AgentTaskIndicator.tsx");
  const start = agentSource.indexOf("function agentTaskName(");
  const end = agentSource.indexOf("\n}", start);
  assert.ok(start >= 0 && end > start);
  const agentCode = compileSource(`${agentSource.slice(start, end + 2)}\nreturn agentTaskName;`, {
    loader: "ts",
    format: "cjs",
  }).code;
  const titleBase = Function(
    "AI_CHAT_PROMPT_ID",
    "aiPromptLabel",
    agentCode
  )("chat", () => {
    throw new Error("unexpected prompt");
  });
  const cookie = baseFunctions("apps/desktop/src/renderer/src/components/download/DownloadParseErrorBanner.tsx", [
    "cookieFailureCopy",
  ]).cookieFailureCopy;
  assert.ok(cookie);
  const dialog = baseFunctions("apps/desktop/src/renderer/src/components/download/CookiesSetupDialog.tsx", [
    "failureDescription",
  ]).failureDescription;
  assert.ok(dialog);
  const rowEstimate = baseValue(
    "apps/desktop/src/renderer/src/components/download/DownloadHistoryVirtualList.tsx",
    "estimateRowSize",
    { PLAYLIST_ROW_ESTIMATE: 56, TASK_ROW_ESTIMATE: 96 }
  );
  assert.equal(typeof rowEstimate, "function");
  const markdown = gitShow("apps/desktop/src/renderer/src/components/ui/response.tsx");
  const expression = /\(\) => (\[\.\.\.\(remarkPlugins[^\n]+)/.exec(markdown)?.[1];
  assert.ok(expression);
  const pluginsBase = Function(
    "remarkPlugins",
    "defaultRemarkPlugins",
    "remarkDesktopFileLinks",
    `return ${expression.replace(/,$/, "")}`
  );
  const t = (key: string) => key;
  for (const value of values) {
    const actual = Reflect.apply(downloadTaskTreeDepthPresentation, undefined, [value]);
    assert.deepEqual({ className: actual.className, style: actual.style }, depthBase(value), `depth ${String(value)}`);
    assert.deepEqual(
      scalarResult(agentTaskFallbackTitle, [{ title: value, promptId: "chat" }, "chat", t]),
      scalarResult(titleBase, [{ title: value, promptId: "chat" }, null, t]),
      "agent title"
    );
    assert.deepEqual(
      scalarResult(cookieFailureGuidanceCopy, [value, t]),
      scalarResult(cookie, [value, t]),
      "banner copy"
    );
    assert.deepEqual(
      scalarResult(cookiesSetupFailureDescription, [value, t]),
      scalarResult(dialog, [value, t]),
      "dialog copy"
    );
    assert.deepEqual(
      Reflect.apply(estimateDownloadHistoryRowSize, undefined, ["task", value]),
      Reflect.apply(rowEstimate as Function, undefined, [{ kind: "task", depth: value }])
    );
    assert.deepEqual(
      scalarResult(mergeDesktopRemarkPlugins, [[1], value, 2]),
      scalarResult(pluginsBase, [value, { default: 1 }, 2]),
      "plugins"
    );
  }
});

it("git scalar matrix: extension ordering and duplicate flags", async () => {
  const values: unknown[] = [undefined, null, Number.NaN, 0, "", false, true, 1, -1, "2", {}, []];
  const file = "apps/desktop/src/renderer/src/components/settings/ExtensionCookieSources.tsx";
  for (const flag of values) {
    const source = { id: "a", browser: "chromium", variant: "default", legacy: flag };
    const snapshot = { sources: [source, { ...source, id: "b", legacy: true }] };
    const expected = baseValue(file, "duplicate", { snapshot, source });
    assert.deepEqual(
      Reflect.apply(isDuplicateExtensionCookieSource, undefined, [source, snapshot.sources]),
      expected,
      "duplicate flag"
    );
  }
  for (const index of values)
    for (const destination of values) {
      const snapshot = { sources: [{ id: "a" }, { id: "b" }] };
      const orders: unknown[] = [];
      const move = baseValue(file, "moveSource", {
        snapshot,
        updateSources: async (update: () => Promise<unknown>) => update(),
        ipcServices: {
          browserCookies: {
            setExtensionSourceOrder: async (order: unknown) => {
              orders.push(order);
            },
          },
        },
      });
      assert.equal(typeof move, "function");
      await Reflect.apply(move as Function, undefined, [index, destination]);
      const next = Reflect.apply(nextExtensionSourceOrder, undefined, [snapshot, index, destination]);
      assert.deepEqual(next === null ? [] : [next], orders, "source move");
    }
});

it("git scalar matrix: selection URLs and transcript status preserve resolver calls", () => {
  const values: unknown[] = [undefined, null, Number.NaN, 0, "", false, true, 1, "https://fixture", "local", {}, []];
  const file = "apps/desktop/src/renderer/src/components/download/DownloadSelectionContextMenuItems.tsx";
  for (const value of values) {
    const oldCalls: unknown[] = [];
    const newCalls: unknown[] = [];
    const records = [{ id: "a", url: value, status: "error" }];
    const remote = baseValue(file, "remoteRecords", {
      records,
      resolveDownloadPlatform: (url: unknown) => {
        oldCalls.push(url);
        return { key: url === "local" ? "local" : "remote" };
      },
      LOCAL_DOWNLOAD_PLATFORM_KEY: "local",
    });
    const predicate = (url: string | null | undefined): url is string =>
      isRemoteDownloadUrl(
        url,
        (input) => {
          newCalls.push(input);
          return { key: input === "local" ? "local" : "remote" };
        },
        "local"
      );
    const expectedLinks = baseValue(file, "links", { remoteRecords: remote });
    assert.deepEqual(
      Reflect.apply(selectionContextRemoteLinks, undefined, [records, predicate]),
      expectedLinks,
      `remote links ${String(value)}`
    );
    assert.deepEqual(newCalls, oldCalls, `resolver calls ${String(value)}`);
  }
});

it("git cookie health recovers a throwing publication callback before releasing loading", async () => {
  const health = { status: "ok", source: "file", sites: [] };
  const error = new Error("publication");
  const before: unknown[] = [];
  const after: unknown[] = [];
  const make = (trace: unknown[]) => {
    let first = true;
    return {
      loading: (value: boolean) => trace.push(["loading", value]),
      publish: (value: unknown) => trace.push(["publish", value]),
      notify: (value: unknown) => {
        trace.push(["notify", value]);
        if (first) {
          first = false;
          throw error;
        }
      },
      log: (...args: unknown[]) => trace.push(["log", ...args]),
    };
  };
  const native = make(before);
  const strict = make(after);
  await cookieBaseClosure("refreshHealth", {
    parsedBrowserCookies: { browser: "firefox", profile: "Default" },
    settings: { cookiesPath: "/cookies" },
    ipcServices: { browserCookies: { inspectCookieHealth: async () => health } },
    setHealthLoading: native.loading,
    setHealth: native.publish,
    onHealthChange: native.notify,
    unconfiguredCookieHealth,
    logger: { error: native.log },
  })();
  await Effect.runPromise(
    refreshCookieHealth(
      { browser: "firefox", profile: "Default", cookiesPath: "/cookies" },
      {
        inspect: () => Effect.succeed(health),
        ...strict,
      }
    )
  );
  assert.deepEqual(after, before);
});

it("git cookie help platform and profile programs preserve success failure and late detection", async () => {
  for (const fail of [false, true]) {
    const error = new Error("fixture");
    const before: unknown[] = [];
    const after: unknown[] = [];
    const make = (trace: unknown[]) => ({
      run: async (...args: unknown[]) => {
        trace.push(["call", ...args]);
        if (fail) throw error;
        return "linux";
      },
      log: (...args: unknown[]) => trace.push(["log", ...args]),
      error: (key: string) => trace.push(["error", key]),
      publish: (value: string) => trace.push(["publish", value]),
    });
    const old = make(before);
    const current = make(after);
    const adapt = <A>(run: () => Promise<A>) =>
      Effect.tryPromise({ try: run, catch: (error) => CookieSetupFailure.make({ error }) });
    await cookieBaseClosure("fetchPlatform", {
      foundationClients: { app: { getPlatform: old.run } },
      setPlatform: old.publish,
      logger: { error: old.log },
    })();
    await Effect.runPromise(loadCookiePlatform(undefined, { get: () => adapt(() => current.run()), ...current }));
    assert.deepEqual(after, before, `platform ${fail}`);
    before.length = 0;
    after.length = 0;
    await cookieBaseClosure("handleOpenLink", {
      ipcServices: { fs: { openExternal: old.run } },
      withDesktopUtm: (url: string) => `decorated:${url}`,
      logger: { error: old.log },
      toast: { error: old.error },
      t: (key: string) => key,
    })("url");
    await Effect.runPromise(
      openCookieLink("url", {
        decorate: (url) => `decorated:${url}`,
        open: (url) => adapt(() => current.run(url)),
        ...current,
      })
    );
    assert.deepEqual(after, before, `link ${fail}`);
    for (const opened of [false, true]) {
      before.length = 0;
      after.length = 0;
      const open = (trace: unknown[]) => async () => {
        trace.push(["open-settings"]);
        if (fail) throw error;
        return opened;
      };
      await cookieBaseClosure("handleOpenFilesSettings", {
        ipcServices: { fs: { openMacFilesAndFoldersSettings: open(before) } },
        logger: { error: old.log },
        toast: { error: old.error },
        t: (key: string) => key,
      })();
      await Effect.runPromise(openCookieFilesSettings({ open: () => adapt(open(after)), ...current }));
      assert.deepEqual(after, before, `files settings ${fail} ${opened}`);
    }
  }
  const before: unknown[] = [];
  const after: unknown[] = [];
  let resolveOld: (path: string) => void = () => {
    throw new Error("missing old resolver");
  };
  let resolveNew: (path: string) => void = () => {
    throw new Error("missing new resolver");
  };
  const oldPending = new Promise<string>((resolve) => {
    resolveOld = resolve;
  });
  const newPending = new Promise<string>((resolve) => {
    resolveNew = resolve;
  });
  const native = cookieBaseClosure("detectProfilePath", {
    browserForCookiesValue: "firefox",
    buildBrowserCookiesSetting,
    ipcServices: { browserCookies: { getBrowserProfilePath: () => oldPending } },
    handleSettingChange: async (...args: unknown[]) => before.push(["setting", ...args]),
    logger: { error: (...args: unknown[]) => before.push(["log", ...args]) },
  })();
  const strict = Effect.runPromise(
    detectCookieProfile("firefox", "", {
      detect: () => Effect.promise(() => newPending),
      setting: (...args) =>
        Effect.sync(() => {
          after.push(["setting", ...args]);
        }),
      log: (...args) => after.push(["log", ...args]),
    })
  );
  before.push(["source-changed"]);
  after.push(["source-changed"]);
  resolveOld("/late");
  resolveNew("/late");
  await native;
  await strict;
  assert.deepEqual(after, before, "late profile publication retained");
});

it("git scalar matrix: retry gate, preview facts, confirm copy, default flags and thumbnail results", async () => {
  const values: unknown[] = [undefined, null, Number.NaN, 0, "", false, true, 1, "value", {}, []];
  const dialogFile = "apps/desktop/src/renderer/src/components/download/CookiesSetupDialog.tsx";
  const historyFile = "apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx";
  const previewFile = "apps/desktop/src/renderer/src/components/playlist/PlaylistPreviewCard.tsx";
  const t = (key: string, options?: unknown) => ({ key, options });
  const menu = gitShow("apps/desktop/src/renderer/src/components/download/DownloadRecordContextMenuItems.tsx");
  const defaultExpression = /showAddToPlaylist=\{([^}]+)\}/.exec(menu)?.[1];
  assert.ok(defaultExpression);
  const defaultBase = Function("props", `return ${defaultExpression}`);
  const advanced = gitShow("apps/desktop/src/renderer/src/components/video/AdvancedOptions.tsx");
  const toggleExpression = /onDownloadSubsChange\((!downloadSubs)\)/.exec(advanced)?.[1];
  assert.ok(toggleExpression);
  const toggleBase = Function("downloadSubs", `return ${toggleExpression}`);
  const accordionExpression = /if \((!showAccordion)\)/.exec(advanced)?.[1];
  assert.ok(accordionExpression);
  const accordionBase = Function("showAccordion", `return ${accordionExpression}`);
  for (const value of values) {
    for (const ready of [false, true]) {
      const expected = baseValue(dialogFile, "canRetry", {
        request: { downloadId: value },
        health: {},
        isCookieHealthReady: () => ready,
        unconfiguredCookieHealth,
      });
      assert.deepEqual(Reflect.apply(cookiesSetupDialogCanRetry, undefined, [value, ready]), expected, "retry");
    }
    const entries = [{ index: value }];
    const playlist = { entryCount: value };
    const firstIndex = baseValue(previewFile, "firstIndex", { entries });
    assert.deepEqual(
      Reflect.apply(playlistPreviewFacts, undefined, [playlist, entries]),
      {
        totalCount: baseValue(previewFile, "totalCount", { playlist }),
        selectedCount: baseValue(previewFile, "selectedCount", { entries }),
        firstIndex,
        lastIndex: baseValue(previewFile, "lastIndex", { entries, firstIndex }),
      },
      "preview"
    );
    for (const action of [value, { type: "delete-playlist", title: value, playlistId: "p", ids: ["a"] }]) {
      const expected = scalarResult(
        () =>
          baseValue(historyFile, "confirmContent", { confirmAction: action, t, useMemo: (f: () => unknown) => f() }),
        []
      );
      assert.deepEqual(scalarResult(downloadHistoryConfirmDialogCopy, [action, t]), expected, "confirm");
    }
    assert.deepEqual(
      Reflect.apply(defaultShowAddToPlaylist, undefined, [value]),
      defaultBase({ showAddToPlaylist: value }),
      "default"
    );
    assert.deepEqual(Reflect.apply(advancedOptionsNextDownloadSubs, undefined, [value]), toggleBase(value), "toggle");
    assert.deepEqual(
      !Reflect.apply(advancedOptionsWrappedInAccordion, undefined, [value]),
      accordionBase(value),
      "accordion"
    );
  }
  const source = gitShow("apps/desktop/src/renderer/src/components/ui/remote-image.tsx");
  const start = source.indexOf("function useDesktopImageCache(");
  const end = source.indexOf("\n}", start);
  assert.ok(start >= 0 && end > start);
  const code = compileSource(`${source.slice(start, end + 2)}\nreturn useDesktopImageCache();`, {
    loader: "ts",
    format: "cjs",
  }).code;
  for (const value of values) {
    const oldCalls: unknown[] = [];
    const newCalls: unknown[] = [];
    const native = Function(
      "useCallback",
      "ipcServices",
      code
    )((f: Function) => f, {
      thumbnail: {
        getThumbnailPath: async (url: unknown) => {
          oldCalls.push(url);
          return value;
        },
      },
    });
    const before = await native(value);
    const effect = Reflect.apply(thumbnailCachePath, undefined, [
      value,
      {
        getThumbnailPath: (url: unknown) => {
          newCalls.push(url);
          return Effect.succeed(value);
        },
      },
    ]);
    const after = await Effect.runPromise(effect);
    assert.deepEqual(after, before, "thumbnail path");
    assert.deepEqual(newCalls, oldCalls, "thumbnail calls");
  }
});
