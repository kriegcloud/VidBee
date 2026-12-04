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
} from "../../src/renderer/src/runtime/SubscriptionProjection.atoms.ts";
import { SubscriptionRpcs } from "../../src/shared/subscriptions/Subscription.rpc.ts";
import { fromPromise, task } from "../LegacyRejectionTest.driver.ts";
import { makeMergedTransport } from "../RendererI4MergedTransportTest.entry.ts";

const waitFor = (ready) =>
  Effect.retry(task.pipe(Effect.andThen(Effect.suspend(() => (ready() ? Effect.void : Effect.fail("not ready"))))), {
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
      expect(binding.loadSubscriptions()).toBe(layout);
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
      expect(requests.filter(({ message }) => message.tag === "Subscriptions.List")).toHaveLength(1);
      expect(requests.filter(({ message }) => message.tag === "Files.SelectDirectory")).toHaveLength(6);
    })
  )
);
