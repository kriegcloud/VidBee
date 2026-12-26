import { describe, expect, it } from "@effect/vitest";
import { pauseReason } from "@vidbee/downloader-core/DownloadFailure.model";
import { act } from "react";
import { bundleDownloadTsx, createParitySandbox, mountBundledStrict } from "./renderer-download-tsx-parity.harness.js";

const entry = "apps/desktop/src/renderer/src/components/download/UnifiedDownloadHistory.tsx";
const CHECK = "ChallengeError: Cloudflare challenge (403 Forbidden) for 'https://vsco.co/ally'";
const COOKIES = "ERROR: [Instagram] C1: login required";
const row = (id: string, batchId: string | undefined, extra: Record<string, unknown> = {}) => ({
  id,
  batchId,
  batchTitle: batchId === undefined ? undefined : `@${batchId}`,
  createdAt: 1,
  downloadPath: "/downloads",
  entryType: "history",
  origin: "manual",
  status: "completed",
  title: id.toUpperCase(),
  url: `https://vsco.co/ally/media/${id}`,
  ...extra,
});
const failed = (id: string, batchId: string | undefined, error: string, extra: Record<string, unknown> = {}) =>
  row(id, batchId, { completedAt: 5, error, status: "error", ...extra });
const waiting = (id: string, batchId: string, cause: string) =>
  row(id, batchId, {
    entryType: "active",
    internalStatus: "paused",
    status: "pending",
    statusReason: pauseReason(cause),
    subStatus: "paused",
  });

const settle = (action: () => void) =>
  act(async () => {
    action();
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
/** `starts` are the names and owners of parts whose downloads did not start, as the window had stored them. */
const mountHistory = async (
  records: ReadonlyArray<unknown>,
  drive: (document: Document, trace: ReadonlyArray<unknown>) => Promise<void>,
  starts: ReadonlyArray<readonly [name: string, owner: string]> = []
) =>
  mountBundledStrict(
    await bundleDownloadTsx(entry, "port", (source, file) => {
      if (!file.endsWith("store/download-notices.ts")) return source;
      const failures = starts.map(([name, owner]) => ({ at: 1, message: "The folder is gone", name, owner }));
      return source.replace("atom(readStarts())", `atom(${JSON.stringify({ failures, seen: 0 })})`);
    }),
    "UnifiedDownloadHistory",
    {},
    createParitySandbox({ records, settings: { browserForCookies: "chrome", cookiesPath: "" } }),
    drive,
    entry
  );
const noticesOf = (document: Document) => [...document.querySelectorAll<HTMLElement>("[data-download-notice]")];
const buttonNamed = (root: ParentNode, name: string): HTMLButtonElement => {
  const found = [...root.querySelectorAll("button")].find((button) => button.textContent?.trim().startsWith(name));
  if (found === undefined) throw new Error(`missing button ${name}`);
  return found;
};
const labels = (root: ParentNode) => [...root.querySelectorAll("button")].map((button) => button.textContent?.trim());

describe("download notices in the list", () => {
  it("shows one line for a paused group, and the header keeps Resume after a dismissal", async () => {
    const records = [
      failed("a1", "ally", CHECK),
      failed("a2", "ally", CHECK),
      row("a3", "ally"),
      waiting("a4", "ally", "browser-check"),
      waiting("a5", "ally", "browser-check"),
    ];
    await mountHistory(records, async (document, trace) => {
      const [notice, ...others] = noticesOf(document);
      expect(others).toEqual([]);
      expect(notice?.textContent).toContain("downloadNotice.paused");
      expect(notice?.textContent).toContain("downloadNotice.step.browser-check");
      expect(labels(notice ?? document)).toEqual([
        "downloadNotice.dismiss",
        'downloadNotice.openSite:{"site":"VSCO"}',
        "download.resume",
      ]);
      const header = document.querySelector('[data-download-group-id="ally"]');
      expect(header?.textContent).toContain('playlist.groupPaused:{"count":2}');
      expect(header?.textContent).toContain('playlist.groupErrors:{"count":2}');

      await settle(() => buttonNamed(notice ?? document, "downloadNotice.openSite").click());
      expect(JSON.stringify(trace)).toContain('"fs","openExternal"');

      await settle(() => buttonNamed(notice ?? document, "downloadNotice.dismiss").click());
      expect(noticesOf(document)).toEqual([]);
      // No document is bound in this harness, so the click ends in the message for a failed resume.
      await settle(() => buttonNamed(document, "download.resume").click());
      expect(trace).toContainEqual(["toast-error", "downloadNotice.resumeFailed"]);
    });
  }, 180_000);

  it("offers the cookie setup and a retry while the group still runs", async () => {
    const records = [failed("c1", "north", COOKIES), failed("c2", "north", COOKIES), row("c3", "north")];
    await mountHistory(records, async (document, trace) => {
      const [notice] = noticesOf(document);
      expect(labels(notice ?? document)).toEqual([
        "downloadNotice.dismiss",
        "download.cookiesSetupAction",
        'playlist.groupRetryFailed:{"count":2}',
      ]);
      expect(JSON.stringify(trace)).not.toContain("cookieSetupRequest");
      await settle(() => buttonNamed(notice ?? document, "download.cookiesSetupAction").click());
      expect(JSON.stringify(trace)).toContain('["store-write","cookieSetupRequest",{"failureKind":"needed"}]');
    });
  }, 180_000);

  it("keeps the header retry away while a notice covers every failure, and the waiting posts out of the active count", async () => {
    const mixed = [
      failed("d1", "south", CHECK),
      failed("d2", "south", CHECK),
      waiting("d3", "south", "browser-check"),
      row("d4", "south", { entryType: "active", status: "downloading" }),
    ];
    const retry = 'playlist.groupRetryFailed:{"count":2}';
    await mountHistory(mixed, async (document) => {
      const [notice] = noticesOf(document);
      const header = document.querySelector('[data-download-group-id="south"]') ?? document;
      expect(labels(header)).not.toContain(retry);
      expect(document.body.textContent).toContain('download.queueActive:{"count":1}');
      expect(document.body.textContent).toContain('playlist.groupPaused:{"count":1}');
      await settle(() => buttonNamed(notice ?? document, "downloadNotice.dismiss").click());
      expect(noticesOf(document)).toEqual([]);
      expect(labels(document)).toContain(retry);
    });
  }, 180_000);

  it("offers the retry of a post when the notice above joins several reasons", async () => {
    // Two batches of one creator share a header, so its notice can stand for a reason of each.
    const page = (post: number) => ({ url: `https://onlyfans.com/${post}/rei` });
    const records = [
      failed("e1", "west", "The codec is odd", page(100)),
      failed("e2", "west", "The codec is odd", page(100)),
      failed("e3", "east", "The page moved", page(101)),
      failed("e4", "east", "The page moved", page(102)),
    ];
    const group = '[data-download-group-id="creator-profile:onlyfans:rei"]';
    const retry = (count: number) => `playlist.groupRetryFailed:{"count":${count}}`;
    const openGroup = async (document: Document) => {
      const toggle = document.querySelector<HTMLElement>(`${group} [aria-expanded="false"]`);
      await settle(() => toggle?.click());
      const header = document.querySelector("[data-post-group]");
      if (header === null) throw new Error("missing post header");
      return labels(header);
    };
    await mountHistory(records, async (document) => {
      const [notice, ...others] = noticesOf(document);
      expect(others).toEqual([]);
      expect(labels(notice ?? document)).toEqual(["downloadNotice.dismiss"]);
      expect(labels(document.querySelector(group) ?? document)).toContain(retry(4));
      expect(await openGroup(document)).toContain(retry(2));
    });
    const one = [records[0], records[1], row("e5", "west", page(103))];
    await mountHistory(one, async (document) => {
      expect(labels(noticesOf(document)[0] ?? document)).toContain(retry(2));
      expect(await openGroup(document)).not.toContain(retry(2));
    });
  }, 180_000);

  it("hands the focus on when a notice goes away", async () => {
    const records = [
      failed("f1", "ally", CHECK),
      failed("f2", "ally", CHECK),
      failed("f3", "ally", COOKIES),
      failed("f4", "ally", COOKIES),
    ];
    await mountHistory(
      records,
      async (document) => {
        const press = (notice: HTMLElement | undefined, name: string) =>
          settle(() => {
            const button = buttonNamed(notice ?? document, name);
            button.focus();
            button.click();
          });
        const inGroup = () => noticesOf(document).filter((notice) => !notice.textContent?.includes("@rei"));
        const [start] = noticesOf(document);
        const [first, second, ...others] = inGroup();
        expect(others).toEqual([]);
        await press(first, "downloadNotice.dismiss");
        expect(inGroup()).toEqual([second]);
        expect(document.activeElement).toBe(buttonNamed(second ?? document, "downloadNotice.dismiss"));
        // The last notice of a group leaves the focus on the header of that group.
        await press(second, "playlist.groupRetryFailed");
        const header = document.querySelector('[data-download-group-id="ally"] [aria-expanded]');
        expect(header).not.toBeNull();
        expect(document.activeElement).toBe(header);
        // Above the list there is no header, so the list itself takes it.
        await press(start, "downloadNotice.dismiss");
        expect(document.activeElement?.getAttribute("role")).toBe("group");
      },
      [["vsco:rei:media", "@rei"]]
    );
  }, 180_000);

  it("names the site of a profile whose downloads did not start", async () => {
    const chat = "https://onlyfans.com/my/chats/chat/7";
    const starts = [
      ["vsco:rei:media", "@rei"],
      ["instagram:rei:posts", "@rei"],
      ["onlyfans:chat/7:messages", chat],
    ] as const;
    const titled = (document: Document) =>
      noticesOf(document).map((notice) => /"owner":"([^"]*)"/.exec(notice.textContent ?? "")?.[1]);
    await mountHistory(
      [row("n1", undefined)],
      async (document) => {
        expect(titled(document)).toEqual(["@rei (VSCO)", "@rei (Instagram)", chat]);
      },
      starts
    );
  }, 180_000);

  it("leaves a single failed download to its own row", async () => {
    await mountHistory([failed("s1", undefined, CHECK), row("s2", undefined)], async (document, trace) => {
      expect(noticesOf(document)).toEqual([]);
      expect(JSON.stringify(trace)).not.toContain("toast-");
    });
  }, 180_000);
});
