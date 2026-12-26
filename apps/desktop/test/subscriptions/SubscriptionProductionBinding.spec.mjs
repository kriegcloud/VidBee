// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Stream from "effect/Stream";
import { createStore, Provider } from "jotai";
import { createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { vi } from "vitest";
import {
  SubscriptionCapabilitiesProvider,
  selectSubscriptionCapabilities,
} from "../../src/renderer/src/composition/SubscriptionCapabilitiesProvider.tsx";
import { makeVisibleRendererBinding } from "../../src/renderer/src/legacy/RendererBinding.entry.ts";
import {
  loadSubscriptionsAtom,
  queueSubscriptionItemAtom,
  subscriptionsAtom,
  updateSubscriptionAtom,
} from "../../src/renderer/src/runtime/SubscriptionProjection.atoms.ts";
import { SubscriptionRpcs } from "../../src/shared/subscriptions/Subscription.rpc.ts";
import { fromPromise, task } from "../LegacyRejectionTest.driver.ts";
import { makeMergedTransport } from "../RendererI4MergedTransportTest.entry.ts";

const waitFor = (ready, description = "not ready") =>
  Effect.retry(task.pipe(Effect.andThen(Effect.suspend(() => (ready() ? Effect.void : Effect.fail(description))))), {
    times: 100,
  });

const row = (title) => ({
  id: "feed",
  title,
  sourceUrl: "https://fixture.invalid",
  feedUrl: "https://fixture.invalid/rss",
  platform: "custom",
  keywords: [],
  tags: [],
  onlyDownloadLatest: false,
  autoDownload: false,
  enabled: true,
  status: "idle",
  createdAt: 0,
  updatedAt: 0,
  sourceKind: "feed",
  categories: [],
  items: [],
});

const makeSubscriptionTransport = (listen, service = {}) => {
  const unused = () => Effect.die("unexpected subscription operation");
  return makeMergedTransport("visible", {
    listen,
    service: {
      list: Effect.succeed([row("Initial")]),
      create: unused,
      createCompatibility: unused,
      resolve: unused,
      update: unused,
      updateCompatibility: unused,
      remove: unused,
      refresh: unused,
      queueItem: unused,
      changes: Stream.never,
      ...service,
    },
  });
};

const requestsFor = (fixture, tag) =>
  fixture.inputs.filter(({ message }) => message._tag === "Request" && message.tag === tag);

it.effect("Changes overflow sends a reserved terminal before Ack and only retires the offending registration", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const listeners = new Set();
      let released = 0;
      let updates = 0;
      const fixture = yield* makeSubscriptionTransport(
        (publish) => {
          listeners.add(publish);
          return () => {
            listeners.delete(publish);
            released += 1;
          };
        },
        {
          update: () =>
            Effect.sync(() => {
              updates += 1;
              publishOwner([row("Held")]);
              return row("Update result");
            }),
        }
      );
      const store = createStore();
      const binding = yield* fromPromise(() => makeVisibleRendererBinding(fixture.document, store));
      const lease = binding.acquireVisibleBinding();
      yield* fromPromise(() => lease.ready);
      yield* fromPromise(binding.loadSubscriptions);
      const [publishOwner] = listeners;
      const [
        {
          client,
          message: { id },
        },
      ] = requestsFor(fixture, "Subscriptions.Changes");
      const baseline = fixture.admission.stats().appStreams;
      let foreignTitle;
      let foreignRegistered = false;
      yield* Effect.forkScoped(
        Effect.flatMap(fixture.graph.foundation.transport.makeClient(SubscriptionRpcs), (foreign) =>
          Stream.runForEach(foreign["Subscriptions.Changes"](), (event) =>
            Effect.sync(() => {
              if (event._tag === "Registered") foreignRegistered = true;
              else foreignTitle = event.value[0]?.title;
            })
          )
        )
      );
      yield* waitFor(() => foreignRegistered, "foreign Changes registration");
      const foreignPublish = [...listeners].find((publish) => publish !== publishOwner);
      expect(foreignPublish).toBeDefined();

      const isOwnerChunk = (packet) =>
        packet.client === client && packet.message._tag === "Chunk" && packet.message.requestId === id;
      fixture.hold(isOwnerChunk);
      let settled;
      const pending = store.set(updateSubscriptionAtom, { id: "feed", data: { enabled: false } }).then(
        () => {
          settled = "success";
        },
        (error) => {
          settled = error.reason;
        }
      );
      yield* waitFor(() => {
        const [request] = requestsFor(fixture, "Subscriptions.Update");
        return (
          fixture.held.length === 1 &&
          fixture.outputs.some(
            (packet) =>
              packet.client === request?.client &&
              packet.message._tag === "Exit" &&
              String(packet.message.requestId) === String(request.message.id)
          )
        );
      }, "held chunk and update reply");
      const countAcks = () =>
        fixture.inputs.filter(
          ({ client: sender, message }) =>
            sender === client && message._tag === "Ack" && String(message.requestId) === String(id)
        ).length;
      const acknowledged = countAcks();
      const ownerTerminals = () =>
        fixture.outputs.filter(
          (packet) =>
            packet.client === client && packet.message._tag === "Terminal" && packet.message.response.requestId === id
        );
      for (let index = 0; index < 256; index++) publishOwner([row(`Queued ${index}`)]);
      yield* task;
      expect(released).toBe(0);
      expect(settled).toBeUndefined();
      expect(ownerTerminals()).toEqual([]);
      expect(store.get(subscriptionsAtom)[0]?.title).toBe("Initial");

      publishOwner([row("Overflow")]);
      yield* waitFor(() => released === 1 && settled !== undefined, "overflow release and update settlement");
      expect(settled).toBe("DeliveryLost");
      expect(ownerTerminals()).toHaveLength(1);
      expect(ownerTerminals()[0].message.subscription.token).toMatchObject({
        family: "subscriptions",
        client: String(client),
      });
      expect(JSON.stringify(ownerTerminals()[0].message.response.exit)).toContain("StreamOverflow");
      expect(fixture.held).toHaveLength(1);
      expect(countAcks()).toBe(acknowledged);
      yield* waitFor(() => fixture.admission.stats().appStreams === baseline, "stream admission released");

      let downloadSeen = false;
      binding.prefixes.on("Removed", () => {
        downloadSeen = true;
      });
      fixture.emit.download("unaffected-download");
      foreignPublish([row("Foreign client remains live")]);
      yield* waitFor(() => foreignTitle === "Foreign client remains live", "foreign Changes publication");
      yield* waitFor(() => downloadSeen, "independent Downloads publication");

      fixture.hold(() => false);
      fixture.held.splice(0).forEach(({ deliver }) => deliver());
      yield* fromPromise(() => pending);
      yield* fromPromise(() => store.set(loadSubscriptionsAtom));
      expect(requestsFor(fixture, "Subscriptions.Changes")).toHaveLength(2);
      expect(requestsFor(fixture, "Subscriptions.List")).toHaveLength(1);
      expect(store.get(subscriptionsAtom)[0]?.title).toBe("Initial");
      expect(updates).toBe(1);
      expect(released).toBe(1);
    })
  )
);

it.effect("full main document account must settle pending Changes cut without chunk Ack", () =>
  Effect.scoped(
    Effect.gen(function* () {
      let publish;
      let released = 0;
      const fixture = yield* makeSubscriptionTransport(
        (next) => {
          publish = next;
          return () => {
            released++;
          };
        },
        {
          update: () =>
            Effect.sync(() => {
              publish([row("held")]);
              return row("immediate");
            }),
        }
      );
      const store = createStore();
      const binding = yield* fromPromise(() => makeVisibleRendererBinding(fixture.document, store));
      yield* fromPromise(binding.loadSubscriptions);
      const [
        {
          client,
          message: { id: changes },
        },
      ] = requestsFor(fixture, "Subscriptions.Changes");
      fixture.hold(({ message }) => message._tag === "Chunk" && message.requestId === changes);
      let settled;
      const pending = store.set(updateSubscriptionAtom, { id: "feed", data: { enabled: false } }).then(
        () => {
          settled = "success";
        },
        (error) => {
          settled = error.reason ?? String(error);
        }
      );
      yield* waitFor(
        () => fixture.held.length === 1 && fixture.outputs.filter(({ message }) => message._tag === "Exit").length >= 2
      );
      const { admission, session } = fixture;
      const ledger = admission.ledger;
      const budget = ledger.document(session);
      const max = admission.bounds.windowBytes;
      // Use the largest possible reservation, holding the actual data pool full.
      let low = 0;
      let high = max;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        const probe = budget.reserve(mid);
        if (probe) {
          probe.release();
          low = mid;
        } else high = mid - 1;
      }
      const fill = budget.reserve(low);
      expect(fill).toBeDefined();
      expect(budget.reserve(1)).toBeUndefined();
      expect(admission.stats().appBytes).toBeGreaterThan(0);
      try {
        publish([row("rejected by fully booked data pool")]);
        yield* waitFor(() => released === 1 && settled !== undefined);
        expect(settled).toBe("DeliveryLost");
        expect(fixture.held).toHaveLength(1);
        expect(store.get(subscriptionsAtom)[0]?.title).toBe("Initial");
        const terminals = fixture.outputs.filter(
          (packet) =>
            packet.client === client &&
            packet.message._tag === "Terminal" &&
            packet.message.response.requestId === changes
        );
        expect(terminals).toHaveLength(1);
        expect(JSON.stringify(terminals[0].message.response.exit)).toContain("Capacity");
        yield* waitFor(() =>
          fixture.outputs.some((packet) => packet.client === client && packet.message._tag === "Defect")
        );
        fixture.held.splice(0).forEach(({ deliver }) => deliver());
        yield* fromPromise(() => pending);
        expect(store.get(subscriptionsAtom)[0]?.title).toBe("Initial");
      } finally {
        fill.release();
      }
    })
  )
);

it.effect("failed Changes installation retires its reservation even without a later poll", () =>
  Effect.scoped(
    Effect.gen(function* () {
      let attempts = 0;
      const fixture = yield* makeSubscriptionTransport(() => {
        attempts += 1;
        throw new Error("installer unavailable");
      });
      const binding = yield* fromPromise(() => makeVisibleRendererBinding(fixture.document, createStore()));
      const retained = () => {
        const { data, control, leases, windows, documents } = fixture.document.retentionStats();
        return { data, control, leases, windows, documents };
      };
      const before = retained();
      yield* fromPromise(binding.loadSubscriptions);
      yield* waitFor(() => retained().control === before.control, "transport control frame released");
      expect(retained()).toEqual(before);
      expect(attempts).toBe(1);
      expect(requestsFor(fixture, "Subscriptions.List")).toEqual([]);
      yield* fromPromise(() => Promise.resolve(fixture.document.close()));
      expect(retained()).toEqual({ data: 0, control: 0, leases: 0, windows: 0, documents: 0 });
      yield* waitFor(() => fixture.admission.stats().appStreams === 0);
    })
  )
);

it.effect("document teardown retires a Changes attempt still waiting for Registered", () =>
  Effect.scoped(
    Effect.gen(function* () {
      let released = 0;
      const fixture = yield* makeSubscriptionTransport(() => () => {
        released += 1;
      });
      const store = createStore();
      const binding = yield* fromPromise(() => makeVisibleRendererBinding(fixture.document, store));
      fixture.hold(({ message }) => message._tag === "Chunk");
      const pending = binding.loadSubscriptions().then(
        () => "success",
        (error) => error.reason
      );
      yield* waitFor(() => fixture.held.length === 1, "Changes Registered held before renderer delivery");
      expect(requestsFor(fixture, "Subscriptions.List")).toEqual([]);
      yield* fromPromise(() => Promise.resolve(fixture.document.close()));
      expect(yield* fromPromise(() => pending)).toBe("DocumentClosed");
      expect(fixture.document.retentionStats()).toMatchObject({ data: 0, control: 0, leases: 0 });
      yield* waitFor(() => released === 1 && fixture.admission.stats().appStreams === 0);
      fixture.held.splice(0).forEach(({ deliver }) => deliver());
      expect(store.get(subscriptionsAtom)).toEqual([]);
    })
  )
);

it.effect(
  "StrictMode layout setups and a same-document kernel remount each read the current snapshot",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        let title = "Before remount";
        const fixture = yield* makeSubscriptionTransport(() => () => {}, {
          list: Effect.sync(() => [row(title)]),
        });
        const store = createStore();
        const container = window.document.createElement("div");
        window.document.body.append(container);
        const root = createRoot(container);
        let kernelReady = true;
        let instance;
        const ipcRenderer = {
          send: () => {},
          invoke: (channel) => Promise.resolve(channel.includes("history") ? [] : {}),
          on: () => () => {},
          removeListener: () => {},
        };
        vi.stubGlobal("electron", { process: { platform: "linux" }, ipcRenderer });
        vi.stubGlobal("api", { on: () => () => {}, removeListener: () => {}, send: () => {} });
        vi.doMock("../../src/renderer/src/legacy/RendererBinding.entry.ts", async (load) => ({
          ...(await load()),
          getVisibleRendererDocument: () => fixture.document,
        }));
        vi.doMock("@renderer/components/ui/sidebar", () => ({ Sidebar: () => null }));
        vi.doMock("@renderer/components/ui/title-bar", () => ({ TitleBar: () => null }));
        vi.doMock("../../src/renderer/src/store/ytdlp-kernel.ts", () => ({
          useYtDlpKernelStatus: () => ({ status: { ready: kernelReady }, retry: () => {} }),
        }));
        vi.doMock("../../src/renderer/src/components/kernel/KernelPreparationScreen.tsx", () => ({
          KernelPreparationScreen: () => createElement("div", { "data-preparing": true }),
        }));
        vi.doMock("../../src/renderer/src/router.tsx", () => ({ desktopRouter: instance }));
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            root.unmount();
            container.remove();
            vi.doUnmock("../../src/renderer/src/legacy/RendererBinding.entry.ts");
            vi.doUnmock("@renderer/components/ui/sidebar");
            vi.doUnmock("@renderer/components/ui/title-bar");
            vi.doUnmock("../../src/renderer/src/store/ytdlp-kernel.ts");
            vi.doUnmock("../../src/renderer/src/components/kernel/KernelPreparationScreen.tsx");
            vi.doUnmock("../../src/renderer/src/router.tsx");
            vi.unstubAllGlobals();
          })
        );
        yield* fromPromise(() => import("../../src/renderer/src/i18n.ts"));
        const [{ AppLayout }, router] = yield* fromPromise(() =>
          Promise.all([import("../../src/renderer/src/app-layout.tsx"), import("@tanstack/react-router")])
        );
        const route = router.createRootRoute({ component: AppLayout });
        const index = router.createRoute({ getParentRoute: () => route, path: "/", component: () => null });
        instance = router.createRouter({
          context: { platform: "linux" },
          history: router.createMemoryHistory({ initialEntries: ["/"] }),
          routeTree: route.addChildren([index]),
        });
        const { default: App } = yield* fromPromise(() => import("../../src/renderer/src/App.tsx"));
        const render = (ready) => {
          kernelReady = ready;
          root.render(createElement(StrictMode, null, createElement(Provider, { store }, createElement(App))));
        };
        const lists = () => requestsFor(fixture, "Subscriptions.List").length;
        const view = () => store.get(subscriptionsAtom)[0]?.title;

        render(true);
        yield* waitFor(() => view() === "Before remount");
        expect(lists()).toBe(2);
        yield* fromPromise(() => store.set(loadSubscriptionsAtom));
        expect(lists()).toBe(3);

        render(false);
        yield* waitFor(() => container.querySelector("[data-preparing]") !== null, "kernel gate unmounted the layout");
        title = "After remount";
        expect(lists()).toBe(3);
        expect(view()).toBe("Before remount");
        render(true);
        yield* waitFor(() => view() === "After remount");
        expect(lists()).toBe(5);
        expect(requestsFor(fixture, "Subscriptions.Changes")).toHaveLength(1);
      })
    ),
  // Compiling and mounting the renderer twice can take over 5 s on a busy machine.
  { timeout: 20_000 }
);

it.effect("visible binding shares authenticated Downloads and Changes registrations with the queue RPC", () =>
  Effect.scoped(
    Effect.gen(function* () {
      let listeners = [];
      let lists = 0;
      const queue = [];
      let publishDownload = () => {};
      const unused = () => Effect.die("unexpected subscription operation");
      const fixture = yield* makeMergedTransport("visible", {
        listen: (publish) => {
          listeners.push(publish);
          return () => {
            listeners = listeners.filter((current) => current !== publish);
          };
        },
        service: {
          list: Effect.sync(() => {
            lists += 1;
            return [row("Initial")];
          }),
          queueItem: (id, itemId) =>
            Effect.sync(() => {
              queue.push([id, itemId]);
              publishDownload(id);
              for (const publish of listeners) publish([row("Published")]);
              return itemId === "item";
            }),
          resolve: unused,
          create: unused,
          createCompatibility: unused,
          update: unused,
          updateCompatibility: unused,
          remove: unused,
          refresh: unused,
          changes: Stream.never,
        },
      });
      const { document, graph } = fixture;
      publishDownload = fixture.emit.download;
      const store = createStore();
      const binding = yield* fromPromise(() => makeVisibleRendererBinding(document, store));
      expect(yield* fromPromise(() => makeVisibleRendererBinding(document, store))).toBe(binding);
      const requests = (tag) =>
        fixture.inputs.filter((frame) => frame.message._tag === "Request" && frame.message.tag === tag);

      fixture.hold((frame) => frame.message._tag === "Chunk");
      const layout = binding.loadSubscriptions();
      const page = store.set(loadSubscriptionsAtom);
      yield* waitFor(() => requests("Subscriptions.Changes").length === 1 && fixture.held.length > 0);
      expect(requests("Subscriptions.List")).toHaveLength(0);
      expect(lists).toBe(0);
      fixture.hold(() => false);
      for (const { deliver } of fixture.held.splice(0)) deliver();
      yield* fromPromise(() => Promise.all([layout, page]));
      expect(lists).toBe(2);
      expect(store.get(subscriptionsAtom)[0]?.title).toBe("Initial");

      const firstLease = binding.acquireVisibleBinding();
      firstLease.release();
      const lease = binding.acquireVisibleBinding();
      yield* fromPromise(() => lease.ready);
      const downloads = yield* graph.capabilities.downloadsRegistered;
      expect(requests("Downloads.Watch")).toHaveLength(1);
      expect(requests("Subscriptions.Changes")).toHaveLength(1);

      fixture.hold((frame) => frame.message._tag === "Chunk");
      let acknowledged = false;
      const pending = store.set(queueSubscriptionItemAtom, { id: "feed", itemId: "item" }).then((value) => {
        acknowledged = true;
        return { value, title: store.get(subscriptionsAtom)[0]?.title };
      });
      yield* waitFor(() => fixture.held.length === 2);
      expect(acknowledged).toBe(false);
      const request = requests("Subscriptions.QueueItem")[0];
      const subscriptions = request.message.payload.delivery.subscriptions;
      expect(request.message.payload.delivery.downloads).toEqual(downloads);
      expect(request.client).toBe(Number(downloads.client));
      expect(request.client).toBe(Number(subscriptions.client));
      expect(request.client).toBe(requests("Downloads.Watch")[0].client);
      expect(request.client).toBe(requests("Subscriptions.Changes")[0].client);
      const changesRequest = requests("Subscriptions.Changes")[0];
      const observation = fixture.held.find(({ packet }) => packet.message.requestId === changesRequest.message.id);
      const download = fixture.held.find(({ packet }) => packet.message.requestId !== changesRequest.message.id);
      expect(observation).toBeDefined();
      expect(download).toBeDefined();
      fixture.hold(() => false);
      fixture.held.splice(0);
      observation.deliver();
      yield* waitFor(() => store.get(subscriptionsAtom)[0]?.title === "Published");
      expect(acknowledged).toBe(false);
      download.deliver();
      expect(yield* fromPromise(() => pending)).toEqual({ value: true, title: "Published" });
      expect(yield* fromPromise(() => store.set(queueSubscriptionItemAtom, { id: "feed", itemId: "duplicate" }))).toBe(
        false
      );

      // Acquire an authentic subscription registration on another logical client in the same document.
      let foreignToken;
      yield* Effect.forkScoped(
        Effect.flatMap(graph.foundation.transport.makeClient(SubscriptionRpcs), (foreign) =>
          Stream.runForEach(foreign["Subscriptions.Changes"](), (event) =>
            Effect.sync(() => {
              if (event._tag === "Registered") foreignToken = event.token;
            })
          )
        )
      );
      yield* waitFor(() => foreignToken !== undefined);
      expect(foreignToken.document).toBe(subscriptions.document);
      expect(foreignToken.client).not.toBe(subscriptions.client);
      const call = (token) =>
        graph.capabilities.client["Subscriptions.QueueItem"]({
          id: "feed",
          itemId: "forbidden",
          delivery: { subscriptions: token, downloads },
        });
      expect(Exit.isFailure(yield* Effect.exit(call(foreignToken)))).toBe(true);
      expect(queue).toEqual([
        ["feed", "item"],
        ["feed", "duplicate"],
      ]);

      // Retire the actual Downloads registration and wait for main to release its listeners.
      lease.release();
      yield* waitFor(() => fixture.trace.some(([event, name]) => event === "release" && name === "download-queued"));
      expect(Exit.isFailure(yield* Effect.exit(call(subscriptions)))).toBe(true);
      expect(queue).toHaveLength(2);

      // Close the original logical input and try to use its authentic subscription token again.
      fixture.injectMain(
        JSON.stringify({ version: 1, session: fixture.session, client: request.client, message: { _tag: "Eof" } })
      );
      expect(
        Exit.isFailure(yield* Effect.exit(graph.capabilities.client["Subscriptions.List"]({ token: subscriptions })))
      ).toBe(true);
      expect(lists).toBe(2);
      expect(requests("Downloads.Watch")).toHaveLength(1);

      yield* fromPromise(() => Promise.resolve(document.close()));
      expect(store.get(subscriptionsAtom)).toEqual([]);
      yield* waitFor(() => listeners.length === 0);
      expect(listeners).toHaveLength(0);
    })
  )
);

it.effect("the page and DownloadDialog profile entry use the visible provider for directory and docs", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const unused = () => Effect.die("unexpected subscription operation");
      const fixture = yield* makeMergedTransport("visible", {
        listen: () => () => {},
        service: {
          list: Effect.succeed([]),
          resolve: (url) =>
            Effect.succeed({
              sourceUrl: url,
              feedUrl: url,
              platform: "tiktok",
              sourceKind: "feed",
              availableCategories: [],
            }),
          create: unused,
          createCompatibility: unused,
          update: unused,
          updateCompatibility: unused,
          remove: unused,
          refresh: unused,
          queueItem: unused,
          changes: Stream.never,
        },
      });
      const ipcRenderer = {
        send: () => {},
        invoke: (channel) => Promise.reject(new Error(channel)),
        on: () => () => {},
        removeListener: () => {},
      };
      const preload = { on: () => () => {}, removeListener: () => {}, send: () => {} };
      Reflect.defineProperty(window, "electron", { configurable: true, value: { ipcRenderer } });
      Reflect.defineProperty(window, "api", { configurable: true, value: preload });

      let openSocial;
      const openProfile = () => openSocial("https://www.tiktok.com/@owner");
      vi.doMock("@vidbee/ui/lib/use-add-url-interaction", async (load) => {
        const original = await load();
        return {
          useAddUrlInteraction: (options) => {
            openSocial = options.onParseSocial;
            return original.useAddUrlInteraction(options);
          },
        };
      });
      vi.doMock("@vidbee/ui/components/ui/social-profile-dialog", () => ({
        SocialProfileDialog: ({ onSubscribe, url }) =>
          createElement("button", { onClick: () => onSubscribe(url), type: "button" }, "Subscribe to mapped profile"),
      }));
      const container = window.document.createElement("div");
      window.document.body.append(container);
      const root = createRoot(container);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          root.unmount();
          container.remove();
          vi.doUnmock("@vidbee/ui/lib/use-add-url-interaction");
          vi.doUnmock("@vidbee/ui/components/ui/social-profile-dialog");
        })
      );

      yield* fromPromise(() => import("../../src/renderer/src/i18n.ts"));
      const [{ Subscriptions }, { DownloadDialog }, router] = yield* fromPromise(() =>
        Promise.all([
          import("../../src/renderer/src/pages/Subscriptions.tsx"),
          import("../../src/renderer/src/components/download/DownloadDialog.tsx"),
          import("@tanstack/react-router"),
        ])
      );
      const store = createStore();
      const visible = yield* fromPromise(() => makeVisibleRendererBinding(fixture.document, store));
      const capabilities = selectSubscriptionCapabilities({
        files: fixture.facade.fs,
        getHistoryById: fixture.facade.history.getHistoryById,
      });
      const render = (content) =>
        root.render(
          createElement(
            StrictMode,
            null,
            createElement(
              Provider,
              { store },
              createElement(SubscriptionCapabilitiesProvider, { capabilities }, content)
            )
          )
        );
      const button = (label) =>
        [...window.document.querySelectorAll("button")].find((element) => element.textContent.trim() === label);
      const press = (label) =>
        waitFor(() => button(label) !== undefined).pipe(Effect.andThen(Effect.sync(() => button(label).click())));
      const fields = () => [...window.document.querySelectorAll('[role="dialog"] input')];
      const host = (name) => fixture.trace.filter(([kind, method]) => kind === "host" && method === name);
      const docs = () => fixture.trace.filter(([kind, method]) => kind === "legacy" && method === "openExternal");
      const verifyForm = Effect.fnUntraced(function* (path, previousPicks, previousLinks) {
        fixture.setDirectory(path);
        yield* press("Browse");
        yield* waitFor(() => fields().some(({ value }) => value === path));
        for (const outcome of [null, new Error("picker unavailable")]) {
          const count = host("selectDirectory").length;
          fixture.setDirectory(outcome);
          yield* press("Browse");
          yield* waitFor(() => host("selectDirectory").length === count + 1);
          expect(fields().some(({ value }) => value === path)).toBe(true);
        }
        expect(host("selectDirectory")).toHaveLength(previousPicks + 3);
        const url = fields().find(({ placeholder }) => placeholder === "https://www.instagram.com/username");
        expect(url).toBeDefined();
        if (url.value !== "") {
          Reflect.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(url, "");
          url.dispatchEvent(new window.Event("input", { bubbles: true }));
        }
        const docsButton = () => window.document.querySelector('button[title="Open RSSHub Documentation"]');
        yield* waitFor(() => docsButton() !== null);
        docsButton().click();
        yield* waitFor(() => docs().length === previousLinks + 1);
        expect(docs()[previousLinks][2]).toContain("https://vidbee.org/docs/rss/");
        yield* press("Cancel");
        yield* waitFor(() => fields().length === 0);
      });

      render(createElement(Subscriptions));
      yield* press("Add subscription");
      yield* verifyForm("/fixture/subscriptions", 0, 0);
      const visibleLease = visible.acquireVisibleBinding();
      yield* fromPromise(() => visibleLease.ready);
      const route = router.createRootRoute({ component: DownloadDialog });
      const index = router.createRoute({ getParentRoute: () => route, path: "/", component: () => null });
      const instance = router.createRouter({
        history: router.createMemoryHistory({ initialEntries: ["/"] }),
        routeTree: route.addChildren([index]),
      });
      render(createElement(router.RouterProvider, { router: instance }));
      yield* waitFor(() => typeof openSocial === "function");
      openProfile();
      yield* press("Subscribe to mapped profile");
      yield* verifyForm("/fixture/downloads", 3, 1);
      const requests = fixture.inputs.filter(({ message }) => message._tag === "Request");
      expect(requests.filter(({ message }) => message.tag === "Subscriptions.Changes")).toHaveLength(1);
      expect(requests.filter(({ message }) => message.tag === "Subscriptions.List")).toHaveLength(2);
      expect(requests.filter(({ message }) => message.tag === "Files.SelectDirectory")).toHaveLength(6);
    })
  )
);
