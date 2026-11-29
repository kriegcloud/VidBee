import { types } from "node:util";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import { DifferentialError } from "./Differential.errors.js";
import { Outcome, Settlement, TraceItem } from "./Differential.model.js";
import { failure, snapshot } from "./Observation.js";
import type { DifferentialKit } from "./Differential.service.js";

const objectLike = (value: unknown): value is object =>
  (typeof value === "object" && value !== null) || typeof value === "function";

const settlementPromise = (value: unknown): Promise<unknown> | undefined => {
  try {
    if (types.isPromise(value)) {
      return Promise.resolve(value);
    }
    if (!objectLike(value)) {
      return undefined;
    }
    const then: unknown = Reflect.get(value, "then");
    if (typeof then === "function") {
      // Capture the one property read Promise resolution would make, while retaining its original receiver.
      return Promise.resolve({
        then: (resolve: (result: unknown) => void, reject: (cause: unknown) => void) =>
          Reflect.apply(then, value, [resolve, reject]),
      });
    }
  } catch (cause) {
    return Promise.reject(cause);
  }
  return undefined;
};

export const observe: typeof DifferentialKit.Service.observe = ({
  invoke,
  maxTurns = 100,
  afterSettlementTurns = 0,
  identities = {},
}) =>
  Effect.callback<Outcome, DifferentialError>((resume, signal) => {
    if (!Number.isSafeInteger(maxTurns) || maxTurns < 1) {
      resume(
        Effect.fail(DifferentialError.make({ operation: "observe", detail: "maxTurns must be a positive integer" }))
      );
      return;
    }

    if (!Number.isSafeInteger(afterSettlementTurns) || afterSettlementTurns < 0) {
      resume(
        Effect.fail(
          DifferentialError.make({ operation: "observe", detail: "afterSettlementTurns must be a nonnegative integer" })
        )
      );
      return;
    }

    let settled: Settlement | undefined;
    const trace: Array<TraceItem> = [];
    let turn = 0;
    let done = false;
    const stop = (detail: string, cause?: unknown) => {
      done = true;
      resume(Effect.fail(DifferentialError.make({ operation: "observe", detail, cause })));
    };
    const complete = (settlement: Settlement) => {
      done = true;
      resume(Effect.succeed(Outcome.make({ settlement, trace })));
    };
    const append = (kind: TraceItem["kind"], name: string, args: ReadonlyArray<unknown>) => {
      if (!done && !signal.aborted) {
        try {
          trace.push(TraceItem.make({ kind, name, turn, args: A.map(args, snapshot) }));
        } catch (cause) {
          stop(`Could not snapshot ${kind} ${name}`, cause);
        }
      }
    };
    const checkpoint = () => {
      if (done || signal.aborted) {
        return;
      }
      if (settled !== undefined && turn - settled.turn === afterSettlementTurns) {
        complete(settled);
      } else if (settled === undefined && turn === maxTurns) {
        stop(`Invocation did not settle within ${maxTurns} microtask turns`);
      } else {
        turn++;
        queueMicrotask(checkpoint);
      }
    };
    const finish = (kind: Settlement["kind"], raw: unknown) => {
      if (done || signal.aborted) {
        return;
      }
      try {
        const settlement: Settlement =
          kind === "thrown" || kind === "rejected"
            ? Settlement.make({ kind, turn, failure: failure({ raw, identities }) })
            : Settlement.make({ kind, turn, value: snapshot(raw) });
        append("settlement", kind, []);
        settled = settlement;
        if (afterSettlementTurns === 0) {
          complete(settlement);
        } else if (turn === 0) {
          turn = 1;
          queueMicrotask(checkpoint);
        }
      } catch (cause) {
        stop("Could not snapshot settlement", cause);
      }
    };

    let value: unknown;
    try {
      value = invoke({
        emit: (name, ...args) => append("event", name, args),
        log: (method, ...args) => append("log", method, args),
      });
    } catch (cause) {
      finish("thrown", cause);
      return;
    }
    const promise = settlementPromise(value);
    if (promise === undefined) {
      finish("returned", value);
      return;
    }

    turn = 1;
    try {
      Reflect.apply(Promise.prototype.then, promise, [
        (result: unknown) => finish("resolved", result),
        (cause: unknown) => finish("rejected", cause),
      ]);
      queueMicrotask(checkpoint);
    } catch (cause) {
      stop("Could not attach the Promise settlement observer", cause);
    }
  });
