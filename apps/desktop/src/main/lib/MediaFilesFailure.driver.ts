import { dual } from "effect/Function";
import { DownloadsFailure } from "../../shared/Downloads.model.js";
import type { MainFailure } from "./MainFailure.errors.js";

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
 * import { adaptFilesFailure } from "./MediaFilesFailure.driver.js"
 * import { carry } from "./MediaFiles.driver.js"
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
