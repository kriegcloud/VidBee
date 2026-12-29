import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { expect, vi } from "vitest";
import { loadTracingFixture } from "./RendererI4TracingOracle.driver.js";

// Each parity case launches isolated fixture processes. Two-core CI needs time for each process to boot.
vi.setConfig({ testTimeout: 30_000 });

const dispatchedRequests = (
  report: Effect.Success<ReturnType<Effect.Success<ReturnType<typeof loadTracingFixture>>>>
) =>
  A.map(
    A.filter(
      report.sites,
      ({ site, policy, procedure }) =>
        site === "ElectronRpcServer.dispatch" && policy === "LegacyCapability" && procedure !== undefined
    ),
    ({ procedure }) => procedure
  );

const expectHistoricalOwnerOutcomes = (report: unknown, tags: ReadonlyArray<string>) => {
  expect(report).toMatchObject({
    calls: A.flatMap(tags, (tag) => [
      { tag, rejected: false },
      { tag, rejected: true },
    ]),
  });
  const orderedOutcomes = S.Struct({ outcomes: S.Array(S.Tuple([S.String, S.Unknown])) });
  expect(S.is(orderedOutcomes)(report)).toBe(true);
  if (!S.is(orderedOutcomes)(report)) throw new Error("Missing ordered historical outcomes");
  const outcomes = report.outcomes;
  expect(outcomes).toHaveLength(tags.length * 2);
  for (const [index, tag] of tags.entries()) {
    const success = outcomes[index * 2];
    expect(success?.[0]).toBe(tag);
    expect(success?.[1]).toHaveProperty("value");
    expect(outcomes[index * 2 + 1]).toEqual([tag, { rejected: `${tag} owner rejected` }]);
  }
};

const downloadsTags = [
  "Downloads.RetryDownload",
  "Downloads.ResolveUrl",
  "Downloads.FanslyProfileCommand",
  "Downloads.OnlyFansProfileCommand",
  "Downloads.DownloadFanslyProfile",
  "Downloads.DownloadOnlyFansProfile",
  "Downloads.GetPlaylistInfo",
  "Downloads.StartPlaylistDownload",
  "Downloads.StartDownload",
  "Downloads.InspectInstagramProfile",
  "Downloads.CancelInstagramProfileMapping",
  "Downloads.ListMappingJobs",
  "Downloads.CancelMappingJob",
  "Downloads.StartInstagramProfileDownload",
  "Downloads.ListInstagramProfiles",
  "Downloads.ListFanslyProfiles",
  "Downloads.ListOnlyFansProfiles",
  "Downloads.ListSocialProfiles",
  "Downloads.DownloadSocialMedia",
  "Downloads.InspectSocialMedia",
  "Downloads.DownloadSocialProfileItems",
  "Downloads.GetSocialProfile",
  "Downloads.MapSocialProfile",
  "Downloads.OpenSocialProfileLogin",
  "Downloads.StopSocialProfile",
  "Downloads.CancelDownload",
  "Downloads.PauseDownload",
  "Downloads.ResumeDownload",
  "Downloads.CancelAllDownloads",
  "Downloads.GetActiveDownloads",
  "Downloads.GetQueueStatus",
  "Downloads.UpdateDownloadInfo",
  "Downloads.GetVideoInfo",
  "Downloads.GetVideoInfoWithCommand",
];

// Owner-approved additions (PLAN.md amendments 2026-12-05): the historical
// engine predates the profile-mapping job queue. Keep its receipt immutable and
// pin the candidate's complete outcomes for the two added procedures.
const amendedDownloads = [
  { tag: "Downloads.ListMappingJobs", method: "listMappingJobs", args: [], value: [] },
  { tag: "Downloads.CancelMappingJob", method: "cancelMappingJob", args: ["fixture-job"], value: true },
] as const;
const historicalDownloadsTags = A.filter(
  downloadsTags,
  (tag) => !A.some(amendedDownloads, (amended) => amended.tag === tag)
);
const withAmendedDownloads = (historical: unknown) => {
  const receipt = S.Struct({ calls: S.Array(S.Unknown), outcomes: S.Array(S.Unknown), entered: S.Array(S.Unknown) });
  if (!S.is(receipt)(historical)) throw new Error("Missing historical Downloads receipt");
  const at = (historicalDownloadsTags.indexOf("Downloads.CancelInstagramProfileMapping") + 1) * 2;
  const splice = (entries: ReadonlyArray<unknown>, added: ReadonlyArray<unknown>) => [
    ...entries.slice(0, at),
    ...added,
    ...entries.slice(at),
  ];
  return {
    ...historical,
    calls: splice(
      historical.calls,
      A.flatMap(amendedDownloads, ({ tag }) => [
        { tag, rejected: false },
        { tag, rejected: true },
      ])
    ),
    outcomes: splice(
      historical.outcomes,
      A.flatMap(amendedDownloads, ({ tag, value }) => [
        [tag, { value }],
        [tag, { rejected: `${tag} owner rejected` }],
      ])
    ),
    entered: splice(
      historical.entered,
      A.flatMap(amendedDownloads, ({ method, args }) => [
        { method, args },
        { method, args },
      ])
    ),
  };
};

type TracingFixture = Effect.Success<ReturnType<typeof loadTracingFixture>>;

class TracingFixtures extends Context.Service<
  TracingFixtures,
  {
    readonly base: TracingFixture;
    readonly candidate: TracingFixture;
    readonly instrumented: TracingFixture;
    readonly downloadsCandidate: ReturnType<TracingFixture>;
  }
>()("vidbee/test/renderer-i4-tracing-parity.spec/TracingFixtures") {}

const tracingFixtures = Layer.effect(
  TracingFixtures,
  Effect.gen(function* () {
    const base = yield* loadTracingFixture("base");
    const candidate = yield* loadTracingFixture("candidate");
    const instrumented = yield* loadTracingFixture("candidate", true);
    const downloadsCandidate = yield* Effect.cached(candidate("transport", "LegacyCapability", "selected-downloads"));
    return { base, candidate, instrumented, downloadsCandidate };
  })
);

// Reuse the compiled bundles. The Downloads differential and instrumentation
// check share the uninstrumented receipt. Every fixture execution has its own
// process, tracer, transport scope and deterministic identifiers.
// Setup builds three bundles, including the historical sources read from Git.
const tracingLayer = tracingFixtures.pipe(Layer.provide(NodeServices.layer));
it.layer(tracingLayer, { timeout: "30 seconds" })("construction-fixed tracing", (it) => {
  it.effect("executes the same renderer helpers and Foundation wrapper tree from git and the candidate", () =>
    Effect.gen(function* () {
      const { base, candidate } = yield* TracingFixtures;
      const expected = yield* base("helper", "Foundation");
      const actual = yield* candidate("helper", "Foundation");
      expect(A.map(expected.records, ({ name }) => name)).toContain("History.hydrateOne");
      expect(actual).toEqual(expected);
      const capability = yield* candidate("helper", "LegacyCapability");
      expect(capability.value).toEqual(expected.value);
      expect(capability.value).toMatchObject({
        wire: {
          result: {
            history: [],
            detail: undefined,
            thumbnail: false,
            poster: false,
            selected: false,
            started: false,
            extension: { connected: false, sites: [], sources: [] },
          },
        },
      });
      expect(A.map(capability.records, ({ name }) => name)).toEqual(["ElectronRpcClient.make"]);
    })
  );

  it.effect("keeps the serialized Foundation unary and stream span tree", () =>
    Effect.gen(function* () {
      const { base, candidate } = yield* TracingFixtures;
      const expected = yield* base("transport", "Foundation");
      const actual = yield* candidate("transport", "Foundation");
      expect(A.map(expected.records, ({ name }) => name)).toContain("App.GetVersion");
      expect(A.map(expected.records, ({ name }) => name)).toContain("ElectronRpc.codec");
      expect(actual).toEqual(expected);
    })
  );

  it.effect("keeps the Foundation Settings watch and both registration-bound reads in the original span tree", () =>
    Effect.gen(function* () {
      const { base, candidate } = yield* TracingFixtures;
      const expected = yield* base("transport", "Foundation", "foundation-settings");
      const actual = yield* candidate("transport", "Foundation", "foundation-settings");
      expect(expected.value).toMatchObject({
        token: { family: "settings" },
        sequence: 1,
        get: {
          exit: { _tag: "Success", value: "/fixture/downloads" },
          cuts: [{ token: { family: "settings" }, through: 0 }],
        },
        all: {
          exit: { _tag: "Success", value: { downloadPath: "/fixture/downloads" } },
          cuts: [{ token: { family: "settings" }, through: 1 }],
        },
        listeners: 0,
      });
      const serverSpans = A.map(
        A.filter(expected.records, ({ kind }) => kind === "server"),
        ({ name }) => name
      );
      expect(serverSpans).toEqual(["Settings.WatchChanged", "Settings.Get", "Settings.GetAll"]);
      expect(actual).toEqual(expected);
    })
  );

  it.effect("keeps ordered traces for both selected Thumbnail calls and their owner rejections", () =>
    Effect.gen(function* () {
      const { base, candidate, instrumented } = yield* TracingFixtures;
      const expected = yield* base("transport", "Foundation", "selected-thumbnail");
      const actual = yield* instrumented("transport", "LegacyCapability", "selected-thumbnail");
      const uninstrumented = yield* candidate("transport", "LegacyCapability", "selected-thumbnail");
      expect(uninstrumented).toEqual({
        sites: [],
        value: actual.value,
        records: actual.records,
      });
      expect(expected.value).toMatchObject({
        calls: [
          { tag: "Thumbnail.GetThumbnailPath", rejected: false },
          { tag: "Thumbnail.GetThumbnailPath", rejected: true },
          { tag: "Thumbnail.GetLocalPoster", rejected: false },
          { tag: "Thumbnail.GetLocalPoster", rejected: true },
        ],
        outcomes: [
          ["Thumbnail.GetThumbnailPath", { value: "/fixture/Thumbnail.GetThumbnailPath.png" }],
          ["Thumbnail.GetThumbnailPath", { rejected: "Thumbnail.GetThumbnailPath owner rejected" }],
          ["Thumbnail.GetLocalPoster", { value: "/fixture/Thumbnail.GetLocalPoster.png" }],
          ["Thumbnail.GetLocalPoster", { rejected: "Thumbnail.GetLocalPoster owner rejected" }],
        ],
      });
      expect(actual.value).toEqual(expected.value);
      expect(actual.records).toEqual(expected.records);
      expect(dispatchedRequests(actual)).toEqual([
        "Thumbnail.GetThumbnailPath",
        "Thumbnail.GetThumbnailPath",
        "Thumbnail.GetLocalPoster",
        "Thumbnail.GetLocalPoster",
      ]);
    })
  );

  it.effect("keeps ordered traces for all five selected History calls with a live downloads registration", () =>
    Effect.gen(function* () {
      const { base, candidate, instrumented } = yield* TracingFixtures;
      const expected = yield* base("transport", "Foundation", "selected-history");
      const actual = yield* instrumented("transport", "LegacyCapability", "selected-history");
      const uninstrumented = yield* candidate("transport", "LegacyCapability", "selected-history");
      expect(uninstrumented).toEqual({
        sites: [],
        value: actual.value,
        records: actual.records,
      });
      const successes = [
        ["History.GetHistory", []],
        ["History.GetHistoryById", undefined],
        ["History.RemoveHistoryItem", true],
        ["History.RemoveHistoryItems", 2],
        ["History.RemoveHistoryByPlaylistId", 1],
      ] as const;
      expect(expected.value).toMatchObject({
        calls: A.flatMap(successes, ([tag]) => [
          { tag, rejected: false },
          { tag, rejected: true },
        ]),
        outcomes: A.flatMap(successes, ([tag, value]) => [
          [tag, { value }],
          [tag, { rejected: `${tag} owner rejected` }],
        ]),
      });
      expect(actual.value).toEqual(expected.value);
      expect(actual.records).toEqual(expected.records);
      expect(dispatchedRequests(actual)).toEqual(["Downloads.Watch", ...A.flatMap(successes, ([tag]) => [tag, tag])]);
    })
  );

  it.effect(
    "keeps ordered traces for all Downloads unary calls and their owner rejections against the historical engine",
    () =>
      Effect.gen(function* () {
        const { base, downloadsCandidate } = yield* TracingFixtures;
        const expected = yield* base("transport", "Foundation", "selected-downloads");
        const actual = yield* downloadsCandidate;
        expectHistoricalOwnerOutcomes(expected.value, historicalDownloadsTags);
        expect(expected.value).toMatchObject({
          entered: A.flatMap(historicalDownloadsTags, (tag) => {
            const method = Str.uncapitalize(Str.slice("Downloads.".length)(tag));
            return [{ method }, { method }];
          }),
        });
        expect(actual.value).toEqual(withAmendedDownloads(expected.value));
        expect(actual.records).toEqual(expected.records);
      })
  );

  it.effect("observes every Downloads dispatch without changing its recorded outcomes or spans", () =>
    Effect.gen(function* () {
      const { downloadsCandidate, instrumented } = yield* TracingFixtures;
      const uninstrumented = yield* downloadsCandidate;
      const actual = yield* instrumented("transport", "LegacyCapability", "selected-downloads");
      expect(uninstrumented).toEqual({
        sites: [],
        value: actual.value,
        records: actual.records,
      });
      expect(dispatchedRequests(actual)).toEqual(["Downloads.Watch", ...A.flatMap(downloadsTags, (tag) => [tag, tag])]);
    })
  );

  it.effect("keeps the concrete Downloads cancellation span on the Foundation path", () =>
    Effect.gen(function* () {
      const { candidate } = yield* TracingFixtures;
      const actual = yield* candidate("transport", "Foundation", "downloads-foundation-control");
      expect(actual.value).toMatchObject({ exit: { _tag: "Success", value: true } });
      expect(actual.records).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: "Downloads.cancelDownload",
            kind: "internal",
            status: expect.objectContaining({ _tag: "Ended", exit: "Success" }),
          }),
        ])
      );
    })
  );

  it.effect("keeps ordered traces for selected Player and BrowserCookies commands and owner rejections", () =>
    Effect.gen(function* () {
      const { base, candidate, instrumented } = yield* TracingFixtures;
      const expected = yield* base("transport", "Foundation", "selected-devices");
      const actual = yield* instrumented("transport", "LegacyCapability", "selected-devices");
      const uninstrumented = yield* candidate("transport", "LegacyCapability", "selected-devices");
      expect(uninstrumented).toEqual({
        sites: [],
        value: actual.value,
        records: actual.records,
      });
      const tags = [
        "Player.Attach",
        "Player.Detach",
        "Player.SyncIconMenu",
        "BrowserCookies.GetExtensionConnection",
        "BrowserCookies.SetExtensionSourceOrder",
        "BrowserCookies.RemoveExtensionSource",
        "BrowserCookies.GetBrowserProfilePath",
        "BrowserCookies.ValidateBrowserProfilePath",
      ];
      expectHistoricalOwnerOutcomes(expected.value, tags);
      expect(actual.value).toEqual(expected.value);
      expect(actual.records).toEqual(expected.records);
      expect(dispatchedRequests(actual)).toEqual(A.flatMap(tags, (tag) => [tag, tag]));
    })
  );

  it.effect("keeps ordered traces for the 17 selected Files requests at the native service boundary", () =>
    Effect.gen(function* () {
      const { base, candidate, instrumented } = yield* TracingFixtures;
      const expected = yield* base("transport", "Foundation", "selected-files");
      const actual = yield* instrumented("transport", "LegacyCapability", "selected-files");
      const uninstrumented = yield* candidate("transport", "LegacyCapability", "selected-files");
      expect(uninstrumented).toEqual({
        sites: [],
        value: actual.value,
        records: actual.records,
      });
      const tags = [
        "Files.OpenMacFilesAndFoldersSettings",
        "Files.ReadClipboardFilePaths",
        "Files.SelectDirectory",
        "Files.FileExists",
        "Files.OpenFile",
        "Files.OpenFileLocation",
        "Files.CopyFileToClipboard",
        "Files.DeleteFile",
        "Files.SaveTextFile",
        "Files.SelectFile",
        "Files.ValidateCookiesFile",
        "Files.SaveMarkdownPdf",
        "Files.ShareFile",
        "Files.SaveSplitShareImage",
        "Files.SaveBinaryFile",
        "Files.ShowDownloadCompletedNotification",
        "Files.SelectMediaFiles",
      ];
      expectHistoricalOwnerOutcomes(expected.value, tags);
      expect(actual.value).toEqual(expected.value);
      expect(actual.records).toEqual(expected.records);
      expect(dispatchedRequests(actual)).toEqual(A.flatMap(tags, (tag) => [tag, tag]));
    })
  );

  it.effect("keeps ordered traces when ShareCapture Ready settles a successful and a failed capture", () =>
    Effect.gen(function* () {
      const { base, candidate, instrumented } = yield* TracingFixtures;
      const expected = yield* base("transport", "Foundation", "selected-ready");
      const actual = yield* instrumented("transport", "LegacyCapability", "selected-ready");
      const uninstrumented = yield* candidate("transport", "LegacyCapability", "selected-ready");
      expect(uninstrumented).toEqual({
        sites: [],
        value: actual.value,
        records: actual.records,
      });
      expect(expected.value).toMatchObject({
        messages: [
          { requestId: 0, width: 0, height: 0 },
          { requestId: 1, width: 2, height: 1 },
          { requestId: 0, width: 0, height: 0 },
          { requestId: 2, error: "fixture diagram rendering failed" },
        ],
        outcomes: [
          { value: { data: new Uint8Array([1, 3, 5]), width: 2, height: 1 } },
          { rejected: "fixture diagram rendering failed" },
        ],
      });
      expect(actual.value).toEqual(expected.value);
      expect(actual.records).toEqual(expected.records);
      expect(dispatchedRequests(actual)).toEqual([
        "ShareCapture.Watch",
        "ShareCapture.WatchMermaid",
        "ShareCapture.Ready",
        "ShareCapture.Ready",
        "ShareCapture.Ready",
        "ShareCapture.Ready",
      ]);
    })
  );

  it.effect("keeps pre-tag malformed traffic in the physical document's Foundation lifecycle", () =>
    Effect.gen(function* () {
      const { base, candidate } = yield* TracingFixtures;
      const expected = yield* base("transport", "Foundation", "malformed");
      const actual = yield* candidate("transport", "Foundation", "malformed");
      expect(expected.value).toMatchObject({ sendKinds: expect.arrayContaining(["DocumentClosed"]) });
      expect(actual).toEqual(expected);
    })
  );

  for (const ending of ["protocol-end", "document-close", "send-failure", "owner-failure"]) {
    it.effect(`mixed clients retain the authenticated policies through ${ending}`, () =>
      Effect.gen(function* () {
        const { candidate } = yield* TracingFixtures;
        const actual = yield* candidate("transport", "LegacyCapability", ending);
        const nested = { omitted: undefined, nan: Number.NaN, child: [null, { extra: false }] };
        expect(actual.value).toMatchObject({
          unary: nested,
          values: [nested],
          commands: [nested],
          emitted: expect.arrayContaining([
            { client: 0, tag: "Exit", policy: "Foundation" },
            { client: 1, tag: "Exit", policy: "LegacyCapability" },
          ]),
        });
        if (ending === "owner-failure") {
          expect(actual.value).toMatchObject({ response: "owner rejected" });
        } else if (ending === "send-failure") {
          expect(actual.value).toMatchObject({
            emitted: expect.arrayContaining([{ client: 0, tag: "DocumentClosed", policy: "Foundation" }]),
          });
        } else if (ending === "protocol-end" || ending === "document-close") {
          expect(actual.value).toMatchObject({ response: nested });
        }
        const names = A.map(actual.records, ({ name }) => name);
        expect(names).toContain("App.GetVersion");
        expect(names).toContain("Settings.WatchChanged");
        expect(names).not.toContain("Thumbnail.GetThumbnailPath");
        expect(A.filter(names, (name) => name === "ElectronRpcClient.run")).toHaveLength(1);
        expect(A.filter(names, (name) => name === "ElectronRpcServer.document")).toHaveLength(1);
      })
    );
  }

  it.effect("keeps ordered legacy callbacks and complete traces across five selected stream lifetimes", () =>
    Effect.gen(function* () {
      const { base, candidate } = yield* TracingFixtures;
      const expected = yield* base("transport", "Foundation", "selected-streams");
      const actual = yield* candidate("transport", "LegacyCapability", "selected-streams");
      expect(expected.value).toHaveLength(10);
      expect(expected.records).toEqual(
        expect.arrayContaining([expect.objectContaining({ name: "Settings.WatchChanged" })])
      );
      expect(actual).toEqual(expected);
    })
  );

  it.effect("witnesses authenticated replacement for all five selected streams without changing their traces", () =>
    Effect.gen(function* () {
      const { candidate, instrumented } = yield* TracingFixtures;
      const actual = yield* candidate("transport", "LegacyCapability", "selected-streams");
      const { sites, ...observed } = yield* instrumented("transport", "LegacyCapability", "selected-streams");
      expect(observed).toEqual({ value: actual.value, records: actual.records });
      for (const procedure of [
        "Downloads.Watch",
        "Downloads.WatchDeeplink",
        "Player.WatchIconMenu",
        "ShareCapture.Watch",
        "ShareCapture.WatchMermaid",
      ]) {
        expect(
          A.filter(sites, (hit) => hit.procedure === procedure),
          procedure
        ).toEqual([
          {
            site: "ElectronRpcServer.dispatch",
            detail: "Request",
            procedure,
            named: false,
            policy: "LegacyCapability",
          },
          {
            site: "ElectronRpcServer.dispatch",
            detail: "Request",
            procedure,
            named: false,
            policy: "LegacyCapability",
          },
        ]);
      }
    })
  );

  it.effect("records core execution and its wrapper selection without altering exported traces", () =>
    Effect.gen(function* () {
      const { candidate, instrumented } = yield* TracingFixtures;
      const expected = yield* candidate("transport", "LegacyCapability", "late-response");
      const { sites, ...result } = yield* instrumented("transport", "LegacyCapability", "late-response");
      expect(result).toEqual({ value: expected.value, records: expected.records });
      for (const [site, detail] of [
        ["ElectronRpcAdmission.admit"],
        ["ElectronRpcClient.run"],
        ["ElectronRpcClient.close"],
        ["ElectronRpcClient.send"],
        ["ElectronRpcServer.drop"],
        ["ElectronRpcServer.dispatch", "Request"],
        ["ElectronRpcServer.send", "Defect"],
        ["ElectronRpcServer.response"],
        ["ElectronRpc.codec", "encode"],
        ["ElectronRpc.codec", "decode"],
        ["RpcObservation.pack"],
        ["RpcObservation.packNode"],
        ["RpcObservation.unpack"],
        ["RpcObservation.unpackNode"],
        ["RpcObservation.entry"],
      ]) {
        expect(sites, `${site}/${detail ?? "entry"}`).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              site,
              detail,
              policy: "Foundation",
              named: site !== "ElectronRpcServer.dispatch",
            }),
            expect.objectContaining({ site, detail, policy: "LegacyCapability", named: false }),
          ])
        );
      }

      expect(sites).toContainEqual(
        expect.objectContaining({
          site: "ElectronRpcServer.dispatch",
          detail: "Interrupt",
          policy: "Foundation",
          named: false,
        })
      );
    })
  );

  for (const policy of ["Foundation", "LegacyCapability"] as const) {
    it.effect(`records renderer helper wrapper selection without changing the ${policy} trace`, () =>
      Effect.gen(function* () {
        const { candidate, instrumented } = yield* TracingFixtures;
        const { sites, ...observed } = yield* instrumented("helper", policy);
        const original = yield* candidate("helper", policy);
        expect({ ...observed, sites: [] }).toEqual(original);
        for (const site of [
          "HistorySync.loadFromClients",
          "HistorySync.load",
          "Thumbnail.loadPath",
          "Thumbnail.loadPoster",
          "Files.selectMedia",
          "Downloads.exposeCompletion",
          "Downloads.acknowledgeCommand",
          "Downloads.startDownload",
          "History.removeSerial",
          "History.hydrate",
          "History.hydrateOne",
          "History.readHistory",
          "History.readHistoryById",
          "Metadata.fetchVideoInfo",
          "BrowserCookies.readExtensionConnection",
        ]) {
          expect(sites, site).toContainEqual({ site, policy, named: policy === "Foundation" });
        }
      })
    );
  }

  it.effect("late response keeps the authenticated policy after an empty-map Protocol end", () =>
    Effect.gen(function* () {
      const { candidate } = yield* TracingFixtures;
      const active = yield* candidate("transport", "LegacyCapability", "protocol-end");
      const retired = yield* candidate("transport", "LegacyCapability", "late-response");
      expect(retired.value).toMatchObject({
        emptyBeforeRetirement: true,
        emitted: expect.arrayContaining([{ client: 1, tag: "Defect", policy: "LegacyCapability" }]),
      });
      const responses = (records: typeof active.records) =>
        A.filter(records, ({ name }) => name === "ElectronRpcServer.response");
      expect(responses(retired.records)).toEqual(responses(active.records));
    })
  );

  it.effect("physical departure keeps the stored policies of three clients after their requests retire", () =>
    Effect.gen(function* () {
      const { candidate, instrumented } = yield* TracingFixtures;
      const expected = yield* candidate("transport", "LegacyCapability", "empty-document-close");
      const { sites, ...actual } = yield* instrumented("transport", "LegacyCapability", "empty-document-close");
      const observed = { omitted: undefined, nan: Number.NaN, child: [null, { extra: false }] };
      expect(actual).toEqual({ value: expected.value, records: expected.records });
      expect(actual.value).toMatchObject({
        emptyBeforeRetirement: true,
        unary: observed,
        values: [observed],
        response: observed,
        secondResponse: observed,
        commands: [observed, observed],
        emitted: expect.arrayContaining([
          { client: 0, tag: "Defect", policy: "Foundation" },
          { client: 1, tag: "Defect", policy: "LegacyCapability" },
          { client: 2, tag: "Defect", policy: "LegacyCapability" },
          { client: 0, tag: "DocumentClosed", policy: "Foundation" },
        ]),
      });
      for (const [site, detail] of [
        ["ElectronRpcClient.run"],
        ["ElectronRpcClient.close"],
        ["ElectronRpcServer.send", "Defect"],
      ]) {
        const hits = A.filter(sites, (hit) => hit.site === site && hit.detail === detail);
        expect(hits, `${site}/${detail ?? "entry"}`).toHaveLength(3);
        expect(hits).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ policy: "Foundation", named: true }),
            expect.objectContaining({ policy: "LegacyCapability", named: false }),
          ])
        );
        expect(A.filter(hits, (hit) => hit.policy === "LegacyCapability" && !hit.named)).toHaveLength(2);
      }
      // Physical close and the drain finalizer can both enter the idempotent drop core.
      const drops = A.filter(sites, (hit) => hit.site === "ElectronRpcServer.drop");
      expect(A.filter(drops, (hit) => hit.policy === "Foundation" && hit.named).length).toBeGreaterThanOrEqual(1);
      expect(A.filter(drops, (hit) => hit.policy === "LegacyCapability" && !hit.named).length).toBeGreaterThanOrEqual(
        2
      );
      expect(A.every(drops, (hit) => hit.named === (hit.policy === "Foundation"))).toBe(true);
    })
  );
});
