import { writeSync } from "node:fs";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as P from "effect/Predicate";
import * as S from "effect/Schema";
import { BoundaryDecodeError, HostFailure } from "../../../transcription/src/Transcription.errors.js";
import { makeBlockingWorkerOutputLayer } from "../../../transcription/src/WorkerOutput.layer.js";

const drainWait = new Int32Array(new SharedArrayBuffer(4));
const json = S.encodeUnknownSync(S.fromJsonString(S.Unknown));
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const systemFailure = (cause: unknown) =>
  HostFailure.make({ operation: "stdout", cause, legacyMessage: message(cause) });

/** Configure the inherited stdout pipe before installing the worker's listeners. */
export const setBlockingWorkerStdout = (): void => {
  const handle: unknown = Reflect.get(process.stdout, "_handle");
  if (P.hasProperty(handle, "setBlocking") && P.isFunction(handle.setBlocking)) {
    Reflect.apply(handle.setBlocking, handle, [true]);
  }
};

const write = (text: string): void => {
  const bytes = Buffer.from(text, "utf8");
  let offset = 0;
  while (offset < bytes.length) {
    let count: number;
    try {
      count = writeSync(1, bytes, offset, bytes.length - offset);
    } catch (error) {
      if (!P.hasProperty(error, "code") || (error.code !== "EAGAIN" && error.code !== "EWOULDBLOCK")) throw error;
      Atomics.wait(drainWait, 0, 0, 1);
      continue;
    }
    if (!Number.isFinite(count) || count <= 0) {
      throw new Error(`stdout write failed at ${offset}/${bytes.length}`);
    }
    offset += count;
  }
};

/** Delivers each complete NDJSON frame before the worker resumes recognition. */
export const WorkerNodeOutput = makeBlockingWorkerOutputLayer({
  write: (text) => Effect.try({ try: () => write(text), catch: systemFailure }),
  flush: Effect.callback((resume) => {
    process.stdout.write("", () => resume(Effect.void));
  }),
});

/** Observe data at the original Node stream boundary and keep its UTF-8 decoder. */
export const subscribeWorkerInput = (receive: (chunk: string) => void): (() => void) => {
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", receive);
  return () => {
    process.stdin.off("data", receive);
  };
};

/** Send the original terminal diagnostic even when the Effect graph cannot continue. */
export const exitWorkerFailure = (error: unknown): never => {
  const original = Cause.isCause(error) ? Cause.squash(error) : error;
  const wrapped = original instanceof HostFailure ? original.cause : original;
  const reason = Cause.isCause(wrapped) ? Cause.squash(wrapped) : wrapped;
  const diagnostic = reason instanceof BoundaryDecodeError ? reason.legacyMessage : message(reason);
  try {
    write(`${json({ type: "error", message: diagnostic })}\n`);
  } catch {
    // The inherited pipe may already be gone.
  }
  return process.exit(1);
};

/** Give a worker preparation rejection its original chance to be adopted. */
export const beforeUnhandledWorkerPreparation = Effect.callback<void>((resume) => {
  const turn = setImmediate(() => resume(Effect.void));
  return Effect.sync(() => clearImmediate(turn));
});
