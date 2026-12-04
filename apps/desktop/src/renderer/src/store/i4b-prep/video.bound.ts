import { atom } from "jotai";
import { makeVideoProjection } from "./video.strict.js";
import type { MetadataSession, VideoInfoCommandResult } from "../Metadata.atoms.js";

/**
 * Bind the dialog state transitions to a borrowed MetadataSession.
 *
 * **Example** (Borrow the document session)
 *
 * ```ts
 * import { makeBoundVideo } from "./video.bound.js"
 * import { makeMetadataSession } from "../Metadata.atoms.js"
 * const video = makeBoundVideo(makeMetadataSession())
 * void video.begin
 * ```
 *
 * @category atoms
 * @since 0.0.0
 */
export const makeBoundVideo = (session: MetadataSession) => {
  const { revision, ...projection } = makeVideoProjection(session);
  const begin = () => {
    const requestId = session.beginRequest();
    session.beginLoading();
    return requestId;
  };
  const publish = (input: {
    readonly requestId: number;
    readonly result: VideoInfoCommandResult;
    readonly url: string;
    readonly fetchFailed: () => string;
  }) => {
    const { requestId, result, url, fetchFailed } = input;
    const published = session.publish(requestId, result, url, "");
    if (session.isCurrentRequest(requestId) && published.error === "") {
      session.fail(requestId, fetchFailed());
    }
  };
  const clear = atom(null, (_get, set) => {
    session.clear();
    set(revision, (current) => current + 1);
  });
  return {
    ...projection,
    revision,
    begin,
    publish,
    fail: (requestId: number, error: unknown) =>
      session.fail(requestId, error instanceof Error ? error.message : "Failed to fetch video info"),
    finish: (requestId: number) => {
      if (session.isCurrentRequest(requestId) === false) return false;
      session.finish(requestId);
      return true;
    },
    clearVideoInfoAtom: clear,
  };
};
