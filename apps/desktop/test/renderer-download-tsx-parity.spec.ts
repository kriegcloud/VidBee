import { strict as assert } from "node:assert";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { it } from "@effect/vitest";
import {
  defaultRecords,
  mountParityPair,
  normalizeMarkup,
  type MountResult,
} from "./renderer-download-tsx-parity.harness.js";

const root = process.cwd();

const driveDefault = async (document: Document, trace: unknown[]) => {
  await new Promise((resolve) => setTimeout(resolve, 10));
  const button = document.querySelector("button");
  if (button) {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    trace.push(["click", "button"]);
  }
  const input = document.querySelector('input[type="search"], input[type="text"], input');
  if (input && "value" in input) {
    (input as { value: string }).value = "fixture";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    trace.push(["search", (input as { value: string }).value]);
  }
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  trace.push(["keydown-escape"]);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true }));
  trace.push(["keydown-select-all"]);
};

const TSX_ROWS: Array<{
  entry: string;
  export: string;
  props?: Record<string, unknown>;
  interactive?: boolean;
}> = [
  { entry: "apps/desktop/src/renderer/src/pages/Home.tsx", export: "Home", props: {} },
  {
    entry: "apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx",
    export: "UnifiedDownloadHistory",
    props: { onOpenCookiesSettings: () => undefined, onOpenSettings: () => undefined, onOpenSupportedSites: () => undefined },
    interactive: true,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/DownloadSelectionContextMenuItems.tsx",
    export: "DownloadSelectionContextMenuItems",
    props: {
      records: [
        {
          id: "h1",
          entryType: "history",
          url: "https://example.test/a",
          status: "error",
          title: "A",
          origin: "manual",
        },
      ],
      onAddToPlaylist: () => undefined,
      onDelete: () => undefined,
    },
    interactive: true,
  },
  { entry: "apps/desktop/src/renderer/src/components/settings/CookiesSetupPanel.tsx", export: "CookiesSetupPanel", interactive: true },
  {
    entry: "apps/desktop/src/renderer/src/components/download/CookiesSetupDialog.tsx",
    export: "CookiesSetupDialog",
    props: { open: true, onClose: () => undefined },
    interactive: true,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/AgentTaskIndicator.tsx",
    export: "AgentTaskIndicator",
    props: {
      tasks: [{ id: "t1", status: "running", title: "fixture", threadId: "thread-1", promptId: "prompt" }],
      aiSnapshot: { providers: [], prompts: [{ name: "prompt", label: "Prompt" }] },
    },
    interactive: true,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/DownloadTroubleshootButton.tsx",
    export: "DownloadTroubleshootButton",
    props: { taskId: "fixture" },
    interactive: true,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/DownloadParseErrorBanner.tsx",
    export: "DownloadParseErrorBanner",
    props: { title: "fixture", error: "Sign in to confirm your age", showFeedback: false },
  },
  {
    entry: "apps/desktop/src/renderer/src/components/playlist/PlaylistPreviewCard.tsx",
    export: "PlaylistPreviewCard",
    props: { playlist: { entryCount: 2, title: "fixture" }, entries: [{ index: 0 }, { index: 1 }] },
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/DownloadRecordContextMenuItems.tsx",
    export: "DownloadRecordContextMenuItems",
    props: { record: { id: "h1", url: "https://example.test/a" }, showAddToPlaylist: true },
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/DownloadHistoryVirtualList.tsx",
    export: "DownloadHistoryVirtualList",
    props: {
      model: {
        rows: [
          {
            kind: "task",
            key: "h1",
            depth: 0,
            record: {
              id: "h1",
              entryType: "history",
              url: "https://example.test/a",
              title: "A",
              status: "completed",
              origin: "manual",
            },
          },
        ],
        locations: new Map(),
        rowIndexById: new Map([["h1", 0]]),
        matchingIds: new Set(["h1"]),
        contextIds: new Set(),
      },
      expandPlaylist: () => undefined,
      isPlaylistExpanded: () => false,
      listRef: { current: null },
      onSelectIds: () => undefined,
      onTogglePlaylist: () => undefined,
      onToggleSelect: () => undefined,
      prefixRef: { current: null },
      selectedIds: new Set(["h1"]),
      selectionActive: true,
      viewport: null,
    },
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/DownloadTaskTree.tsx",
    export: "DownloadTaskTree",
    props: {
      download: {
        id: "h1",
        entryType: "history",
        url: "https://example.test/a",
        title: "A",
        status: "completed",
        origin: "manual",
      },
      matchingIds: new Set(["h1"]),
      selectedIds: new Set(),
      selectionActive: false,
    },
    interactive: true,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/PlaylistDownloadGroup.tsx",
    export: "PlaylistDownloadGroup",
    props: {
      groupId: "g1",
      expanded: true,
      title: "fixture playlist",
      totalCount: 1,
      records: [
        {
          id: "h1",
          entryType: "history",
          url: "https://example.test/a",
          title: "A",
          status: "completed",
          origin: "manual",
          batchId: "g1",
        },
      ],
      onToggle: () => undefined,
    },
    interactive: true,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/PlaylistDownload.tsx",
    export: "PlaylistDownload",
    props: {
      playlistPreviewLoading: false,
      playlistPreviewError: null,
      playlistInfo: { title: "fixture", entryCount: 1, entries: [{ id: "e1", index: 1, title: "entry" }] },
      playlistBusy: false,
      selectedPlaylistEntries: [{ id: "e1", index: 1, title: "entry" }],
      selectedEntryIds: new Set(["e1"]),
      downloadType: "video",
      downloadTypeId: "video-panel",
      containerSelect: null,
      startIndex: "1",
      endIndex: "1",
      advancedOptionsOpen: false,
      setSelectedEntryIds: () => undefined,
      setStartIndex: () => undefined,
      setEndIndex: () => undefined,
      setDownloadType: () => undefined,
      onAdvancedOpenChange: () => undefined,
    },
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/SingleVideoDownload.tsx",
    export: "SingleVideoDownload",
    props: {
      loading: false,
      error: null,
      videoInfo: { id: "v1", title: "fixture", thumbnail: "", formats: [] },
      state: {
        title: "fixture",
        activeTab: "video",
        selectedVideoFormat: "",
        selectedAudioFormat: "",
        customDownloadPath: "",
        startTime: "",
        endTime: "",
      },
      onStateChange: () => undefined,
    },
  },
  {
    entry: "apps/desktop/src/renderer/src/components/video/AdvancedOptions.tsx",
    export: "AdvancedOptions",
    props: {
      startTime: "",
      endTime: "",
      downloadSubs: true,
      onStartTimeChange: () => undefined,
      onEndTimeChange: () => undefined,
      onDownloadSubsChange: () => undefined,
      showAccordion: true,
    },
    interactive: true,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/settings/ExtensionCookieSources.tsx",
    export: "ExtensionCookieSources",
    props: {
      connection: {
        sources: [{ id: "a", browser: "chromium", variant: "default", legacy: false, connected: false, sites: [] }],
      },
      onOrderChange: () => undefined,
    },
    interactive: true,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/ui/remote-image.tsx",
    export: "RemoteImage",
    props: { src: "https://example.test/thumb", alt: "fixture" },
  },
  {
    entry: "apps/desktop/src/renderer/src/components/ui/response.tsx",
    export: "Response",
    props: { markdown: "fixture paragraph" },
  },
];

/** Only stack frames inside log-error traces differ between legacy and port bundles. */
const normalizeTrace = (trace: unknown[]): unknown[] =>
  trace.map((entry) => {
    if (!Array.isArray(entry)) {
      return entry;
    }
    if (entry[0] === "log-error") {
      const message = entry
        .slice(1)
        .map((part) => (part instanceof Error ? part.message : String(part)))
        .join("|");
      return ["log-error", message];
    }
    return entry;
  });

const assertPair = (legacy: MountResult, port: MountResult, label: string) => {
  assert.ok(legacy.markup.trim().length > 0, `${label}: legacy empty`);
  assert.ok(port.markup.trim().length > 0, `${label}: port empty`);
  assert.equal(normalizeMarkup(port.markup), normalizeMarkup(legacy.markup), label);
  assert.deepEqual(normalizeTrace(port.trace), normalizeTrace(legacy.trace), `${label}: traces`);
};

for (const row of TSX_ROWS) {
  it(`tsx StrictMode ${row.export} matches f28d553c render`, async () => {
    const pair = await mountParityPair(
      row.entry,
      row.export,
      row.props ?? {},
      row.interactive ? driveDefault : undefined,
      { records: defaultRecords, settings: { browserForCookies: "chromium", cookiesPath: "/tmp/cookies" } }
    );
    assertPair(pair.legacy, pair.port, row.export);
  }, 180_000);
}

it("harness proof: swapped Home prop fails parity", async () => {
  const entry = "apps/desktop/src/renderer/src/pages/Home.tsx";
  const baseline = await mountParityPair(entry, "Home", {});
  const mutated = await mountParityPair(entry, "Home", {
    onOpenSettings: () => undefined,
    onOpenCookiesSettings: () => undefined,
    onOpenSupportedSites: () => undefined,
    dataParityPlant: "broken",
  });
  assert.throws(() => assertPair(baseline.legacy, mutated.port, "home-plant"), assert.AssertionError);
  assert.ok(baseline.legacy.markup.length > 0);
});

it("harness proof: dropped troubleshoot callback trace changes", async () => {
  const entry = "apps/desktop/src/renderer/src/components/download/DownloadTroubleshootButton.tsx";
  const file = path.join(root, entry);
  const original = readFileSync(file, "utf8");
  const baseline = await mountParityPair(
    entry,
    "DownloadTroubleshootButton",
    { taskId: "fixture" },
    async (document, trace) => {
      document.querySelector("button")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      trace.push(["click", "button"]);
    }
  );
  const mutated = original.replace("{t('download.troubleshoot')}", '"parity-dropped-callback"');
  writeFileSync(file, mutated);
  try {
    const broken = await mountParityPair(
      entry,
      "DownloadTroubleshootButton",
      { taskId: "fixture" },
      async (document, trace) => {
        document.querySelector("button")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        trace.push(["click", "button"]);
      }
    );
    assert.throws(() => assertPair(baseline.legacy, broken.port, "dropped-callback-plant"), assert.AssertionError);
  } finally {
    writeFileSync(file, original);
  }
});

it("harness proof: changed RemoteImage class fails parity", async () => {
  const entry = "apps/desktop/src/renderer/src/components/ui/remote-image.tsx";
  const file = path.join(root, entry);
  const original = readFileSync(file, "utf8");
  const baseline = await mountParityPair(entry, "RemoteImage", {
    src: "https://example.test/thumb",
    alt: "fixture",
  });
  const mutated = original.replace(
    "<SharedRemoteImage\n      cacheResolver={cacheResolver}",
    '<SharedRemoteImage\n      className="parity-plant-class"\n      cacheResolver={cacheResolver}'
  );
  writeFileSync(file, mutated);
  try {
    const broken = await mountParityPair(entry, "RemoteImage", {
      src: "https://example.test/thumb",
      alt: "fixture",
    });
    assert.throws(() => assertPair(baseline.legacy, broken.port, "class-plant"), assert.AssertionError);
  } finally {
    writeFileSync(file, original);
  }
});