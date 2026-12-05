import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as R from "effect/Record";
import * as S from "effect/Schema";
import * as Scope from "effect/Scope";
import { TranscriptOperationError } from "../transport/census/Transcript.errors.js";
import { makeTranscriptClient } from "./TranscriptClient.service.js";
import type { Token } from "../transport/DocumentDelivery.model.js";
import type { makeDesktopDocument } from "./DesktopAtomRuntime.entry.js";

type DesktopDocument = ReturnType<typeof makeDesktopDocument>;
type Routes = ReturnType<typeof bindRoutes>;

const bindRoutes = (document: DesktopDocument, transcript: ReturnType<typeof makeTranscriptClient>) => {
  const run =
    <Args extends ReadonlyArray<unknown>, A, E>(name: string, call: (...args: Args) => Effect.Effect<A, E>) =>
    (...args: Args): Promise<A> =>
      document.owner.invokePromise(
        Effect.suspend(() => call(...args)),
        (error) =>
          S.is(TranscriptOperationError)(error)
            ? new Error(`Error invoking remote method 'transcript.${name}': ${error.legacyName}: ${error.message}`)
            : error
      );
  const rpc = transcript.rpc;
  const actions = {
    getCloudModels: run("getCloudModels", rpc.getCloudModels),
    getForDownload: run("getForDownload", rpc.getForDownload),
    getDetail: run("getDetail", rpc.getDetail),
    getPlaybackCues: run("getPlaybackCues", rpc.getPlaybackCues),
    getSourceCues: run("getSourceCues", rpc.getSourceCues),
    getStatusMap: run("getStatusMap", rpc.getStatusMap),
    importLocal: run("importLocal", rpc.importLocal),
    start: run("start", rpc.start),
    rediarize: run("rediarize", rpc.rediarize),
    selectSource: run("selectSource", rpc.selectSource),
    retry: run("retry", rpc.retry),
    cancel: run("cancel", rpc.cancel),
    getModelStatus: run("getModelStatus", rpc.getModelStatus),
    getModelPrepStatus: run("getModelPrepStatus", rpc.getModelPrepStatus),
    redownloadModels: run("redownloadModels", rpc.redownloadModels),
    getPartials: run("getPartials", rpc.getPartials),
    ensureTier: run("ensureTier", rpc.ensureTier),
    setTier: run("setTier", rpc.setTier),
    deleteTier: run("deleteTier", rpc.deleteTier),
    cancelTier: run("cancelTier", rpc.cancelTier),
    upgrade: run("upgrade", rpc.upgrade),
    updateSegment: run("updateSegment", rpc.updateSegment),
    deleteSegments: run("deleteSegments", rpc.deleteSegments),
    insertSegment: run("insertSegment", rpc.insertSegment),
    exportVideo: run("exportVideo", rpc.exportVideo),
    cancelVideoExport: run("cancelVideoExport", rpc.cancelVideoExport),
  };
  const invocations = R.fromEntries(A.map(R.toEntries(actions), ([name, invoke]) => [`transcript.${name}`, invoke]));
  return {
    actions,
    invocations,
    importLocal: actions.importLocal,
    events: (channel: string) => {
      const observer = transcript.observe(channel);
      if (observer === undefined) return;
      const { listeners, registered, stop } = observer;
      return {
        on: (_channel: string, callback: (...args: ReadonlyArray<unknown>) => void) => {
          const wrapper = listeners.on(channel, callback);
          // The stream reports failures itself. The next fresh read can register a new generation.
          const ready: Effect.Effect<Token, Effect.Error<ReturnType<typeof registered>>> = registered();
          document.runtime.runFork(Effect.ignore(ready));
          return wrapper;
        },
        removeListener: (_channel: string, wrapper: (...args: ReadonlyArray<unknown>) => void) => {
          listeners.removeListener(channel, wrapper);
          if (stop !== undefined && !listeners.hasListeners()) document.runtime.runFork(stop());
        },
      };
    },
  };
};

const bindings = new WeakMap<DesktopDocument, Promise<Routes | undefined>>();

/**
 * Borrow the visible capability client and route positional view callbacks to its registered observations.
 *
 * **Example** (Install the binding before mounting the visible views)
 *
 * ```ts
 * import { makeTranscriptBinding } from "./TranscriptBinding.entry.js"
 * export const acquire = makeTranscriptBinding
 * ```
 *
 * @category runtime
 * @since 0.0.0
 */
export const makeTranscriptBinding = (document: DesktopDocument): Promise<Routes | undefined> => {
  const existing = bindings.get(document);
  if (existing !== undefined) return existing;
  const acquiring = document.owner
    .invokePromise(
      document.capabilityGraph.pipe(
        Effect.flatMap(({ capabilities, foundation }) => {
          if (!foundation.transport.transcriptMounted) return Effect.undefined;
          const transcript = makeTranscriptClient({
            client: capabilities.client,
            transport: foundation.transport,
            documentScope: document.runtime.scope,
            downloadsToken: capabilities.downloadsToken,
          });
          return Scope.addFinalizer(document.runtime.scope, transcript.close).pipe(
            Effect.as(bindRoutes(document, transcript))
          );
        })
      )
    )
    .catch((error: unknown) => {
      bindings.delete(document);
      throw error;
    });
  bindings.set(document, acquiring);
  return acquiring;
};
