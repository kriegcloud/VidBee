import { describe, expect, it } from "@effect/vitest";
import * as A from "effect/Array";
import {
  browserStartName,
  groupStartFailures,
  parseStartNotices,
  printStartNotices,
  startFailureProfile,
  startName,
  startReason,
  withDownloads,
  withoutStartFailures,
  withStartFailure,
} from "../src/renderer/src/lib/StartFailures.model.js";
import type { StartFailure, StartNotices } from "../src/renderer/src/lib/StartFailures.model.js";
import type { MapDownload } from "../src/shared/PartyMapQueue.model.js";

const GONE = "The folder is gone";
const nothing: StartNotices = { failures: [], seen: 0 };
const failure = (name: string, change: Partial<StartFailure> = {}): StartFailure => ({
  at: 1,
  message: GONE,
  name,
  owner: "@rei",
  ...change,
});
/** What the queue says about one part. Without a message its downloads started. */
const queued = (
  at: number,
  url: string,
  category: string,
  message: string | null = null,
  site: string | null = "vsco"
): MapDownload => ({
  at,
  label: { account: site === null ? url : "Rei", category, labelKey: null, site },
  message,
  url,
});
const gallery = "https://vsco.co/Rei/gallery";
const known = (...failures: ReadonlyArray<StartFailure>): StartNotices => ({ failures, seen: 0 });
const names = (notices: StartNotices) => A.map(notices.failures, ({ name }) => name);

describe("the name of a mapped part", () => {
  it("does not depend on the spelling of the account", () => {
    expect(startName({ site: "instagram", account: "Rei", category: "posts" })).toBe("instagram:rei:posts");
  });

  it("tells the lists of a browser profile apart", () => {
    expect(browserStartName("https://onlyfans.com/Rei")).toBe("onlyfans:rei:profile");
    expect(browserStartName("https://fansly.com/rei/posts")).toBe("fansly:rei:posts");
    expect(browserStartName("https://fansly.com/rei")).toBe("fansly:rei:media");
    expect(browserStartName("https://onlyfans.com/my/chats/chat/7")).toBe("onlyfans:chat/7:messages");
    expect(browserStartName("https://onlyfans.com/my/chats/chat/7/gallery")).toBe("onlyfans:chat/7:gallery");
    expect(browserStartName("https://onlyfans.com/my/collections/user-lists/purchased/posts/7")).toBe(
      "onlyfans:purchased/7:all"
    );
  });
});

describe("the profile that a notice is about", () => {
  const profileOf = (site: string | null, name: string) =>
    startFailureProfile({ message: GONE, names: [name], owner: "@rei", site });

  it("is the address that a party knows the account by", () => {
    expect(profileOf("x", "x:rei:media")).toBe("https://x.com/rei");
    expect(profileOf("onlyfans", "onlyfans:rei:profile")).toBe("https://onlyfans.com/rei");
  });

  it("does not exist for a chat, purchases or an unknown page", () => {
    expect(profileOf("onlyfans", "onlyfans:chat/7:messages")).toBeNull();
    expect(profileOf("onlyfans", "onlyfans:purchased/7:all")).toBeNull();
    expect(profileOf(null, "https://example.test/rei:media")).toBeNull();
    expect(profileOf("elsewhere", "elsewhere:rei:media")).toBeNull();
  });
});

describe("the reason of a failure by hand", () => {
  it("reads like the one that the mapping queue tells", () => {
    const call = "Error invoking remote method 'download.downloadSocialProfileItems': ";
    for (const text of [GONE, `${call}${GONE}`, `${call}Error: ${GONE}`, `${call}TypeError: ${GONE}`]) {
      expect(startReason(new Error(text))).toBe(GONE);
    }
    expect(startReason(new Error("Error: ENOSPC"))).toBe("Error: ENOSPC");
    expect(startReason("not an error")).toBe("");
  });
});

describe("the list of failures", () => {
  it("keeps one failure of each part", () => {
    const first = failure("vsco:rei:media");
    const byHand = failure("vsco:rei:media", { at: 2, message: "No space left" });
    expect(withStartFailure({ failure: byHand, notices: known(first) }).failures).toEqual([byHand]);
    expect(withoutStartFailures({ names: ["vsco:rei:media"], notices: known(first) }).failures).toEqual([]);
    const other = known(first);
    expect(withoutStartFailures({ names: ["vsco:rei:gallery"], notices: other }).failures).toBe(other.failures);
  });

  it("shows one notice for one profile and reason, however the name is spelled", () => {
    expect(
      groupStartFailures([
        failure("instagram:rei:posts", { owner: "@Rei" }),
        failure("instagram:rei:reels"),
        failure("instagram:rei:tagged", { message: "" }),
      ])
    ).toEqual([
      { message: GONE, names: ["instagram:rei:posts", "instagram:rei:reels"], owner: "@Rei", site: "instagram" },
      { message: "", names: ["instagram:rei:tagged"], owner: "@rei", site: "instagram" },
    ]);
  });

  it("keeps one name on two sites apart, and a creator together with the chat", () => {
    const groups = groupStartFailures([
      failure("instagram:rei:posts"),
      failure("onlyfans:rei:profile"),
      failure("onlyfans:chat/7:messages"),
      failure("https://example.test/rei:posts"),
    ]);
    expect(A.map(groups, ({ names, site }) => [site, names.length])).toEqual([
      ["instagram", 1],
      ["onlyfans", 2],
      [null, 1],
    ]);
  });

  it("survives the store with what was dismissed", () => {
    const shown = withDownloads({ downloads: [queued(5, gallery, "media", GONE)], notices: nothing });
    const dismissed = withoutStartFailures({ names: ["vsco:rei:media"], notices: shown });
    expect(dismissed).toEqual({ failures: [], seen: 5 });
    for (const notices of [shown, dismissed]) {
      expect(parseStartNotices(printStartNotices(notices))).toEqual(notices);
    }
    for (const text of [null, "{}", "{broken"]) expect(parseStartNotices(text)).toEqual(nothing);
  });
});

describe("what the mapping queue tells", () => {
  it("shows a failure under the name that a map by hand gives it", () => {
    const { failures } = withDownloads({ downloads: [queued(5, gallery, "media", GONE)], notices: nothing });
    expect(failures).toEqual([failure("vsco:rei:media", { at: 5, owner: "@Rei" })]);
    const chat = "https://onlyfans.com/my/chats/chat/7";
    const pages = [
      ["https://onlyfans.com/rei", "profile"],
      ["https://fansly.com/rei/posts", "posts"],
      ["https://fansly.com/rei/media", "media"],
      [chat, "messages"],
      [`${chat}/gallery`, "gallery"],
      ["https://onlyfans.com/my/collections/user-lists/purchased/posts/7", "all"],
    ] as const;
    for (const [url, category] of pages) {
      expect(names(withDownloads({ downloads: [queued(5, url, category, GONE)], notices: nothing }))).toEqual([
        browserStartName(url),
      ]);
    }
  });

  it("names a page in the browser by its address, whatever its category was called", () => {
    const old = [
      queued(5, "https://fansly.com/rei/posts", "Posts", GONE),
      queued(6, "https://onlyfans.com/rei", "Rei"),
    ];
    const notices = known(failure("onlyfans:rei:profile"));
    expect(names(withDownloads({ downloads: old, notices }))).toEqual(["fansly:rei:posts"]);
  });

  it("names the profile of a run that maps one address, and shows the address of a chat", () => {
    const owner = (url: string) =>
      withDownloads({ downloads: [queued(5, url, "media", GONE, null)], notices: nothing }).failures[0]?.owner;
    expect(owner(gallery)).toBe("@rei");
    expect(owner("https://onlyfans.com/my/chats/chat/7")).toBe("https://onlyfans.com/my/chats/chat/7");
  });

  it("solves a failure once the downloads of the same part start, and no other", () => {
    const notices = known(failure("vsco:rei:media"), failure("vsco:rei:journal"), failure("vsco:north:media"));
    const next = withDownloads({ downloads: [queued(5, gallery, "media")], notices });
    expect(names(next)).toEqual(["vsco:rei:journal", "vsco:north:media"]);
    expect(next.seen).toBe(5);
  });

  it("reads the events in their order and each of them once", () => {
    const events = [queued(5, gallery, "media", GONE), queued(6, gallery, "media"), queued(7, gallery, "journal", "")];
    const next = withDownloads({ downloads: events, notices: nothing });
    expect(names(next)).toEqual(["vsco:rei:journal"]);
    expect(next.failures[0]?.message).toBe("");
    // A dismissed notice stays away when an answer comes twice, and returns with a new failure.
    const dismissed = withoutStartFailures({ names: names(next), notices: next });
    expect(withDownloads({ downloads: events, notices: dismissed })).toEqual(dismissed);
    const again = [queued(8, gallery, "journal", GONE)];
    expect(names(withDownloads({ downloads: again, notices: dismissed }))).toEqual(["vsco:rei:journal"]);
  });

  it("leaves a failure by hand alone that came after it", () => {
    const newer = failure("vsco:rei:media", { at: 9 });
    for (const message of [null, "No space left"]) {
      const next = withDownloads({ downloads: [queued(5, gallery, "media", message)], notices: known(newer) });
      expect(next).toEqual({ failures: [newer], seen: 5 });
    }
  });
});
