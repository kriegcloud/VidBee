import { expect, it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as HashMap from "effect/HashMap";
import * as O from "effect/Option";
import * as R from "effect/Record";
import * as S from "effect/Schema";
import { FoundationClient } from "../src/renderer/src/runtime/FoundationClient.service.js";
import { Input } from "../src/renderer/src/transport/ElectronRpc.model.js";
import { DesktopRpcs } from "../src/shared/Desktop.rpc.js";
import { MermaidPayload } from "../src/shared/Downloads.model.js";
import { defaultSettings } from "../src/shared/types/index.js";
import { fromPromise, holdDocumentTasks, task } from "./LegacyRejectionTest.driver.js";
import { makeMergedTransport } from "./RendererI4MergedTransportTest.entry.js";
import type { makeCapabilityFacade } from "../src/renderer/src/runtime/RendererCapabilities.entry.js";
import type { Output } from "../src/renderer/src/transport/ElectronRpc.model.js";

type Facade = ReturnType<typeof makeCapabilityFacade>;
const url = "https://example.org/example";
const file = "/fixture/media.mp4";
const bytes = [0, 1, 128, 255];
const media = { url, type: "video" } as const;
const historyItem = { id: "item", url, title: "Title", type: "video", status: "completed", downloadedAt: 1 } as const;
const sharePayload = { kind: "prompt", markdown: "body", promptTitle: "Title", tagline: "fixture" } as const;
const disconnected = { connected: false, sites: [], sources: [] };
const requestTags = (inputs: ReadonlyArray<Input>) =>
  A.flatMap(inputs, (input) => (input.message._tag === "Request" ? [input.message.tag] : []));

const hostNames = (trace: ReadonlyArray<ReadonlyArray<unknown>>, tag: string) =>
  A.map(
    A.filter(trace, ([kind]) => kind === tag),
    ([, name]) => name
  );

type Case = readonly [tag: string, method: string, invoke: (facade: Facade) => Promise<unknown>, expected?: unknown];
const cases: ReadonlyArray<Case> = [
  [
    "Downloads.FanslyProfileCommand",
    "fanslyProfileCommand",
    ({ download }) =>
      download.fanslyProfileCommand({ url: "https://fansly.com/fixture", action: "get", category: "media" }),
  ],
  ["Downloads.ListFanslyProfiles", "listFanslyProfiles", ({ download }) => download.listFanslyProfiles(), []],
  [
    "Downloads.DownloadFanslyProfile",
    "downloadFanslyProfile",
    ({ download }) => download.downloadFanslyProfile({ url: "https://fansly.com/fixture", itemIds: ["1"] }),
    { count: 3 },
  ],
  [
    "Downloads.OnlyFansProfileCommand",
    "onlyFansProfileCommand",
    ({ download }) =>
      download.onlyFansProfileCommand({ url: "https://onlyfans.com/fixture", action: "get", category: "media" }),
  ],
  ["Downloads.ListOnlyFansProfiles", "listOnlyFansProfiles", ({ download }) => download.listOnlyFansProfiles(), []],
  [
    "Downloads.DownloadOnlyFansProfile",
    "downloadOnlyFansProfile",
    ({ download }) => download.downloadOnlyFansProfile({ url: "https://onlyfans.com/fixture", itemIds: ["1"] }),
    { count: 4 },
  ],
  ["Downloads.InspectSocialMedia", "inspectSocialMedia", ({ download }) => download.inspectSocialMedia(url)],
  [
    "Downloads.OpenSocialProfileLogin",
    "openSocialProfileLogin",
    ({ download }) => download.openSocialProfileLogin(url),
    undefined,
  ],
  ["Downloads.GetSocialProfile", "getSocialProfile", ({ download }) => download.getSocialProfile(url)],
  ["Downloads.ListSocialProfiles", "listSocialProfiles", ({ download }) => download.listSocialProfiles(), []],
  ["Downloads.MapSocialProfile", "mapSocialProfile", ({ download }) => download.mapSocialProfile(url, "posts")],
  ["Downloads.StopSocialProfile", "stopSocialProfile", ({ download }) => download.stopSocialProfile(url)],
  [
    "Downloads.DownloadSocialProfileItems",
    "downloadSocialProfileItems",
    ({ download }) => download.downloadSocialProfileItems(url, "posts", ["1"]),
    { count: 2 },
  ],
  [
    "Downloads.DownloadSocialMedia",
    "downloadSocialMedia",
    ({ download }) => download.downloadSocialMedia({ url }),
    { groupId: "fixture", ids: ["id"] },
  ],
  [
    "Downloads.GetVideoInfo",
    "getVideoInfo",
    ({ download }) => download.getVideoInfo(url),
    { error: "value", fields: [undefined, Number.NaN, { extra: false }] },
  ],
  ["Downloads.ResolveUrl", "resolveUrl", ({ download }) => download.resolveUrl(url), url],
  [
    "Downloads.GetVideoInfoWithCommand",
    "getVideoInfoWithCommand",
    ({ download }) => download.getVideoInfoWithCommand(url),
    { info: { extra: true }, ytDlpCommand: "fixture" },
  ],
  ["Downloads.GetPlaylistInfo", "getPlaylistInfo", ({ download }) => download.getPlaylistInfo(url)],
  ["Downloads.ListInstagramProfiles", "listInstagramProfiles", ({ download }) => download.listInstagramProfiles(), []],
  [
    "Downloads.CancelInstagramProfileMapping",
    "cancelInstagramProfileMapping",
    ({ download }) => download.cancelInstagramProfileMapping(url),
    false,
  ],
  [
    "Downloads.InspectInstagramProfile",
    "inspectInstagramProfile",
    ({ download }) => download.inspectInstagramProfile(url),
  ],
  ["Downloads.StartDownload", "startDownload", ({ download }) => download.startDownload("item", media), true],
  ["Downloads.CancelDownload", "cancelDownload", ({ download }) => download.cancelDownload("false"), false],
  [
    "Downloads.CancelAllDownloads",
    "cancelAllDownloads",
    ({ download }) => download.cancelAllDownloads(),
    { cancelled: 0, failed: 0 },
  ],
  ["Downloads.PauseDownload", "pauseDownload", ({ download }) => download.pauseDownload("item"), false],
  ["Downloads.ResumeDownload", "resumeDownload", ({ download }) => download.resumeDownload("item"), true],
  ["Downloads.RetryDownload", "retryDownload", ({ download }) => download.retryDownload("item"), true],
  [
    "Downloads.GetQueueStatus",
    "getQueueStatus",
    ({ download }) => download.getQueueStatus(),
    { active: 0, pending: 1 },
  ],
  ["Downloads.GetActiveDownloads", "getActiveDownloads", ({ download }) => download.getActiveDownloads(), []],
  [
    "Downloads.UpdateDownloadInfo",
    "updateDownloadInfo",
    ({ download }) =>
      Reflect.apply(download.updateDownloadInfo, undefined, ["item", { title: undefined, fileSize: Number.NaN }]),
    undefined,
  ],
  ["Downloads.StartPlaylistDownload", "startPlaylistDownload", ({ download }) => download.startPlaylistDownload(media)],
  [
    "Downloads.StartInstagramProfileDownload",
    "startInstagramProfileDownload",
    ({ download }) => download.startInstagramProfileDownload({ inspectionId: "fixture", categories: ["posts"] }),
  ],
  ["History.GetHistory", "getHistory", ({ history }) => history.getHistory(), []],
  ["History.GetHistoryById", "getHistoryById", ({ history }) => history.getHistoryById("item"), undefined],
  ["History.AddHistoryItem", "addHistoryItem", ({ history }) => history.addHistoryItem(historyItem), undefined],
  ["History.RemoveHistoryItem", "removeHistoryItem", ({ history }) => history.removeHistoryItem("item"), true],
  ["History.RemoveHistoryItems", "removeHistoryItems", ({ history }) => history.removeHistoryItems(["item"]), 1],
  [
    "History.RemoveHistoryByPlaylistId",
    "removeHistoryByPlaylistId",
    ({ history }) => history.removeHistoryByPlaylistId("playlist"),
    2,
  ],
  ["History.ClearHistory", "clearHistory", ({ history }) => history.clearHistory(), undefined],
  [
    "History.GetHistoryCount",
    "getHistoryCount",
    ({ history }) => history.getHistoryCount(),
    { active: 0, completed: 1, cancelled: 0, error: 0, total: 1 },
  ],
  ["Files.ReadClipboardFilePaths", "readClipboardFilePaths", ({ fs }) => fs.readClipboardFilePaths(), ["/fixture"]],
  ["Files.SelectDirectory", "selectDirectory", ({ fs }) => fs.selectDirectory(), "/fixture"],
  ["Files.SelectFile", "selectFile", ({ fs }) => fs.selectFile(), null],
  ["Files.SelectMediaFiles", "selectMediaFiles", ({ fs }) => fs.selectMediaFiles(), []],
  [
    "Files.SaveTextFile",
    "saveTextFile",
    ({ fs }) => fs.saveTextFile({ content: "fixture", defaultFileName: "fixture.txt" }),
    { path: "/fixture/text" },
  ],
  [
    "Files.SaveMarkdownPdf",
    "saveMarkdownPdf",
    ({ fs }) => fs.saveMarkdownPdf({ markdown: "# Fixture", defaultFileName: "fixture.pdf" }),
  ],
  [
    "Files.SaveBinaryFile",
    "saveBinaryFile",
    ({ fs }) => fs.saveBinaryFile({ data: new Uint8Array(bytes).buffer, defaultFileName: "fixture.bin" }),
    { path: "/fixture/binary" },
  ],
  [
    "Files.SaveSplitShareImage",
    "saveSplitShareImage",
    ({ fs }) => fs.saveSplitShareImage({ payload: sharePayload, defaultFileName: "fixture.png" }),
    null,
  ],
  [
    "Files.ShareFile",
    "shareFile",
    ({ fs }) => fs.shareFile({ data: new Uint8Array(bytes).buffer, fileName: "fixture.bin" }),
    true,
  ],
  ["Files.ValidateCookiesFile", "validateCookiesFile", ({ fs }) => fs.validateCookiesFile(file), { valid: true }],
  ["Files.GetDefaultDownloadPath", "getDefaultDownloadPath", ({ fs }) => fs.getDefaultDownloadPath(), "/fixture"],
  ["Files.OpenFileLocation", "openFileLocation", ({ fs }) => fs.openFileLocation(file), true],
  ["Files.OpenFile", "openFile", ({ fs }) => fs.openFile(file), true],
  ["Files.CopyFileToClipboard", "copyFileToClipboard", ({ fs }) => fs.copyFileToClipboard(file), true],
  [
    "Files.OpenMacFilesAndFoldersSettings",
    "openMacFilesAndFoldersSettings",
    ({ fs }) => fs.openMacFilesAndFoldersSettings(),
    false,
  ],
  [
    "Files.ShowDownloadCompletedNotification",
    "showDownloadCompletedNotification",
    ({ fs }) => fs.showDownloadCompletedNotification("Title", "Body", [file], "/fixture"),
    true,
  ],
  ["Files.FileExists", "fileExists", ({ fs }) => fs.fileExists(file), true],
  ["Files.DeleteFile", "deleteFile", ({ fs }) => fs.deleteFile(file), true],
  ["Player.Attach", "attach", ({ player }) => player.attach({ filePath: file })],
  ["Player.Detach", "detach", ({ player }) => player.detach(), undefined],
  [
    "Player.SyncIconMenu",
    "syncIconMenu",
    ({ player }) => player.syncIconMenu({ canToggle: false, playing: false, canNext: false, canPrevious: false }),
    undefined,
  ],
  [
    "Thumbnail.GetThumbnailPath",
    "getThumbnailPath",
    ({ thumbnail }) => thumbnail.getThumbnailPath(url),
    "/fixture/thumb",
  ],
  [
    "Thumbnail.GetLocalPoster",
    "getLocalPoster",
    ({ thumbnail }) => thumbnail.getLocalPoster({ filePath: file }),
    "/fixture/poster",
  ],
  [
    "BrowserCookies.ListInstalledBrowsers",
    "listInstalledBrowsers",
    ({ browserCookies }) => browserCookies.listInstalledBrowsers(),
    [],
  ],
  [
    "BrowserCookies.GetExtensionConnection",
    "getExtensionConnection",
    ({ browserCookies }) => browserCookies.getExtensionConnection(),
    disconnected,
  ],
  [
    "BrowserCookies.SetExtensionSourceOrder",
    "setExtensionSourceOrder",
    ({ browserCookies }) => browserCookies.setExtensionSourceOrder(["fixture"]),
    disconnected,
  ],
  [
    "BrowserCookies.RemoveExtensionSource",
    "removeExtensionSource",
    ({ browserCookies }) => browserCookies.removeExtensionSource("fixture"),
    disconnected,
  ],
  [
    "BrowserCookies.GetBrowserProfilePath",
    "getBrowserProfilePath",
    ({ browserCookies }) => browserCookies.getBrowserProfilePath("unknown-browser"),
    "/fixture/profile",
  ],
  [
    "BrowserCookies.ValidateBrowserProfilePath",
    "validateBrowserProfilePath",
    ({ browserCookies }) => browserCookies.validateBrowserProfilePath("unknown-browser", "/fixture/profile"),
    { valid: true },
  ],
];

it.effect("round trips every selected visible unary over one document graph", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fixture = yield* makeMergedTransport("visible");
      const { document, facade, graph, inputs, trace } = fixture;
      const again = yield* document.capabilityGraph;
      const runtimeClient = yield* fromPromise(() => fixture.runFoundation(Effect.service(FoundationClient)));
      expect(runtimeClient).toBe(graph.foundation);
      expect(again.capabilities).toBe(graph.capabilities);
      expect(again.downloads.ledger).toBe(graph.downloads.ledger);
      expect(again.foundation.transport.protocol).toBe(graph.foundation.transport.protocol);
      expect(graph.foundation.transport.stats().clients).toBe(3);
      expect(requestTags(inputs)).toEqual([]);
      yield* graph.capabilities.startVisible(fixture.ports);
      expect(requestTags(inputs)).toEqual(
        expect.arrayContaining(["Downloads.Watch", "Downloads.WatchDeeplink", "Player.WatchIconMenu"])
      );
      const watch = O.getOrUndefined(
        A.findFirst(inputs, ({ message }) => message._tag === "Request" && message.tag === "Downloads.Watch")
      );
      expect(watch).toBeDefined();
      for (const row of cases) {
        const [tag, method, invoke, expected] = row;
        const first = inputs.length;
        const start = trace.length;
        const settled = yield* fromPromise(() => Promise.allSettled([invoke(facade)]));
        expect(settled, tag).toEqual(
          row.length === 4
            ? [{ status: "fulfilled", value: expected }]
            : [
                {
                  status: "rejected",
                  reason: expect.objectContaining({ message: expect.stringMatching(new RegExp(`: ${method}$`)) }),
                },
              ]
        );
        expect(requestTags(inputs.slice(first)), tag).toEqual([tag]);
        const requests = A.filter(inputs.slice(first), ({ message }) => message._tag === "Request");
        expect(
          A.map(requests, ({ client }) => client),
          tag
        ).toEqual([watch?.client]);
        expect(hostNames(trace.slice(start), "host"), tag).toEqual([method]);
      }
      for (const method of ["saveBinaryFile", "shareFile"]) {
        expect(trace).toContainEqual(["host", method, expect.objectContaining({ data: new Uint8Array(bytes) })]);
      }
      expect(trace).toContainEqual(["host", "updateDownloadInfo", "item", { title: undefined, fileSize: Number.NaN }]);
      expect(fixture.counters()).toEqual({ connections: 1, disconnects: 0, listening: true });
      expect(document.owner.pending()).toBe(0);
      expect(document.owner.delivery.stats().pending).toBe(0);
      yield* fromPromise(() => Promise.resolve(document.close()));
      expect(fixture.counters()).toEqual({ connections: 1, disconnects: 1, listening: false });
      expect(document.retentionStats()).toMatchObject({ leases: 0, data: 0, control: 0 });
      expect(() => document.registry.get(document.atoms.metadata)).toThrow("registry is disposed");
    })
  )
);

const isChunk = (packet: Output) => packet.message._tag === "Chunk";
const waitFor = (condition: () => boolean) =>
  Effect.repeat(Effect.andThen(task, Effect.sync(condition)), { until: (ready) => ready, times: 150 });
const tagFor = (inputs: ReadonlyArray<Input>, packet: Output) => {
  const msg = packet.message;
  const id =
    msg._tag === "Terminal"
      ? msg.response.requestId
      : msg._tag === "Exit" || msg._tag === "Chunk"
        ? msg.requestId
        : undefined;
  const request = O.getOrUndefined(
    A.findFirst(
      inputs,
      (input) => input.client === packet.client && input.message._tag === "Request" && input.message.id === id
    )
  );
  return request?.message._tag === "Request" ? request.message.tag : undefined;
};

it.effect("live payload validation returns a rejected Promise and performs no host work", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { document, facade, inputs, trace } = yield* makeMergedTransport("visible");
      let returned: unknown;
      expect(() => {
        returned = Reflect.apply(facade.download.startDownload, undefined, [null, media]);
      }).not.toThrow();
      expect(returned).toBeInstanceOf(Promise);
      const [rejected] = yield* fromPromise(() => Promise.allSettled([returned]));
      expect(rejected).toMatchObject({ status: "rejected" });
      expect(requestTags(inputs)).toEqual([]);
      expect(trace).toEqual([]);
      expect(document.owner.pending()).toBe(0);
      expect(document.owner.taskStats()).toBe(0);
    })
  )
);

it.effect("live cut failure settles with DeliveryLost and releases obsolete registered work", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fixture = yield* makeMergedTransport("visible");
      const { document, graph, facade } = fixture;
      const prefix: unknown[] = [];
      yield* graph.capabilities.startVisible({ ...fixture.ports, prefix: (event) => prefix.push(event) });
      fixture.hold(isChunk);
      const settled = facade.download.cancelDownload("false").then(
        (value) => ({ value }),
        (error: unknown) => ({ error })
      );
      yield* waitFor(() => fixture.held.length === 1 && document.owner.delivery.stats().pending === 1);
      expect(fixture.held).toHaveLength(1);
      expect(document.owner.delivery.stats().pending).toBe(1);
      yield* graph.capabilities.stopIdleVisible({ downloads: true, deeplink: false, iconMenu: false });
      const outcome = yield* fromPromise(() => settled);
      expect(outcome).toMatchObject({ error: { reason: "DeliveryLost" } });
      expect(document.owner.delivery.stats().pending).toBe(0);
      expect(HashMap.has(document.resources.stats(), "cut")).toBe(false);
      expect(document.owner.pending()).toBe(0);
      fixture.held[0]?.deliver();
      yield* task;
      expect(prefix).toEqual([]);
      expect(document.owner.pending()).toBe(0);
    })
  )
);

for (const [role, failed, preceding] of [
  ["capture", "card", "mermaid"],
  ["capture", "mermaid", "card"],
  ["visible", "menu", "download-removed"],
  ["visible", "deeplink", "download-removed"],
] as const) {
  for (const stage of ["before", "after", "release", "dispose"] as const) {
    it.effect(`${role} rolls back ${failed}/${stage} with no partial acquisition or Ready retained`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fixture = yield* makeMergedTransport(role);
          const { document, graph, ports, trace } = fixture;
          const start =
            role === "capture"
              ? Effect.asVoid(graph.capabilities.startCapture(ports))
              : graph.capabilities.startVisible(ports);
          const healthyTag =
            role === "visible"
              ? "Downloads.Watch"
              : failed === "card"
                ? "ShareCapture.WatchMermaid"
                : "ShareCapture.Watch";
          const failedTag =
            failed === "menu"
              ? "Player.WatchIconMenu"
              : failed === "deeplink"
                ? "Downloads.WatchDeeplink"
                : failed === "card"
                  ? "ShareCapture.Watch"
                  : "ShareCapture.WatchMermaid";
          const hostFails = stage === "before" || stage === "after";
          if (hostFails) fixture.fail(failed);
          fixture.hold((packet) => isChunk(packet) || tagFor(fixture.inputs, packet) === failedTag);
          const binding = yield* Effect.forkScoped(start);
          const healthy = () =>
            O.getOrUndefined(A.findFirst(fixture.held, (entry) => tagFor(fixture.inputs, entry.packet) === healthyTag));
          const failedFrame = () =>
            O.getOrUndefined(A.findFirst(fixture.held, (entry) => tagFor(fixture.inputs, entry.packet) === failedTag));
          const allAttempts = () =>
            role === "capture" ||
            (A.contains(hostNames(trace, "install"), "menu") && A.contains(hostNames(trace, "install"), "deeplink"));
          yield* waitFor(() => healthy() !== undefined && failedFrame() !== undefined && allAttempts());
          expect(allAttempts()).toBe(true);
          expect(healthy()).toBeDefined();
          expect(failedFrame()).toBeDefined();
          expect(trace).toContainEqual(["install", preceding]);
          expect(trace).toContainEqual(["install", failed]);
          if (stage === "after" || stage === "release") {
            healthy()?.deliver();
            yield* waitFor(() => document.owner.delivery.stats().tokens === 1);
            expect(document.owner.delivery.stats().tokens).toBe(1);
          } else {
            expect(document.owner.delivery.stats().tokens).toBe(0);
          }
          const installed = hostNames(trace, "install");
          const expectedReleases = hostFails ? A.filter(installed, (name) => name !== failed) : installed;
          if (stage !== "dispose") {
            if (hostFails) {
              failedFrame()?.deliver();
            } else {
              yield* role === "capture"
                ? graph.capabilities.stopCapture
                : graph.capabilities.stopIdleVisible({ downloads: true, deeplink: true, iconMenu: true });
            }
            const failedBinding = yield* Fiber.await(binding);
            expect(Exit.isFailure(failedBinding)).toBe(true);
            yield* waitFor(() => hostNames(trace, "release").length === expectedReleases.length);
            expect(hostNames(trace, "release")).toHaveLength(expectedReleases.length);
            expect(fixture.counters().listening).toBe(true);
          }
          yield* fromPromise(() => Promise.resolve(document.close()));
          const ended = yield* Fiber.await(binding);
          expect(Exit.isFailure(ended)).toBe(true);
          for (const entry of fixture.held) entry.deliver();
          yield* waitFor(() => hostNames(trace, "release").length === expectedReleases.length);
          expect(hostNames(trace, "release")).toHaveLength(expectedReleases.length);
          expect(hostNames(trace, "release")).toEqual(expect.arrayContaining(expectedReleases));
          expect(requestTags(fixture.inputs)).not.toContain("ShareCapture.Ready");
          expect(document.owner.delivery.stats()).toEqual({ tokens: 0, pending: 0 });
          expect(document.owner.pending()).toBe(0);
          expect(document.retentionStats()).toMatchObject({ leases: 0, data: 0, control: 0 });
        })
      )
    );
  }
}

it.effect("weak positional guards and optional keys keep their serialized boundary", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { facade, inputs, trace } = yield* makeMergedTransport("visible");
      const { fs, thumbnail, browserCookies } = facade;
      for (const value of ["", undefined, null, false, 0, Number.NaN]) {
        for (const invoke of [fs.openFileLocation, fs.openFile, fs.copyFileToClipboard, fs.fileExists, fs.deleteFile]) {
          const observed: unknown = yield* fromPromise(() => Reflect.apply(invoke, undefined, [value]));
          expect(observed).toBe(false);
        }
        const cookies: unknown = yield* fromPromise(() => Reflect.apply(fs.validateCookiesFile, undefined, [value]));
        const image: unknown = yield* fromPromise(() => Reflect.apply(thumbnail.getThumbnailPath, undefined, [value]));
        const poster: unknown = yield* fromPromise(() =>
          Reflect.apply(thumbnail.getLocalPoster, undefined, [{ filePath: value, directory: value }])
        );
        const profile: unknown = yield* fromPromise(() =>
          Reflect.apply(browserCookies.getBrowserProfilePath, undefined, [value])
        );
        const validation: unknown = yield* fromPromise(() =>
          Reflect.apply(browserCookies.validateBrowserProfilePath, undefined, [value, "/profile"])
        );
        expect([cookies, image, poster, profile, validation]).toEqual([
          { valid: false, reason: "not-found" },
          null,
          null,
          "",
          { valid: false, reason: "browserUnsupported" },
        ]);
      }
      const none = yield* fromPromise(() => browserCookies.validateBrowserProfilePath("none", "/profile"));
      expect(none).toEqual({ valid: false, reason: "browserUnsupported" });
      expect(requestTags(inputs)).toEqual([]);
      expect(trace).toEqual([]);
      yield* fromPromise(() => fs.deleteFile(file));
      yield* fromPromise(() => fs.deleteFile(file, undefined));
      yield* fromPromise(() => fs.deleteFile(file, true));
      const payloads = A.flatMap(inputs, ({ message }) => (message._tag === "Request" ? [message.payload] : []));
      expect(payloads).toHaveLength(3);
      const payloadKeys = S.decodeUnknownEffect(S.Record(S.String, S.Unknown));
      const first = yield* payloadKeys(payloads[0]);
      const second = yield* payloadKeys(payloads[1]);
      expect(R.keys(first)).toEqual(["filePath"]);
      expect(R.keys(second)).toEqual(["filePath", "allowMissing"]);
      expect(trace).toEqual([
        ["host", "deleteFile", file, undefined],
        ["host", "deleteFile", file, undefined],
        ["host", "deleteFile", file, true],
      ]);
      const invalid = yield* fromPromise(() => fs.openExternal("file:///fixture"));
      const healthInput = { browser: "", profile: "", cookiesPath: "" };
      const health = yield* fromPromise(() => browserCookies.inspectCookieHealth(healthInput));
      expect(invalid).toBe(false);
      expect(health).toEqual({ status: "unconfigured", source: "none", sites: [] });
      expect(trace.slice(-2)).toEqual([
        ["legacy", "openExternal", "file:///fixture"],
        ["legacy", "inspectCookieHealth", healthInput],
      ]);
      expect(requestTags(inputs)).toEqual(["Files.DeleteFile", "Files.DeleteFile", "Files.DeleteFile"]);
    })
  )
);

it.effect("capture registers both families before Ready and keeps its Foundation and legacy thumbnail routes", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fixture = yield* makeMergedTransport("capture");
      const { facade, graph, document, trace, session, inputs } = fixture;
      const tokens = yield* graph.capabilities.startCapture(fixture.ports);
      const { client, complete } = graph.capabilities;
      expect(tokens.card.document).toBe(session);
      expect(tokens.mermaid.document).toBe(session);
      expect(tokens.card.client).toBe(tokens.mermaid.client);
      expect(tokens.card.family).not.toBe(tokens.mermaid.family);
      const message = { requestId: 0, width: 1, height: 2 };
      for (const invalid of [
        [tokens.card, tokens.card],
        [tokens.card, { ...tokens.mermaid, document: "foreign" }],
      ]) {
        const rejected = yield* Effect.exit(client["ShareCapture.Ready"]({ message, tokens: invalid }));
        expect(Exit.isFailure(rejected)).toBe(true);
      }
      expect(hostNames(trace, "host")).not.toContain("ready");
      const finished = yield* complete(
        client["ShareCapture.Ready"]({ message, tokens: [tokens.card, tokens.mermaid] })
      );
      expect(finished).toBeUndefined();
      expect(trace).toContainEqual(["host", "ready", session, message]);
      const version = yield* fromPromise(() =>
        document.owner.invokePromise(
          document.calls.app.getVersion.pipe(Effect.provideService(FoundationClient, graph.foundation))
        )
      );
      expect(version).toBe("1.2.3");
      const platform = yield* fromPromise(() => fixture.runFoundation(document.calls.app.getPlatform));
      const language = yield* fromPromise(() => fixture.runFoundation(document.calls.settings.get("language")));
      const settings = yield* fromPromise(() => fixture.runFoundation(document.calls.settings.getAll));
      expect([platform, language, settings.downloadPath]).toEqual([
        "linux",
        defaultSettings.language,
        defaultSettings.downloadPath,
      ]);
      expect(requestTags(inputs)).toEqual(
        expect.arrayContaining(["App.GetPlatform", "Settings.WatchChanged", "Settings.Get", "Settings.GetAll"])
      );
      expect(document.registry.get(document.atoms.metadata).version).toEqual(O.some("1.2.3"));
      const hidden = yield* fromPromise(() => facade.thumbnail.getThumbnailPath(url));
      expect(hidden).toBe("/fixture/hidden");
      expect(trace).toContainEqual(["legacy", "hiddenThumbnail", url]);
      expect(requestTags(inputs)).not.toContain("Thumbnail.GetThumbnailPath");
      const refused = yield* Effect.exit(client["Thumbnail.GetThumbnailPath"]({ url }));
      expect(Exit.isFailure(refused)).toBe(true);
      expect(hostNames(trace, "host")).not.toContain("getThumbnailPath");
    })
  )
);

it.effect("visible snapshots refuse foreign client and document tokens before entering History", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fixture = yield* makeMergedTransport("visible");
      const { graph, trace, session } = fixture;
      yield* graph.capabilities.startVisible(fixture.ports);
      const token = yield* graph.capabilities.downloadsRegistered;
      const link = O.getOrUndefined(
        A.findFirst(
          fixture.inputs,
          (input) => input.message._tag === "Request" && input.message.tag === "Downloads.WatchDeeplink"
        )
      );
      expect(link).toBeDefined();
      expect(token.document).toBe(session);
      expect(String(link?.client)).not.toBe(token.client);
      for (const foreign of [
        { ...token, client: String(link?.client) },
        { ...token, document: "other-document" },
      ]) {
        const result = yield* Effect.exit(graph.capabilities.client["History.GetHistory"]({ token: foreign }));
        expect(Exit.isFailure(result)).toBe(true);
      }
      expect(hostNames(trace, "host")).not.toContain("getHistory");
      const [history] = yield* fromPromise(() => Promise.allSettled([fixture.facade.history.getHistory()]));
      expect(history).toEqual({ status: "fulfilled", value: [] });
      expect(hostNames(trace, "host")).toEqual(["getHistory"]);
    })
  )
);

it.effect(
  "terminal transport failure rejects a live compatibility invocation and drops late held replies exactly once",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = yield* makeMergedTransport("visible");
        const { document, facade, trace, outputs } = fixture;
        fixture.hold((packet) => packet.message._tag === "Exit");
        const settlements: unknown[] = [];
        const deferred = facade.thumbnail.getThumbnailPath(url).then(
          (value) => {
            settlements.push(["fulfilled", value]);
          },
          (error: unknown) => {
            settlements.push(["rejected", error]);
          }
        );
        yield* waitFor(() => fixture.held.length === 1);
        expect(fixture.held).toHaveLength(1);
        expect(document.owner.pending()).toBe(1);
        expect(hostNames(trace, "host")).toEqual(["getThumbnailPath"]);
        fixture.injectMain("{");
        yield* waitFor(() => settlements.length !== 0);
        expect(outputs).toContainEqual(expect.objectContaining({ message: { _tag: "DocumentClosed" } }));
        expect(settlements).toEqual([["rejected", expect.objectContaining({ _tag: "RpcClientError" })]]);
        yield* fromPromise(() => deferred);
        fixture.held[0]?.deliver();
        yield* task;
        expect(settlements).toHaveLength(1);
        expect(document.owner.pending()).toBe(0);
        yield* fromPromise(() => Promise.resolve(document.close()));
        expect(document.retentionStats()).toMatchObject({ leases: 0, data: 0, control: 0 });
      })
    )
);

for (const kind of ["invalid JSON", "wrong document"] as const) {
  it.effect(`refuses ${kind} before any host call`, () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = yield* makeMergedTransport("visible");
        const foreign = yield* S.encodeEffect(S.fromJsonString(Input))({
          version: 1,
          session: "foreign",
          client: 1,
          message: { _tag: "Request", id: "wrong", tag: "Files.FileExists", payload: { filePath: file }, headers: [] },
        });
        fixture.injectMain(kind === "invalid JSON" ? "{" : foreign);
        yield* waitFor(() => A.some(fixture.outputs, ({ message }) => message._tag === "DocumentClosed"));
        expect(fixture.outputs).toContainEqual(expect.objectContaining({ message: { _tag: "DocumentClosed" } }));
        expect(hostNames(fixture.trace, "host")).toEqual([]);
        expect(fixture.admission.stats()).toMatchObject({ appUnary: 0, appStreams: 0, appNative: 0 });
      })
    )
  );
}

it.effect("a serialized request uses the native session and server-installed admission header", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const fixture = yield* makeMergedTransport("capture");
      const { graph, trace, session } = fixture;
      const { card, mermaid } = yield* graph.capabilities.startCapture(fixture.ports);
      const message = { requestId: 6, width: 1, height: 2 };
      const raw = yield* S.encodeEffect(S.fromJsonString(Input))({
        version: 1,
        session,
        client: Number(card.client),
        message: {
          _tag: "Request",
          id: "header-control",
          tag: "ShareCapture.Ready",
          payload: { message, tokens: [card, mermaid] },
          headers: [
            ["X-Vidbee-Admission", "0"],
            ["x-vidbee-admission", "0"],
            ["x-vidbee-session", "foreign"],
          ],
        },
      });
      fixture.injectMain(raw);
      yield* waitFor(() => hostNames(trace, "host").length === 1);
      expect(trace).toContainEqual(["host", "ready", session, message]);
      expect(hostNames(trace, "host")).toEqual(["ready"]);
    })
  )
);

it.effect("serialized rejection variants preserve exact text, absent result, and fallback dispatch", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const { facade, document, trace } = yield* makeMergedTransport("visible");
      const tasks = holdDocumentTasks();
      yield* Effect.addFinalizer(() => Effect.sync(tasks.restore));
      const prefix = "Error invoking remote method 'thumbnail.getThumbnailPath': ";
      for (const [label, text] of [
        ["error", "Error: fixture"],
        ["typeError", "TypeError: fixture"],
        ["string", "fixture"],
        ["false", "false"],
        ["zero", "0"],
        ["NaN", "NaN"],
        ["counter", "counter"],
      ]) {
        const [observed] = yield* fromPromise(() =>
          Promise.allSettled([facade.thumbnail.getThumbnailPath(`https://example.org/${label}`)])
        );
        expect(observed).toEqual({
          status: "rejected",
          reason: expect.objectContaining({ message: prefix + text, name: "Error" }),
        });
      }
      expect(hostNames(trace, "coercion")).toEqual(["counter"]);
      const absent = yield* fromPromise(() => facade.thumbnail.getThumbnailPath("https://example.org/empty"));
      expect(absent).toBeUndefined();
      for (const label of ["null", "undefined", "throwing"]) {
        const observed: unknown[] = [];
        const completed = facade.thumbnail.getThumbnailPath(`https://example.org/${label}`).then(
          (value) => observed.push(value),
          (error: unknown) => observed.push(error)
        );
        yield* tasks.posted;
        expect(observed).toEqual([]);
        expect(document.owner.taskStats()).toBe(1);
        expect(document.owner.pending()).toBe(1);
        tasks.release();
        yield* fromPromise(() => completed);
        expect(observed).toEqual([
          expect.objectContaining({ message: prefix + A.join(["reply", "was", "never", "sent"], " "), name: "Error" }),
        ]);
        expect(document.owner.taskStats()).toBe(0);
        expect(document.owner.pending()).toBe(0);
      }
      yield* fromPromise(() => Promise.resolve(document.close()));
      expect(tasks.portCloses()).toEqual([1, 1]);
    })
  )
);

for (const stage of ["frame", "task"] as const) {
  it.effect(`owner close abandons a held ${stage} and retires its resources before runtime disposal`, () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = yield* makeMergedTransport("visible");
        const { document, facade, graph } = fixture;
        const tasks = holdDocumentTasks();
        yield* Effect.addFinalizer(() => Effect.sync(tasks.restore));
        const settled: unknown[] = [];
        const baseline = document.retentionStats();
        if (stage === "frame") fixture.hold((packet) => packet.message._tag === "Exit");
        const path = stage === "frame" ? "valid" : "null";
        void facade.thumbnail.getThumbnailPath(`https://example.org/${path}`).then(
          (value) => settled.push(value),
          (error: unknown) => settled.push(error)
        );
        if (stage === "frame") {
          yield* waitFor(() => fixture.held.length === 1);
          expect(fixture.held).toHaveLength(1);
          expect(graph.foundation.transport.stats().workers).toBe(1);
        } else {
          yield* tasks.posted;
          expect(document.owner.taskStats()).toBe(1);
        }
        expect(document.owner.pending()).toBe(1);
        document.owner.close();
        if (stage === "frame") {
          const requested = () => A.some(fixture.inputs, ({ message }) => message._tag === "Interrupt");
          yield* waitFor(requested);
          expect(requested()).toBe(true);
          fixture.held[0]?.deliver();
        }
        yield* waitFor(() => graph.foundation.transport.stats().workers === 0);
        expect(graph.foundation.transport.stats().workers).toBe(0);
        expect(document.owner.pending()).toBe(0);
        expect(HashMap.has(document.resources.stats(), "invocation")).toBe(false);
        expect(document.owner.taskStats()).toBe(0);
        expect(document.retentionStats()).toMatchObject({
          leases: baseline.leases,
          data: baseline.data,
          control: baseline.control,
        });
        if (stage === "task") expect(tasks.portCloses()).toEqual([1, 1]);
        tasks.release();
        yield* task;
        expect(settled).toEqual([]);
        expect(document.owner.pending()).toBe(0);
      })
    )
  );
}

it.effect("all five acquired streams deliver real serialized observations to their scoped application ports", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const visible = yield* makeMergedTransport("visible");
      const capture = yield* makeMergedTransport("capture");
      const observed: unknown[][] = [];
      yield* visible.graph.capabilities.startVisible({
        prefix: (event) => observed.push(["download", event]),
        deeplink: (link, type) => observed.push(["deeplink", link, type]),
        iconMenu: (command) => observed.push(["menu", command]),
      });
      yield* capture.graph.capabilities.startCapture({
        card: (event) => observed.push(["card", event]),
        mermaid: (event) => observed.push(["mermaid", event]),
      });
      const card = { requestId: 7, payload: sharePayload };
      const mermaid = {
        requestId: 8,
        payload: MermaidPayload.make({ source: "graph TD; A-->B", format: "svg", theme: "dark" }),
      };
      visible.emit.download("old");
      visible.emit.deeplink({ url, type: "playlist" });
      visible.emit.menu("next");
      capture.emit.card(card);
      capture.emit.mermaid(mermaid);
      yield* waitFor(() => observed.length === 5);
      expect(observed).toHaveLength(5);
      expect(observed).toEqual(
        expect.arrayContaining([
          ["download", { _tag: "Removed", id: "old" }],
          ["deeplink", url, "playlist"],
          ["menu", "next"],
          ["card", card],
          ["mermaid", mermaid],
        ])
      );
      yield* capture.graph.capabilities.stopCapture;
      capture.emit.card(card);
      capture.emit.mermaid(mermaid);
      yield* task;
      expect(observed).toHaveLength(5);
    })
  )
);

const captureTags = ["ShareCapture.Watch", "ShareCapture.WatchMermaid", "ShareCapture.Ready"];
const hiddenFoundationTags = [
  "App.GetPlatform",
  "App.GetVersion",
  "Settings.WatchChanged",
  "Settings.Get",
  "Settings.GetAll",
];

for (const role of ["visible", "capture"] as const) {
  const refused =
    role === "visible"
      ? captureTags
      : A.filter(
          DesktopRpcs.requests.keys(),
          (tag) => !A.contains(captureTags, tag) && !A.contains(hiddenFoundationTags, tag)
        );
  // Each case stays below the server's per-document logical-client retirement bound.
  for (const [batch, tags] of A.chunksOf(refused, 20).entries()) {
    it.effect(`${role} rejects forbidden procedures on the authenticated wire (batch ${batch + 1})`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fixture = yield* makeMergedTransport(role);
          for (const [index, tag] of tags.entries()) {
            const raw = yield* S.encodeEffect(S.fromJsonString(Input))({
              version: 1,
              session: fixture.session,
              client: 20 + index,
              message: { _tag: "Request", id: index, tag, headers: [], payload: {} },
            });
            fixture.injectMain(raw);
          }
          yield* waitFor(() => fixture.outputs.length === tags.length);
          expect(fixture.outputs).toHaveLength(tags.length);
          for (const [index, tag] of tags.entries()) {
            expect(fixture.outputs, tag).toContainEqual(
              expect.objectContaining({
                client: 20 + index,
                session: fixture.session,
                message: expect.objectContaining({
                  _tag: "Defect",
                  defect: expect.objectContaining({ message: "TransportClosed" }),
                }),
              })
            );
          }
          expect(fixture.trace).toEqual([]);
          expect(fixture.admission.stats()).toMatchObject({ appUnary: 0, appStreams: 0, appNative: 0 });
        })
      )
    );
  }
}
