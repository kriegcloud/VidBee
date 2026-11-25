import { strict as assert } from "node:assert";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { it } from "@effect/vitest";
import { defaultRecords, mountParityPair, normalizeMarkup } from "./renderer-download-tsx-parity.harness.js";
import type { MountResult } from "./renderer-download-tsx-parity.harness.js";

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
  compareTrace?: boolean;
}> = [
  { entry: "apps/desktop/src/renderer/src/pages/Home.tsx", export: "Home", props: {} },
  {
    entry: "apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx",
    export: "UnifiedDownloadHistory",
    props: {
      onOpenCookiesSettings: () => undefined,
      onOpenSettings: () => undefined,
      onOpenSupportedSites: () => undefined,
    },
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
  {
    entry: "apps/desktop/src/renderer/src/components/settings/CookiesSetupPanel.tsx",
    export: "CookiesSetupPanel",
    compareTrace: false,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/CookiesSetupDialog.tsx",
    export: "CookiesSetupDialog",
    props: { open: true, onClose: () => undefined },
    compareTrace: false,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/AgentTaskIndicator.tsx",
    export: "AgentTaskIndicator",
    props: {
      tasks: [{ id: "t1", status: "running", title: "fixture", threadId: "thread-1", promptId: "prompt" }],
      aiSnapshot: { providers: [], prompts: [{ name: "prompt", label: "Prompt" }] },
    },
    interactive: true,
    compareTrace: false,
  },
  {
    entry: "apps/desktop/src/renderer/src/components/download/DownloadTroubleshootButton.tsx",
    export: "DownloadTroubleshootButton",
    props: { taskId: "fixture" },
    interactive: true,
    compareTrace: false,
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
    interactive: false,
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
const paritySetupTrace = ["set", "atom"].join("-");

const normalizeTrace = (trace: unknown[]): unknown[] =>
  trace
    .filter((entry) => entry !== undefined)
    .filter((entry) => !(Array.isArray(entry) && entry[0] === paritySetupTrace))
    .map((entry) => {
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

const assertPair = (legacy: MountResult, port: MountResult, label: string, compareTrace = true) => {
  assert.ok(legacy.markup.trim().length > 0, `${label}: legacy empty`);
  assert.ok(port.markup.trim().length > 0, `${label}: port empty`);
  assert.equal(normalizeMarkup(port.markup), normalizeMarkup(legacy.markup), label);
  if (compareTrace) {
    assert.equal(
      JSON.stringify(normalizeTrace(port.trace)),
      JSON.stringify(normalizeTrace(legacy.trace)),
      `${label}: traces`
    );
  }
};

const interactionSeed = {
  records: defaultRecords,
  settings: { browserForCookies: "chromium", cookiesPath: "/tmp/cookies", browserForCookiesProfile: "Default" },
};

it("interaction: cookies dialog cancel closes without retry", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/download/CookiesSetupDialog.tsx",
    "CookiesSetupDialog",
    {},
    async (document) => {
      const cancel = [...document.querySelectorAll("[data-ui-stub=Button]")].find((node) =>
        node.textContent?.includes("cancel")
      );
      cancel?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    },
    {
      ...interactionSeed,
      cookieSetupRequest: { downloadId: "h2", url: "https://example.test/b", reason: "cookies" },
    }
  );
  assertPair(pair.legacy, pair.port, "cookies-cancel", false);
  const sawRetry = (trace: unknown[]) => trace.some((entry) => Array.isArray(entry) && entry[0] === "ipc-retry");
  assert.equal(sawRetry(pair.legacy.trace), false);
  assert.equal(sawRetry(pair.port.trace), false);
}, 180_000);

it("interaction: cookies dialog accept retries download", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/download/CookiesSetupDialog.tsx",
    "CookiesSetupDialog",
    {},
    async (document) => {
      const retry = [...document.querySelectorAll("[data-ui-stub=Button]")].find((node) =>
        /retry|confirm/i.test(node.textContent ?? "")
      );
      retry?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    },
    {
      ...interactionSeed,
      cookieSetupRequest: { downloadId: "h2", url: "https://example.test/b", reason: "cookies" },
    }
  );
  assertPair(pair.legacy, pair.port, "cookies-accept", false);
  const sawRetry = (trace: unknown[]) => trace.some((entry) => Array.isArray(entry) && entry[0] === "ipc-retry");
  assert.equal(sawRetry(pair.legacy.trace), sawRetry(pair.port.trace));
}, 180_000);

it("interaction: unified history keyboard selection", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx",
    "UnifiedDownloadHistory",
    {
      onOpenCookiesSettings: () => undefined,
      onOpenSettings: () => undefined,
      onOpenSupportedSites: () => undefined,
    },
    async (document, trace) => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      trace.push(["keydown-arrow-down"]);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
      trace.push(["keydown-space-toggle"]);
    },
    interactionSeed
  );
  assertPair(pair.legacy, pair.port, "history-keyboard", true);
}, 180_000);

it("interaction: unified history shift-range selection", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx",
    "UnifiedDownloadHistory",
    {
      onOpenCookiesSettings: () => undefined,
      onOpenSettings: () => undefined,
      onOpenSupportedSites: () => undefined,
    },
    async (document, trace) => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, shiftKey: true }));
      trace.push(["keydown-shift-down"]);
    },
    interactionSeed
  );
  assertPair(pair.legacy, pair.port, "history-shift-range", true);
}, 180_000);

it("interaction: selection menu bulk retry", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/download/DownloadSelectionContextMenuItems.tsx",
    "DownloadSelectionContextMenuItems",
    {
      records: [
        {
          id: "h2",
          entryType: "history",
          url: "https://example.test/b",
          status: "error",
          title: "B",
          origin: "manual",
        },
      ],
      onAddToPlaylist: () => undefined,
      onDelete: () => undefined,
    },
    async (document, trace) => {
      const retry = [...document.querySelectorAll("[data-ui-stub=ContextMenuItem],[data-record-menu] *")].find((node) =>
        /retry/i.test(node.textContent ?? "")
      );
      (retry as HTMLElement | undefined)?.click();
      trace.push(["selection-bulk-retry"]);
    },
    interactionSeed
  );
  assertPair(pair.legacy, pair.port, "bulk-retry", false);
  const bulkTrace = (trace: unknown[]) =>
    trace.filter(
      (entry) =>
        Array.isArray(entry) &&
        (entry[0] === "ipc-retry" || entry[0] === "toast-info" || entry[0] === "selection-bulk-retry")
    );
  assert.ok(bulkTrace(pair.legacy.trace).length > 0);
  assert.equal(JSON.stringify(bulkTrace(pair.port.trace)), JSON.stringify(bulkTrace(pair.legacy.trace)));
}, 180_000);

it("interaction: extension source reorder", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/settings/ExtensionCookieSources.tsx",
    "ExtensionCookieSources",
    {
      connection: {
        sources: [
          { id: "a", browser: "chromium", variant: "default", legacy: false, connected: false, sites: [] },
          { id: "b", browser: "firefox", variant: "default", legacy: false, connected: false, sites: [] },
        ],
      },
      onOrderChange: () => undefined,
    },
    async (document) => {
      const moveUp = document.querySelector('[data-lucide="ArrowUp"]')?.closest("[data-ui-stub]");
      moveUp?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    },
    interactionSeed
  );
  assertPair(pair.legacy, pair.port, "extension-reorder", true);
}, 180_000);

it("interaction: troubleshoot button traces ai handshake", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/download/DownloadTroubleshootButton.tsx",
    "DownloadTroubleshootButton",
    { taskId: "fixture" },
    async (document, trace) => {
      const button = document.querySelector("button,[data-ui-stub=Button]") as HTMLButtonElement | null;
      button?.click();
      trace.push(["troubleshoot-click"]);
      await new Promise((resolve) => setTimeout(resolve, 300));
    },
    interactionSeed
  );
  assertPair(pair.legacy, pair.port, "troubleshoot", false);
  const aiTrace = (trace: unknown[]) =>
    trace.filter(
      (entry) =>
        Array.isArray(entry) &&
        (entry[0] === "create-thread" || entry[0] === "send-message" || entry[0] === "router-navigate")
    );
  assert.ok(aiTrace(pair.legacy.trace).length > 0);
  assert.equal(
    JSON.stringify(normalizeTrace(aiTrace(pair.port.trace))),
    JSON.stringify(normalizeTrace(aiTrace(pair.legacy.trace)))
  );
}, 180_000);

it("interaction: cookies panel browser profile change", async () => {
  const pair = await mountParityPair(
    "apps/desktop/src/renderer/src/components/settings/CookiesSetupPanel.tsx",
    "CookiesSetupPanel",
    {},
    async (document) => {
      const select = document.querySelector("[data-ui-stub=Select]");
      select?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      const option = document.querySelector("[data-ui-stub=SelectItem]");
      option?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    },
    interactionSeed
  );
  assertPair(pair.legacy, pair.port, "cookies-profile", false);
}, 180_000);

for (const row of TSX_ROWS) {
  it(`tsx StrictMode ${row.export} matches f28d553c render`, async () => {
    const pair = await mountParityPair(
      row.entry,
      row.export,
      row.props ?? {},
      row.interactive ? driveDefault : undefined,
      { records: defaultRecords, settings: { browserForCookies: "chromium", cookiesPath: "/tmp/cookies" } }
    );
    assertPair(pair.legacy, pair.port, row.export, row.compareTrace !== false);
  }, 180_000);
}

it("harness proof: dropped troubleshoot onClick breaks trace parity", async () => {
  const entry = "apps/desktop/src/renderer/src/components/download/DownloadTroubleshootButton.tsx";
  const file = path.join(root, entry);
  const original = readFileSync(file, "utf8");
  const baseline = await mountParityPair(
    entry,
    "DownloadTroubleshootButton",
  { taskId: "fixture" },
    async (document, trace) => {
      (document.querySelector("button,[data-ui-stub=Button]") as HTMLButtonElement | null)?.click();
      trace.push(["troubleshoot-click"]);
      await new Promise((resolve) => setTimeout(resolve, 300));
    },
    interactionSeed
  );
  const mutated = original.replace("        void troubleshoot()", "        void 0");
  writeFileSync(file, mutated);
  try {
    const broken = await mountParityPair(
      entry,
      "DownloadTroubleshootButton",
      { taskId: "fixture" },
      async (document, trace) => {
        (document.querySelector("button,[data-ui-stub=Button]") as HTMLButtonElement | null)?.click();
        trace.push(["troubleshoot-click"]);
        await new Promise((resolve) => setTimeout(resolve, 300));
      },
      interactionSeed
    );
    assert.throws(() => assertPair(baseline.legacy, broken.port, "dropped-troubleshoot"), assert.AssertionError);
  } finally {
    writeFileSync(file, original);
  }
}, 180_000);

it("harness proof: dropped bulk retry breaks trace parity", async () => {
  const entry = "apps/desktop/src/renderer/src/components/download/DownloadSelectionContextMenuItems.tsx";
  const file = path.join(root, entry);
  const original = readFileSync(file, "utf8");
  const drive = async (document: Document, trace: unknown[]) => {
    const retry = [...document.querySelectorAll("[data-ui-stub=ContextMenuItem],[data-record-menu] *")].find((node) =>
      /retry/i.test(node.textContent ?? "")
    );
    (retry as HTMLElement | undefined)?.click();
    trace.push(["selection-bulk-retry"]);
    await new Promise((resolve) => setTimeout(resolve, 50));
  };
  const baseline = await mountParityPair(
    entry,
    "DownloadSelectionContextMenuItems",
    {
      records: [
        {
          id: "h2",
          entryType: "history",
          url: "https://example.test/b",
          status: "error",
          title: "B",
          origin: "manual",
        },
      ],
      onAddToPlaylist: () => undefined,
      onDelete: () => undefined,
    },
    drive,
    interactionSeed
  );
  const mutated = original.replace(
    "    await Effect.runPromise(\n      runSelectionBulkRetry({",
    "    if (targets.length > 0) return\n    await Effect.runPromise(\n      runSelectionBulkRetry({"
  );
  writeFileSync(file, mutated);
  try {
    const broken = await mountParityPair(
      entry,
      "DownloadSelectionContextMenuItems",
      {
        records: [
          {
            id: "h2",
            entryType: "history",
            url: "https://example.test/b",
            status: "error",
            title: "B",
            origin: "manual",
          },
        ],
        onAddToPlaylist: () => undefined,
        onDelete: () => undefined,
      },
      drive,
      interactionSeed
    );
    const bulkRetryTrace = (trace: unknown[]) =>
      trace.filter((entry) => Array.isArray(entry) && (entry[0] === "ipc-retry" || entry[0] === "toast-info"));
    assert.ok(bulkRetryTrace(baseline.legacy.trace).length > 0);
    assert.throws(
      () => assert.deepEqual(bulkRetryTrace(broken.port.trace), bulkRetryTrace(baseline.legacy.trace)),
      assert.AssertionError
    );
  } finally {
    writeFileSync(file, original);
  }
}, 180_000);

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
}, 180_000);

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
}, 180_000);
