import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { TaskQueueAPI } from "../src/api/index.js";
import { MemoryPersistAdapter } from "../src/persist/memory.js";
import { queueOptionsForAttachment } from "../src/QueueAttachment.layer.js";
import { makeOwner } from "./QueueAttachment.entry.js";
import { fakeTimers } from "./fixtures.js";

const turns = async () => {
  for (let index = 0; index < 5; index++) await new Promise<void>((resolve) => setImmediate(resolve));
};

it("constructor path drops a synchronous-prefix facade pause", async () => {
  const calls: string[] = [];
  let api: TaskQueueAPI | undefined;
  api = new TaskQueueAPI({
    persist: new MemoryPersistAdapter(),
    ...fakeTimers(),
    idleQueueKickMs: 0,
    filePresent: () => true,
    executor: {
      run(ctx) {
        void api!.pause(ctx.taskId).catch(() => undefined);
        return {
          cancel: async () => {
            calls.push("cancel");
          },
          pause: async () => {
            calls.push("pause");
          },
        };
      },
    },
  });
  await api.start();
  await api.add({ input: { kind: "video", url: "https://example.com/a" } });
  await turns();
  expect(calls).toEqual([]);
  await api.stop();
});

const attachedPause = async (options: Parameters<typeof makeOwner>[0]) => {
  const owner = makeOwner(options);
  const api = owner.attach();
  owner.during((context) =>
    Effect.sync(() => {
      void api.pause(context.taskId).catch(() => undefined);
    })
  );
  await api.start();
  await api.add({ input: { kind: "video", url: "https://example.com/a" } });
  await turns();
  const calls = owner.pauseCalls();
  await api.stop();
  await Effect.runPromise(owner.dispose);
  return calls;
};

it("attach on a default native owner delivers the reentrant facade pause", async () => {
  expect(await attachedPause({ idleQueueKickMs: 0 })).toEqual(["pause"]);
});

it("attach over the desktop acquisition policy drops the reentrant facade pause", async () => {
  expect(await attachedPause(queueOptionsForAttachment({ idleQueueKickMs: 0 }))).toEqual([]);
});
