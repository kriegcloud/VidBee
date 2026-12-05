import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import * as Struct from "effect/Struct";
import { measureValue } from "../../renderer/src/transport/ElectronRpc.model.js";
import { TranscriptCapabilityRpcs } from "../../shared/Desktop.rpc.js";
import { failure } from "../../shared/DocumentDelivery.errors.js";
import { sameToken } from "../../shared/DocumentDelivery.model.js";
import { toTranscriptOperationError } from "../lib/DesktopTranscript.errors.js";
import { DesktopTranscript } from "../lib/DesktopTranscript.service.js";
import { OnForcedTranscriptRetry } from "../lib/TranscriptHost.layer.js";
import { ApplicationOperations } from "../runtime/ApplicationOperations.service.js";
import { ElectronRpcServer } from "./ElectronRpcServer.layer.js";
import { DownloadsFamily, TranscriptFamily } from "./RegistrationPolicy.model.js";
import type { DeliveryError } from "../../shared/DocumentDelivery.errors.js";
import type { Cut, Token } from "../../shared/DocumentDelivery.model.js";
import type { Dependencies } from "../../shared/Transcript.rpc.js";
import type { makeDownloadsStreams } from "../DownloadsStreams.service.js";
import type { makeFoundationEvents } from "../FoundationEvents.service.js";
import type { MainFailure } from "../lib/DesktopTranscript.errors.js";

const families = {
  changes: TranscriptFamily,
  downloads: DownloadsFamily,
  models: "transcript.models",
  exportProgress: "transcript.export",
  agent: "ai.agent",
  account: "account.credits",
  settings: "settings",
} as const satisfies Record<keyof Dependencies, string>;
type Key = keyof Dependencies;
type Headers = Readonly<Record<string, string>>;

const change = ["changes"] as const;
const models = ["models"] as const;
const changeAndAgent = ["changes", "agent"] as const;
const admission = ["changes", "downloads", "models", "agent"] as const;
const forced = [...admission, "account"] as const;

const complete = <A>(outcome: Result.Result<A, MainFailure>, cuts: ReadonlyArray<Cut>) => ({
  cuts,
  exit: Result.isSuccess(outcome)
    ? { _tag: "Success" as const, value: outcome.success }
    : { _tag: "Failure" as const, error: toTranscriptOperationError(outcome.failure) },
});

/** Bind transcript operations and their dependency watchers to the authenticated document.
 * **Example** (Create the handler layer)
 * ```ts
 * import { transcriptDeliveryLayer } from "./TranscriptDelivery.layer.js"
 * const makeLayer = transcriptDeliveryLayer
 * ```
 * @category layers
 * @since 0.0.0
 */
export const transcriptDeliveryLayer = ({
  streams,
  events,
}: {
  readonly streams: ReturnType<typeof makeDownloadsStreams>;
  readonly events: ReturnType<typeof makeFoundationEvents>;
}) =>
  TranscriptCapabilityRpcs.toLayer(
    Effect.gen(function* () {
      const desktop = yield* DesktopTranscript;
      const server = yield* ElectronRpcServer;
      const operations = yield* ApplicationOperations;
      const run = Effect.fnUntraced(function* <A>(
        headers: Headers,
        dependencies: Dependencies,
        keys: ReadonlyArray<Key>,
        required: readonly [Key, Token] | undefined,
        body: Effect.Effect<A, MainFailure>,
        retry = false
      ) {
        const lease = yield* server.requestLease(headers);
        const candidates = Struct.keys(families);
        let capture: Effect.Effect<ReadonlyArray<Cut>, DeliveryError> = Effect.succeed([]);
        let forcedRetry = false;
        let accountCapture: Effect.Effect<ReadonlyArray<Cut>, DeliveryError> = Effect.succeed([]);
        if (required !== undefined || A.some(candidates, (key) => dependencies[key] !== undefined)) {
          const owner = yield* streams.activeOwner(headers);
          const tokens: Token[] = [];
          if (required !== undefined) {
            const [key, token] = required;
            yield* owner.requireFamily(token, families[key]);
            const duplicate = dependencies[key];
            if (duplicate !== undefined && !sameToken({ left: token, right: duplicate }))
              return yield* failure("RegistrationClosed");
            tokens.push(token);
          }
          for (const key of candidates) {
            const token = dependencies[key];
            if (token === undefined || key === required?.[0]) continue;
            yield* owner.requireFamily(token, families[key]);
            if (retry && key === "account") {
              const credit = yield* owner.bind([token], "retain-clean-closure");
              accountCapture = credit.capture;
            } else if (A.contains(keys, key)) tokens.push(token);
          }
          const bound = yield* owner.bind(tokens, "retain-clean-closure");
          capture = bound.capture;
        }
        const operation = yield* operations.accept<ReturnType<typeof complete<A>>, DeliveryError>({
          originAccount: Str.split(lease.request.session, "/")[0] ?? "",
          reserveBytes: 4096,
          run: Effect.fnUntraced(function* (handle) {
            const exit = yield* Effect.exit(
              Effect.gen(function* () {
                const action = retry
                  ? body.pipe(
                      Effect.provideService(
                        OnForcedTranscriptRetry,
                        Effect.sync(() => {
                          forcedRetry = true;
                        })
                      )
                    )
                  : body;
                const outcome = yield* Effect.result(action);
                const primaryCuts = yield* capture;
                const cuts = forcedRetry ? [...primaryCuts, ...(yield* accountCapture)] : primaryCuts;
                const reply = complete(outcome, cuts);
                const bytes = measureValue(reply);
                if (bytes === undefined) return yield* failure("ObservationCapacity");
                if (bytes > 4096) yield* handle.grow(bytes - 4096);
                return reply;
              })
            );
            yield* handle.complete(exit).pipe(Effect.orDie);
          }),
        });
        return yield* Effect.flatten(operation.logical);
      });
      const watch = <A>(
        headers: Headers,
        key: Key,
        source: { readonly listen: (id: string, publish: (value: A) => void, reject: () => void) => () => void },
        capacity: number
      ) =>
        Stream.unwrap(
          Effect.map(server.requestLease(headers), (lease) =>
            streams.watchFamily<A>(
              headers,
              families[key],
              (publish, reject) => source.listen(Str.split(lease.request.session, "/")[0] ?? "", publish, reject),
              { capacity, terminateOnOverflow: true, replacePending: key === "models" }
            )
          )
        );
      return {
        "Transcript.GetCloudModels": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            [],
            undefined,
            Effect.suspend(() => desktop["Transcript.GetCloudModels"](input))
          ),
        "Transcript.GetForDownload": ({ dependencies, token, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            admission,
            ["changes", token],
            Effect.suspend(() => desktop["Transcript.GetForDownload"](input))
          ),
        "Transcript.GetDetail": ({ dependencies, token, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            change,
            ["changes", token],
            Effect.suspend(() => desktop["Transcript.GetDetail"](input))
          ),
        "Transcript.GetPlaybackCues": ({ dependencies, token, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            change,
            ["changes", token],
            Effect.suspend(() => desktop["Transcript.GetPlaybackCues"](input))
          ),
        "Transcript.GetSourceCues": ({ dependencies, token, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            change,
            ["changes", token],
            Effect.suspend(() => desktop["Transcript.GetSourceCues"](input))
          ),
        "Transcript.GetStatusMap": ({ dependencies, token, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            ["changes", "downloads"],
            ["changes", token],
            Effect.suspend(() => desktop["Transcript.GetStatusMap"](input))
          ),
        "Transcript.ImportLocal": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            admission,
            undefined,
            Effect.suspend(() => desktop["Transcript.ImportLocal"](input))
          ),
        "Transcript.Start": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            input.force === true ? forced : admission,
            undefined,
            Effect.suspend(() => desktop["Transcript.Start"](input))
          ),
        "Transcript.Rediarize": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            forced,
            undefined,
            Effect.suspend(() => desktop["Transcript.Rediarize"](input))
          ),
        "Transcript.SelectSource": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            admission,
            undefined,
            Effect.suspend(() => desktop["Transcript.SelectSource"](input))
          ),
        "Transcript.Retry": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            forced,
            undefined,
            Effect.suspend(() => desktop["Transcript.Retry"](input)),
            true
          ),
        "Transcript.Cancel": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            forced,
            undefined,
            Effect.suspend(() => desktop["Transcript.Cancel"](input))
          ),
        "Transcript.GetModelStatus": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            models,
            undefined,
            Effect.suspend(() => desktop["Transcript.GetModelStatus"](input))
          ),
        "Transcript.GetModelPrepStatus": ({ dependencies, token, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            models,
            ["models", token],
            Effect.suspend(() => desktop["Transcript.GetModelPrepStatus"](input))
          ),
        "Transcript.RedownloadModels": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            models,
            undefined,
            Effect.suspend(() => desktop["Transcript.RedownloadModels"](input))
          ),
        "Transcript.GetPartials": ({ dependencies, token, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            change,
            ["changes", token],
            Effect.suspend(() => desktop["Transcript.GetPartials"](input))
          ),
        "Transcript.EnsureTier": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            admission,
            undefined,
            Effect.suspend(() => desktop["Transcript.EnsureTier"](input))
          ),
        "Transcript.SetTier": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            admission,
            undefined,
            Effect.suspend(() => desktop["Transcript.SetTier"](input))
          ),
        "Transcript.DeleteTier": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            models,
            undefined,
            Effect.suspend(() => desktop["Transcript.DeleteTier"](input))
          ),
        "Transcript.CancelTier": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            admission,
            undefined,
            Effect.suspend(() => desktop["Transcript.CancelTier"](input))
          ),
        "Transcript.Upgrade": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            forced,
            undefined,
            Effect.suspend(() => desktop["Transcript.Upgrade"](input))
          ),
        "Transcript.UpdateSegment": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            changeAndAgent,
            undefined,
            Effect.suspend(() => desktop["Transcript.UpdateSegment"](input))
          ),
        "Transcript.DeleteSegments": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            changeAndAgent,
            undefined,
            Effect.suspend(() => desktop["Transcript.DeleteSegments"](input))
          ),
        "Transcript.InsertSegment": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            changeAndAgent,
            undefined,
            Effect.suspend(() => desktop["Transcript.InsertSegment"](input))
          ),
        "Transcript.ExportVideo": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            ["exportProgress"],
            undefined,
            Effect.suspend(() => desktop["Transcript.ExportVideo"](input))
          ),
        "Transcript.CancelVideoExport": ({ dependencies, ...input }, { headers }) =>
          run(
            headers,
            dependencies,
            [],
            undefined,
            Effect.suspend(() => desktop["Transcript.CancelVideoExport"](input))
          ),
        "Transcript.WatchChanges": (_payload, { headers }) => watch(headers, "changes", events.transcriptChanges, 1024),
        "Transcript.WatchModels": (_payload, { headers }) => watch(headers, "models", events.transcriptModels, 1),
        "Transcript.WatchExportProgress": (_payload, { headers }) =>
          watch(headers, "exportProgress", events.transcriptExport, 256),
        "Ai.WatchAgentEvents": (_payload, { headers }) => watch(headers, "agent", events.agentEvents, 256),
        "Account.WatchCreditsUpdated": (_payload, { headers }) => watch(headers, "account", events.accountCredits, 256),
      };
    })
  );
