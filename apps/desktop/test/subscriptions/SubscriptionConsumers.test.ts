import { strictEqual } from "node:assert";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { makeSubscriptionAtoms } from "../../src/renderer/src/runtime/Subscription.atoms.js";
import { matchesProfileSubscription } from "../../src/renderer/src/runtime/SubscriptionList.model.js";
import { DesktopSubscription } from "../../src/shared/subscriptions/Subscription.model.js";

const row = (id: string, title: string) =>
  DesktopSubscription.make({
    id,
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

it.effect("profile matching keeps platform case and ignores owner case", () =>
  Effect.sync(() => {
    const rows = [{ sourceKind: "profile", platform: "instagram", profileOwner: "OwNeR" }];
    strictEqual(matchesProfileSubscription({ subscriptions: rows, platform: "instagram", owner: "owner" }), true);
    strictEqual(matchesProfileSubscription({ subscriptions: rows, platform: "Instagram", owner: "owner" }), false);
    strictEqual(matchesProfileSubscription({ subscriptions: rows, platform: "", owner: "owner" }), false);
    strictEqual(matchesProfileSubscription({ subscriptions: rows, platform: "instagram", owner: undefined }), false);
    strictEqual(
      matchesProfileSubscription({
        subscriptions: [{ sourceKind: "feed", platform: "instagram" }],
        platform: "instagram",
        owner: "owner",
      }),
      false
    );
  })
);

it.effect("a react consumer reads the empty subscription view and a later write", () =>
  Effect.sync(() => {
    const atoms = makeSubscriptionAtoms();
    const registry = AtomRegistry.make();
    const View = () => {
      const rows = useAtomValue(atoms.view);
      return React.createElement(
        "p",
        null,
        rows.length === 0
          ? "empty"
          : A.join(
              A.map(rows, (entry) => entry.title),
              ","
            )
      );
    };
    const markup = () =>
      renderToStaticMarkup(
        React.createElement(RegistryContext.Provider, { value: registry }, React.createElement(View))
      );
    strictEqual(markup(), "<p>empty</p>");
    registry.set(atoms.view, [row("a", "Alpha")]);
    strictEqual(markup(), "<p>Alpha</p>");
    registry.dispose();
  })
);
