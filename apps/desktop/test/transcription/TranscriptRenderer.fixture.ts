import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Result from "effect/Result";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcSchema from "effect/rpc/RpcSchema";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as S from "effect/Schema";
import { expect } from "vitest";
import { makeDesktopDocument } from "../../src/renderer/src/runtime/DesktopAtomRuntime.entry.js";
import { Input, Output } from "../../src/renderer/src/transport/ElectronRpc.model.js";
import { DesktopTranscriptRpcs } from "../../src/shared/Desktop.rpc.js";
import type { Cut, Token } from "../../src/renderer/src/transport/DocumentDelivery.model.js";

const session = "transcript-renderer";
const epoch = "fixture";
const inputCodec = S.fromJsonString(Input);
const outputCodec = S.fromJsonString(Output);
const json = RpcSerialization.json;
/** Build an idle transcript detail for a given download.
 *
 * **Example** (Use the renderer fixture)
 *
 * ```ts
 * import { detail } from "./TranscriptRenderer.fixture.js"
 * detail("video").downloadTaskId // => "video"
 * ```
 *
 * @category fixtures
 * @since 0.0.0
 */
export const detail = (downloadTaskId: string) => ({
  downloadTaskId,
  error: null,
  listState: "none",
  record: null,
  rediarize: false,
  asrTier: null,
  sourceFilePath: null,
  sourceKind: null,
  sources: [],
  speakerCount: "auto",
  stage: null,
  stageHistory: [],
  title: null,
  transcriptId: null,
  transcriptionTaskId: null,
  updatedAt: 0,
});
/** Pair a successful fixture result with any supplied delivery cuts.
 *
 * **Example** (Use the renderer fixture)
 *
 * ```ts
 * import { completion } from "./TranscriptRenderer.fixture.js"
 * completion({ value: 2 }).exit.value // => 2
 * ```
 *
 * @category fixtures
 * @since 0.0.0
 */
export const completion = ({ value, cuts = [] }: { readonly value: unknown; readonly cuts?: ReadonlyArray<Cut> }) => ({
  exit: { _tag: "Success" as const, value },
  cuts,
});
/** Test the production renderer Protocol with a deterministic preload bridge.
 *
 * **Example** (Use the renderer fixture)
 *
 * ```ts
 * import { makeBridgeHarness } from "./TranscriptRenderer.fixture.js"
 * export const fixture = () => makeBridgeHarness()
 * ```
 *
 * @category fixtures
 * @since 0.0.0
 */
export const makeBridgeHarness = (mounted = true) => {
  let receive: ((frame: unknown) => void) | undefined;
  const frames: Input[] = [];
  let serial = 0;
  const request = (tag: string, index = 0) => {
    const frame = A.filter(frames, (frame) => frame.message._tag === "Request" && frame.message.tag === tag)[index];
    if (frame === undefined || frame.message._tag !== "Request") throw new Error(`Missing request ${tag} [${index}]`);
    const rpc = DesktopTranscriptRpcs.requests.get(tag);
    if (rpc === undefined) throw new Error(`Missing schema ${tag}`);
    const id = frame.message.id;
    const address = { session, client: frame.client };
    const payload = Result.getOrThrow(S.decodeUnknownResult(json.codecFor(rpc.payloadSchema))(frame.message.payload));
    const streamSchema = rpc.successSchema;
    const send = (message: unknown) =>
      receive?.(S.encodeUnknownResult(outputCodec)({ ...address, message }).pipe(Result.getOrThrow));
    const sendChunk = (value: unknown) => {
      if (!RpcSchema.isStreamSchema(streamSchema)) throw new Error(`Expected stream ${tag}`);
      const item = Result.getOrThrow(S.encodeUnknownResult(json.codecFor(streamSchema.success))(value));
      send({ _tag: "Chunk", requestId: id, values: [item] });
    };
    return {
      id,
      client: frame.client,
      payload,
      reply: (value: unknown) => {
        const exit = Exit.succeed(value).pipe(
          S.encodeUnknownResult(json.codecFor(Rpc.exitSchema(rpc))),
          Result.getOrThrow
        );
        send({ _tag: "Exit", requestId: id, exit });
      },
      register: (family: string) => {
        const token: Token = {
          document: session,
          generation: 1,
          client: String(frame.client),
          family,
          serial: ++serial,
        };
        sendChunk({ _tag: "Registered", token, epoch });
        return token;
      },
      observe: (token: Token, sequence: number, value: unknown) =>
        sendChunk({ _tag: "Observation", token, epoch, sequence, value }),
    };
  };
  const document = makeDesktopDocument({
    sendLog: () => {},
    bridge: {
      connect: () => Promise.resolve({ session, generation: 1, version: 1, ...(mounted ? { transcript: true } : {}) }),
      subscribe: (next) => {
        receive = next;
        return () => {
          receive = undefined;
        };
      },
      disconnect: () => {},
      send: (raw) => {
        frames.push(Result.getOrThrow(S.decodeResult(inputCodec)(raw)));
      },
    },
  });
  return { document, epoch, frames, request };
};
/** Yield one short turn to the renderer scheduler.
 *
 * **Example** (Use the renderer fixture)
 *
 * ```ts
 * import { tick } from "./TranscriptRenderer.fixture.js"
 * export const pause = tick
 * ```
 *
 * @category fixtures
 * @since 0.0.0
 */
export const tick = Effect.sleep("2 millis");
/** Wait for a renderer milestone with a bounded number of scheduler turns.
 *
 * **Example** (Use the renderer fixture)
 *
 * ```ts
 * import { until } from "./TranscriptRenderer.fixture.js"
 * export const ready = until(() => true)
 * ```
 *
 * @category fixtures
 * @since 0.0.0
 */
export const until = Effect.fnUntraced(function* (condition: () => boolean, label?: string) {
  for (let attempts = 0; attempts < 100 && !condition(); attempts++) yield* tick;
  expect(condition(), label).toBe(true);
});
/** Check whether the bridge received enough requests for one procedure.
 *
 * **Example** (Use the renderer fixture)
 *
 * ```ts
 * import { hasTag } from "./TranscriptRenderer.fixture.js"
 * hasTag({ frames: [], tag: "Transcript.Start" }) // => false
 * ```
 *
 * @category fixtures
 * @since 0.0.0
 */
export const hasTag = ({
  frames,
  tag,
  count = 1,
}: {
  readonly frames: ReadonlyArray<Input>;
  readonly tag: string;
  readonly count?: number;
}) => A.filter(frames, (frame) => frame.message._tag === "Request" && frame.message.tag === tag).length >= count;
