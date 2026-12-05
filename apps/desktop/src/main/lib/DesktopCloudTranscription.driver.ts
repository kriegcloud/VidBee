import * as A from "effect/Array";
import * as P from "effect/Predicate";
import type { CloudAccepted, CloudCatalog } from "../../shared/Transcript.model.js";

// These unchecked views are confined to the property reads the HTTP boundary
// historically performed. Returning the input preserves receivers and getters.
function observeCatalog(value: unknown): CloudCatalog;
function observeCatalog(value: unknown): unknown {
  return value;
}

type ClipBody = CloudAccepted & { readonly error?: string; readonly code?: string; readonly status?: number };
function observeClip(value: unknown): ClipBody;
function observeClip(value: unknown): unknown {
  return value;
}

const isArray = (value: unknown): boolean => A.isArray(value);

/** Read and validate a raw cloud catalog in its original observation order.
 * **Example** (Retain a catalog's unchecked extra fields)
 * ```ts
 * import { readCloudCatalog } from "./DesktopCloudTranscription.driver.js"
 * const catalog = { defaultModelId: "a", models: [{ id: "a", name: "A", creditsPerSecond: 1 }], metadata: null }
 * readCloudCatalog(catalog) === catalog // => true
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const readCloudCatalog = (raw: unknown): CloudCatalog => {
  const catalog = observeCatalog(raw);
  if (
    !isArray(catalog.models) ||
    catalog.models.length === 0 ||
    catalog.models.length > 50 ||
    !A.some(catalog.models, (model) => model.id === catalog.defaultModelId) ||
    A.some(
      catalog.models,
      (model) =>
        !P.isString(model.id) ||
        !P.isString(model.name) ||
        !Number.isSafeInteger(model.creditsPerSecond) ||
        model.creditsPerSecond <= 0
    )
  )
    throw new Error("Invalid Cloud transcription catalog");
  return catalog;
};

/** Read a decoded clip with exactly the original property and header order.
 * **Example** (Accept a response without checking optional language metadata)
 * ```ts
 * import { readCloudClip } from "./DesktopCloudTranscription.driver.js"
 * const body = { requestId: "clip", modelId: "model", text: "word", credits: 1, language: 5 }
 * readCloudClip({ requestId: "clip", modelId: "model", response: new Response(), raw: body }) === body // => true
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const readCloudClip = ({
  requestId,
  modelId,
  response,
  raw,
}: {
  readonly requestId: string;
  readonly modelId: string;
  readonly response: Response;
  readonly raw: unknown;
}): CloudAccepted => {
  const body = observeClip(raw);
  if (!response.ok) {
    throw Object.assign(new Error(body.error ?? "Cloud transcription failed"), {
      code: body.code,
      status: response.status,
      retryAfterMs: Number(response.headers.get("Retry-After")) * 1000,
    });
  }
  if (
    body.requestId !== requestId ||
    body.modelId !== modelId ||
    !P.isString(body.text) ||
    !Number.isSafeInteger(body.credits) ||
    body.credits < 0
  )
    throw new Error("Invalid Cloud transcription response");
  return body;
};

/** Read the package checkpoint retry observations without changing the thrown value.
 * **Example** (Identify a conflicting reservation)
 * ```ts
 * import { readCloudRetryFailure } from "./DesktopCloudTranscription.driver.js"
 * readCloudRetryFailure({ code: "AI_TRANSCRIPTION_FAILED", status: 409 }).conflict // => true
 * ```
 * @category drivers
 * @since 0.0.0
 */
export const readCloudRetryFailure = (raw: unknown) => {
  const failure = observeClip(raw);
  return { failedReservation: failure.code === "AI_TRANSCRIPTION_FAILED", conflict: failure.status === 409 };
};
