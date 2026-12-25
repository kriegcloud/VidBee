// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { createInstance } from "i18next";
import { createStore, Provider } from "jotai";
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { toast } from "sonner";
import { vi } from "vitest";
import en from "../../../../packages/i18n/src/locales/en.json" with { type: "json" };
import { SubscriptionCapabilitiesProvider } from "../../src/renderer/src/composition/SubscriptionCapabilitiesProvider.js";
import { Subscriptions } from "../../src/renderer/src/pages/Subscriptions.js";
import { makeSubscriptionAtoms, subscriptionState } from "../../src/renderer/src/runtime/Subscription.atoms.js";
import { bindSubscriptionProjection } from "../../src/renderer/src/runtime/SubscriptionProjection.atoms.js";
import { addDownloadAtom } from "../../src/renderer/src/store/downloads.js";
import { fromPromise } from "../LegacyRejectionTest.driver.js";

vi.hoisted(() => {
  Object.assign(window, {
    electron: {
      ipcRenderer: { invoke: async () => undefined, on: () => ({}), removeListener() {} },
    },
    api: { on: () => () => undefined, removeListener() {}, send() {} },
  });
});
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), info: vi.fn(), loading: vi.fn(() => "check"), success: vi.fn() },
}));
// The real grid is virtual and mounts no cards without a layout.
vi.mock("../../../../packages/ui/src/components/ui/subscription-virtual-grid.js", async (load) => ({
  ...(await load()),
  SubscriptionVirtualGrid: ({ entries, onVisibleRangeChange, renderEntry }) => {
    useEffect(() => {
      onVisibleRangeChange({ startIndex: 0, endIndex: entries.length });
    }, [entries, onVisibleRangeChange]);
    return entries.map(renderEntry);
  },
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
Reflect.deleteProperty(Element.prototype, "animate");

const text = en.subscriptions;
const row = (id, title, extra) => ({
  id,
  title,
  sourceUrl: `https://fixture.invalid/${id}`,
  feedUrl: `https://fixture.invalid/${id}/rss`,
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
  ...extra,
});
const item = (id, extra) => ({
  id,
  title: `Video ${id}`,
  url: `https://fixture.invalid/watch/${id}`,
  publishedAt: 1,
  addedToQueue: false,
  ...extra,
});
const settle = (ms = 30) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const buttons = () => [...document.querySelectorAll("button")];
const button = (label) => buttons().find((node) => node.textContent.trim() === label);
const channel = (title) => buttons().find((node) => node.textContent.includes(title));
const menuItem = (label) =>
  [...document.querySelectorAll('[role="menuitem"]')].find((node) => node.textContent.trim() === label);
const click = async (node) => {
  await act(async () => node.click());
  await settle();
};
const openMenu = async (node) => {
  node.focus();
  await act(async () =>
    node.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }))
  );
  await settle();
};

const mounted = ({ rows = [], session = {}, capabilities = {}, downloads = [] }, check) =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement("div");
      document.body.append(host);
      const root = createRoot(host);
      const store = createStore();
      const registry = AtomRegistry.make();
      const atoms = makeSubscriptionAtoms();
      const state = subscriptionState({ registry, atoms });
      const calls = {
        load: vi.fn(() => Effect.succeed(true)),
        queueItem: vi.fn(() => Effect.succeed(true)),
        refresh: vi.fn(() => Effect.void),
        remove: vi.fn(() => Effect.succeed(true)),
        update: vi.fn(() => Effect.void),
        ...session,
      };
      const unbind = bindSubscriptionProjection({
        atoms,
        invoke: Effect.runPromise,
        registry,
        session: calls,
        state,
        store,
      });
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          act(() => root.unmount());
          unbind();
          host.remove();
          vi.clearAllMocks();
        })
      );
      yield* fromPromise(async () => {
        state.writeView(rows);
        for (const download of downloads) {
          store.set(addDownloadAtom, download);
        }
        const i18n = createInstance();
        await i18n.init({ lng: "en", resources: { en: { translation: en } } });
        await act(async () =>
          root.render(
            createElement(
              Provider,
              { store },
              createElement(
                I18nextProvider,
                { i18n },
                createElement(
                  SubscriptionCapabilitiesProvider,
                  {
                    capabilities: {
                      clipboard: () => undefined,
                      historyStatus: async () => null,
                      openExternal: async () => true,
                      selectDirectory: async () => null,
                      ...capabilities,
                    },
                  },
                  createElement(Subscriptions)
                )
              )
            )
          )
        );
        await settle();
        await check({ calls, host, state });
      });
    })
  );

const rows = [row("a", "Alpha Channel"), row("b", "Beta Channel")];

it.live("reports the stored result of a check, not its start", () => {
  let finish = () => undefined;
  const refresh = vi.fn(() => Effect.promise(() => new Promise((resolve) => (finish = resolve))));
  return mounted({ rows, session: { refresh } }, async ({ state }) => {
    const check = async () => {
      await openMenu(channel("Alpha Channel"));
      await click(menuItem(text.actions.refresh));
    };
    await check();
    expect(toast.loading).toHaveBeenCalledOnce();
    expect(toast.success).not.toHaveBeenCalled();
    finish();
    await settle();
    expect(toast.success).toHaveBeenCalledWith("Alpha Channel is checked", { id: "check" });

    await check();
    await act(async () => state.writeView([{ ...rows[0], status: "failed", lastError: "HTTP 404" }, rows[1]]));
    finish();
    await settle();
    expect(toast.success).toHaveBeenCalledOnce();
    expect(toast.error).toHaveBeenCalledWith("Alpha Channel could not be checked.", {
      description: "HTTP 404",
      id: "check",
    });
  });
});

it.live("reports a check that was refused", () =>
  mounted({ rows, session: { refresh: () => Effect.fail(new Error("gone")) } }, async () => {
    await openMenu(channel("Alpha Channel"));
    await click(menuItem(text.actions.refresh));
    expect(toast.error).toHaveBeenCalledOnce();
    expect(toast.success).not.toHaveBeenCalled();
  })
);

it.live("says that subscriptions load, that loading failed, or that there are none", () => {
  let answer = () => undefined;
  const load = () => Effect.promise(() => new Promise((resolve) => (answer = resolve)));
  return mounted({ session: { load } }, async ({ host }) => {
    expect(host.textContent).toContain(text.loading);
    expect(host.textContent).not.toContain(text.empty);
    answer(false);
    await settle();
    expect(host.querySelector('[role="alert"]').textContent).toContain(text.loadFailed);
    expect(host.textContent).not.toContain(text.empty);
    await click(button(text.actions.retry));
    answer(true);
    await settle();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain(text.empty);
  });
});

it.live("shows the real download status on a feed card", () => {
  const queued = (id) => item(id, { addedToQueue: true, downloadId: id });
  const statuses = { running: "downloading", done: "completed", bad: "error" };
  return mounted(
    {
      rows: [
        row("a", "Alpha Channel", {
          items: [item("new"), ...["running", "done", "bad", "gone"].map(queued)],
        }),
      ],
      capabilities: {
        historyStatus: async (id) => statuses[id] ?? null,
      },
    },
    async ({ host }) => {
      const badge = (id) =>
        [...host.querySelectorAll("article")]
          .find((card) => card.textContent.includes(`Video ${id}`))
          .querySelector('[data-slot="badge"],[data-slot="tooltip-trigger"]');
      const { status } = text.items;
      expect(badge("new").textContent).toBe(status.notQueued);
      expect(badge("bad").className).toContain("bg-red-700");
      expect(badge("bad").textContent).toBe(status.error);
      expect(badge("running").textContent).toBe(status.downloading);
      expect(badge("done").textContent).toBe(status.completed);
      expect(badge("gone").textContent).toBe(status.notQueued);
    }
  );
});

it.live("counts a video as queued until its download is known", () =>
  mounted(
    {
      rows: [
        row("a", "Alpha Channel", {
          items: [item("late", { addedToQueue: true, downloadId: "late" })],
        }),
      ],
      capabilities: { historyStatus: () => new Promise(() => undefined) },
    },
    async ({ host }) => {
      expect(host.querySelector("article").textContent).toContain(text.items.status.queued);
    }
  )
);

it.live("moves the focus into the edit dialog and back to the channel", () =>
  mounted({ rows }, async () => {
    const alpha = channel("Alpha Channel");
    expect(alpha.textContent).toContain(text.status.idle);
    await openMenu(alpha);
    await click(menuItem(text.actions.edit));
    await settle(300);
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog.contains(document.activeElement)).toBe(true);
    await click(button("Close"));
    await settle(300);
    expect(document.activeElement).toBe(alpha);
  })
);
