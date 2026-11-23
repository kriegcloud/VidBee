import { deepStrictEqual, strictEqual } from "node:assert";
import { it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as R from "effect/Record";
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

type GuardField = keyof typeof DesktopLegacyMutation.fields;
// "received": the caller value itself; "receivedElements": a fresh list of caller elements; "built": producer-owned.
type GuardKind = "received" | "receivedElements" | "built";
const guardFields: { readonly [Field in GuardField]: GuardKind } = {
  id: "built",
  title: "received",
  sourceUrl: "received",
  feedUrl: "received",
  platform: "received",
  keywords: "receivedElements",
  tags: "receivedElements",
  onlyDownloadLatest: "received",
  autoDownload: "received",
  enabled: "received",
  coverUrl: "received",
  latestVideoTitle: "received",
  latestVideoPublishedAt: "received",
  lastCheckedAt: "received",
  lastSuccessAt: "received",
  status: "received",
  lastError: "received",
  createdAt: "received",
  updatedAt: "built",
  downloadDirectory: "received",
  namingTemplate: "received",
  sourceKind: "received",
  profileOwner: "received",
  categories: "built",
  checkIntervalMs: "received",
  nextCheckAt: "received",
  downloadType: "received",
  downloadQuality: "received",
  downloadContainer: "received",
  items: "built",
};
const guardBase = () => ({ id: "s", updatedAt: 1, categories: [], items: [], keywords: [], tags: [] });
const guardSentinels = () => {
  const reads = { count: 0 };
  class Retained {
    get value() {
      reads.count += 1;
      return "read";
    }
  }
  return { reads, values: [Symbol("retained"), new Retained()] };
};

it("guard table names every DesktopLegacyMutation field", () => {
  deepStrictEqual(
    A.sort(R.keys(guardFields), Order.String),
    A.sort(R.keys(DesktopLegacyMutation.fields), Order.String)
  );
  strictEqual(isDesktopLegacyMutation(guardBase()), true);
});

it("guard accepts exotic caller values on every received field without reading them", () => {
  for (const [field, kind] of R.toEntries(guardFields)) {
    if (kind === "built") continue;
    const { reads, values } = guardSentinels();
    for (const [index, value] of values.entries()) {
      const received: unknown = kind === "received" ? value : [value, "kept"];
      strictEqual(
        isDesktopLegacyMutation({ ...guardBase(), [field]: received }),
        true,
        `${field} accepts case ${index}`
      );
    }
    strictEqual(reads.count, 0, `${field} getter read`);
  }
});

it("guard rejects wrong values on every producer-built field", () => {
  const notItem = { id: "i", url: "u", title: "t", publishedAt: "1", addedToQueue: false };
  const wrong: { readonly [Field in GuardField]?: ReadonlyArray<unknown> } = {
    id: [...guardSentinels().values, { id: "s" }, 1n],
    updatedAt: [...guardSentinels().values, { at: 1 }, 1n],
    categories: [...guardSentinels().values, [Symbol("category")], [1]],
    items: [...guardSentinels().values, undefined, "items", [notItem]],
    keywords: [...guardSentinels().values, "keyword", null, { length: 0 }],
    tags: [...guardSentinels().values, "tag", null, { length: 0 }],
  };
  for (const [field, kind] of R.toEntries(guardFields)) {
    const values = wrong[field];
    strictEqual(values !== undefined, kind !== "received", `${field} negative controls`);
    if (values === undefined) continue;
    for (const [index, value] of values.entries()) {
      strictEqual(isDesktopLegacyMutation({ ...guardBase(), [field]: value }), false, `${field} rejects case ${index}`);
    }
  }
});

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
