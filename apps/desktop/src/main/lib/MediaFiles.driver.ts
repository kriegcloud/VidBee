import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as S from "effect/Schema";
import * as Str from "effect/String";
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

// SHA-1 stays synchronous, like the base createHash call. The Effect digest
// service uses asynchronous WebCrypto for SHA-1 and changes admission order.
const rotateLeft = (value: number, shift: number): number => (value << shift) | (value >>> (32 - shift));
const sha1 = (value: string): string => {
  const input = new TextEncoder().encode(value);
  const bytes = new Uint8Array(Math.ceil((input.length + 9) / 64) * 64);
  bytes.set(input);
  bytes[input.length] = 0x80;
  const view = new DataView(bytes.buffer);
  view.setBigUint64(bytes.length - 8, BigInt(input.length) * 8n);
  const words = new DataView(new ArrayBuffer(80 * 4));
  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) words.setUint32(i * 4, view.getUint32(offset + i * 4));
    for (let i = 16; i < 80; i += 1) {
      words.setUint32(
        i * 4,
        rotateLeft(
          words.getUint32((i - 3) * 4) ^
            words.getUint32((i - 8) * 4) ^
            words.getUint32((i - 14) * 4) ^
            words.getUint32((i - 16) * 4),
          1
        )
      );
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let i = 0; i < 80; i += 1) {
      const f = i < 20 ? (b & c) | (~b & d) : i < 40 || i >= 60 ? b ^ c ^ d : (b & c) | (b & d) | (c & d);
      const k = i < 20 ? 0x5a827999 : i < 40 ? 0x6ed9eba1 : i < 60 ? 0x8f1bbcdc : 0xca62c1d6;
      const next = (rotateLeft(a, 5) + f + e + k + words.getUint32(i * 4)) >>> 0;
      e = d;
      d = c;
      c = rotateLeft(b, 30);
      b = a;
      a = next;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }
  let digest = "";
  for (const word of [h0, h1, h2, h3, h4]) digest += Str.padStart(8, "0")(word.toString(16));
  return digest;
};
const posterSourceKeyBody = (filePath: string, info: { readonly mtimeMs: number; readonly size: number }): string =>
  sha1(`${filePath}:${info.mtimeMs}:${info.size}`);

/**
 * Computes the historical poster identity without adding a host suspension.
 *
 * **Example** (A SHA-1 cache key)
 *
 * ```ts
 * import { posterSourceKey } from "./MediaFiles.driver.js"
 * posterSourceKey("/clip.mp4", { mtimeMs: 1, size: 4 }).length === 40
 * ```
 *
 * @category drivers
 * @since 0.0.0
 */
export const posterSourceKey: {
  (info: { readonly mtimeMs: number; readonly size: number }): (filePath: string) => string;
  (filePath: string, info: { readonly mtimeMs: number; readonly size: number }): string;
} = dual(2, posterSourceKeyBody);

/**
 * One native Promise continuation turn, without a timer or a fiber-dispatch yield.
 *
 * **Example** (Preserve an old awaited async return)
 *
 * ```ts
 * import { posterTurn } from "./MediaFiles.driver.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(posterTurn) === true
 * ```
 *
 * @category drivers
 * @since 0.0.0
 */
export const posterTurn = Effect.callback<void>((resume) => {
  queueMicrotask(() => resume(Effect.void));
});
