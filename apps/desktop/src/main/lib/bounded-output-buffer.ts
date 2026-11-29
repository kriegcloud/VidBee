import * as P from "effect/Predicate";
import * as Str from "effect/String";
import type { Buffer } from "node:buffer";

// Sentry issue VIDBEE-6SV showed the desktop main process crashing with
// `RangeError: Invalid string length` when yt-dlp / ffmpeg child processes
// produced more than V8's ~512MB string limit on stdout/stderr. The wrappers
// below bound the accumulated output so the process can keep running.

const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
const TRUNCATION_NOTICE = "\n[VidBeep] Output truncated to keep memory usage bounded.\n";

/**
 * Mutable append-only text owner with a trailing truncation notice.
 * Capacity counts UTF-16 code units, preserving the historical maxBytes name.
 *
 * @category models
 * @since 0.0.0
 */
export interface BoundedTextBuffer {
  append(chunk: string | Buffer | undefined | null): void;
  get(): string;
  isTruncated(): boolean;
}

/**
 * Retains the first maxBytes UTF-16 code units, then one truncation notice.
 * Buffer chunks decode independently as UTF-8 and preserve a leading BOM.
 * A later nonempty append marks an exactly full buffer as truncated.
 *
 * **Example** (Observe truncation)
 *
 * ```ts
 * import { createBoundedTextBuffer } from "./bounded-output-buffer.js"
 * const output = createBoundedTextBuffer(3)
 * output.append("abc")
 * output.isTruncated() // => false
 * output.append("d")
 * output.isTruncated() // => true
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const createBoundedTextBuffer = (maxBytes: number = DEFAULT_MAX_BYTES): BoundedTextBuffer => {
  let value = "";
  let truncated = false;

  return {
    append(chunk: string | Buffer | undefined | null): void {
      if (!P.isTruthy(chunk) || chunk == null) {
        return;
      }
      const text = P.isString(chunk) ? chunk : chunk.toString();
      if (!P.isTruthy(text)) {
        return;
      }

      if (value.length >= maxBytes) {
        if (!truncated) {
          value += TRUNCATION_NOTICE;
          truncated = true;
        }
        return;
      }

      const remaining = maxBytes - value.length;
      if (text.length > remaining) {
        value += Str.slice(0, remaining)(text);
        value += TRUNCATION_NOTICE;
        truncated = true;
        return;
      }

      value += text;
    },
    get(): string {
      return value;
    },
    isTruncated(): boolean {
      return truncated;
    },
  };
};
