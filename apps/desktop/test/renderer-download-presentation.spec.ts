import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { it } from "@effect/vitest";
import { normalizeSavedFileName } from "@vidbee/downloader-core/download-file";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { Window } from "happy-dom";
import { agentTaskDistinctChipIndices } from "../src/renderer/src/components/download/AgentTaskIndicatorPresentation.model.js";
import { runDownloadTroubleshoot } from "../src/renderer/src/components/download/AiTroubleshoot.program.js";
import {
  runOptimisticOneClickDownload,
  runSingleVideoDialogDownload,
} from "../src/renderer/src/components/download/DownloadDialog.strict.js";
import { isEditableKeyboardTarget } from "../src/renderer/src/components/download/DownloadEditableTarget.web.model.js";
import { downloadItemControls } from "../src/renderer/src/components/download/DownloadItem.strict.js";
import { cookieFailureGuidanceCopy } from "../src/renderer/src/components/download/DownloadParseError.model.js";
import { defaultShowAddToPlaylist } from "../src/renderer/src/components/download/DownloadRecordMenu.model.js";
import {
  resolveDownloadExtensionModel,
  savedFileExtension,
  tryFileOperationPaths,
} from "../src/renderer/src/components/download/DownloadRowOperations.model.js";
import {
  isRemoteDownloadUrl,
  selectionContextRemoteLinks,
  selectionRemoteUrlPredicate,
} from "../src/renderer/src/components/download/DownloadSelectionContextMenuPresentation.model.js";
import { downloadTaskTreeShowsRecord } from "../src/renderer/src/components/download/DownloadTaskTreePresentation.model.js";
import { aggregatePlaylistGroupPercent } from "../src/renderer/src/components/download/PlaylistDownloadGroupPresentation.model.js";
import { materializePlaylistSelection } from "../src/renderer/src/components/download/PlaylistDownloadPresentation.model.js";
import { singleVideoFormatDurationLabel } from "../src/renderer/src/components/download/SingleVideoDownloadPresentation.model.js";
import {
  downloadHistoryBackgroundClickClearsSelection,
  downloadHistoryContextMenuSelectDecision,
  downloadHistoryPruneSelectedIds,
  downloadHistoryRangeIds,
  downloadHistorySelectableIds,
  downloadHistorySelectedRecords,
  downloadHistorySelectionKeyAction,
  downloadHistoryVisibleIds,
} from "../src/renderer/src/components/download/UnifiedDownloadHistoryPresentation.model.js";
import { playlistPreviewFacts } from "../src/renderer/src/components/playlist/PlaylistPreview.model.js";
import {
  cookiesSetupSelectedBrowserValue,
  cookiesSetupShowProfileField,
} from "../src/renderer/src/components/settings/CookiesSetupPanelPresentation.model.js";
import {
  cookieBrowserLabel,
  cookieHealthBadgeLabel,
  cookiesHealthDescription,
  cookiesSourceLabel,
} from "../src/renderer/src/components/settings/CookiesSetupPresentation.model.js";
import {
  isDuplicateExtensionCookieSource,
  moveExtensionCookieSource,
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
import { APP_PROTOCOL_SCHEME } from "../src/shared/constants.js";
import { buildVideoInfoDownloadMetadata } from "../src/shared/utils/video-info-metadata.js";
import { rCases } from "./desktop-downloads-characterization/continuation-r.mjs";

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

it("in-place row presentation matches legacy helpers", () => {
  assert.equal(advancedOptionsWrappedInAccordion(true), true);
  assert.equal(advancedOptionsNextDownloadSubs(false), true);
  assert.equal(downloadTaskTreeShowsRecord(new Set(["a"]), new Set(), "a"), true);
  assert.deepEqual(materializePlaylistSelection([], [{ id: "e1" }]), ["e1"]);
  assert.equal(aggregatePlaylistGroupPercent([{ id: "a", status: "completed" }], new Map(), 2), 50);
  assert.equal(singleVideoFormatDurationLabel(125), "2:05");
});

it("unified download history presentation matches legacy inline helpers", () => {
  const legacy = gitShow("apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx");
  assert.match(legacy, /isEditableTarget/);
  const filtered = [
    { id: "h1", entryType: "history" as const, origin: "manual" },
    { id: "q1", entryType: "queue" as const, origin: "manual" },
  ];
  const legacyVisible = filtered.filter((r) => r.entryType === "history").map((r) => r.id);
  assert.deepEqual(downloadHistoryVisibleIds(filtered), legacyVisible);
  const legacySelectable = [
    ...new Map([
      ["h1", 0],
      ["q1", 1],
    ]).keys(),
  ].filter((id) => new Set(legacyVisible).has(id));
  assert.deepEqual(
    downloadHistorySelectableIds(
      new Map([
        ["h1", 0],
        ["q1", 1],
      ]).keys(),
      legacyVisible
    ),
    legacySelectable
  );
  const rows: Array<{ kind: string; record?: { id: string } }> = [
    { kind: "task", record: { id: "h1" } },
    { kind: "group" },
  ];
  const legacyRange = rows.flatMap((row) =>
    row.kind === "task" && row.record !== undefined && new Set(legacySelectable).has(row.record.id)
      ? [row.record.id]
      : []
  );
  assert.deepEqual(downloadHistoryRangeIds(rows, legacySelectable), legacyRange);
  const selected = new Set(["h1"]);
  const history = [{ id: "h1", entryType: "history" }];
  const legacySelected = legacySelectable.flatMap((id) => {
    const record = history.find((row) => row.id === id);
    return record && selected.has(id) ? [record] : [];
  });
  assert.deepEqual(downloadHistorySelectedRecords(history, legacySelectable, selected), legacySelected);
  assert.equal(downloadHistoryContextMenuSelectDecision("h1", selected, legacySelectable), "keep");
  assert.equal(downloadHistoryContextMenuSelectDecision("h2", selected, legacySelectable), "clear");
  const pruned = downloadHistoryPruneSelectedIds(selected, ["h1"]);
  assert.deepEqual(pruned ?? [], []);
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
      interactiveTarget: false,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
    }),
    true
  );
  const dom = new Window();
  const { HTMLElement } = dom;
  const prior = globalThis.HTMLElement;
  globalThis.HTMLElement = HTMLElement as typeof globalThis.HTMLElement;
  try {
    const input = dom.document.createElement("input");
    assert.equal(isEditableKeyboardTarget(input), legacyEditableTarget(input));
    assert.equal(isEditableKeyboardTarget(dom.document.createElement("div")), false);
  } finally {
    globalThis.HTMLElement = prior;
    dom.close();
  }
});

it("download selection context menu facade keeps presentation wiring", () => {
  const source = readFileSync(
    path.join(root, "apps/desktop/src/renderer/src/components/download/DownloadSelectionContextMenuItems.tsx"),
    "utf8"
  );
  assert.match(source, /selectionContextRemoteLinks/);
  assert.match(source, /selectionRemoteUrlPredicate/);
  assert.match(source, /runSelectionBulkRetry/);
  assert.doesNotMatch(source, /resolveDownloadPlatform\(url\)/);
});

it("facade tsx files still import presentation symbols", () => {
  const checks: Array<[string, RegExp]> = [
    ["apps/desktop/src/renderer/src/pages/Home.tsx", /homeDownloadHistoryProps/],
    [
      "apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx",
      /downloadHistorySourceFilterOptions/,
    ],
    ["apps/desktop/src/renderer/src/components/settings/CookiesSetupPanel.tsx", /cookiesSourceLabel/],
    [
      "apps/desktop/src/renderer/src/components/download/DownloadSelectionContextMenuItems.tsx",
      /selectionContextRemoteLinks/,
    ],
    ["apps/desktop/src/renderer/src/components/download/DownloadTroubleshootButton.tsx", /runDownloadTroubleshoot/],
    ["apps/desktop/src/renderer/src/components/ui/remote-image.tsx", /thumbnailCachePath/],
    ["apps/desktop/src/renderer/src/components/download/AgentTaskIndicator.tsx", /agentTaskDistinctChipIndices/],
  ];
  for (const [file, pattern] of checks) {
    assert.match(readFileSync(path.join(root, file), "utf8"), pattern, file);
  }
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
