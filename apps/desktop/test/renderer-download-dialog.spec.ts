import { strict as assert } from "node:assert";
import { it } from "@effect/vitest";
import { act } from "react";
import { bundleDownloadTsx, createParitySandbox, mountBundledStrict } from "./renderer-download-tsx-parity.harness.js";

const entry = "apps/desktop/src/renderer/src/components/download/DownloadDialog.tsx";
const bundle = bundleDownloadTsx(entry, "port");
const video = "https://example.test/watch";
const refuse = (message: string) => () => {
  throw new Error(message);
};

const settle = (action: () => void) =>
  act(async () => {
    action();
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
const button = (root: ParentNode, label: string): HTMLButtonElement => {
  const found = [...root.querySelectorAll("button")].find((node) => node.textContent?.trim() === label);
  assert.ok(found, `missing button ${label}`);
  return found;
};
const type = (input: HTMLInputElement | HTMLTextAreaElement, value: string) =>
  settle(() => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const addressField = (document: Document) => {
  const field = document.querySelector<HTMLTextAreaElement>("[data-ui-stub=PopoverContent] textarea");
  assert.ok(field, "address field");
  return field;
};
const popoverOpen = (document: Document) =>
  addressField(document).closest("[data-ui-stub=Popover]")?.hasAttribute("open") === true;
const openPopover = (document: Document) => settle(() => button(document, "download.pasteUrlButton").click());

const mountDialog = async (
  results: Record<string, unknown>,
  settings: Record<string, unknown>,
  drive: (document: Document) => Promise<void>,
  props: Record<string, unknown> = {}
) =>
  (
    await mountBundledStrict(
      await bundle,
      "DownloadDialog",
      props,
      createParitySandbox({
        results,
        settings: { oneClickDownloadType: "video", downloadPath: "/saved", ...settings },
      }),
      drive,
      entry
    )
  ).trace;
const events = (trace: readonly unknown[], name: string): unknown[] =>
  trace.flatMap((event) => (Array.isArray(event) && event[0] === name ? [structuredClone(event.slice(1))] : []));

it("one click keeps the link and says why when nothing started, and closes when it started", async () => {
  const cases = [
    [false, "toast-info", "notifications.downloadAlreadyQueued"],
    [refuse("getaddrinfo failed"), "toast-error", "notifications.downloadFailed"],
    [true, "toast-success", undefined],
  ] as const;
  for (const [answer, event, message] of cases) {
    const started = answer === true;
    const trace = await mountDialog(
      { "download.startDownload": answer },
      { oneClickDownload: true },
      async (document) => {
        await openPopover(document);
        await type(addressField(document), video);
        await settle(() => button(document, "download.fetch").click());
        assert.equal(popoverOpen(document), !started);
        if (!started) assert.equal(addressField(document).value, video);
      }
    );
    if (message !== undefined) assert.deepEqual(events(trace, event), [[message]]);
  }
}, 180_000);

it("a batch keeps only the links that did not start", async () => {
  const other = "https://example.test/other";
  await mountDialog(
    { "download.startDownload": (_id: string, options: { url: string }) => options.url === video },
    { oneClickDownload: true },
    async (document) => {
      await openPopover(document);
      await type(addressField(document), `${video}\n${other}`);
      await settle(() => button(document, "download.fetch").click());
      assert.equal(popoverOpen(document), true);
      assert.equal(addressField(document).value, other);
    }
  );
}, 180_000);

it("an address that is not a link gets a text about the address", async () => {
  await mountDialog({}, {}, async (document) => {
    await type(addressField(document), "not a link");
    assert.match(document.body.textContent ?? "", /errors\.invalidAddress/);
    assert.doesNotMatch(document.body.textContent ?? "", /errors\.invalidUrl/);
  });
}, 180_000);

it("a failed playlist explains itself, keeps the technical text and returns to the link", async () => {
  const link = "https://www.youtube.com/playlist?list=PLfixture";
  const failure = "Error invoking remote method 'download.getPlaylistInfo': Error: ERROR: exit code 7";
  await mountDialog({ "download.getPlaylistInfo": refuse(failure) }, {}, async (document) => {
    await openPopover(document);
    await type(addressField(document), link);
    await settle(() => button(document, "download.fetch").click());
    const text = document.body.textContent ?? "";
    assert.match(text, /download\.errorGuidance\.unknown/);
    assert.match(text, /exit code 7/);
    assert.doesNotMatch(text, /remote method/);
    assert.equal(popoverOpen(document), false);
    await settle(() => button(document, "download.editLink").click());
    assert.equal(popoverOpen(document), true);
    assert.equal(addressField(document).value, link);
  });
}, 180_000);

it("a playlist without a checked entry cannot be downloaded", async () => {
  const link = "https://www.youtube.com/playlist?list=PLfixture";
  const playlist = {
    id: "PLfixture",
    title: "fixture list",
    entryCount: 2,
    entries: [1, 2].map((index) => ({ id: `e${index}`, index, title: `entry ${index}`, url: `${video}?v=${index}` })),
  };
  const trace = await mountDialog(
    { "download.getPlaylistInfo": playlist, "download.startPlaylistDownload": { groupId: "g", entries: [] } },
    {},
    async (document) => {
      await openPopover(document);
      await type(addressField(document), link);
      await settle(() => button(document, "download.fetch").click());
      const download = () => button(document, "playlist.downloadCurrentRange");
      assert.equal(download().disabled, false);
      await settle(() => button(document, "playlist.selectNone").click());
      assert.match(document.body.textContent ?? "", /playlist\.noEntriesSelected/);
      assert.equal(download().disabled, true);
      await settle(() => document.querySelector<HTMLElement>("#playlist-entry-e2")?.click());
      await settle(() => download().click());
    }
  );
  const [sent] = events(trace, "ipc-call").filter((call) => Array.isArray(call) && call[1] === "startPlaylistDownload");
  assert.ok(Array.isArray(sent) && Array.isArray(sent[2]));
  assert.deepEqual(Reflect.get(sent[2][0], "entryIds"), ["e2"]);
}, 180_000);

it("Enter scans the profile address, except while it is empty or being composed", async () => {
  const trace = await mountDialog({ "download.inspectInstagramProfile": refuse("offline") }, {}, async (document) => {
    await openPopover(document);
    await type(addressField(document), video);
    await settle(() => button(document, "download.fetch").click());
    await settle(() => document.querySelector<HTMLElement>('[data-ui-stub="TabItem"][data-value="profile"]')?.click());
    const label = [...document.querySelectorAll("[data-ui-stub=Label]")].find(
      (node) => node.textContent === "instagramProfile.urlLabel"
    );
    const field = document.getElementById(label?.getAttribute("for") ?? "");
    assert.ok(field instanceof HTMLInputElement);
    const enter = (isComposing: boolean) =>
      settle(() => {
        const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter" });
        Object.defineProperty(event, "isComposing", { value: isComposing });
        field.dispatchEvent(event);
      });
    await enter(false);
    await type(field, "https://www.instagram.com/fixture/");
    await enter(true);
    await enter(false);
  });
  const scans = events(trace, "ipc-call").filter(
    (call) => Array.isArray(call) && call[1] === "inspectInstagramProfile"
  );
  assert.equal(scans.length, 1);
}, 180_000);

it("a background check that works again clears its error", async () => {
  let checks = 0;
  const inspection = {
    inspectionId: "https://www.instagram.com/fixture/",
    mapping: { category: "posts", state: "running" },
    profile: { username: "fixture" },
    categories: [],
    totalSourceCount: 0,
    totalAssetCount: 0,
    complete: true,
  };
  const answer = () => {
    checks += 1;
    if (checks === 2) throw new Error("getaddrinfo failed");
    return inspection;
  };
  const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  await mountDialog({ "download.inspectInstagramProfile": answer }, {}, async (document) => {
    await openPopover(document);
    await type(addressField(document), "https://www.instagram.com/fixture/");
    await settle(() => button(document, "download.fetch").click());
    const failed = () => document.body.textContent?.includes("download.errorGuidance.network") === true;
    assert.equal(failed(), false);
    while (checks < 2) await wait(50);
    await wait(50);
    assert.equal(failed(), true);
    while (checks < 3) await wait(50);
    await wait(50);
    assert.equal(failed(), false);
  });
}, 180_000);

it("a direct link to a media file can be downloaded, and a page without media says so", async () => {
  const link = "https://example.test/clip.mp4";
  const file = { format_id: "mp4", ext: "mp4", video_ext: "mp4", audio_ext: "none", protocol: "https" };
  const song = { format_id: "mp3", ext: "mp3", video_ext: "none", audio_ext: "mp3", vcodec: "none", protocol: "https" };
  const cases = [
    { formats: [file], action: "download.downloadVideo", format: "mp4/bestvideo+bestaudio/best" },
    // A link without video opens on Audio.
    { formats: [song], action: "download.downloadAudio", format: "mp3" },
    { formats: [], action: undefined, format: undefined },
  ];
  for (const { formats, action, format } of cases) {
    const asked: unknown[] = [];
    const answers = {
      "download.getVideoInfoWithCommand": { info: { id: "clip", title: "clip", formats }, ytDlpCommand: "yt-dlp" },
      "download.startDownload": (_id: string, options: { format?: string }) => {
        asked.push(options.format);
        return true;
      },
    };
    await mountDialog(answers, {}, async (document) => {
      await openPopover(document);
      await type(addressField(document), link);
      await settle(() => button(document, "download.fetch").click());
      const text = document.body.textContent ?? "";
      assert.equal(text.includes("download.errorGuidance.noMedia"), action === undefined);
      assert.doesNotMatch(text, /download\.(noMatchingFormats|linkHasNo)/);
      assert.doesNotMatch(text, /download\.errorGuidance\.unknown/);
      if (action) await settle(() => button(document, action).click());
    });
    assert.deepEqual(asked, format ? [format] : []);
  }
}, 180_000);
