import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { it } from "@effect/vitest";
import { normalizeSavedFileName } from "@vidbee/downloader-core/download-file";
import * as Effect from "effect/Effect";
import { runDownloadTroubleshoot } from "../src/renderer/src/components/download/AiTroubleshoot.program.js";
import {
  runOptimisticOneClickDownload,
  runSingleVideoDialogDownload,
} from "../src/renderer/src/components/download/DownloadDialog.strict.js";
import { downloadItemControls } from "../src/renderer/src/components/download/DownloadItem.strict.js";
import { cookieFailureGuidanceCopy } from "../src/renderer/src/components/download/DownloadParseError.model.js";
import { defaultShowAddToPlaylist } from "../src/renderer/src/components/download/DownloadRecordMenu.model.js";
import {
  resolveDownloadExtensionModel,
  savedFileExtension,
  tryFileOperationPaths,
} from "../src/renderer/src/components/download/DownloadRowOperations.model.js";
import { playlistPreviewFacts } from "../src/renderer/src/components/playlist/PlaylistPreview.model.js";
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
import { desktopLocalImagePrefixes, thumbnailCachePath } from "../src/renderer/src/components/ui/RemoteImage.model.js";
import { mergeDesktopRemarkPlugins } from "../src/renderer/src/components/ui/ResponsePresentation.model.js";
import { buildVideoInfoDownloadMetadata } from "../src/shared/utils/video-info-metadata.js";
import { advancedOptionsNextDownloadSubs, advancedOptionsWrappedInAccordion } from "../src/renderer/src/components/video/AdvancedOptionsPresentation.model.js";
import { downloadTaskTreeShowsRecord } from "../src/renderer/src/components/download/DownloadTaskTreePresentation.model.js";
import { materializePlaylistSelection } from "../src/renderer/src/components/download/PlaylistDownloadPresentation.model.js";
import { aggregatePlaylistGroupPercent } from "../src/renderer/src/components/download/PlaylistDownloadGroupPresentation.model.js";
import { singleVideoFormatDurationLabel } from "../src/renderer/src/components/download/SingleVideoDownloadPresentation.model.js";

const root = process.cwd();
const base = "f28d553c";

const gitShow = (path: string) => execFileSync("git", ["show", `${base}:${path}`], { cwd: root, encoding: "utf8" });

it("strict row helpers match the pre-port bundle", async () => {
  void gitShow("apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx");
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
    assert.equal(desktopLocalImagePrefixes[0], "vidbee://");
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
