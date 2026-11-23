import { deepStrictEqual, strictEqual } from "node:assert";
import { it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import { SubscriptionOperationError } from "../../src/shared/subscriptions/Subscription.errors.js";
import {
  DesktopLegacyMutation,
  DesktopSubscription,
  DesktopSubscriptionItem,
  isDesktopLegacyMutation,
  UpdateSubscription,
} from "../../src/shared/subscriptions/Subscription.model.js";
import type { DesktopSubscriptions } from "../../src/main/lib/DesktopSubscriptions.service.js";
import type { SubscriptionCapabilities } from "../../src/renderer/src/runtime/SubscriptionCapabilities.service.js";
import type {
  CreateSubscriptionOptions,
  SubscriptionRule,
  SubscriptionUpdatePayload,
} from "../../src/shared/subscriptions/SubscriptionLegacy.model.js";

it.effect("IR1 broad validation retains populated projection identity, order and negative zero", () =>
  Effect.gen(function* () {
    const item = DesktopSubscriptionItem.make({
      id: "item",
      url: "https://fixture.invalid/item",
      title: "item",
      publishedAt: -0,
      addedToQueue: false,
      thumbnail: "123",
      downloadId: "task",
    });
    const projection = {
      id: "s",
      title: "fixture",
      sourceUrl: "https://fixture.invalid",
      feedUrl: "https://fixture.invalid/rss",
      platform: "custom",
      keywords: [],
      tags: [],
      onlyDownloadLatest: false,
      autoDownload: 0,
      enabled: false,
      status: "idle",
      createdAt: -0,
      updatedAt: -0,
      sourceKind: "feed",
      categories: [],
      items: [item],
      checkIntervalMs: Number.NaN,
      downloadDirectory: null,
    };
    const keys = Reflect.ownKeys(projection);
    const accepted = isDesktopLegacyMutation(projection) ? projection : undefined;
    strictEqual(accepted, projection);
    deepStrictEqual(Reflect.ownKeys(projection), keys);
    strictEqual(Object.is(projection.items[0]?.publishedAt, -0), true);
    strictEqual(S.is(S.toType(DesktopSubscription))(projection), false);
    const typed = DesktopSubscription.make({
      ...projection,
      autoDownload: false,
      sourceKind: "feed",
      checkIntervalMs: -0,
      downloadDirectory: "",
    });
    strictEqual(A.join(typed.keywords, ","), "");
    strictEqual(A.join(typed.tags, ","), "");
    strictEqual(typed.profileOwner === "fixture-owner", false);
    strictEqual(typed.items[0]?.downloadId, "task");
    strictEqual(typed.downloadQuality === "future-quality", false);
    // Negative control: raw populated items must never enter the encoded-side decoder.
    const incorrect = yield* S.decodeUnknownEffect(DesktopLegacyMutation)(projection).pipe(Effect.result);
    strictEqual(Result.isFailure(incorrect), true);
  })
);

it.effect("presence codec retains omitted/undefined/null/negative-zero patches and unknown preference strings", () =>
  Effect.gen(function* () {
    for (const patch of [{}, { checkIntervalMs: undefined }, { checkIntervalMs: null }, { checkIntervalMs: -0 }]) {
      const encoded = yield* S.encodeUnknownEffect(UpdateSubscription)(patch);
      const decoded = yield* S.decodeEffect(UpdateSubscription)(encoded);
      deepStrictEqual(decoded, patch);
      strictEqual(
        Reflect.getOwnPropertyDescriptor(decoded, "checkIntervalMs") !== undefined,
        Reflect.getOwnPropertyDescriptor(patch, "checkIntervalMs") !== undefined
      );
    }
    const patch = {
      downloadType: "future-type",
      downloadQuality: "future-quality",
      downloadContainer: "future-container",
    };
    const encoded = yield* S.encodeUnknownEffect(UpdateSubscription)(patch);
    const decoded = yield* S.decodeEffect(UpdateSubscription)(encoded);
    deepStrictEqual(decoded, patch);
    const error = SubscriptionOperationError.make({ operation: "update", legacyMessage: "exact visible text" });
    const wire = yield* S.encodeEffect(SubscriptionOperationError)(error);
    strictEqual((yield* S.decodeEffect(SubscriptionOperationError)(wire)).message, "exact visible text");
  })
);

it("old declarations and strict authored objects retain writable keys, arrays and explicit undefined", () => {
  const old: CreateSubscriptionOptions = { url: "", tags: undefined, checkIntervalMs: undefined };
  old.url = "https://fixture.invalid";
  old.tags = ["one"];
  old.tags.push("two");
  const item = DesktopSubscriptionItem.make({ id: "i", url: "u", title: "t", publishedAt: 1, addedToQueue: false });
  const patch = UpdateSubscription.make({ tags: undefined, checkIntervalMs: undefined, items: [item] });
  patch.items = [item];
  item.title = "changed";
  patch.tags = ["tag"];
  patch.tags.push("next");
  const legacyPatch: SubscriptionUpdatePayload = { items: [item], namingTemplate: undefined };
  legacyPatch.items = [item];
  strictEqual(legacyPatch.items[0]?.title, "changed");
});

// Compile real consumer expressions, leaving implementations in their assigned lanes.
/** Keeps native and browser service consumers in the strict declaration graph alongside legacy structural views.
 * @category type-level
 * @since 0.0.0
 */
export type ContractConsumerFixture = {
  readonly native: typeof DesktopSubscriptions.Service;
  readonly browser: typeof SubscriptionCapabilities.Service;
  readonly legacy: SubscriptionRule;
};
