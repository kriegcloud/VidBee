import { expect, it } from "@effect/vitest";
import { HostFailure } from "@vidbee/task-queue/TaskQueue.errors";
import * as Effect from "effect/Effect";
import { TaskQueueAPI } from "../src/api/index.js";
import { makeOwner } from "./QueueAttachment.entry.js";

it.effect("attachment borrows one graph, shares state and ordered raw listeners, and survives release", () =>
  Effect.acquireUseRelease(
    Effect.sync(makeOwner),
    (owner) =>
      Effect.gen(function* () {
        const before = owner.counts();
        const first = owner.attach();
        const second = owner.attach();
        expect(first).toBeInstanceOf(TaskQueueAPI);
        expect(owner.counts()).toEqual(before);
        const events: string[] = [];
        const unsubscribeFirst = first.subscribe((event) => {
          events.push(`first:${event.type}`);
        });
        const unsubscribeSecond = second.subscribe((event) => {
          events.push(`second:${event.type}`);
        });
        yield* owner.promise(() =>
          first.add({ id: "attached", input: { kind: "video", url: "https://example.com/one" } })
        );
        expect(second.get("attached")).toBe(owner.runners.sync(owner.service.get("attached")));
        expect(events).toEqual([
          "first:transition",
          "second:transition",
          "first:snapshot-changed",
          "second:snapshot-changed",
          "first:transition",
          "second:transition",
          "first:snapshot-changed",
          "second:snapshot-changed",
        ]);
        yield* owner.promise(() => second.rename("attached", "shared title"));
        expect(first.get("attached")?.input.title).toBe("shared title");
        unsubscribeFirst();
        unsubscribeSecond();
        yield* owner.promise(() => first.cancel("attached"));
        expect(second.get("attached")?.status).toBe("cancelled");
        yield* owner.promise(() => second.stop());
        expect(first.get("attached")?.status).toBe("cancelled");
        expect(owner.counts().constructed).toBe(1);
        expect(owner.counts().released).toBe(0);
      }),
    (owner) => owner.dispose
  )
);

it.effect("attachment preserves original failure identity and synchronous callback reentry", () =>
  Effect.acquireUseRelease(
    Effect.sync(makeOwner),
    (owner) =>
      Effect.gen(function* () {
        const original = new TypeError("queue log failed");
        const service = {
          ...owner.service,
          getTaskLog: Effect.fn("AttachmentFixture.failure")(() =>
            Effect.fail(HostFailure.make({ original, legacyMessage: original.message }))
          ),
        };
        const attached = TaskQueueAPI.attach(service, owner.runners);
        let rejected: unknown;
        yield* owner.promise(() =>
          attached.getTaskLog("missing").catch((error) => {
            rejected = error;
          })
        );
        expect(rejected).toBe(original);
        const seen: string[] = [];
        const release = attached.on("transition", (event) => {
          seen.push(attached.get(event.taskId)?.status ?? "missing");
        });
        yield* owner.promise(() =>
          attached.add({ id: "reentrant", input: { kind: "video", url: "https://example.com/two" } })
        );
        expect(seen).toEqual(["queued", "running"]);
        release();
      }),
    (owner) => owner.dispose
  )
);

it.effect("only the owner releases the acquired queue graph", () =>
  Effect.gen(function* () {
    const counts = yield* Effect.acquireUseRelease(
      Effect.sync(makeOwner),
      (owner) =>
        Effect.sync(() => {
          owner.attach();
          owner.attach();
          expect(owner.counts().released).toBe(0);
          return owner.counts;
        }),
      (owner) => owner.dispose
    );
    expect(counts().constructed).toBe(1);
    expect(counts().released).toBe(1);
  })
);
