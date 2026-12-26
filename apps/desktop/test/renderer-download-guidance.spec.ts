import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { it } from "@effect/vitest";
import { ErrorCategory } from "@vidbee/task-queue/Task.model";
import * as Option from "effect/Option";
import {
  editPlaylistRange,
  emptyPlaylistSelection,
  playlistSelectionRequest,
  selectedPlaylistEntries,
  togglePlaylistEntry,
  wholePlaylist,
} from "../src/renderer/src/components/download/PlaylistDownloadPresentation.model.js";
import { singleVideoScheduleFps } from "../src/renderer/src/components/download/SingleVideoDownloadPresentation.model.js";
import {
  DownloadErrorGuidance,
  describeRequestFailure,
  downloadFailureGuidance,
  getDownloadErrorGuidance,
  requestErrorText,
} from "../src/renderer/src/lib/DownloadGuidance.model.js";
import type { PlaylistSelection } from "../src/renderer/src/components/download/PlaylistDownloadPresentation.model.js";

const playlist = {
  entryCount: 4,
  entries: [1, 2, 3, 4].map((index) => ({ id: `e${index}`, index })),
};
const ids = (selection: PlaylistSelection) => selectedPlaylistEntries(selection, playlist).map((entry) => entry.id);

it("a manual playlist selection without entries stays empty and is never sent", () => {
  let selection = wholePlaylist;
  for (const { id } of playlist.entries) {
    selection = togglePlaylistEntry(selection, { playlist, entryId: id, checked: false });
  }
  assert.deepEqual(selection, emptyPlaylistSelection);
  assert.deepEqual(ids(selection), []);
  assert.ok(Option.isNone(playlistSelectionRequest(selection, playlist)));
  assert.ok(Option.isNone(playlistSelectionRequest(wholePlaylist, { entryCount: 0, entries: [] })));
});

it("the first click on an entry starts from what the range selects", () => {
  const range = editPlaylistRange(editPlaylistRange(wholePlaylist, { bound: "start", value: "2" }), {
    bound: "end",
    value: "3",
  });
  assert.deepEqual(ids(range), ["e2", "e3"]);
  assert.deepEqual(ids(togglePlaylistEntry(range, { playlist, entryId: "e3", checked: false })), ["e2"]);
  const picked = togglePlaylistEntry(range, { playlist, entryId: "e1", checked: true });
  assert.deepEqual(ids(picked), ["e1", "e2", "e3"], "entries keep the playlist order");
  assert.deepEqual(Option.getOrNull(playlistSelectionRequest(picked, playlist)), {
    startIndex: 1,
    endIndex: 3,
    entryIds: ["e1", "e2", "e3"],
  });
  assert.deepEqual(editPlaylistRange(picked, { bound: "end", value: "2" }), { _tag: "Range", start: "1", end: "2" });
});

it("a range is sent as numbers and is limited to the playlist", () => {
  const request = (start: string, end: string) =>
    Option.getOrNull(playlistSelectionRequest({ _tag: "Range", start, end }, playlist));
  assert.deepEqual(request("1", ""), { startIndex: 1, endIndex: undefined, entryIds: undefined });
  assert.deepEqual(request("3", "99"), { startIndex: 3, endIndex: 4, entryIds: undefined });
  assert.deepEqual(request("abc", "2"), { startIndex: 1, endIndex: 2, entryIds: undefined });
});

const english: Record<string, Record<string, unknown>> = JSON.parse(
  readFileSync("packages/i18n/src/locales/en.json", "utf8")
);
const text = (key: string): unknown =>
  key
    .split(".")
    .reduce<unknown>(
      (node, part) => (typeof node === "object" && node !== null ? Reflect.get(node, part) : undefined),
      english
    );

it("every failure category and text gets its own readable guidance", () => {
  const keys = ErrorCategory.literals.map((category) =>
    downloadFailureGuidance({ error: "exit code 1", errorCategory: category })
  );
  for (const key of [...keys, ...DownloadErrorGuidance.literals]) {
    assert.equal(typeof text(key), "string", key);
  }
  assert.equal(
    downloadFailureGuidance({ error: "exit code 1", errorCategory: "disk-full" }),
    "download.errorGuidance.diskFull"
  );
  assert.equal(
    downloadFailureGuidance({ error: "exit code 1", errorCategory: "auth-required" }),
    "download.cookiesSetupNeeded"
  );
  assert.equal(
    downloadFailureGuidance({ error: "exit code 1", errorCategory: "unknown" }),
    "download.errorGuidance.unknown"
  );
  assert.equal(getDownloadErrorGuidance(undefined), "download.errorGuidance.unknown");
});

it("known text wins over the category, and history without a category is classified again", () => {
  assert.equal(
    downloadFailureGuidance({ error: "ERROR: [x] 1: Requested format is not available", errorCategory: "not-found" }),
    "download.errorGuidance.formatUnavailable"
  );
  assert.equal(getDownloadErrorGuidance("This video is DRM protected"), "download.errorGuidance.drm");
  assert.equal(getDownloadErrorGuidance("No space left on device"), "download.errorGuidance.diskFull");
  assert.equal(
    getDownloadErrorGuidance("SecretStorage not available"),
    downloadFailureGuidance({ error: "SecretStorage not available", errorCategory: "disk-full" }),
    "a cookie problem stays a cookie problem"
  );
});

it("the row names a lost connection as the notice above the list does", () => {
  for (const error of [
    "ERROR: Unable to download webpage: [Errno 111] Connection refused",
    "ERROR: Unable to connect to proxy (caused by ProxyError)",
    "ERROR: [Errno 101] Network is unreachable",
    "ERROR: Got error: 1024 bytes read, 2048 more expected. Giving up after 10 retries",
    "ERROR: error reading response",
    "ERROR: Unable to download webpage: The read operation timed out",
    "ERROR: Unable to download webpage: (<HTTPSConnection(host='192.0.2.1', port=443)>, 'Connection to 192.0.2.1 timed out. (connect timeout=3.0)')",
    "ERROR: ffmpeg could not open the stream: failed to resolve hostname",
  ]) {
    assert.equal(getDownloadErrorGuidance(error), "download.errorGuidance.network", error);
  }
});

it("used up retries do not hide a better reason", () => {
  const error = "ERROR: Got error: HTTP Error 429: Too Many Requests. Giving up after 10 retries";
  assert.equal(getDownloadErrorGuidance(error), "download.errorGuidance.rateLimited");
  assert.equal(
    downloadFailureGuidance({ error: "ERROR: Giving up after 10 retries", errorCategory: "not-found" }),
    "download.errorGuidance.notFound"
  );
});

it("a rejected request loses its technical prefix and keeps unknown text as a detail", () => {
  const wrapped = new Error("Error invoking remote method 'download.getPlaylistInfo': Error: ERROR: No entries");
  assert.equal(requestErrorText(wrapped), "No entries");
  assert.equal(requestErrorText("Stopped by the site"), "Stopped by the site");
  const typed = new Error("Error invoking remote method 'ai.upsertProvider': TypeError: Key was refused");
  assert.equal(requestErrorText(typed), "Key was refused");
  const copy = { fallback: "Scan failed", t: (key: string) => key };
  assert.equal(describeRequestFailure(wrapped, copy), "Scan failed (No entries)");
  assert.equal(describeRequestFailure(new Error("getaddrinfo failed"), copy), "download.errorGuidance.network");
  assert.equal(describeRequestFailure(new Error(""), copy), "Scan failed");
});

it("a frame rate that the new codec does not offer returns to all frame rates", () => {
  const run = (selectedFps: string, framerates: readonly string[]) => {
    const patches: unknown[] = [];
    singleVideoScheduleFps({
      activeTab: "video",
      framerates,
      selectedFps,
      onStateChange: (patch: unknown) => patches.push(patch),
      schedule: (callback: () => void) => {
        callback();
        return () => undefined;
      },
    });
    return patches;
  };
  assert.deepEqual(run("60", ["30"]), [{ selectedFps: "highest" }]);
  assert.deepEqual(run("30", ["30"]), []);
  assert.deepEqual(run("highest", ["30"]), []);
});
