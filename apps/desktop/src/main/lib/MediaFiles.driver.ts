import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as S from "effect/Schema";
import { DownloadsFailure } from "../../shared/Downloads.model.js";
import { MainFailure } from "./MainFailure.errors.js";

/**
 * Text of a thrown host value, used as the legacy message on `MainFailure`.
 *
 * **Example** (Read an error message)
 *
 * ```ts
 * import { messageOf } from "./MediaFiles.driver.js"
 * messageOf(new Error("filesystem")) === "filesystem"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const messageOf = (original: unknown): string =>
  original instanceof Error ? original.message : String(original);

const carryBody = (operation: string, original: unknown): MainFailure =>
  MainFailure.make({ operation, legacyMessage: messageOf(original), original });

/**
 * Carries a host failure without replacing the thrown value.
 *
 * **Example** (Keep the thrown filesystem error)
 *
 * ```ts
 * import { carry } from "./MediaFiles.driver.js"
 * const original = Object.assign(new Error("filesystem"), { code: "EIO" });
 * carry("stat", original).original === original
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export const carry: {
  (original: unknown): (operation: string) => MainFailure;
  (operation: string, original: unknown): MainFailure;
} = Object.defineProperty(dual(2, carryBody), "name", { value: "carry" });

const carryMappedBody = (operation: string, original: unknown): MainFailure =>
  carry(operation, new Error(messageOf(original)));

/**
 * Forbidden mapping. Replacing the thrown value drops legacy identity.
 *
 * **Example** (A mapped carrier is a different object)
 *
 * ```ts
 * import { carryMapped } from "./MediaFiles.driver.js"
 * const original = new Error("filesystem");
 * carryMapped("stat", original).legacyMessage === "filesystem"
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export const carryMapped: {
  (original: unknown): (operation: string) => MainFailure;
  (operation: string, original: unknown): MainFailure;
} = Object.defineProperty(dual(2, carryMappedBody), "name", { value: "carryMapped" });

const tryHostBody = <A>(operation: string, run: () => Promise<A>): Effect.Effect<A, MainFailure> =>
  Effect.tryPromise({ try: run, catch: (original) => carry(operation, original) });

/**
 * Runs one host promise and stores its rejection as the same value.
 *
 * **Example** (Name the driver helper)
 *
 * ```ts
 * import { tryHost } from "./MediaFiles.driver.js"
 * tryHost.name === "tryHost"
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const tryHost: {
  <A>(run: () => Promise<A>): (operation: string) => Effect.Effect<A, MainFailure>;
  <A>(operation: string, run: () => Promise<A>): Effect.Effect<A, MainFailure>;
} = Object.defineProperty(dual(2, tryHostBody), "name", { value: "tryHost" });

/**
 * Legacy facade value. A carried failure exposes the thrown object; anything else stays itself.
 *
 * **Example** (Unwrap the thrown filesystem error)
 *
 * ```ts
 * import { carry, unwrapLegacy } from "./MediaFiles.driver.js"
 * const original = new Error("filesystem");
 * unwrapLegacy(carry("write", original)) === original
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const unwrapLegacy = (error: unknown): unknown => (S.is(MainFailure)(error) ? error.original : error);

const adaptFilesFailureBody = (failure: MainFailure, cut: () => void): DownloadsFailure => {
  cut();
  return DownloadsFailure.make({
    operation: failure.operation,
    message: failure.legacyMessage,
    kind: "file",
  });
};

/**
 * One RPC failure after the empty filesystem-family cut. The cut runs once, then one `file` failure is returned.
 *
 * **Example** (Record the cut before the RPC failure)
 *
 * ```ts
 * import { adaptFilesFailure, carry } from "./MediaFiles.driver.js"
 * const cuts: Array<string> = [];
 * adaptFilesFailure(carry("write", new Error("filesystem")), () => {
 *   cuts.push("cut")
 * }).kind === "file"
 * ```
 *
 * @category errors
 * @since 0.0.0
 */
export const adaptFilesFailure: {
  (cut: () => void): (failure: MainFailure) => DownloadsFailure;
  (failure: MainFailure, cut: () => void): DownloadsFailure;
} = Object.defineProperty(dual(2, adaptFilesFailureBody), "name", { value: "adaptFilesFailure" });
