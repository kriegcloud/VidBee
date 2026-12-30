import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as O from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import { fail, key, logFailure } from "./PartyStore.js";
import { latestUpdate, planUpdate } from "./PartyUpdateStore.js";
import { updateWork } from "./PartyUpdateWork.js";
import type { PartyFailure } from "../../../shared/Parties.model.js";
import type { PartyUpdate, PartyUpdateCommand } from "../../../shared/PartyUpdate.model.js";
import type { UpdateJob } from "./PartyUpdateStore.js";
import type { UpdatePort } from "./PartyUpdateWork.js";

const ended = (result: PartyUpdate) => result.phase === "finished" || result.phase === "cancelled";
const deadline = 10 * 60 * 1000;

/**
 * One durable, explicit update across this desktop. Commands serialize, but
 * an open provider window or a slow download never holds the command permit.
 *
 * **Example** (Read progress on return to the gallery)
 * ```ts
 * import { makePartyUpdates } from "./PartyUpdates.js"
 * export const status = (port: Parameters<typeof makePartyUpdates>[0]) =>
 *   makePartyUpdates(port).command({partyId:"moth", action:"status"})
 * ```
 * @category services
 * @since 0.0.0
 */
export const makePartyUpdates = (port: UpdatePort) => {
  const commands = Semaphore.makeUnsafe(1);
  const { read, maps, signIn } = port;
  const { advance, links, save, stopChildren, paused } = updateWork(port);
  let worker: { readonly id: string; readonly partyId: string; readonly fiber: Fiber.Fiber<void> } | undefined;
  let stopped = false;
  const lookup = (partyId: string) => read((app) => latestUpdate(app.db, partyId));
  const existing = Effect.fnUntraced(function* (partyId: string, updateId: string) {
    const job = yield* lookup(partyId);
    if (job === undefined || job.result.updateId !== updateId) return yield* fail("changed");
    return job;
  });
  // Re-read both the durable claim and the live mapper. Neither a matching
  // handle nor even a previous success in the same session is authorization.
  const eligible = Effect.fnUntraced(function* (job: UpdateJob, accountId: string) {
    if (maps === undefined || signIn?.source() !== "dedicated" || !port.enabled()) return;
    const { queue } = yield* maps.status({});
    if (
      queue === null ||
      queue.partyUpdateId !== job.result.updateId ||
      queue.partyId !== job.result.partyId ||
      queue.runId !== job.mapRun ||
      queue.checkpointId === undefined ||
      queue.checkpointId !== job.checkpoint ||
      queue.phase !== "finished" ||
      queue.stopping ||
      queue.problem !== null
    )
      return;
    const valid = yield* links({ ...job, only: accountId });
    const link = O.getOrUndefined(A.head(valid));
    const selected = O.getOrUndefined(A.findFirst(job.signIns, (r) => r.accountId === accountId));
    if (link?.site !== "tiktok" || selected === undefined || selected.steps.length === 0) return;
    const errors = A.filter(queue.errors, (e) => e.label?.accountId === accountId);
    if (
      !A.some(errors, (e) => e.code === "authRequired") ||
      errors.length !== selected.steps.length ||
      !A.every(errors, (e) => e.stepId !== undefined && e.downloadOnly !== true && A.contains(selected.steps, e.stepId))
    )
      return;
    return { link, runId: queue.runId, checkpointId: queue.checkpointId, stepIds: selected.steps };
  });
  // A window can outlive a manual retry, settings change or account edit.
  // Keep the historical outcome readable and hide a stale sign-in action.
  const shown = Effect.fnUntraced(function* (job: UpdateJob) {
    const { result } = job;
    const available: string[] = [];
    for (const { accountId } of result.noticeId === null ? [] : job.signIns) {
      const current = yield* eligible(job, accountId).pipe(Effect.orElseSucceed(() => undefined));
      if (current !== undefined) available.push(accountId);
    }
    return {
      ...result,
      noticeId: available.length === 0 ? null : result.noticeId,
      issues: A.map(result.issues, (entry) =>
        entry.canSignIn === true && !A.contains(available, entry.accountId) ? { ...entry, canSignIn: false } : entry
      ),
    };
  });
  const status = Effect.fnUntraced(function* (partyId: string) {
    const job = yield* lookup(partyId);
    return job === undefined ? null : yield* shown(job);
  });
  // Another account can still need its own sign-in, so every reader decides again who gets the offer. Downloads
  // that other accounts could not finish stay part of the result.
  const returnToNotice = (job: UpdateJob) =>
    save({
      ...job,
      only: null,
      stage: "finished",
      result: {
        ...job.result,
        phase: "finished",
        reason: job.result.reason ?? "signIn",
        noticeId: job.signIns.length > 0 ? key() : null,
      },
    });
  // Forgetting a file, or clearing that choice, starts a new generation of the library.
  const outdated = (job: UpdateJob) =>
    read((app) => Effect.map(app.db.metadata, ({ generation }) => generation !== job.generation));
  // Nothing planned before that may go on, but an unfinished record would block every later update. End it
  // without its links, so that a transfer still on its way cannot match an account again.
  const retire = Effect.fnUntraced(function* (job: UpdateJob) {
    yield* stopChildren(job, "cancel").pipe(Effect.ignore);
    const { generation } = yield* read((app) => app.db.metadata);
    const now = yield* Clock.currentTimeMillis;
    return yield* save({
      ...job,
      generation,
      links: [],
      signIns: [],
      result: {
        ...job.result,
        // Before a sign-in the update had finished already.
        phase: job.result.phase === "signingIn" ? "finished" : "cancelled",
        reason: "changed",
        noticeId: null,
        finishedAt: job.result.finishedAt ?? now,
      },
    });
  });
  const authorize = Effect.fnUntraced(function* (job: UpdateJob) {
    const accountId = job.only;
    if (accountId === null || signIn === undefined || maps === undefined) return yield* fail("changed");
    const before = yield* eligible(job, accountId);
    if (before === undefined) return yield* returnToNotice(job);
    const started = yield* Clock.currentTimeMillis;
    const signed = yield* signIn.confirm(before.link.url).pipe(
      Effect.timeoutOrElse({ duration: deadline, orElse: () => Effect.succeed(false) }),
      Effect.orElseSucceed(() => false)
    );
    const saved = yield* existing(job.result.partyId, job.result.updateId);
    if (saved.result.phase !== "signingIn" || saved.only !== accountId || saved.checkpoint !== job.checkpoint)
      return saved;
    const proof = signed ? yield* eligible(saved, accountId) : undefined;
    const now = yield* Clock.currentTimeMillis;
    if (proof === undefined || now < started || now - started >= deadline) return yield* returnToNotice(saved);
    const { runId, checkpointId, stepIds } = proof;
    // Once the mapper accepts, preserve its new generation even if a pause
    // arrives during the write. The next command controls only this run.
    return yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const retry = yield* maps.control({ action: "retry", runId, checkpointId, stepIds });
        if (
          !retry.accepted ||
          retry.queue === null ||
          retry.queue.partyUpdateId !== job.result.updateId ||
          retry.queue.runId !== runId ||
          retry.queue.checkpointId === undefined ||
          retry.queue.checkpointId === checkpointId
        )
          return yield* returnToNotice(saved);
        return yield* save({
          ...saved,
          stage: "checking",
          mapRun: runId,
          checkpoint: retry.queue.checkpointId,
          batch: null,
          result: {
            ...saved.result,
            phase: "checking",
            // Only this account goes on. What another one could not download is still open.
            reason: saved.result.reason === "downloads" ? "downloads" : null,
            finishedAt: null,
            noticeId: null,
          },
        });
      })
    );
  });
  const failed = Effect.fnUntraced(function* (initial: UpdateJob, failure: PartyFailure) {
    const job = yield* existing(initial.result.partyId, initial.result.updateId);
    if (ended(job.result)) return;
    if (yield* outdated(job)) {
      yield* retire(job);
      return;
    }
    if (job.result.phase === "signingIn") {
      yield* returnToNotice(job);
      return;
    }
    const cancelled = failure.code === "cancelled";
    yield* stopChildren(job, cancelled ? "cancel" : "pause").pipe(Effect.ignore);
    if (cancelled) {
      const finishedAt = yield* Clock.currentTimeMillis;
      yield* save({ ...job, result: { ...job.result, phase: "cancelled", noticeId: null, finishedAt } });
      return;
    }
    yield* paused(
      job,
      failure.code === "space"
        ? "space"
        : failure.code === "changed"
          ? "changed"
          : failure.code === "collecting" || failure.code === "queueFull"
            ? "account"
            : "unavailable"
    );
  });
  const launch = (job: UpdateJob, resume = false) => {
    const work = Effect.gen(function* () {
      yield* Effect.yieldNow;
      const next = job.result.phase === "signingIn" ? yield* authorize(job) : job;
      if (!ended(next.result)) yield* advance(next, resume);
    }).pipe(
      Effect.tapCause(logFailure("The party update stopped")),
      Effect.catchDefect(() => fail("unavailable")),
      Effect.catch((error) => failed(job, error)),
      Effect.catchCause((cause) =>
        Cause.hasInterrupts(cause) ? Effect.void : logFailure("The party update could not pause")(cause)
      )
    );
    const fiber = port.launch(work);
    worker = { id: job.result.updateId, partyId: job.result.partyId, fiber };
    fiber.addObserver(() => {
      if (worker?.fiber === fiber) worker = undefined;
    });
  };
  const halt = Effect.fnUntraced(function* (job: UpdateJob, action: "pause" | "cancel") {
    if (ended(job.result)) return yield* fail("changed");
    if (worker?.id === job.result.updateId) yield* Fiber.interrupt(worker.fiber);
    const latest = yield* existing(job.result.partyId, job.result.updateId);
    if (ended(latest.result)) return latest.result;
    if (yield* outdated(latest)) return (yield* retire(latest)).result;
    if (latest.result.phase === "signingIn") {
      const offered = yield* returnToNotice(latest);
      return yield* shown(offered);
    }
    yield* stopChildren(latest, action);
    const finishedAt = action === "cancel" ? yield* Clock.currentTimeMillis : null;
    const next = yield* save({
      ...latest,
      result: {
        ...latest.result,
        phase: action === "pause" ? "paused" : "cancelled",
        reason: null,
        finishedAt,
        noticeId: null,
      },
    });
    return next.result;
  });
  const change = Effect.fnUntraced(function* (
    input: PartyUpdateCommand
  ): Effect.fn.Return<PartyUpdate | null, PartyFailure> {
    const { partyId, action } = input;
    if (stopped) return yield* fail("cancelled");
    if (action === "status") return yield* status(partyId);
    if (action === "pause" || action === "cancel") {
      const current = yield* existing(partyId, input.updateId);
      return yield* halt(current, action);
    }
    if (!port.enabled() || maps?.startUpdate === undefined) return yield* fail("unavailable");
    if (action === "start") {
      const { queue } = yield* maps.status({});
      const blocked =
        queue !== null &&
        (queue.stopping ||
          queue.phase === "paused" ||
          (queue.phase !== "finished" && queue.phase !== "cancelled") ||
          queue.errorCount > 0);
      const { job, created } = yield* read((app) => planUpdate(app, partyId, input.requestId, blocked));
      if (created && !ended(job.result)) launch(job);
      return job.result;
    }
    const job = yield* existing(partyId, input.updateId);
    if (worker !== undefined && worker.id !== job.result.updateId) return yield* fail("collecting");
    if (action === "signIn") {
      if (
        job.result.phase !== "finished" ||
        job.result.noticeId !== input.noticeId ||
        (yield* eligible(job, input.accountId)) === undefined
      )
        return yield* fail("changed");
      // Leave the offer in place. The window that is open has to close first.
      if (signIn?.busy?.() === true) return yield* fail("pending");
      const signed = yield* save({
        ...job,
        only: input.accountId,
        result: { ...job.result, phase: "signingIn", noticeId: null },
      });
      launch(signed);
      return signed.result;
    }
    if (job.result.phase !== "paused" || job.stage === "finished") return yield* fail("changed");
    if (yield* outdated(job)) return (yield* retire(job)).result;
    const next = yield* save({ ...job, result: { ...job.result, phase: job.stage, reason: null } });
    launch(next, true);
    return next.result;
  });
  return {
    command: (input: PartyUpdateCommand) =>
      input.action === "status" ? change(input) : commands.withPermit(Effect.uninterruptible(change(input))),
    // Acquire the command permit before taking the library's exclusive gate.
    // An interrupted worker can then finish a pending checkpoint without a deadlock.
    replaceLibrary: <A>(body: Effect.Effect<A, PartyFailure>) =>
      commands.withPermit(
        Effect.gen(function* () {
          const running = worker;
          if (running !== undefined) {
            const job = yield* existing(running.partyId, running.id);
            if (!ended(job.result)) yield* halt(job, "pause");
          }
          return yield* body;
        }).pipe(Effect.uninterruptible)
      ),
    stop: commands.withPermit(
      Effect.gen(function* () {
        stopped = true;
        if (worker !== undefined) yield* Fiber.interrupt(worker.fiber);
      })
    ),
  };
};
