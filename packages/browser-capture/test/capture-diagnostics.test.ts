import { describe, expect, it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as R from "effect/Record";
import * as Str from "effect/String";
import * as Errors from "../src/Capture.errors.js";
import {
  attachReport,
  classifiedFailure,
  describeFailure,
  failureCode,
  makeTimeline,
  reportOf,
  timelineLine,
} from "../src/CaptureDiagnostics.js";

const named = (name: string, message: string, code?: string) =>
  Object.assign(new Error(message), { name }, code === undefined ? {} : { code });
const host = (operation: string, cause: Error) =>
  Errors.HostFailure.make({ operation, cause, legacyMessage: cause.message });

describe("failure codes", () => {
  it.each([
    [
      "page.goto",
      named("Error", "page.goto: Target page, context or browser has been closed"),
      "browser-closed",
      "unknown",
    ],
    ["response.json", named("TargetClosedError", "gone"), "browser-closed", "unknown"],
    [
      "page.goto",
      named("TimeoutError", "page.goto: Timeout 45000ms exceeded."),
      "navigation-timeout",
      "network-transient",
    ],
    [
      "page.goto",
      named("Error", "page.goto: net::ERR_NAME_NOT_RESOLVED at x"),
      "navigation-network",
      "network-transient",
    ],
    ["page.goto", named("Error", "page.goto: net::ERR_ABORTED at x"), "navigation-failed", "unknown"],
    [
      "chromium.launchPersistentContext",
      named("Error", "Target page, context or browser has been closed"),
      "browser-launch-failed",
      "unknown",
    ],
    [
      "chromium.launchPersistentContext",
      named("Error", "Failed to create a ProcessSingleton for your profile directory."),
      "browser-profile-in-use",
      "unknown",
    ],
    ["media copy", named("Error", "write", "ENOSPC"), "disk-full", "disk-full"],
    ["mkdir", named("Error", "mkdir", "EACCES"), "permission-denied", "permission-denied"],
    ["copy media", named("Error", "read", "ECONNRESET"), "media-network", "network-transient"],
    ["copy media", named("Error", "short write"), "media-transfer-failed", "unknown"],
    ["publish media", named("Error", "publish"), "publish-failed", "unknown"],
    ["write", named("Error", "Page has been closed"), "host-failure", "unknown"],
  ] as const)("%s: %s", (operation, cause, code, category) => {
    const failure = host(operation, cause);
    expect(failureCode(failure)).toBe(code);
    expect(classifiedFailure(code, "message", undefined).category).toBe(category);
  });

  it("never takes a failure without sign-in evidence for one", () => {
    const failures = [
      new Error("callback defect"),
      Errors.MediaUnavailable.make({ operation: "media", legacyMessage: "no evidence" }),
      Errors.ProfileUnavailable.make({ operation: "profile", legacyMessage: "no evidence" }),
      Errors.ProfileBusy.make({ operation: "profile", legacyMessage: "busy" }),
      Errors.MediaTransferFailure.make({ operation: "media", legacyMessage: "x", code: "media-denied" }),
    ];
    for (const failure of failures)
      expect(classifiedFailure(failureCode(failure), "message", undefined).category).toBe("unknown");
    expect(classifiedFailure("signed-out", "message", undefined).category).toBe("auth-required");
  });

  it("removes addresses and credentials from the task message", () => {
    const { rawMessage } = classifiedFailure(
      "navigation-timeout",
      'Timeout\n - navigating to "https://user:pw@onlyfans.com/1/name?token=abc", waiting',
      undefined
    );
    expect(rawMessage).toBe('Timeout\n - navigating to "<address>", waiting');
  });
});

describe("timeline", () => {
  it("prints plain tokens only", () => {
    expect(timelineLine("x", { ok: true, none: undefined, url: "https://a.example/?t=1", name: "two words" })).toBe(
      "[capture] op=x ok=true url=<redacted> name=<redacted>"
    );
    const cause = named("Error", "page.goto: net::ERR_FAILED at https://private.example/", "ECONNRESET");
    expect(describeFailure(host("page.goto", cause))).toEqual({
      error: "HostFailure",
      at: "page.goto",
      cause: "Error",
      errno: "ECONNRESET",
      net: "ERR_FAILED",
    });
  });

  it("keeps the first and latest events within the stored tail", () => {
    const timeline = makeTimeline(100);
    const wide = R.fromEntries(A.map(A.range(1, 9), (key) => [`k${key}`, Str.repeat(64)("a")]));
    for (const index of A.range(1, 500)) timeline.record(100 + index, "step", { index, ...wide });
    const lines = timeline.lines();
    expect(lines).toHaveLength(32);
    expect(lines[0]).toMatch(/^\[capture\] op=step t=1 index=1 /);
    expect(lines[8]).toBe("[capture] op=omitted events=469");
    expect(lines.at(-1)).toMatch(/^\[capture\] op=step t=500 index=500 /);
    // The executor adds two lines of its own.
    expect(A.join(lines, "\n").length + 2 * 221).toBeLessThanOrEqual(8 * 1024);
  });

  it("finds the report through the raw cause that a legacy Promise boundary passes on", () => {
    const raw = new Error("page.goto: Page crashed");
    attachReport({ cause: Cause.fail(host("page.goto", raw)), lines: ["[capture] op=x"] });
    expect(reportOf(Cause.fail(host("profile download", raw)))).toEqual({
      code: "browser-closed",
      lines: ["[capture] op=x"],
    });
  });
});
