import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as A from "effect/Array";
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
      const checkpoint = yield* makeRendererFixture("candidate", { overlay: false, revision: "bc2af9bb" });
      const actual = yield* checkpoint.run("app");
      expect(actual).toEqual(expected);
      // I4c selects the capture page; this legacy-channel witness stays on the pre-selection tree,
      // and renderer-i4c-mounted.spec.mjs compares the selected page with the same base run.
      const captureCheckpoint = yield* makeRendererFixture("candidate", { overlay: false, revision: "a3f3a90c" });
      const actualCapture = yield* captureCheckpoint.run("capture");
      expect(actualCapture).toEqual(expectedCapture);
      const candidate = yield* makeRendererFixture("candidate");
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

  const compareMountedApp = Effect.fnUntraced(function* () {
    const base = yield* makeRendererFixture("base", { revision: "4fadbb4a" });
    const expected = yield* base.run("app-selection-base");
    const candidate = yield* makeRendererFixture("candidate");
    const actual = yield* candidate.run("app-selection");
    const observations = (rows: typeof actual) =>
      A.filter(rows, (row) => A.isArray(row) && row[0] === "mounted-observation");
    expect(A.some(actual, (row) => A.isArray(row) && row[0] === "selected-traffic")).toBe(true);
    expect(observations(expected)).toHaveLength(27);
    expect(observations(actual)).toHaveLength(27);
    return { expected: observations(expected), actual: observations(actual) };
  });

  it.effect(
    "selects the mounted playlist preview and preserves detached hydration and exact exception routing",
    Effect.fnUntraced(function* () {
      const { actual, expected } = yield* compareMountedApp();
      expect(actual.slice(1)).toEqual(expected.slice(1));
    }),
    120_000
  );

  it.effect(
    "preserves the mounted download and transcript application prefix order",
    Effect.fnUntraced(function* () {
      const { actual, expected } = yield* compareMountedApp();
      expect(actual[0]).toEqual(expected[0]);
    }),
    120_000
  );

  it.effect(
    "delivers the legacy deeplink object to the mounted layout and playlist dialog without replay",
    Effect.fnUntraced(function* () {
      const base = yield* makeRendererFixture("base", { revision: "4fadbb4a" });
      const expected = yield* base.run("app-deeplink-base");
      const candidate = yield* makeRendererFixture("candidate");
      const actual = yield* candidate.run("app-deeplink");
      const observations = (rows: typeof actual) =>
        A.filter(rows, (row) => A.isArray(row) && row[0] === "deeplink-observation");
      expect(observations(expected)).toHaveLength(2);
      expect(observations(actual)).toEqual(observations(expected));
    }),
    120_000
  );

  it.effect(
    "retains raw single-video metadata and selects the mounted starts and profile workflows",
    Effect.fnUntraced(function* () {
      const base = yield* makeRendererFixture("base", { revision: "4fadbb4a" });
      const expected = yield* base.run("app-video-base");
      const candidate = yield* makeRendererFixture("candidate");
      const actual = yield* candidate.run("app-video");
      const observations = (rows: typeof actual) =>
        A.filter(rows, (row) => A.isArray(row) && row[0] === "video-observation");
      expect(observations(expected)).toHaveLength(8);
      expect(observations(actual)).toEqual(observations(expected));
    }),
    120_000
  );

  it.effect(
    "preserves mounted row file fallback, deletion order and serial history retries",
    Effect.fnUntraced(function* () {
      const base = yield* makeRendererFixture("base", { revision: "4fadbb4a" });
      const expected = yield* base.run("app-files-base");
      const candidate = yield* makeRendererFixture("candidate");
      const actual = yield* candidate.run("app-files");
      const observations = (rows: typeof actual) =>
        A.filter(rows, (row) => A.isArray(row) && row[0] === "file-observation");
      expect(observations(expected)).toHaveLength(13);
      expect(observations(actual)).toEqual(observations(expected));
    }),
    120_000
  );

  it.effect(
    "keeps wrong-kind thumbnail scalars out of the cache and reaches the mounted error boundary",
    Effect.fnUntraced(function* () {
      const base = yield* makeRendererFixture("base", { revision: "4fadbb4a" });
      const candidate = yield* makeRendererFixture("candidate");
      for (const kind of ["false", "zero", "nan"]) {
        const scenario = `app-thumbnail-${kind}`;
        const expected = yield* base.run(`${scenario}-base`);
        const actual = yield* candidate.run(scenario);
        const observations = (rows: typeof actual) =>
          A.filter(rows, (row) => A.isArray(row) && row[0] === "thumbnail-classification");
        expect(observations(expected)).toHaveLength(1);
        expect(observations(actual)).toEqual(observations(expected));
      }
    }),
    120_000
  );

  it.effect(
    "preserves mounted account pricing, skill export and agent file actions",
    Effect.fnUntraced(function* () {
      const base = yield* makeRendererFixture("base", { revision: "4fadbb4a" });
      const expected = yield* base.run("app-settings-base");
      const candidate = yield* makeRendererFixture("candidate");
      const actual = yield* candidate.run("app-settings");
      const observations = (rows: typeof actual) =>
        A.filter(rows, (row) => A.isArray(row) && row[0] === "settings-observation");
      expect(observations(expected)).toHaveLength(6);
      expect(observations(actual)).toEqual(observations(expected));
    }),
    120_000
  );

  it.effect(
    "routes the mounted TikTok collection to the mapper without collection callbacks",
    Effect.fnUntraced(function* () {
      const base = yield* makeRendererFixture("base", { revision: "4fadbb4a" });
      const candidate = yield* makeRendererFixture("candidate");
      const dispatch = (rows: ReadonlyArray<ReturnType<typeof observe>>) =>
        A.filter(rows, (row) => A.isArray(row) && row[0] === "tiktok-collection-dispatch");
      const baseRows = yield* base.run("app-social-base");
      const candidateRows = yield* candidate.run("app-social");
      const expected = dispatch(baseRows);
      const actual = dispatch(candidateRows);
      expect(expected).toHaveLength(1);
      expect(actual).toEqual(expected);
    }),
    120_000
  );

  it.effect(
    "preserves mounted social mapping, gated enqueues and subscription controls",
    Effect.fnUntraced(function* () {
      const base = yield* makeRendererFixture("base", { revision: "4fadbb4a" });
      const expected = yield* base.run("app-social-base");
      const candidate = yield* makeRendererFixture("candidate");
      const actual = yield* candidate.run("app-social");
      const observations = (rows: typeof actual) =>
        A.filter(rows, (row) => A.isArray(row) && row[0] === "social-observation");
      expect(observations(expected)).toHaveLength(4);
      expect(observations(actual)).toEqual(observations(expected));
    }),
    120_000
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
