// @vitest-environment happy-dom
import { strictEqual } from "node:assert";
import { it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as O from "effect/Option";
import * as Str from "effect/String";
import { vi } from "vitest";
import { SubscriptionOperationError } from "../../src/shared/subscriptions/Subscription.errors.js";
import { fromPromise } from "./SubscriptionRenderer.driver.js";
import { runEffect } from "./SubscriptionRenderer.entry.js";
import type * as React from "react";

const pageSpecifier = "@renderer/pages/Subscriptions.tsx";
const storeSpecifier = "@renderer/store/subscriptions";
const dialogSpecifier = "@renderer/components/download/DownloadDialog.tsx";
const hookSpecifier = "@renderer/components/subscription/useProfileSubscribe.tsx";
const projectionSpecifier = "@renderer/runtime/SubscriptionProjection.atoms";
const capabilitySpecifier = "@renderer/composition/SubscriptionCapabilitiesProvider";
const sessionSpecifier = "../../src/renderer/src/runtime/Subscription.atoms.ts";
const deliverySpecifier = "../../src/renderer/src/transport/DocumentDelivery.service.ts";
const recoverySpecifier = "../../src/renderer/src/runtime/StreamRecovery.atoms.ts";

const row = {
  id: "a",
  title: "Alpha Channel",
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
};

const rowTitle = (value: unknown): string | undefined => {
  if (A.isArray(value) === false) return undefined;
  const first: unknown = value[0];
  if (typeof first !== "object" || first === null || !("title" in first)) return undefined;
  return typeof first.title === "string" ? first.title : undefined;
};

interface Counts {
  create: number;
  list: number;
  refresh: number;
  remove: number;
  resolve: number;
  update: number;
}

const installWindow = () => {
  const bridge = {
    connect: () => Promise.resolve({ session: "proof", generation: 1, version: 1 }),
    disconnect: () => undefined,
    send: () => undefined,
    subscribe: () => () => undefined,
  };
  const ipcRenderer = {
    send: () => undefined,
    invoke: () => Promise.reject(new Error("ipc")),
    on: () => () => undefined,
    removeListener: () => undefined,
  };
  const api = {
    on: () => () => undefined,
    removeListener: () => undefined,
    send: () => undefined,
    getPathForFile: () => null,
  };
  Reflect.defineProperty(window, "electron", { configurable: true, value: { ipcRenderer } });
  Reflect.defineProperty(window, "api", { configurable: true, value: api });
  Reflect.defineProperty(window, "vidbeeRpc", { configurable: true, value: bridge });
};

const installLegacyIpc = () => {
  const counts: Counts = { list: 0, create: 0, update: 0, remove: 0, refresh: 0, resolve: 0 };
  const ipcRenderer = {
    send: () => undefined,
    invoke: (channel: string) => {
      if (channel === "subscriptions.list") {
        counts.list += 1;
        return Promise.reject(new Error("list"));
      }
      if (channel === "subscriptions.resolve") {
        counts.resolve += 1;
        return Promise.resolve({
          sourceUrl: "https://fixture.invalid/feed",
          feedUrl: "https://fixture.invalid/feed",
          platform: "custom",
          sourceKind: "feed",
          availableCategories: [],
        });
      }
      if (channel === "subscriptions.create") counts.create += 1;
      else if (channel === "subscriptions.update") counts.update += 1;
      else if (channel === "subscriptions.remove") counts.remove += 1;
      else if (channel === "subscriptions.refresh") counts.refresh += 1;
      if (Str.startsWith("subscriptions.")(channel)) return Promise.resolve(undefined);
      return Promise.reject(new Error(channel));
    },
    on: () => () => undefined,
    removeListener: () => undefined,
  };
  const api = {
    on: () => () => undefined,
    removeListener: () => undefined,
    send: () => undefined,
    getPathForFile: () => null,
  };
  Reflect.defineProperty(window, "electron", { configurable: true, value: { ipcRenderer } });
  Reflect.defineProperty(window, "api", { configurable: true, value: api });
  Reflect.defineProperty(window, "vidbeeRpc", {
    configurable: true,
    value: {
      connect: () => Promise.resolve({ session: "proof", generation: 1, version: 1 }),
      disconnect: () => undefined,
      send: () => undefined,
      subscribe: () => () => undefined,
    },
  });
  return counts;
};

const loadReact = () =>
  Promise.all([import("react"), import("react-dom/client"), import(capabilitySpecifier)]).then(
    ([react, dom, capabilities]) => ({
      createElement: react.createElement,
      createRoot: dom.createRoot,
      isValidElement: react.isValidElement,
      Provider: capabilities.SubscriptionCapabilitiesProvider,
    })
  );

const readOwn = (moduleValue: unknown, key: string): unknown => {
  if (typeof moduleValue !== "object" || moduleValue === null) return undefined;
  return Reflect.get(moduleValue, key);
};

const asNode = (react: { readonly isValidElement: typeof React.isValidElement }, node: unknown): React.ReactNode => {
  if (
    node === null ||
    node === undefined ||
    typeof node === "string" ||
    typeof node === "number" ||
    typeof node === "boolean"
  ) {
    return node;
  }
  if (react.isValidElement(node)) return node;
  return null;
};

const isComponent = (value: unknown): value is React.ComponentType<object> => typeof value === "function";

const readComponent = (moduleValue: unknown, name: string): React.ComponentType<object> | undefined => {
  const candidate = readOwn(moduleValue, name);
  if (isComponent(candidate) === false) return undefined;
  return candidate;
};

const writeRows = (moduleValue: unknown) => {
  const atom = readOwn(moduleValue, "setSubscriptionsAtom");
  if (atom === undefined) throw new Error("subscription store is missing its atoms");
  return import("jotai").then((jotai) => {
    const set = readOwn(jotai.getDefaultStore(), "set");
    if (typeof set !== "function") throw new Error("jotai store has no set");
    set.call(jotai.getDefaultStore(), atom, [row]);
  });
};

const pause = Effect.sleep("25 millis");

const waitUntil = (ready: () => boolean, label: () => string) =>
  Effect.gen(function* () {
    for (let attempt = 0; attempt < 160; attempt++) {
      if (ready()) return;
      yield* pause;
    }
    return yield* Effect.die(new Error(`timed out waiting for ${label()}`));
  }).pipe((effect) => runEffect(effect));

const waitFor = (text: string) =>
  waitUntil(
    () => Str.includes(text)(document.body.textContent ?? ""),
    () => document.body.textContent ?? ""
  );

const mount = (
  dom: {
    readonly createElement: typeof React.createElement;
    readonly Provider: React.ComponentType<{
      readonly capabilities: {
        readonly selectDirectory: () => Promise<string | null>;
        readonly openExternal: (url: string) => Promise<boolean>;
        readonly historyStatus: () => Promise<null>;
        readonly clipboard: () => undefined;
      };
      readonly children?: React.ReactNode;
    }>;
    readonly createRoot: (container: Element) => {
      readonly render: (node: React.ReactNode) => void;
      readonly unmount: () => void;
    };
  },
  render: () => React.ReactNode,
  selected: {
    readonly selectDirectory: () => Promise<string | null>;
    readonly openExternal: (url: string) => Promise<boolean>;
  } = { selectDirectory: () => Promise.resolve(null), openExternal: () => Promise.resolve(false) }
) => {
  const node = document.createElement("div");
  document.body.append(node);
  const root = dom.createRoot(node);
  root.render(
    dom.createElement(
      dom.Provider,
      { capabilities: { ...selected, historyStatus: () => Promise.resolve(null), clipboard: () => undefined } },
      render()
    )
  );
  return {
    html: () => node.innerHTML,
    node,
    root,
  };
};

const clickText = (text: string) => {
  const elements = document.body.querySelectorAll("button, [role='menuitem']");
  for (const element of elements) {
    if (Str.trim(element.textContent ?? "") === text) {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      return true;
    }
  }
  return false;
};

const openMenu = () => {
  const trigger = A.findFirst([...document.body.querySelectorAll("button")], (element) =>
    Str.includes("Alpha Channel")(element.textContent ?? "")
  );
  if (O.isNone(trigger)) return false;
  trigger.value.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
  return true;
};

const drivePage = (seen: () => { readonly create: number; readonly resolve: number }) => {
  const choose = (text: string) => {
    if (openMenu() === false) throw new Error("subscription menu trigger is missing");
    return waitFor(text).then(() => {
      if (clickText(text) === false) throw new Error(`${text} action is missing`);
    });
  };
  return choose("Refresh")
    .then(() => choose("Disable"))
    .then(() => choose("Remove"))
    .then(() => waitFor("Remove subscription"))
    .then(() => {
      if (clickText("Remove subscription") === false) throw new Error("remove confirmation is missing");
      return waitUntil(
        () => document.body.querySelector("[role='dialog']") === null,
        () => document.body.textContent ?? ""
      );
    })
    .then(() => {
      if (clickText("Add subscription") === false) throw new Error("add action is missing");
      return waitFor("Feed URL");
    })
    .then(() => {
      const input = document.body.querySelector("input");
      if (input === null) throw new Error("feed url input is missing");
      const descriptor = Reflect.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
      descriptor?.set?.call(input, "https://fixture.invalid/feed");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return waitUntil(
        () => seen().resolve === 1,
        () => `resolve ${seen().resolve} ${document.body.textContent ?? ""}`
      );
    })
    .then(() => {
      if (clickText("Add") === false) throw new Error(`save action is missing: ${document.body.textContent ?? ""}`);
      return waitUntil(
        () => seen().create === 1,
        () => `create ${seen().create} resolve ${seen().resolve}`
      ).then(() => runEffect(Effect.sleep("700 millis")));
    });
};

const normalize = (html: string) =>
  Str.replace(
    /:r[0-9a-z]+:/g,
    "rid"
  )(
    Str.replace(
      /«r[^»]*»/g,
      "rid"
    )(
      Str.replace(
        /radix-[A-Za-z0-9_-]*/g,
        "radix"
      )(
        Str.replace(
          /aria-describedby="[^"]*"/g,
          'aria-describedby="x"'
        )(
          Str.replace(
            /aria-labelledby="[^"]*"/g,
            'aria-labelledby="x"'
          )(
            Str.replace(
              /aria-controls="[^"]*"/g,
              'aria-controls="x"'
            )(Str.replace(/for="[^"]*"/g, 'for="x"')(Str.replace(/id="[^"]*"/g, 'id="x"')(html)))
          )
        )
      )
    )
  );

const renderLegacy = () => {
  const counts = installLegacyIpc();
  vi.doMock(projectionSpecifier, (load) =>
    Promise.all([
      load<typeof import("../../src/renderer/src/runtime/SubscriptionProjection.atoms.js")>(),
      import(storeSpecifier),
    ]).then(([projection, legacy]) => ({ ...projection, ...legacy }))
  );
  return loadReact().then((react) =>
    import(storeSpecifier).then((store) =>
      writeRows(store).then(() =>
        import(pageSpecifier).then((page) => {
          const Page = readComponent(page, "Subscriptions");
          if (Page === undefined) throw new Error("Subscriptions page export is missing");
          const view = mount(react, () => react.createElement(Page, {}));
          return waitFor("Alpha Channel")
            .then(() => waitFor("Add subscription"))
            .then(() => {
              const html = view.html();
              return drivePage(() => counts).then(() => {
                view.root.unmount();
                view.node.remove();
                return { counts: { ...counts }, html };
              });
            });
        })
      )
    )
  );
};

const renderStrict = () => {
  vi.resetModules();
  vi.doUnmock(projectionSpecifier);
  installWindow();
  const counts: Counts = { list: 0, create: 0, update: 0, remove: 0, refresh: 0, resolve: 0 };
  let failCreate = false;
  let rejectCreate: (() => Promise<boolean>) | undefined;
  return loadReact().then((react) =>
    import("effect/Effect").then((EffectNs) =>
      import("effect/Stream").then((StreamNs) =>
        import(sessionSpecifier).then((runtime) =>
          import(deliverySpecifier).then((deliveryModule) =>
            import(recoverySpecifier).then((recoveryModule) =>
              import("effect/reactivity/AtomRegistry").then((AtomRegistry) =>
                import(projectionSpecifier).then((projection) => {
                  const token = {
                    document: "document",
                    client: "renderer",
                    generation: 1,
                    family: "subscriptions",
                    serial: 1,
                  };
                  const done = <A,>(value: A) => ({ exit: { _tag: "Success" as const, value }, cuts: [] });
                  const client = {
                    changes: StreamNs.concat(
                      StreamNs.succeed({ _tag: "Registered" as const, token, epoch: "epoch-1" }),
                      StreamNs.never
                    ),
                    list: () => {
                      counts.list += 1;
                      return EffectNs.succeed({
                        exit: {
                          _tag: "Failure" as const,
                          error: {
                            _tag: "SubscriptionOperationError" as const,
                            operation: "list",
                            legacyMessage: "unavailable",
                          },
                        },
                        cuts: [],
                      });
                    },
                    resolve: (url: string) => {
                      counts.resolve += 1;
                      return EffectNs.succeed(
                        done({
                          sourceUrl: url,
                          feedUrl: url,
                          platform: "custom",
                          sourceKind: "feed" as const,
                          availableCategories: [],
                        })
                      );
                    },
                    create: () => {
                      counts.create += 1;
                      if (failCreate) {
                        return EffectNs.succeed({
                          exit: {
                            _tag: "Failure" as const,
                            error: SubscriptionOperationError.make({
                              operation: "create",
                              legacyMessage: "rejected",
                            }),
                          },
                          cuts: [],
                        });
                      }
                      return EffectNs.succeed(done({ ...row, id: "created" }));
                    },
                    update: () => {
                      counts.update += 1;
                      return EffectNs.succeed(done(undefined));
                    },
                    remove: () => {
                      counts.remove += 1;
                      return EffectNs.succeed(done(true));
                    },
                    refresh: () => {
                      counts.refresh += 1;
                      return EffectNs.succeed(done(undefined));
                    },
                    queueItem: () => EffectNs.succeed(done(true)),
                  };
                  const atoms = runtime.makeSubscriptionAtoms();
                  const registry = AtomRegistry.make();
                  const session = runtime.makeSubscriptionSession({
                    client,
                    delivery: deliveryModule.makeDeliveryGate(),
                    downloads: { token: EffectNs.succeed(token) },
                    recovery: recoveryModule.makeRecovery(),
                    state: runtime.subscriptionState({ registry, atoms }),
                  });
                  const unbind = projection.bindSubscriptionProjection({
                    atoms,
                    invoke: <A, E>(effect: Effect.Effect<A, E>) => runEffect(effect),
                    registry,
                    session,
                  });
                  let registryWrites = 0;
                  const stopWrites = registry.subscribe(atoms.view, () => {
                    registryWrites += 1;
                  });
                  const beta = { ...row, id: "beta", title: "Beta" };
                  return import("jotai")
                    .then((jotai) => {
                      const store = jotai.getDefaultStore();
                      store.set(projection.setSubscriptionsAtom, [beta]);
                      store.set(projection.setSubscriptionsAtom, [{ ...beta }]);
                      const betaTitle = rowTitle(store.get(projection.subscriptionsAtom));
                      const seenWrites = registryWrites;
                      rejectCreate = () =>
                        Promise.resolve(
                          store.set(projection.createSubscriptionAtom, { url: "https://fixture.invalid/reject" })
                        ).then(
                          () => false,
                          () => true
                        );
                      runtime
                        .subscriptionState({ registry, atoms })
                        .writeView([{ ...row, id: "gamma", title: "Gamma" }]);
                      return Promise.resolve().then(() => {
                        const registryTitle = rowTitle(store.get(projection.subscriptionsAtom));
                        stopWrites();
                        registry.set(atoms.view, []);
                        return writeRows(projection).then(() => ({ betaTitle, registryTitle, seenWrites }));
                      });
                    })
                    .then((projectionProof) =>
                      import(pageSpecifier).then((page) => {
                        const Page = readComponent(page, "Subscriptions");
                        if (Page === undefined) throw new Error("Subscriptions page export is missing");
                        const view = mount(react, () => react.createElement(Page, {}));
                        return waitFor("Alpha Channel")
                          .then(() => waitFor("Add subscription"))
                          .then(() => {
                            const html = view.html();
                            return drivePage(() => counts).then(() => ({ actions: { ...counts }, html }));
                          })
                          .then((captured) =>
                            import(hookSpecifier).then((hookModule) => {
                              const candidate = Reflect.get(hookModule, "useProfileSubscribe");
                              if (typeof candidate !== "function")
                                throw new Error("useProfileSubscribe export is missing");
                              const Sites = () => {
                                const value: unknown = candidate();
                                if (typeof value !== "object" || value === null)
                                  throw new Error("profile subscribe hook returned no api");
                                const isSubscribed = Reflect.get(value, "isSubscribed");
                                const openSubscribe = Reflect.get(value, "openSubscribe");
                                if (typeof isSubscribed !== "function" || typeof openSubscribe !== "function") {
                                  throw new Error("profile subscribe hook is missing its actions");
                                }
                                return react.createElement(
                                  "div",
                                  null,
                                  react.createElement(
                                    "button",
                                    {
                                      onClick: () => {
                                        openSubscribe("https://instagram.example/alice");
                                      },
                                      type: "button",
                                    },
                                    "instagram-site"
                                  ),
                                  react.createElement(
                                    "button",
                                    {
                                      onClick: () => {
                                        openSubscribe("https://social.example/bob");
                                      },
                                      type: "button",
                                    },
                                    "social-site"
                                  ),
                                  isSubscribed("instagram", "owner") === true ? "subscribed" : "open",
                                  asNode(react, Reflect.get(value, "dialog"))
                                );
                              };
                              const sites = mount(react, () => react.createElement(Sites));
                              return waitFor("instagram-site")
                                .then(() => {
                                  if (clickText("instagram-site") === false)
                                    throw new Error("instagram mount is missing");
                                })
                                .then(() => waitFor("Feed URL"))
                                .then(() => {
                                  if (clickText("Cancel") === false) throw new Error("instagram dialog did not open");
                                  if (clickText("social-site") === false) throw new Error("social mount is missing");
                                  return waitFor("Feed URL");
                                })
                                .then(() => import(dialogSpecifier))
                                .then((dialogModule) =>
                                  import("@tanstack/react-router").then((router) => {
                                    const Dialog = readComponent(dialogModule, "DownloadDialog");
                                    if (Dialog === undefined) throw new Error("DownloadDialog export is missing");
                                    const rootRoute = router.createRootRoute({
                                      component: () => react.createElement(Dialog, {}),
                                    });
                                    const indexRoute = router.createRoute({
                                      getParentRoute: () => rootRoute,
                                      path: "/",
                                      component: () => null,
                                    });
                                    const instance = router.createRouter({
                                      history: router.createMemoryHistory({ initialEntries: ["/"] }),
                                      routeTree: rootRoute.addChildren([indexRoute]),
                                    });
                                    const dialog = mount(react, () =>
                                      react.createElement(router.RouterProvider, { router: instance })
                                    );
                                    return waitUntil(
                                      () => Str.trim(dialog.node.textContent ?? "").length > 0,
                                      () => dialog.node.innerHTML
                                    ).then(() => dialog);
                                  })
                                )
                                .then((dialog) => {
                                  sites.root.unmount();
                                  sites.node.remove();
                                  dialog.root.unmount();
                                  dialog.node.remove();
                                  view.root.unmount();
                                  view.node.remove();
                                  failCreate = true;
                                  if (rejectCreate === undefined) throw new Error("projection store is missing");
                                  return rejectCreate().then((createRejected) =>
                                    runEffect(session.close()).then(() => {
                                      unbind();
                                      return {
                                        betaTitle: projectionProof.betaTitle,
                                        counts: captured.actions,
                                        createRejected,
                                        html: captured.html,
                                        registryTitle: projectionProof.registryTitle,
                                        registryWrites: projectionProof.seenWrites,
                                      };
                                    })
                                  );
                                });
                            })
                          );
                      })
                    );
                })
              )
            )
          )
        )
      )
    )
  );
};

it.effect(
  "strict session presentation matches the legacy page and each action arrives once",
  () =>
    fromPromise(
      renderLegacy().then((legacy) =>
        renderStrict().then((strict) => {
          try {
            strictEqual(normalize(strict.html), normalize(legacy.html));
            strictEqual(strict.counts.list, legacy.counts.list);
            strictEqual(strict.counts.create, legacy.counts.create);
            strictEqual(strict.counts.update, legacy.counts.update);
            strictEqual(strict.counts.remove, legacy.counts.remove);
            strictEqual(strict.counts.refresh, legacy.counts.refresh);
            strictEqual(strict.counts.resolve, legacy.counts.resolve);
            strictEqual(strict.registryWrites, 1);
            strictEqual(strict.betaTitle, "Beta");
            strictEqual(strict.registryTitle, "Gamma");
            strictEqual(strict.createRejected, true);
          } finally {
            vi.doUnmock(projectionSpecifier);
          }
        })
      )
    ),
  30000
);
