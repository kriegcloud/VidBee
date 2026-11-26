import { it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as S from "effect/Schema";
import { expect } from "vitest";
import { makeSubscriptions } from "../src/main/ipc/DocumentSubscriptions.service.js";
import { DownloadsFamily } from "../src/main/ipc/RegistrationPolicy.model.js";
import { DeliveryError } from "../src/renderer/src/transport/DocumentDelivery.errors.js";
import { runtime } from "./TransportRuntime.entry.js";

const identity = { document: "d", client: "c", generation: 1, epoch: "epoch" };
const guarded = <A, E>(effect: Effect.Effect<A, E>, application: Effect.Effect<unknown>) =>
  effect.pipe(
    Effect.tap(() => application),
    Effect.exit
  );
const registrationClosed = (exit: Exit.Exit<unknown, unknown>) => {
  expect(Exit.isFailure(exit)).toBe(true);
  if (!Exit.isFailure(exit)) return;
  const error = Cause.squash(exit.cause);
  expect(S.is(DeliveryError)(error)).toBe(true);
  if (S.is(DeliveryError)(error)) expect(error.reason).toBe("RegistrationClosed");
};

it.effect("downloads snapshot adapter rejects foreign, stale and wrong-family tokens", () =>
  Effect.gen(function* () {
    const owner = makeSubscriptions({ identity, onTerminal: () => {} });
    let prefixes = 0;
    const application = Effect.sync(() => {
      prefixes++;
      return false;
    });
    const downloads = yield* owner.acquire(
      DownloadsFamily,
      () => {},
      () => ({ value: 1, bytes: 1 })
    );
    const admitted = yield* guarded(owner.requireFamily(downloads.token, DownloadsFamily), application);
    expect(Exit.isSuccess(admitted)).toBe(true);
    expect(prefixes).toBe(1);
    const foreignClient = yield* guarded(
      owner.requireFamily({ ...downloads.token, client: "other" }, DownloadsFamily),
      application
    );
    registrationClosed(foreignClient);
    const staleGeneration = yield* guarded(
      owner.requireFamily({ ...downloads.token, generation: 0 }, DownloadsFamily),
      application
    );
    registrationClosed(staleGeneration);
    const wrongFamily = yield* guarded(
      owner.requireFamily({ ...downloads.token, family: "transcript" }, DownloadsFamily),
      application
    );
    registrationClosed(wrongFamily);
    expect(prefixes).toBe(1);
  })
);

it.effect("downloads snapshot adapter rejects still-installing tokens", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const managed = yield* runtime;
      const owner = makeSubscriptions({ identity, onTerminal: () => {} });
      const installingToken = { ...identity, family: DownloadsFamily, serial: 1 };
      let duringFamily: Exit.Exit<unknown, unknown> | undefined;
      yield* owner.acquire(
        DownloadsFamily,
        () => {
          duringFamily = managed.runSync(guarded(owner.requireFamily(installingToken, DownloadsFamily), Effect.void));
        },
        () => ({ value: 1, bytes: 1 })
      );
      if (duringFamily === undefined) return yield* Effect.die("install guard missing");
      registrationClosed(duringFamily);
    })
  )
);
