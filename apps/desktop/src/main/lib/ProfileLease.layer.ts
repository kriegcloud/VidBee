import { $DesktopId } from "@vidbee/identity/packages";
import { SourceAdmission } from "@vidbee/task-queue/SourceAdmission.service";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Layer from "effect/Layer";

const $I = $DesktopId.create("main/lib/ProfileLease.layer");

/**
 * Runs profile work through the composed source-admission owner. This layer never allocates that owner.
 *
 * **Example** (Read the profile lease)
 *
 * ```ts
 * import { ProfileLease } from "./ProfileLease.layer.js"
 * void ProfileLease
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class ProfileLease extends Context.Service<
  ProfileLease,
  {
    readonly run: <A, E>(url: string, body: Effect.Effect<A, E>) => Effect.Effect<A, E>;
  }
>()($I`ProfileLease`) {}

/**
 * Acquire the shared owner, run the body, and release afterwards. The same function serves profile and queue stand-ins.
 *
 * **Example** (Lease through the composed owner)
 *
 * ```ts
 * import { lease } from "./ProfileLease.layer.js"
 * lease.name // => "lease"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const lease: {
  <A, E>(url: string, body: Effect.Effect<A, E>): Effect.Effect<A, E, SourceAdmission>;
  <A, E>(body: Effect.Effect<A, E>): (url: string) => Effect.Effect<A, E, SourceAdmission>;
} = dual(
  2,
  <A, E>(url: string, body: Effect.Effect<A, E>): Effect.Effect<A, E, SourceAdmission> =>
    Effect.flatMap(SourceAdmission, (admission) =>
      Effect.flatMap(admission.acquire(url), (release) => Effect.ensuring(body, release))
    )
);

const makeProfileLease = Effect.fn("ProfileLease.layer")(function* () {
  const admission = yield* SourceAdmission;
  const run = <A, E>(url: string, body: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    Effect.flatMap(admission.acquire(url), (release) => Effect.ensuring(body, release));
  return ProfileLease.of({ run });
});

/**
 * Profile composition over a `SourceAdmission` supplied by the caller. `SourceAdmission.layer` is not used.
 *
 * **Example** (Build the profile lease layer)
 *
 * ```ts
 * import { profileLeaseLayer } from "./ProfileLease.layer.js"
 * void profileLeaseLayer
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const profileLeaseLayer = Layer.effect(ProfileLease, makeProfileLease());
