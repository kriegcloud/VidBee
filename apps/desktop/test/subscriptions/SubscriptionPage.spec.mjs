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
    await act(async () => state.writeView([{ ...rows[0], lastCheckedAt: 1 }, rows[1]]));
    finish();
    await settle();
    expect(toast.success).toHaveBeenCalledWith("Checked Alpha Channel", { id: "check" });

    await check();
    await act(async () =>
      state.writeView([{ ...rows[0], lastCheckedAt: 2, status: "failed", lastError: "HTTP 404" }, rows[1]])
    );
    finish();
    await settle();
    expect(toast.success).toHaveBeenCalledOnce();
    expect(toast.error).toHaveBeenCalledWith("Alpha Channel could not be checked.", {
      description: "HTTP 404",
      id: "check",
    });
  });
});

it.live("claims no result for a check that goes on after the request", () => {
  const old = { status: "failed", lastError: "OLD" };
  const profile = row("p", "Harbour", { ...old, sourceKind: "profile" });
  let state;
  const refresh = (id) =>
    Effect.promise(async () => {
      if (id === "a") await act(async () => state.writeView([profile, { ...rows[0], ...old, status: "checking" }]));
    });
  return mounted({ rows: [profile, rows[0]], session: { refresh } }, async (page) => {
    state = page.state;
    await openMenu(channel("Harbour"));
    await click(menuItem(text.actions.refresh));
    expect(toast.info.mock.calls).toEqual([["Checking Harbour…"]]);
    expect(toast.loading).not.toHaveBeenCalled();

    await openMenu(channel("Alpha Channel"));
    await click(menuItem(text.actions.refresh));
    expect(toast.info).toHaveBeenLastCalledWith("Checking Alpha Channel…", { id: "check" });
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
});

it.live("does not report an old result again when a second request starts no check", () => {
  const old = row("a", "Alpha Channel", { status: "failed", lastError: "OLD", lastCheckedAt: 1 });
  return mounted({ rows: [old], session: { refresh: () => Effect.void } }, async () => {
    await openMenu(channel("Alpha Channel"));
    await click(menuItem(text.actions.refresh));
    expect(toast.info.mock.calls).toEqual([["Alpha Channel was already checked a moment ago", { id: "check" }]]);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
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

it.live("names every field in the edit dialog", () =>
  mounted({ rows }, async () => {
    await openMenu(channel("Alpha Channel"));
    await click(menuItem(text.actions.edit));
    await settle(300);
    const dialog = document.querySelector('[role="dialog"]');
    const labelled = (label) => [...dialog.querySelectorAll("label")].find((node) => node.textContent === label);
    await click(document.getElementById(labelled(en.advancedOptions.title).htmlFor));
    const fields = [...dialog.querySelectorAll('input:not([aria-hidden="true"]), [role="combobox"], [role="switch"]')];
    const named = (node) =>
      Boolean(
        node.ariaLabel ||
          document.getElementById(node.getAttribute("aria-labelledby"))?.textContent ||
          dialog.querySelector(`label[for="${node.id}"]`)
      );
    expect(fields.length).toBeGreaterThan(5);
    expect(fields.filter((node) => !named(node)).map((node) => node.outerHTML)).toEqual([]);
  })
);

it.live("asks before it removes a subscription", () => {
  let answer = () => undefined;
  const remove = vi.fn(() => Effect.promise(() => new Promise((resolve) => (answer = resolve))));
  return mounted({ rows, session: { remove } }, async ({ state }) => {
    const alpha = channel("Alpha Channel");
    const ask = async () => {
      await openMenu(alpha);
      await click(menuItem(text.actions.remove));
      await settle(300);
    };
    const dialog = () => document.querySelector('[role="dialog"]');
    await ask();
    expect(dialog().textContent).toContain("Remove “Alpha Channel”?");
    expect(dialog().textContent).toContain(text.removeDescription);
    expect(document.activeElement).toBe(button(en.download.cancel));
    await click(button(en.download.cancel));
    await settle(300);
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(alpha);

    await ask();
    await act(async () =>
      document.activeElement.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" })
      )
    );
    await settle(300);
    expect(dialog()).toBeNull();
    expect(remove).not.toHaveBeenCalled();

    await ask();
    await act(async () => {
      button(text.removeConfirm).click();
      button(text.removeConfirm).click();
    });
    expect(remove).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledWith("a");
    expect(button(text.removeConfirm).disabled).toBe(true);
    expect(button(en.download.cancel).matches(':disabled, [aria-disabled="true"]')).toBe(true);
    await act(async () => state.writeView([rows[1]]));
    answer(true);
    await settle(300);
    expect(dialog()).toBeNull();
    expect(toast.success).toHaveBeenCalledWith(text.notifications.removed);
    expect(document.activeElement).toBe(channel("Beta Channel"));
  });
});

it.live("keeps the question open with the error when removing fails", () => {
  const remove = vi.fn(() => Effect.fail(new Error("locked")));
  return mounted({ rows: [rows[0]], session: { remove } }, async ({ state }) => {
    await openMenu(channel("Alpha Channel"));
    await click(menuItem(text.actions.remove));
    await settle(300);
    await click(button(text.removeConfirm));
    const alert = () => document.querySelector('[role="dialog"] [role="alert"]');
    expect(alert().textContent).toBe(text.notifications.removeError);
    expect(document.activeElement).toBe(button(text.removeConfirm));
    remove.mockImplementation(() => Effect.sync(() => state.writeView([])));
    await click(button(text.removeConfirm));
    await settle(300);
    expect(remove).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(button(text.add.title));
  });
});

const control = (name, id = "new") =>
  [...document.querySelectorAll("article")]
    .find((card) => card.textContent.includes(`Video ${id}`))
    ?.querySelector(`[data-card-control="${name}"]`);
const menuLabels = () => [...document.querySelectorAll('[role="menuitem"]')].map((node) => node.textContent.trim());
const key = async (node, name) => {
  await act(async () =>
    node.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: name }))
  );
  await settle(300);
};
const feed = (...items) => [row("a", "Alpha Channel", { items })];

it.live("offers the same actions in the right-click menu and behind the button", () =>
  mounted({ rows: feed(item("new")) }, async ({ calls }) => {
    const { actions } = text.items;
    const all = [actions.queue, actions.open, actions.copyUrl];
    await openMenu(document.querySelector("article"));
    expect(menuLabels()).toEqual(all);
    await key(document.activeElement, "Escape");
    expect(menuLabels()).toEqual([]);

    const more = control("more");
    expect(more.getAttribute("aria-label")).toBe("More actions: Video new");
    more.focus();
    await key(more, "Enter");
    expect(menuLabels()).toEqual(all);
    await key(document.activeElement, "Escape");
    expect(menuLabels()).toEqual([]);
    expect(document.activeElement).toBe(more);

    await key(more, "Enter");
    await click(menuItem(actions.queue));
    expect(calls.queueItem).toHaveBeenCalledExactlyOnceWith({ id: "a", itemId: "new" });
  })
);

it.live("opens the original page in the browser from the title", () => {
  const openExternal = vi.fn(async () => true);
  return mounted({ rows: feed(item("new")), capabilities: { openExternal } }, async () => {
    const card = document.querySelector("article");
    expect([...card.querySelectorAll("a, button")].map((node) => node.dataset.cardControl)).toEqual([
      "title",
      "download",
      "more",
    ]);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    await act(async () => control("title").dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(openExternal).toHaveBeenCalledExactlyOnceWith("https://fixture.invalid/watch/new");
  });
});

it.live("queues a video once and keeps the focus on its button", () => {
  let answer = () => undefined;
  const queueItem = vi.fn(() => Effect.promise(() => new Promise((resolve) => (answer = resolve))));
  return mounted({ rows: feed(item("new")), session: { queueItem } }, async ({ state }) => {
    const download = control("download");
    download.focus();
    await act(async () => {
      download.click();
      download.click();
    });
    await click(download);
    expect(queueItem).toHaveBeenCalledOnce();
    await act(async () => state.writeView(feed(item("new", { addedToQueue: true, downloadId: "unlisted" }))));
    answer(true);
    await settle();
    expect(document.activeElement).toBe(control("download"));
  });
});

it.live("names the state on the Download button", () => {
  const queued = (id) => item(id, { addedToQueue: true, downloadId: id });
  const statuses = { running: "downloading", done: "completed", bad: "error" };
  const rowsWithStates = feed(item("new"), ...["running", "done", "bad", "gone"].map(queued));
  return mounted(
    {
      rows: rowsWithStates,
      capabilities: { historyStatus: async (id) => statuses[id] ?? null },
    },
    async ({ calls }) => {
      const { actions, status } = text.items;
      const states = {
        new: actions.download,
        gone: actions.download,
        running: status.downloading,
        done: actions.inLibrary,
        bad: status.error,
      };
      for (const [id, label] of Object.entries(states)) {
        const node = control("download", id);
        expect(node.textContent).toBe(label);
        expect(node.getAttribute("aria-label")).toBe(`${label}: Video ${id}`);
        expect(node.getAttribute("aria-disabled")).toBe(String(label !== actions.download));
        await click(node);
      }
      expect(calls.queueItem.mock.calls.map(([input]) => input.itemId)).toEqual(["new", "gone"]);
    }
  );
});

it.live("gives the focus back when the grid drops a card and mounts it again", () =>
  mounted({ rows: feed(item("new"), item("old")) }, async ({ host, state }) => {
    const viewport = host.querySelector("article").closest('[data-slot="scroll-area-viewport"]');
    control("download").focus();
    await act(async () => state.writeView(feed(item("old"))));
    expect(document.activeElement).toBe(viewport);
    await act(async () => state.writeView(feed(item("new"), item("old"))));
    expect(document.activeElement).toBe(control("download"));
  })
);
