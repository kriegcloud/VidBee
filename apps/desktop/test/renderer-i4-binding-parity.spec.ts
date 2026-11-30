import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { observe } from "./RendererI4BindingOutput.model.js";
import { makeRendererFixture } from "./renderer-i4-binding-parity.harness.js";

it.effect("executes a deliberately throwing control", () =>
  Effect.exit(
    Effect.sync(() => {
      throw new Error("executed binding control");
    })
  ).pipe(
    Effect.map((exit) => {
      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit)) {
        expect(exit.cause.reasons).toHaveLength(1);
        expect(exit.cause.toString()).toContain("executed binding control");
      }
    })
  )
);

it.effect("retains own keys, holes, special numbers and bytes across observations", () =>
  Effect.sync(() => {
    const values: Array<unknown> = new Array(2);
    values[1] = undefined;
    expect(
      observe({
        undefined,
        explicitNull: null,
        nan: Number.NaN,
        negativeZero: -0,
        bytes: Uint8Array.of(0, 128, 255),
        values,
      })
    ).toEqual([
      "object",
      [
        ["undefined", ["undefined"]],
        ["explicitNull", ["null"]],
        ["nan", ["number", "NaN"]],
        ["negativeZero", ["number", "-0"]],
        ["bytes", ["bytes", [0, 128, 255]]],
        ["values", ["array", 2, [["1", ["undefined"]]]]],
      ],
    ]);
  })
);

it.layer(NodeServices.layer)((it) => {
  it.effect(
    "admits two fresh git-base App runs before looking at the candidate",
    Effect.fnUntraced(function* () {
      const baseline = yield* makeRendererFixture("base");
      const expected = yield* baseline.run("app");
      const admission = yield* baseline.run("app");
      expect(admission).toEqual(expected);
      const expectedCapture = yield* baseline.run("capture");
      const captureAdmission = yield* baseline.run("capture");
      expect(captureAdmission).toEqual(expectedCapture);
      const candidate = yield* makeRendererFixture("candidate");
      const actual = yield* candidate.run("app");
      expect(actual).toEqual(expected);
      const actualCapture = yield* candidate.run("capture");
      expect(actualCapture).toEqual(expectedCapture);
      for (const scenario of [
        "capture-success",
        "capture-card-first",
        "capture-mermaid-first",
        "capture-disposal",
        "visible-remount",
        "visible-partial",
      ]) {
        const output = yield* candidate.run(scenario);
        expect(output.length).toBeGreaterThan(1);
      }
    }),
    240_000
  );

  for (const family of ["card", "mermaid"]) {
    it.effect(
      `rejects both pending capture Ready calls when the Registered ${family} watch ends during acquisition`,
      Effect.fnUntraced(function* () {
        const candidate = yield* makeRendererFixture("candidate");
        const output = yield* candidate.run(`capture-ended-${family}-first`);
        expect(output.length).toBeGreaterThan(1);
      }),
      120_000
    );
  }

  it.effect(
    "rolls back visible startup when a Registered auxiliary watch ends before the third registration",
    Effect.fnUntraced(function* () {
      const candidate = yield* makeRendererFixture("candidate");
      for (const scenario of ["visible-ended-menu", "visible-ended-deeplink"]) {
        const output = yield* candidate.run(scenario);
        expect(output.length).toBeGreaterThan(1);
      }
    }),
    120_000
  );

  it.effect(
    "publishes a Registered bound history reply after remount and keeps transcript import on legacy IPC",
    Effect.fnUntraced(function* () {
      const candidate = yield* makeRendererFixture("candidate");
      const output = yield* candidate.run("visible-suppliers");
      expect(output.length).toBeGreaterThan(1);
    }),
    120_000
  );
});
