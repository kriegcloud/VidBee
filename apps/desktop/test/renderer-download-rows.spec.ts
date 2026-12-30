import { strict as assert } from "node:assert";
import { it } from "@effect/vitest";
import { act } from "react";
import { bundleDownloadTsx, createParitySandbox, mountBundledStrict } from "./renderer-download-tsx-parity.harness.js";
import type { ParitySandbox } from "./renderer-download-tsx-parity.harness.js";

const directory = "apps/desktop/src/renderer/src/components/download";
const rowEntry = `${directory}/DownloadTaskTree.tsx`;
const listEntry = `${directory}/UnifiedDownloadHistory.tsx`;
const settings = { browserForCookies: "chromium:Default", cookiesPath: "/tmp/cookies" };

const item = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  createdAt: 1,
  downloadPath: "/saved",
  entryType: "history",
  filePath: `/saved/${id}.mp4`,
  origin: "manual",
  status: "completed",
  title: id.toUpperCase(),
  type: "video",
  url: `https://example.test/${id}`,
  ...extra,
});
type Row = ReturnType<typeof item>;
const rowBundle = bundleDownloadTsx(rowEntry, "port");
const listBundle = bundleDownloadTsx(listEntry, "port");

const settle = (action: () => void) =>
  act(async () => {
    action();
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
const withText = (root: ParentNode, selector: string, text: string): HTMLElement => {
  const found = [...root.querySelectorAll<HTMLElement>(selector)].find((node) => node.textContent?.includes(text));
  assert.ok(found, `missing ${selector} ${text}`);
  return found;
};
const menuItem = (root: ParentNode, text: string) => withText(root, "[data-ui-stub=ContextMenuItem]", text);
const pageText = (document: Document) => document.body.textContent ?? "";
// The components run in their own VM context, so copy their values before comparing.
const events = (trace: readonly unknown[], name: string): unknown[] =>
  trace.flatMap((event) => (Array.isArray(event) && event[0] === name ? [structuredClone(event.slice(1))] : []));
const calls = (trace: readonly unknown[], method: string): unknown[] =>
  events(trace, "ipc-call").flatMap((call) =>
    Array.isArray(call) && `${call[0]}.${call[1]}` === method ? [call[2]] : []
  );

const mountRow = async (
  download: Row,
  seed: Record<string, unknown>,
  drive: (document: Document, sandbox: ParitySandbox) => Promise<void>
) => {
  const sandbox = createParitySandbox({ settings, ...seed });
  const { trace } = await mountBundledStrict(
    await rowBundle,
    "DownloadTaskTree",
    { download, matchingIds: new Set([download.id]) },
    sandbox,
    (document) => drive(document, sandbox),
    rowEntry
  );
  return trace;
};
const mountList = async (
  records: readonly Row[],
  seed: Record<string, unknown>,
  drive: (document: Document, sandbox: ParitySandbox) => Promise<void>
) => {
  const sandbox = createParitySandbox({
    settings,
    records,
    recordMap: new Map(records.map((record) => [`${record.entryType}:${record.id}`, record])),
    historyRecords: records.filter((record) => record.entryType === "history"),
    activeRecords: records.filter((record) => record.entryType !== "history"),
    ...seed,
  });
  const { trace } = await mountBundledStrict(
    await listBundle,
    "UnifiedDownloadHistory",
    {},
    sandbox,
    (document) => drive(document, sandbox),
    listEntry
  );
  return trace;
};

it("a confirmed missing file is named in the row, cannot be played and can be downloaded again", async () => {
  const trace = await mountRow(
    item("gone"),
    { results: { "fs.fileExists": false, "download.startDownload": true } },
    async (document) => {
      await settle(() => undefined);
      assert.match(pageText(document), /download\.fileMissing/);
      assert.ok(menuItem(document, "history.openFile").hasAttribute("disabled"));
      await settle(() => menuItem(document, "download.retry").click());
    }
  );
  const [started] = calls(trace, "download.startDownload");
  assert.ok(Array.isArray(started));
  assert.equal(Reflect.get(started[1], "url"), "https://example.test/gone");
  assert.equal(calls(trace, "download.retryDownload").length, 0, "a finished task cannot be retried in the queue");
}, 180_000);

it("a collection whose first file is gone is refreshed with its own settings", async () => {
  const collectionSummary = {
    posts: 2,
    images: 3,
    videos: 0,
    downloaded: 3,
    existing: 0,
    failed: 0,
    reason: "exhausted",
  };
  const trace = await mountRow(
    item("thread", { collectionSummary }),
    { results: { "fs.fileExists": false, "download.retryDownload": true } },
    async (document) => {
      await settle(() => undefined);
      assert.doesNotMatch(pageText(document), /download\.fileMissing/);
      await settle(() => withText(document, "button", "socialMedia.refresh").click());
    }
  );
  assert.deepEqual(calls(trace, "download.retryDownload"), [["thread"]]);
  assert.equal(calls(trace, "download.startDownload").length, 0, "a new download would lose the settings");
}, 180_000);

it("a collection whose first file is gone is not added to the playlist", async () => {
  const collectionSummary = {
    posts: 1,
    images: 0,
    videos: 1,
    downloaded: 1,
    existing: 0,
    failed: 0,
    reason: "exhausted",
  };
  for (const exists of [false, true]) {
    const trace = await mountRow(
      item("thread", { collectionSummary }),
      { results: { "fs.fileExists": exists } },
      async (document) => {
        await settle(() => undefined);
        await settle(() => menuItem(document, "transcript.player.playlist.add").click());
      }
    );
    assert.deepEqual(events(trace, "toast-error"), exists ? [] : [["transcript.mediaMissing"]]);
  }
}, 180_000);

it("a file check that is running or fails does not claim that the file is missing", async () => {
  const pending = () => new Promise(() => undefined);
  const refused = () => {
    throw new Error("refused");
  };
  for (const fileExists of [pending, refused, true]) {
    await mountRow(item("kept"), { results: { "fs.fileExists": fileExists } }, async (document) => {
      await settle(() => undefined);
      assert.doesNotMatch(pageText(document), /download\.fileMissing/);
    });
  }
}, 180_000);

it("the log of a failed run is read again after a retry, and a failed read is tried again", async () => {
  let reads = 0;
  const trace = await mountRow(
    item("broken", { status: "error", error: "exit code 1", errorCategory: "disk-full" }),
    {
      results: {
        "history.getHistoryById": () => {
          reads += 1;
          if (reads === 1) throw new Error("busy");
          return { id: "broken", ytDlpLog: reads === 2 ? "first log" : "second log" };
        },
      },
    },
    async (document, sandbox) => {
      await settle(() => undefined);
      assert.match(pageText(document), /download\.errorGuidance\.diskFull/);
      const readsBefore = reads;
      await settle(() => withText(document, "button", "download.viewLogs").click());
      assert.ok(reads > readsBefore, "opening the logs reads again after a failed read");
      assert.match(pageText(document), /first log/);
      const publish = sandbox.setLivePatches;
      assert.ok(publish);
      await settle(() => publish(new Map([["broken", { status: "downloading" }]])));
      assert.doesNotMatch(pageText(document), /first log/);
      await settle(() => publish(new Map()));
      assert.match(pageText(document), /second log/);
    }
  );
  assert.ok(events(trace, "log-error").length > 0, "the failed read is logged");
}, 180_000);

it("the row keeps the focus when the button that has it disappears", async () => {
  await mountRow(
    item("broken", { status: "error", error: "exit code 1" }),
    { results: { "download.retryDownload": true } },
    async (document, sandbox) => {
      const action = (label: string) => document.querySelector<HTMLElement>(`button[aria-label="${label}"]`);
      const publish = sandbox.setLivePatches;
      assert.ok(publish);
      await settle(() => {
        action("download.retry")?.focus();
        action("download.retry")?.click();
      });
      await settle(() => publish(new Map([["broken", { status: "downloading" }]])));
      assert.equal(action("download.retry"), null);
      assert.equal(document.activeElement, action("history.moreActions"));

      // A focus elsewhere stays where it is.
      const outside = document.body.appendChild(document.createElement("input"));
      await settle(() => publish(new Map()));
      await settle(() => {
        action("download.retry")?.focus();
        outside.focus();
      });
      await settle(() => publish(new Map([["broken", { status: "downloading" }]])));
      assert.equal(document.activeElement, outside);
      outside.remove();
    }
  );
}, 180_000);

it("the next row takes the focus when the row that has it is gone, and the one before at the end", async () => {
  const running = (id: string) => item(id, { entryType: "active", status: "downloading", filePath: undefined });
  const [first, second, third] = [running("first"), running("second"), running("third")];
  await mountList([first, second, third], {}, async (document, sandbox) => {
    const inRow = (id: string, label: string) =>
      document
        .querySelector(`[data-download-id="${id}"]`)
        ?.closest("[data-ui-stub=ContextMenu]")
        ?.querySelector<HTMLElement>(`button[aria-label="${label}"]`);
    // Comparing elements with assert.equal would print both of them in full.
    const hasFocus = (element: Element | null | undefined) =>
      assert.ok(element && document.activeElement === element, document.activeElement?.outerHTML.slice(0, 200));
    const publish = sandbox.setRecords;
    assert.ok(publish);
    const cancel = async (id: string, left: readonly Row[]) => {
      await settle(() => inRow(id, "download.cancel")?.focus());
      hasFocus(inRow(id, "download.cancel"));
      await settle(() => publish(left));
      assert.equal(inRow(id, "download.cancel"), undefined);
    };
    await cancel("second", [first, third]);
    hasFocus(inRow("third", "history.moreActions"));
    await cancel("third", [first]);
    hasFocus(inRow("first", "history.moreActions"));

    // A focus elsewhere stays where it is.
    await settle(() => publish([first, second]));
    const outside = document.body.appendChild(document.createElement("input"));
    await settle(() => inRow("first", "download.cancel")?.focus());
    await settle(() => outside.focus());
    await settle(() => publish([second]));
    hasFocus(outside);
    outside.remove();
  });
}, 180_000);

it("a playlist keeps the focus when its retry button disappears", async () => {
  const lesson = (id: string, extra: Record<string, unknown>) =>
    item(id, { playlistId: "lessons", playlistTitle: "Lessons", ...extra });
  const failed = { status: "error", error: "exit code 1" };
  await mountList(
    [lesson("one", failed), lesson("two", failed)],
    { results: { "download.retryDownload": true } },
    async (document, sandbox) => {
      const retry = () => document.querySelector<HTMLElement>('button[title^="playlist.groupRetryFailed"]');
      // The header offers the retry once the notice about the same failures is gone.
      await settle(() => withText(document, "button", "downloadNotice.dismiss").click());
      await settle(() => {
        retry()?.focus();
        retry()?.click();
      });
      assert.equal(document.activeElement, retry());
      assert.ok(retry());
      const running = { entryType: "active", status: "downloading" };
      const publish = sandbox.setRecords;
      assert.ok(publish);
      await settle(() => publish([lesson("one", running), lesson("two", running)]));
      assert.equal(retry(), null);
      assert.match(document.activeElement?.getAttribute("aria-label") ?? "", /^playlist\.group\w+: Lessons$/);
    }
  );
}, 180_000);

it("cancel, pause and resume say when they fail or change nothing", async () => {
  const active = (subStatus: string) =>
    item("busy", {
      entryType: "active",
      status: subStatus === "paused" ? "pending" : "downloading",
      subStatus,
      filePath: undefined,
    });
  const cases = [
    ["downloading", "download.cancel", "download.cancelDownload", "notifications.cancelFailed"],
    ["downloading", "download.pause", "download.pauseDownload", "notifications.pauseFailed"],
    ["paused", "download.resume", "download.resumeDownload", "notifications.resumeFailed"],
  ] as const;
  for (const [status, label, method, message] of cases) {
    for (const answer of [
      false,
      () => {
        throw new Error("offline");
      },
    ]) {
      const trace = await mountRow(active(status), { results: { [method]: answer } }, async (document) => {
        await settle(() => menuItem(document, label).click());
      });
      assert.deepEqual(events(trace, "toast-error"), [[message]], label);
      assert.equal(
        events(trace, "store-write").some((write) => Array.isArray(write) && write[0] === "removeDownload"),
        false
      );
    }
  }
}, 180_000);

it("a fallback names the delivered quality only when it is known, never the format ids", async () => {
  await mountRow(
    item("lower", { selectedFormat: { format_id: "401", ext: "mp4" }, resolvedFormatId: "137+140" }),
    { results: { "fs.fileExists": true } },
    async (document) => {
      await settle(() => undefined);
      assert.match(pageText(document), /download\.formatFallbackHintUnknown/);
      assert.doesNotMatch(pageText(document), /137\+140/);
    }
  );
}, 180_000);

it("a filter without matches says so and can be cleared", async () => {
  await mountList([item("one")], {}, async (document) => {
    await settle(() => withText(document, "[data-source-filter=agent]", "").click());
    assert.match(pageText(document), /download\.noFilterMatch/);
    await settle(() => withText(document, "button", "parties.clearFilters").click());
    assert.doesNotMatch(pageText(document), /download\.noFilterMatch/);
    assert.ok(document.querySelector('[data-download-id="one"]'));
    assert.ok(
      document.activeElement?.querySelector('[data-download-id="one"]') && document.activeElement !== document.body,
      "focus moves to the list that replaces the button"
    );
  });
}, 180_000);

it("retrying a transcript says when it cannot start", async () => {
  const trace = await mountRow(
    item("words"),
    {
      transcripts: { words: { downloadId: "words", listState: "failed", status: "error" } },
      results: {
        "fs.fileExists": true,
        "transcript.retry": () => {
          throw new Error("no model");
        },
      },
    },
    async (document) => {
      await settle(() => menuItem(document, "transcript.retry").click());
    }
  );
  assert.deepEqual(events(trace, "toast-error"), [["transcript.retryFailed"]]);
}, 180_000);

const fileDialog = (document: Document): HTMLElement =>
  withText(document, "[data-ui-stub=DialogContent]", "history.confirmDeleteFileTitle");
const askToDelete = async (document: Document, id: string) => {
  await settle(() => undefined);
  const row = document.querySelector(`[data-download-id="${id}"]`)?.closest("[data-ui-stub=ContextMenu]");
  assert.ok(row, id);
  await settle(() => menuItem(row, "history.deleteFile").click());
  return fileDialog(document);
};
const noDialog = (document: Document) =>
  assert.equal(pageText(document).includes("history.confirmDeleteFileTitle"), false);

it("deleting a file asks first and names it, and Cancel changes nothing", async () => {
  const trace = await mountList([item("clip")], { results: { "fs.fileExists": true } }, async (document) => {
    const dialog = await askToDelete(document, "clip");
    assert.match(dialog.textContent ?? "", /clip\.mp4/);
    assert.doesNotMatch(dialog.textContent ?? "", /history\.deleteFileShared/);
    assert.equal(dialog.querySelector("button")?.textContent, "download.cancel", "Cancel takes the first focus");
    await settle(() => withText(dialog, "button", "download.cancel").click());
    noDialog(document);
  });
  assert.deepEqual(calls(trace, "fs.deleteFile"), []);
  assert.deepEqual(calls(trace, "history.removeHistoryItem"), []);
}, 180_000);

it("confirming deletes the file and removes the row, with both buttons off meanwhile", async () => {
  let finish: (deleted: boolean) => void = () => undefined;
  const trace = await mountList(
    [item("clip")],
    {
      results: {
        "fs.fileExists": true,
        "fs.deleteFile": () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
        "history.removeHistoryItem": true,
      },
    },
    async (document) => {
      const dialog = await askToDelete(document, "clip");
      await settle(() => withText(dialog, "button", "history.deleteFile").click());
      for (const button of dialog.querySelectorAll("button")) assert.equal(button.disabled, true, button.textContent);
      await settle(() => finish(true));
      noDialog(document);
    }
  );
  assert.deepEqual(calls(trace, "fs.deleteFile"), [["/saved/clip.mp4", true]]);
  assert.deepEqual(calls(trace, "history.removeHistoryItem"), [["clip"]]);
}, 180_000);

it("a refused deletion keeps the row and the question", async () => {
  const trace = await mountList(
    [item("clip")],
    { results: { "fs.fileExists": true, "fs.deleteFile": false } },
    async (document) => {
      const dialog = await askToDelete(document, "clip");
      await settle(() => withText(dialog, "button", "history.deleteFile").click());
      assert.ok(fileDialog(document));
    }
  );
  assert.deepEqual(events(trace, "toast-error"), [["notifications.removeFailed"]]);
  assert.deepEqual(calls(trace, "history.removeHistoryItem"), []);
}, 180_000);

it("the question warns when another download uses the file, but still allows it", async () => {
  const gallery = item("gallery", { filePath: undefined, fileCount: 2 });
  await mountList(
    [item("clip"), gallery],
    {
      results: {
        "fs.fileExists": true,
        "history.getHistoryById": { id: "gallery", memberPaths: ["/SAVED/clip.mp4", "/saved/other.mp4"] },
      },
    },
    async (document) => {
      const dialog = await askToDelete(document, "clip");
      assert.match(dialog.textContent ?? "", /history\.deleteFileShared/);
      const confirm = withText(dialog, "button", "history.deleteFile");
      assert.ok(confirm instanceof HTMLButtonElement);
      assert.equal(confirm.disabled, false);
    }
  );
  const unreadable = () => {
    throw new Error("busy");
  };
  await mountList(
    [item("clip"), gallery],
    { results: { "fs.fileExists": true, "history.getHistoryById": unreadable } },
    async (document) => {
      const dialog = await askToDelete(document, "clip");
      assert.match(dialog.textContent ?? "", /history\.deleteFileUsageUnknown/);
    }
  );
}, 180_000);

it("an open question about a file does not return with the next visit to the list", async () => {
  await mountList([item("clip")], { results: { "fs.fileExists": true } }, async (document, sandbox) => {
    await askToDelete(document, "clip");
    const { remount } = sandbox;
    assert.ok(remount);
    await settle(remount);
    assert.ok(document.querySelector('[data-download-id="clip"]'));
    noDialog(document);
  });
}, 180_000);

it("troubleshooting waits for the same saved attempt that the dialog copies", async () => {
  const detail = Promise.withResolvers<unknown>();
  const trace = await mountRow(
    item("deferred", { status: "error", error: "page.goto: Target page, context or browser has been closed" }),
    { results: { "history.getHistoryById": () => detail.promise } },
    async (document, sandbox) => {
      await settle(() => withText(document, "button", "download.troubleshoot").click());
      assert.equal(events(sandbox.trace, "send-message").length, 0);
      await settle(() => withText(document, "button", "download.viewLogs").click());
      assert.match(pageText(document), /diagnostics.loading/);
      await settle(() =>
        detail.resolve({
          id: "deferred",
          status: "error",
          attempt: 3,
          previousAttempts: "attempt 2 failed",
          ytDlpLog: "[capture] navigation interrupted\nCookie: private",
        })
      );
      assert.match(pageText(document), /diagnostics.timeline/);
      assert.match(pageText(document), /diagnostics.previous/);
      await settle(() => withText(document, "button", "download.diagnostics.copy").click());
    }
  );
  assert.deepEqual(calls(trace, "history.getHistoryById"), [["deferred"]]);
  const sent = events(trace, "send-message")[0];
  const copied = events(trace, "clipboard")[0];
  assert.ok(Array.isArray(sent) && Array.isArray(copied));
  assert.ok(sent[0].text.endsWith(copied[0]));
  assert.match(copied[0], /attempt 2 failed/);
  assert.match(copied[0], /navigation interrupted/);
  assert.doesNotMatch(copied[0], /private/);
}, 180_000);

it("diagnoses a selection together and retries only the chosen cause", async () => {
  const entry = `${directory}/DownloadSelectionContextMenuItems.tsx`;
  const records = ["a", "b", "c"].map((id) =>
    item(id, { status: "error", error: id === "c" ? "HTTP 429" : "browser closed" })
  );
  const { trace } = await mountBundledStrict(
    await bundleDownloadTsx(entry, "port"),
    "DownloadSelectionContextMenuItems",
    { records, onAddToPlaylist: () => undefined, onDelete: () => undefined },
    createParitySandbox({ settings }),
    async (document) => {
      await settle(() => menuItem(document, "download.diagnostics.copy").click());
      await settle(() => menuItem(document, "download.diagnostics.selected").click());
      await settle(() => menuItem(document, "browser-closed (2)").click());
    },
    entry
  );
  assert.deepEqual(calls(trace, "download.retryDownload"), [["a"], ["b"]]);
  const copy = events(trace, "clipboard")[0];
  const sent = events(trace, "send-message")[0];
  assert.ok(Array.isArray(copy) && Array.isArray(sent));
  assert.match(copy[0], /Groups: 2/);
  assert.match(copy[0], /rate-limited \(1\)/);
  assert.ok(sent[0].text.endsWith(copy[0]));
}, 180_000);
