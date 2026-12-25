import { describe, expect, it } from "@effect/vitest";
import * as A from "effect/Array";
import {
  browserStartNames,
  followRun,
  groupStartFailures,
  olderStartUrls,
  parseStartNotices,
  printStartNotices,
  startName,
  withoutSolved,
  withoutStartFailures,
  withStartFailure,
} from "../src/renderer/src/lib/StartFailures.model.js";
import type { StartFailure, StartNotices } from "../src/renderer/src/lib/StartFailures.model.js";
import type { MapErrorCode, MapQueueState, MapQueueStatus } from "../src/shared/PartyMapQueue.model.js";

const GONE = "The folder is gone";
const nothing: StartNotices = { failures: [], run: null };
const failure = (names: ReadonlyArray<string>, change: Partial<StartFailure> = {}): StartFailure => ({
  at: 1,
  message: GONE,
  names,
  owner: "@rei",
  scope: null,
  ...change,
});
const error = (
  id: number,
  category: string | null,
  code: MapErrorCode = "downloadFailed",
  site: string | null = "vsco"
): MapQueueState["errors"][number] => ({
  code,
  id,
  label: { account: "Rei", category, labelKey: null, site },
  message: code === "downloadFailed" ? GONE : null,
  state: null,
});
const status = (change: Partial<MapQueueState> = {}, autoDownload = true): MapQueueStatus => {
  const errors = change.errors ?? [];
  const queue: MapQueueState = {
    current: null,
    errorCount: errors.length,
    partyId: "p",
    phase: "mapping",
    problem: null,
    processed: 0,
    runId: "one",
    stopping: false,
    total: 1,
    url: null,
    ...change,
    errors,
  };
  return { autoDownload, queue };
};
const scopeOf = ({ queue }: MapQueueStatus) => queue?.url ?? `party:${queue?.partyId ?? ""}`;
/** What Home knows after it read these statuses one after another, at 10, 20, 30 and so on. */
const read = (notices: StartNotices, ...statuses: ReadonlyArray<MapQueueStatus>): StartNotices =>
  A.reduce(statuses, notices, (known, next, index) =>
    followRun({ notices: known, now: (index + 1) * 10, scope: scopeOf(next), status: next })
  );
const names = (notices: StartNotices) => A.map(notices.failures, (entry) => entry.names);

describe("the names of a mapped part", () => {
  it("do not depend on the spelling of the account", () => {
    expect(startName({ site: "instagram", account: "Rei", category: "posts" })).toBe("instagram:rei:posts");
  });

  it("tell the lists of a browser profile apart", () => {
    expect(browserStartNames({ url: "https://onlyfans.com/Rei" })).toEqual(["onlyfans:rei:profile"]);
    expect(browserStartNames({ url: "https://fansly.com/rei/posts" })).toEqual(["fansly:rei:posts"]);
    expect(browserStartNames({ url: "https://fansly.com/rei" })).toEqual(["fansly:rei:media"]);
    expect(browserStartNames({ url: "https://onlyfans.com/my/collections/user-lists/purchased/posts/7" })).toEqual([
      "onlyfans:purchased/7:all",
    ]);
  });

  it("join a chat with its creator, from either side", () => {
    expect(
      browserStartNames({ url: "https://onlyfans.com/my/chats/chat/7/gallery", saved: { creatorUsername: "rei" } })
    ).toEqual(["onlyfans:chat/7:gallery", "onlyfans:rei:gallery"]);
    expect(browserStartNames({ url: "https://onlyfans.com/rei", saved: { linkedChatId: "7" } })).toEqual([
      "onlyfans:rei:profile",
      "onlyfans:chat/7:profile",
    ]);
  });
});

describe("the list of failures", () => {
  it("replaces an earlier failure of the same part, whichever way it was mapped", () => {
    const known = read(nothing, status({ errors: [error(0, "media")] }));
    expect(known.failures).toEqual([failure(["vsco:rei:media"], { at: 10, owner: "@Rei", scope: "party:p" })]);
    const byHand = failure(["vsco:rei:media"], { at: 11, message: "No space left" });
    expect(withStartFailure({ failure: byHand, notices: known }).failures).toEqual([byHand]);
    expect(withoutStartFailures({ names: ["vsco:rei:media"], notices: known }).failures).toEqual([]);
    expect(withoutStartFailures({ names: ["vsco:rei:gallery"], notices: known }).failures).toBe(known.failures);
  });

  it("shows one notice for one profile and reason, however the name is spelled", () => {
    expect(
      groupStartFailures([
        failure(["instagram:rei:posts"], { owner: "@Rei" }),
        failure(["instagram:rei:reels"]),
        failure(["instagram:rei:tagged"], { message: "" }),
      ])
    ).toEqual([
      { message: GONE, names: ["instagram:rei:posts", "instagram:rei:reels"], owner: "@Rei" },
      { message: "", names: ["instagram:rei:tagged"], owner: "@rei" },
    ]);
  });

  it("survives the store with what was dismissed, and leaves nothing there without a failure", () => {
    const known = read(nothing, status({ errors: [error(0, "media")] }));
    const dismissed = withoutStartFailures({ names: ["vsco:rei:media"], notices: known });
    for (const notices of [known, dismissed]) {
      expect(parseStartNotices(printStartNotices(notices))).toEqual(notices);
    }
    expect(printStartNotices(read(nothing, status()))).toBeNull();
    expect(parseStartNotices("{}")).toEqual(nothing);
  });
});

describe("following the queue", () => {
  it("names the profile of a run that maps one address", () => {
    const run = (url: string, category: string) =>
      read(nothing, status({ errors: [error(0, category, "downloadFailed", null)], partyId: null, url })).failures;
    expect(run("https://vsco.co/Rei/gallery", "media")).toMatchObject([
      { names: ["vsco:rei:media"], owner: "@rei", scope: "https://vsco.co/Rei/gallery" },
    ]);
    const chat = "https://onlyfans.com/my/chats/chat/7";
    expect(run(chat, "gallery")).toMatchObject([{ names: ["onlyfans:chat/7:gallery"], owner: chat }]);
  });

  it("reports a failure once and only when a download did not start", () => {
    const first = status({ errors: [error(0, "media", "authRequired"), error(1, "gallery")] });
    const known = read(nothing, first);
    expect(names(known)).toEqual([["vsco:rei:gallery"]]);
    const dismissed = withoutStartFailures({ names: ["vsco:rei:gallery"], notices: known });
    expect(read(dismissed, first).failures).toEqual([]);
    const second = status({ errors: [error(0, "media", "authRequired"), error(1, "gallery"), error(2, "journal")] });
    expect(names(read(dismissed, first, second))).toEqual([["vsco:rei:journal"]]);
  });

  it("notices a retry that began and ended between two looks", () => {
    const known = read(nothing, status({ errors: [error(0, "media"), error(1, "gallery")] }));
    const dismissed = withoutStartFailures({ names: ["vsco:rei:media", "vsco:rei:gallery"], notices: known });
    // As many failures as before, but the numbers go on.
    expect(names(read(dismissed, status({ errors: [error(2, "media"), error(3, "gallery")] })))).toHaveLength(2);
    expect(names(read(known, status({ errors: [error(2, "gallery")] })))).toEqual([["vsco:rei:gallery"]]);
    expect(read(known, status({ phase: "finished" })).failures).toEqual([]);
  });

  it("drops the failures of a run that is started again after another one, or discarded", () => {
    const known = read(nothing, status({ errors: [error(0, "media")] }));
    const between = read(known, status({ partyId: "q", runId: "two" }));
    expect(names(between)).toEqual([["vsco:rei:media"]]);
    expect(read(between, status({ runId: "three" })).failures).toEqual([]);
    expect(read(known, { autoDownload: true, queue: null })).toEqual(nothing);
    expect(read(between, { autoDownload: true, queue: null }).failures).toHaveLength(1);
  });

  it("keeps the reasons of a run that a restart left without them", () => {
    const known = read(nothing, status({ errors: [error(0, "media")] }));
    const restored = status({ errors: [error(0, "media", "previousFailure")], phase: "paused", runId: "two" });
    expect(read(known, restored).failures).toEqual(known.failures);
    expect(read(known, restored, status({ phase: "downloading", runId: "two" })).failures).toEqual([]);
  });
});

describe("a finished run", () => {
  const old = failure(["vsco:rei:media"]);
  const party = [{ site: "vsco", account: "Rei" }];
  const end = (change: Partial<MapQueueState> = {}, known: StartNotices = { failures: [old], run: null }) => {
    const { phase = "finished", ...rest } = change;
    const done = status({ ...rest, phase });
    const notices = read(known, status({ ...rest, errors: [] }), done);
    return { notices, solved: withoutSolved({ accounts: party, notices, status: done }), status: done };
  };

  it("solves what failed before it in the same profile", () => {
    const { notices, solved, status: done } = end();
    expect(olderStartUrls({ notices, status: done })).toEqual(["https://vsco.co/rei/gallery"]);
    expect(solved.failures).toEqual([]);
    expect(withoutSolved({ accounts: [], notices, status: done }).failures).toEqual([old]);
    const single = { partyId: null, url: "https://vsco.co/rei/gallery" };
    const alone = end(single);
    expect(olderStartUrls(alone)).toEqual([]);
    expect(withoutSolved({ accounts: [], notices: alone.notices, status: alone.status }).failures).toEqual([]);
  });

  it("solves nothing that failed again, or that it could not tell", () => {
    const left = (change: Partial<MapQueueState>) => names(end(change).solved);
    expect(left({ errors: [error(0, "media", "authRequired")] })).toEqual([["vsco:rei:media"]]);
    expect(left({ errors: [error(0, null, "failed")] })).toEqual([["vsco:rei:media"]]);
    expect(left({ errors: [{ ...error(0, null, "failed"), label: null }] })).toEqual([["vsco:rei:media"]]);
    expect(left({ errors: [error(0, "gallery", "authRequired")] })).toEqual([]);
    expect(left({ phase: "cancelled" })).toEqual([["vsco:rei:media"]]);
  });

  it("solves nothing newer than itself, and nothing while it was not downloading", () => {
    const newer = failure(["vsco:rei:media"], { at: 15 });
    expect(end({}, { failures: [newer], run: null }).solved.failures).toEqual([newer]);
    const done = status({ phase: "finished" });
    const notices = read({ failures: [old], run: null }, status({}, false), done);
    expect(withoutSolved({ accounts: party, notices, status: done }).failures).toEqual([old]);
  });
});
